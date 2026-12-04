package com.horeca.pos.space;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.PosProperties;
import java.util.*;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Floors, rooms and tables of one restaurant. All lookups are scoped by restaurant. */
@Service
public class SpaceService {

    /** Read model of the whole layout with seat counts. */
    public record Layout(int capacity, List<FloorNode> floors) {}
    public record FloorNode(Floor floor, int capacity, List<RoomNode> rooms) {}
    public record RoomNode(Room room, int capacity, List<DiningTable> tables) {}

    private final FloorRepository floors;
    private final RoomRepository rooms;
    private final TableRepository tables;
    private final String publicUrl;

    public SpaceService(FloorRepository floors, RoomRepository rooms, TableRepository tables, PosProperties props) {
        this.floors = floors;
        this.rooms = rooms;
        this.tables = tables;
        String url = props.publicUrl() == null ? "http://localhost:5173" : props.publicUrl();
        this.publicUrl = url.replaceAll("/+$", "");
    }

    @Transactional
    public Floor createFloor(Actor manager, String name, Integer sort) {
        Floor f = new Floor();
        f.setRestaurantId(manager.restaurantId());
        f.setName(name.trim());
        f.setSort(sort == null ? 0 : sort);
        return floors.save(f);
    }

    /** Renames, reorders or (de)activates a floor; null arguments are left unchanged. */
    @Transactional
    public Floor updateFloor(Actor manager, UUID id, String name, Integer sort, Boolean active) {
        Floor f = floors.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (name != null) f.setName(name.trim());
        if (sort != null) f.setSort(sort);
        if (active != null) f.setActive(active);
        return f;
    }

    @Transactional
    public Room createRoom(Actor manager, UUID floorId, String name, Integer sort) {
        floors.findByIdAndRestaurantId(floorId, manager.restaurantId()).orElseThrow(ApiException::notFound);
        Room r = new Room();
        r.setRestaurantId(manager.restaurantId());
        r.setFloorId(floorId);
        r.setName(name.trim());
        r.setSort(sort == null ? 0 : sort);
        return rooms.save(r);
    }

    /** Renames, reorders or (de)activates a room; null arguments are left unchanged. */
    @Transactional
    public Room updateRoom(Actor manager, UUID id, String name, Integer sort, Boolean active) {
        Room r = rooms.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (name != null) r.setName(name.trim());
        if (sort != null) r.setSort(sort);
        if (active != null) r.setActive(active);
        return r;
    }

    /** Creates a table; its permanent QR token is generated at the same time (FR-ESP-03). */
    @Transactional
    public DiningTable createTable(Actor manager, UUID roomId, String number, int capacity) {
        rooms.findByIdAndRestaurantId(roomId, manager.restaurantId()).orElseThrow(ApiException::notFound);
        String n = number.trim();
        if (tables.existsByRestaurantIdAndNumber(manager.restaurantId(), n)) {
            throw ApiException.conflict("Table number already used: " + n);
        }
        DiningTable t = new DiningTable();
        t.setRestaurantId(manager.restaurantId());
        t.setRoomId(roomId);
        t.setNumber(n);
        t.setCapacity(capacity);
        return tables.save(t);
    }

    /** Moves, renumbers, resizes or (de)activates a table. Its id and QR token never change. */
    @Transactional
    public DiningTable updateTable(Actor manager, UUID id, UUID roomId, String number, Integer capacity, Boolean active) {
        DiningTable t = table(manager, id);
        if (roomId != null) {
            rooms.findByIdAndRestaurantId(roomId, manager.restaurantId()).orElseThrow(ApiException::notFound);
            t.setRoomId(roomId);
        }
        if (number != null && !number.trim().equals(t.getNumber())) {
            if (tables.existsByRestaurantIdAndNumber(manager.restaurantId(), number.trim())) {
                throw ApiException.conflict("Table number already used: " + number);
            }
            t.setNumber(number.trim());
        }
        if (capacity != null) t.setCapacity(capacity);
        if (active != null) t.setActive(active);
        return t;
    }

    /** A table of the caller's restaurant, or "not found". */
    @Transactional(readOnly = true)
    public DiningTable table(Actor staff, UUID id) {
        return tables.findByIdAndRestaurantId(id, staff.restaurantId()).orElseThrow(ApiException::notFound);
    }

    /** What to print on the table: the customer page URL with the table's token. */
    @Transactional(readOnly = true)
    public String qrContent(Actor manager, UUID tableId) {
        return publicUrl + "/t/" + table(manager, tableId).getQrToken();
    }

    /**
     * The whole layout. Seat counts add up active tables in active rooms on active floors
     * (FR-ESP-02); the real number of guests is never asked for.
     */
    @Transactional(readOnly = true)
    public Layout layout(Actor staff) {
        UUID rid = staff.restaurantId();
        Map<UUID, List<DiningTable>> tablesByRoom = new HashMap<>();
        tables.findByRestaurantIdOrderByNumberAsc(rid)
            .forEach(t -> tablesByRoom.computeIfAbsent(t.getRoomId(), k -> new ArrayList<>()).add(t));

        Map<UUID, List<RoomNode>> roomsByFloor = new HashMap<>();
        for (Room r : rooms.findByRestaurantIdOrderBySortAscNameAsc(rid)) {
            List<DiningTable> ts = tablesByRoom.getOrDefault(r.getId(), List.of());
            int seats = r.isActive() ? ts.stream().filter(DiningTable::isActive).mapToInt(DiningTable::getCapacity).sum() : 0;
            roomsByFloor.computeIfAbsent(r.getFloorId(), k -> new ArrayList<>()).add(new RoomNode(r, seats, ts));
        }

        List<FloorNode> result = new ArrayList<>();
        for (Floor f : floors.findByRestaurantIdOrderBySortAscNameAsc(rid)) {
            List<RoomNode> rs = roomsByFloor.getOrDefault(f.getId(), List.of());
            int seats = f.isActive() ? rs.stream().mapToInt(RoomNode::capacity).sum() : 0;
            result.add(new FloorNode(f, seats, rs));
        }
        return new Layout(result.stream().mapToInt(FloorNode::capacity).sum(), result);
    }
}
