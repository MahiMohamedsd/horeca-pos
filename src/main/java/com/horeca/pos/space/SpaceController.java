package com.horeca.pos.space;

import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/** Floors, rooms, tables and QR codes. Changes need the manager; everyone reads the layout. */
@RestController
@RequestMapping("/api")
public class SpaceController {

    public record NewFloor(@NotBlank @Size(max = 80) String name, Integer sort) {}
    public record NewRoom(@NotNull UUID floorId, @NotBlank @Size(max = 80) String name, Integer sort) {}
    public record Change(@Size(min = 1, max = 80) String name, Integer sort, Boolean active) {}
    public record NewTable(@NotNull UUID roomId, @NotBlank @Size(max = 20) String number,
                           @NotNull @Min(1) @Max(100) Integer capacity) {}
    public record TableChange(UUID roomId, @Size(min = 1, max = 20) String number,
                              @Min(1) @Max(100) Integer capacity, Boolean active) {}

    public record IdView(UUID id) {}
    public record TableView(UUID id, UUID roomId, String number, int capacity, boolean active) {}
    public record RoomView(UUID id, String name, boolean active, int capacity, List<TableView> tables) {}
    public record FloorView(UUID id, String name, boolean active, int capacity, List<RoomView> rooms) {}
    public record LayoutView(int capacity, List<FloorView> floors) {}
    public record QrView(UUID tableId, String number, String content) {}

    private final AccessGuard guard;
    private final SpaceService spaces;

    public SpaceController(AccessGuard guard, SpaceService spaces) {
        this.guard = guard;
        this.spaces = spaces;
    }

    @PostMapping("/floors")
    @ResponseStatus(HttpStatus.CREATED)
    public IdView newFloor(@Valid @RequestBody NewFloor req) {
        return new IdView(spaces.createFloor(guard.restaurant(Permission.SETUP_MANAGE), req.name(), req.sort()).getId());
    }

    @PatchMapping("/floors/{id}")
    public IdView changeFloor(@PathVariable UUID id, @Valid @RequestBody Change req) {
        return new IdView(spaces.updateFloor(guard.restaurant(Permission.SETUP_MANAGE), id, req.name(), req.sort(), req.active()).getId());
    }

    @PostMapping("/rooms")
    @ResponseStatus(HttpStatus.CREATED)
    public IdView newRoom(@Valid @RequestBody NewRoom req) {
        return new IdView(spaces.createRoom(guard.restaurant(Permission.SETUP_MANAGE), req.floorId(), req.name(), req.sort()).getId());
    }

    @PatchMapping("/rooms/{id}")
    public IdView changeRoom(@PathVariable UUID id, @Valid @RequestBody Change req) {
        return new IdView(spaces.updateRoom(guard.restaurant(Permission.SETUP_MANAGE), id, req.name(), req.sort(), req.active()).getId());
    }

    @PostMapping("/tables")
    @ResponseStatus(HttpStatus.CREATED)
    public TableView newTable(@Valid @RequestBody NewTable req) {
        return view(spaces.createTable(guard.restaurant(Permission.SETUP_MANAGE), req.roomId(), req.number(), req.capacity()));
    }

    @PatchMapping("/tables/{id}")
    public TableView changeTable(@PathVariable UUID id, @Valid @RequestBody TableChange req) {
        return view(spaces.updateTable(guard.restaurant(Permission.SETUP_MANAGE), id,
            req.roomId(), req.number(), req.capacity(), req.active()));
    }

    @GetMapping("/layout")
    public LayoutView layout() {
        SpaceService.Layout l = spaces.layout(guard.restaurant(Permission.RESTAURANT_VIEW));
        return new LayoutView(l.capacity(), l.floors().stream().map(f -> new FloorView(f.floor().getId(),
            f.floor().getName(), f.floor().isActive(), f.capacity(), f.rooms().stream().map(r -> new RoomView(
                r.room().getId(), r.room().getName(), r.room().isActive(), r.capacity(),
                r.tables().stream().map(SpaceController::view).toList())).toList())).toList());
    }

    @GetMapping("/tables/{id}/qr")
    public QrView qr(@PathVariable UUID id) {
        var manager = guard.restaurant(Permission.SETUP_MANAGE);
        DiningTable t = spaces.table(manager, id);
        return new QrView(t.getId(), t.getNumber(), spaces.qrContent(manager, id));
    }

    static TableView view(DiningTable t) {
        return new TableView(t.getId(), t.getRoomId(), t.getNumber(), t.getCapacity(), t.isActive());
    }
}
