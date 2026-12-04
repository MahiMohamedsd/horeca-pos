package com.horeca.pos.payment;

import jakarta.persistence.LockModeType;
import java.time.Instant;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Query;

/** Repositories of the payment module, grouped as nested interfaces. */
public final class PaymentRepositories {

    private PaymentRepositories() {}

    public interface Registers extends JpaRepository<RegisterSession, UUID> {
        Optional<RegisterSession> findByRestaurantIdAndStatus(UUID restaurantId, RegisterSession.Status status);
        Optional<RegisterSession> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        List<RegisterSession> findByRestaurantIdOrderByOpenedAtDesc(UUID restaurantId);

        /** Locks the open session: drawer updates of one till happen one at a time. */
        @Lock(LockModeType.PESSIMISTIC_WRITE)
        @Query("select s from RegisterSession s where s.restaurantId = :restaurantId and s.status = 'OPEN'")
        Optional<RegisterSession> lockOpen(UUID restaurantId);
    }

    public interface Payments extends JpaRepository<Payment, UUID> {
        Optional<Payment> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        Optional<Payment> findByRestaurantIdAndRequestId(UUID restaurantId, UUID requestId);
        Optional<Payment> findByMethodAndReference(Payment.Method method, String reference);
        List<Payment> findByBillIdOrderByNumberAsc(UUID billId);
        List<Payment> findByRegisterId(UUID registerId);
        List<Payment> findByStatusAndCreatedAtBefore(Payment.Status status, Instant before);
    }

    public interface Allocations extends JpaRepository<PaymentAllocation, PaymentAllocation.Key> {
        List<PaymentAllocation> findByPaymentId(UUID paymentId);
    }

    public interface Refunds extends JpaRepository<Refund, UUID> {
        Optional<Refund> findByRestaurantIdAndRequestId(UUID restaurantId, UUID requestId);
        List<Refund> findByPaymentId(UUID paymentId);
        List<Refund> findByBillId(UUID billId);
        List<Refund> findByRegisterId(UUID registerId);
    }

    public interface Promos extends JpaRepository<PromoCode, UUID> {
        Optional<PromoCode> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        Optional<PromoCode> findByRestaurantIdAndCode(UUID restaurantId, String code);
        List<PromoCode> findByRestaurantIdOrderByCreatedAtDesc(UUID restaurantId);
    }

    public interface Partners extends JpaRepository<Partner, UUID> {
        Optional<Partner> findByIdAndRestaurantId(UUID id, UUID restaurantId);
        Optional<Partner> findByRestaurantIdAndCode(UUID restaurantId, String code);
        List<Partner> findByRestaurantIdOrderByNameAsc(UUID restaurantId);
    }
}
