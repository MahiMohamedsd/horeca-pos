package com.horeca.pos.ordering;

import jakarta.persistence.LockModeType;
import java.util.Collection;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

/** Repositories of the ordering module. Locks are taken in the order table, bill, order. */
public final class OrderingRepositories {

    private OrderingRepositories() {}

    public interface Sessions extends JpaRepository<TableSession, UUID> {
        Optional<TableSession> findByTableIdAndStatus(UUID tableId, TableSession.Status status);
        List<TableSession> findByRestaurantIdAndStatus(UUID restaurantId, TableSession.Status status);
        Optional<TableSession> findByQrSession(String qrSession);
    }

    public interface Bills extends JpaRepository<Bill, UUID> {
        Optional<Bill> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        Optional<Bill> findBySessionId(UUID sessionId);
        List<Bill> findByRestaurantIdAndStatusOrderByNumberAsc(UUID restaurantId, Bill.Status status);

        /** Locks the bill row until the end of the transaction (payments, cancellations). */
        @Lock(LockModeType.PESSIMISTIC_WRITE)
        @Query("select b from Bill b where b.id = :id and b.restaurantId = :restaurantId")
        Optional<Bill> lock(UUID id, UUID restaurantId);
    }

    public interface Orders extends JpaRepository<CustomerOrder, UUID> {
        Optional<CustomerOrder> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        Optional<CustomerOrder> findByRestaurantIdAndRequestId(UUID restaurantId, UUID requestId);
        List<CustomerOrder> findByBillIdOrderByNumberAsc(UUID billId);

        @Lock(LockModeType.PESSIMISTIC_WRITE)
        @Query("select o from CustomerOrder o where o.id = :id and o.restaurantId = :restaurantId")
        Optional<CustomerOrder> lock(UUID id, UUID restaurantId);
    }

    public interface Lines extends JpaRepository<OrderLine, UUID> {
        List<OrderLine> findByOrderId(UUID orderId);
        List<OrderLine> findByBillId(UUID billId);
        List<OrderLine> findByBillIdIn(Collection<UUID> billIds);
    }

    public interface LineOptions extends JpaRepository<OrderLineOption, UUID> {
        List<OrderLineOption> findByLineIdIn(Collection<UUID> lineIds);
    }

    public interface Events extends JpaRepository<OrderEvent, Long> {
        List<OrderEvent> findByOrderIdOrderByIdAsc(UUID orderId);
    }
}
