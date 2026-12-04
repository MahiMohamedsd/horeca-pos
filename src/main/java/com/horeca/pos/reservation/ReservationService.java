package com.horeca.pos.reservation;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.TableRepository;
import java.sql.Timestamp;
import java.time.Duration;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Booking, changing and following reservations (ESP-06). */
@Service
public class ReservationService {

    public enum Status { BOOKED, SEATED, CANCELLED, NO_SHOW }

    /** Length of a booking when no end time is given. */
    static final Duration DEFAULT_LENGTH = Duration.ofHours(2);

    public record ReservationData(String customerName, String phone, int partySize, Instant startsAt, Instant endsAt,
                                  List<UUID> tableIds, String note) {}

    public record Reservation(UUID id, String customerName, String phone, int partySize, Instant startsAt, Instant endsAt,
                              Status status, String note, List<UUID> tableIds, List<String> tables) {}

    private final JdbcClient jdbc;
    private final TableRepository tables;

    public ReservationService(JdbcClient jdbc, TableRepository tables) {
        this.jdbc = jdbc;
        this.tables = tables;
    }

    @Transactional
    public Reservation book(Actor staff, ReservationData d) {
        Instant end = d.endsAt() == null ? d.startsAt().plus(DEFAULT_LENGTH) : d.endsAt();
        List<DiningTable> chosen = validate(staff, d, end, null);
        UUID id = UUID.randomUUID();
        jdbc.sql("""
                insert into reservation (id, restaurant_id, customer_name, phone, party_size, starts_at, ends_at, status,
                                         note, created_at, created_by)
                values (:id, :rid, :name, :phone, :size, :start, :end, 'BOOKED', :note, :at, :by)""")
            .param("id", id).param("rid", staff.restaurantId()).param("name", d.customerName().strip())
            .param("phone", blankToNull(d.phone())).param("size", d.partySize())
            .param("start", Timestamp.from(d.startsAt())).param("end", Timestamp.from(end)).param("note", blankToNull(d.note()))
            .param("at", Timestamp.from(Instant.now())).param("by", staff.userId())
            .update();
        linkTables(id, chosen);
        return get(staff, id);
    }

    /** Changes time, size, tables or details of a booked reservation; conflicts are checked again. */
    @Transactional
    public Reservation change(Actor staff, UUID id, ReservationData d) {
        Reservation current = get(staff, id);
        if (current.status() != Status.BOOKED) {
            throw ApiException.conflict("Only a booked reservation can be changed");
        }
        ReservationData merged = new ReservationData(
            d.customerName() == null ? current.customerName() : d.customerName(),
            d.phone() == null ? current.phone() : d.phone(),
            d.partySize() == 0 ? current.partySize() : d.partySize(),
            d.startsAt() == null ? current.startsAt() : d.startsAt(),
            d.endsAt() != null ? d.endsAt()
                : d.startsAt() == null ? current.endsAt() : d.startsAt().plus(Duration.between(current.startsAt(), current.endsAt())),
            d.tableIds() == null || d.tableIds().isEmpty() ? current.tableIds() : d.tableIds(),
            d.note() == null ? current.note() : d.note());
        List<DiningTable> chosen = validate(staff, merged, merged.endsAt(), id);
        jdbc.sql("""
                update reservation set customer_name = :name, phone = :phone, party_size = :size, starts_at = :start,
                       ends_at = :end, note = :note where id = :id""")
            .param("name", merged.customerName().strip()).param("phone", blankToNull(merged.phone()))
            .param("size", merged.partySize()).param("start", Timestamp.from(merged.startsAt()))
            .param("end", Timestamp.from(merged.endsAt())).param("note", blankToNull(merged.note())).param("id", id)
            .update();
        jdbc.sql("delete from reservation_table where reservation_id = :id").param("id", id).update();
        linkTables(id, chosen);
        return get(staff, id);
    }

    /** Seated, cancelled or no-show. A cancelled or no-show booking frees its tables. */
    @Transactional
    public Reservation setStatus(Actor staff, UUID id, Status status) {
        Reservation current = get(staff, id);
        if (current.status() != Status.BOOKED) {
            throw ApiException.conflict("This reservation is already " + current.status().name().toLowerCase(Locale.ROOT));
        }
        jdbc.sql("update reservation set status = :s where id = :id").param("s", status.name()).param("id", id).update();
        return get(staff, id);
    }

    /** Reservations overlapping a time window, by start time. */
    @Transactional(readOnly = true)
    public List<Reservation> between(Actor staff, Instant from, Instant to) {
        List<UUID> ids = jdbc.sql("""
                select id from reservation where restaurant_id = :rid and starts_at < :to and ends_at > :from
                order by starts_at""")
            .param("rid", staff.restaurantId()).param("from", Timestamp.from(from)).param("to", Timestamp.from(to))
            .query(UUID.class).list();
        return ids.stream().map(id -> get(staff, id)).toList();
    }

    private List<DiningTable> validate(Actor staff, ReservationData d, Instant end, UUID excluding) {
        if (d.customerName() == null || d.customerName().isBlank() || d.startsAt() == null || d.partySize() < 1) {
            throw ApiException.invalid("Name, time and party size are required");
        }
        if (!end.isAfter(d.startsAt())) {
            throw ApiException.invalid("The end must be after the start");
        }
        if (d.tableIds() == null || d.tableIds().isEmpty()) {
            throw ApiException.invalid("Choose at least one table");
        }
        List<DiningTable> chosen = new ArrayList<>();
        for (UUID tid : new LinkedHashSet<>(d.tableIds())) {
            chosen.add(tables.findByIdAndRestaurantId(tid, staff.restaurantId()).filter(DiningTable::isActive)
                .orElseThrow(() -> ApiException.invalid("Unknown table")));
        }
        int seats = chosen.stream().mapToInt(DiningTable::getCapacity).sum();
        if (d.partySize() > seats) {
            throw ApiException.invalid("These tables seat " + seats + ", not " + d.partySize());
        }
        // A table cannot be booked twice for overlapping times (ESP-06).
        List<String> taken = jdbc.sql("""
                select distinct t.number from reservation r
                join reservation_table rt on rt.reservation_id = r.id
                join dining_table t on t.id = rt.table_id
                where r.restaurant_id = :rid and r.status in ('BOOKED', 'SEATED')
                  and rt.table_id in (:tables) and r.starts_at < :end and r.ends_at > :start
                  and (cast(:excluding as uuid) is null or r.id <> :excluding)""")
            .param("rid", staff.restaurantId()).param("tables", chosen.stream().map(DiningTable::getId).toList())
            .param("start", Timestamp.from(d.startsAt())).param("end", Timestamp.from(end)).param("excluding", excluding)
            .query(String.class).list();
        if (!taken.isEmpty()) {
            throw new ApiException(ErrorCode.CONFLICT, "Already booked at that time: table " + String.join(", ", taken),
                Map.of("tables", taken));
        }
        return chosen;
    }

    private void linkTables(UUID reservationId, List<DiningTable> chosen) {
        for (DiningTable t : chosen) {
            jdbc.sql("insert into reservation_table (reservation_id, table_id) values (:r, :t)")
                .param("r", reservationId).param("t", t.getId()).update();
        }
    }

    private Reservation get(Actor staff, UUID id) {
        Reservation base = jdbc.sql("""
                select id, customer_name, phone, party_size, starts_at, ends_at, status, note
                from reservation where id = :id and restaurant_id = :rid""")
            .param("id", id).param("rid", staff.restaurantId())
            .query((rs, n) -> new Reservation(rs.getObject(1, UUID.class), rs.getString(2), rs.getString(3), rs.getInt(4),
                rs.getTimestamp(5).toInstant(), rs.getTimestamp(6).toInstant(), Status.valueOf(rs.getString(7)), rs.getString(8),
                List.of(), List.of()))
            .optional().orElseThrow(ApiException::notFound);
        List<Map.Entry<UUID, String>> ts = jdbc.sql("""
                select t.id, t.number from reservation_table rt join dining_table t on t.id = rt.table_id
                where rt.reservation_id = :id order by t.number""")
            .param("id", id).query((rs, n) -> Map.entry(rs.getObject(1, UUID.class), rs.getString(2))).list();
        return new Reservation(base.id(), base.customerName(), base.phone(), base.partySize(), base.startsAt(), base.endsAt(),
            base.status(), base.note(), ts.stream().map(Map.Entry::getKey).toList(), ts.stream().map(Map.Entry::getValue).toList());
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
