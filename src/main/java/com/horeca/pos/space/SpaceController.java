package com.horeca.pos.space;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.*;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Floors, rooms, tables and their permanent QR codes (FR-ESP-01 to 03). */
@RestController
@RequestMapping("/api")
public class SpaceController {

    public record NewFloor(@NotBlank @Size(max = 80) String name, Integer sort) {}
    public record NewRoom(@NotNull UUID floorId, @NotBlank @Size(max = 80) String name, Integer sort) {}
    public record Rename(@Size(min = 1, max = 80) String name, Integer sort, Boolean active) {}
    public record NewTable(@NotNull UUID roomId, @NotBlank @Size(max = 20) String number,
                           @NotNull @Min(1) @Max(100) Integer capacity) {}
    public record TableChange(UUID roomId, @Size(min = 1, max = 20) String number,
                              @Min(1) @Max(100) Integer capacity, Boolean active) {}

    public record TableView(UUID id, String number, int capacity, boolean active) {}
    public record RoomView(UUID id, String name, boolean active, int capacity, List<TableView> tables) {}
    public record FloorView(UUID id, String name, boolean active, int capacity, List<RoomView> rooms) {}
    public record Layout(int capacity, List<FloorView> floors) {}
    public record Qr(UUID tableId, String number, String content) {}

    private final AccessGuard guard;
    private final SpaceRepositories.Floors floors;
    private final SpaceRepositories.Rooms rooms;
    private final SpaceRepositories.Tables tables;
    private final String publicUrl;

    public SpaceController(AccessGuard guard, SpaceRepositories.Floors floors, SpaceRepositories.Rooms rooms,
                           SpaceRepositories.Tables tables,
                           @Value("${pos.public-url:http://localhost:5173}") String publicUrl) {
        this.guard = guard;
        this.floors = floors;
        this.rooms = rooms;
        this.tables = tables;
        this.publicUrl = publicUrl.replaceAll("/+$", "");
    }

    @PostMapping("/floors")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Map<String, UUID> newFloor(@Valid @RequestBody NewFloor req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Floor f = new Floor();
        f.restaurantId = me.restaurantId();
        f.name = req.name().trim();
        f.sort = req.sort() == null ? 0 : req.sort();
        return Map.of("id", floors.save(f).id);
    }

    @PatchMapping("/floors/{id}")
    @Transactional
    public Map<String, UUID> changeFloor(@PathVariable UUID id, @Valid @RequestBody Rename req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Floor f = floors.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) f.name = req.name().trim();
        if (req.sort() != null) f.sort = req.sort();
        if (req.active() != null) f.active = req.active();
        return Map.of("id", f.id);
    }

    @PostMapping("/rooms")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Map<String, UUID> newRoom(@Valid @RequestBody NewRoom req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        floors.findByIdAndRestaurantId(req.floorId(), me.restaurantId()).orElseThrow(ApiException::notFound);
        Room r = new Room();
        r.restaurantId = me.restaurantId();
        r.floorId = req.floorId();
        r.name = req.name().trim();
        r.sort = req.sort() == null ? 0 : req.sort();
        return Map.of("id", rooms.save(r).id);
    }

    @PatchMapping("/rooms/{id}")
    @Transactional
    public Map<String, UUID> changeRoom(@PathVariable UUID id, @Valid @RequestBody Rename req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Room r = rooms.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) r.name = req.name().trim();
        if (req.sort() != null) r.sort = req.sort();
        if (req.active() != null) r.active = req.active();
        return Map.of("id", r.id);
    }

    @PostMapping("/tables")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public TableView newTable(@Valid @RequestBody NewTable req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        rooms.findByIdAndRestaurantId(req.roomId(), me.restaurantId()).orElseThrow(ApiException::notFound);
        String number = req.number().trim();
        if (tables.existsByRestaurantIdAndNumber(me.restaurantId(), number)) {
            throw new ApiException(ErrorCode.CONFLICT, "Table number already used: " + number);
        }
        DiningTable t = new DiningTable();
        t.restaurantId = me.restaurantId();
        t.roomId = req.roomId();
        t.number = number;
        t.capacity = req.capacity();
        tables.save(t);
        return new TableView(t.id, t.number, t.capacity, t.active);
    }

    /** Move, renumber, resize or deactivate. The id and the QR code never change (FR-ESP-01). */
    @PatchMapping("/tables/{id}")
    @Transactional
    public TableView changeTable(@PathVariable UUID id, @Valid @RequestBody TableChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        DiningTable t = tables.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.roomId() != null) {
            rooms.findByIdAndRestaurantId(req.roomId(), me.restaurantId()).orElseThrow(ApiException::notFound);
            t.roomId = req.roomId();
        }
        if (req.number() != null && !req.number().trim().equals(t.number)) {
            if (tables.existsByRestaurantIdAndNumber(me.restaurantId(), req.number().trim())) {
                throw new ApiException(ErrorCode.CONFLICT, "Table number already used: " + req.number());
            }
            t.number = req.number().trim();
        }
        if (req.capacity() != null) t.capacity = req.capacity();
        if (req.active() != null) t.active = req.active();
        return new TableView(t.id, t.number, t.capacity, t.active);
    }

    /** Floors, rooms and tables with seat counts summed from active tables (FR-ESP-02). */
    @GetMapping("/layout")
    @Transactional(readOnly = true)
    public Layout layout() {
        Actor me = guard.restaurant(Permission.RESTAURANT_VIEW);
        Map<UUID, List<DiningTable>> byRoom = new HashMap<>();
        tables.findByRestaurantIdOrderByNumberAsc(me.restaurantId())
            .forEach(t -> byRoom.computeIfAbsent(t.roomId, k -> new ArrayList<>()).add(t));
        Map<UUID, List<RoomView>> byFloor = new HashMap<>();
        for (Room r : rooms.findByRestaurantIdOrderBySortAscNameAsc(me.restaurantId())) {
            List<DiningTable> ts = byRoom.getOrDefault(r.id, List.of());
            int cap = r.active ? ts.stream().filter(t -> t.active).mapToInt(t -> t.capacity).sum() : 0;
            byFloor.computeIfAbsent(r.floorId, k -> new ArrayList<>()).add(new RoomView(r.id, r.name, r.active, cap,
                ts.stream().map(t -> new TableView(t.id, t.number, t.capacity, t.active)).toList()));
        }
        List<FloorView> fs = new ArrayList<>();
        for (Floor f : floors.findByRestaurantIdOrderBySortAscNameAsc(me.restaurantId())) {
            List<RoomView> rs = byFloor.getOrDefault(f.id, List.of());
            int cap = f.active ? rs.stream().mapToInt(RoomView::capacity).sum() : 0;
            fs.add(new FloorView(f.id, f.name, f.active, cap, rs));
        }
        return new Layout(fs.stream().mapToInt(FloorView::capacity).sum(), fs);
    }

    /** What to print on the table: a URL holding the table's permanent random token. */
    @GetMapping("/tables/{id}/qr")
    @Transactional(readOnly = true)
    public Qr qr(@PathVariable UUID id) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        DiningTable t = tables.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        return new Qr(t.id, t.number, publicUrl + "/t/" + t.qrToken);
    }
}
