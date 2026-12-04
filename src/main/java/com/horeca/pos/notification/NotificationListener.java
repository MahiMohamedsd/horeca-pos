package com.horeca.pos.notification;

import com.horeca.pos.notification.NotificationService.Audience;
import com.horeca.pos.notification.NotificationService.Draft;
import com.horeca.pos.notification.NotificationService.Severity;
import com.horeca.pos.notification.NotificationService.Type;
import com.horeca.pos.payment.Payment;
import com.horeca.pos.payment.PaymentEvents;
import com.horeca.pos.printing.PrintingEvents;
import com.horeca.pos.realtime.RealtimeHub;
import com.horeca.pos.stock.StockEvents;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.context.event.EventListener;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;

/**
 * Turns business events into notifications (NOT-01).
 *
 * <p>Most events are handled after their transaction commits: a payment that rolled back is not
 * announced. The stock shortage is the exception: the order that hit it is rolled back, so it is
 * handled at once, and {@link NotificationService#raise} commits it in its own transaction.
 * A failure here is logged and never breaks the business operation that caused it.
 */
@Component
class NotificationListener {

    private static final Logger log = LoggerFactory.getLogger(NotificationListener.class);
    private static final ZoneId ZONE = ZoneId.of("Africa/Algiers");

    private final NotificationService service;
    private final RealtimeHub hub;

    NotificationListener(NotificationService service, RealtimeHub hub) {
        this.service = service;
        this.hub = hub;
    }

    /** Payments from the table QR page reach the staff, who did not take them (NOT-01). */
    @TransactionalEventListener
    void on(PaymentEvents.PaymentConfirmed e) {
        if (e.method() != Payment.Method.ONLINE) {
            return; // the cashier took it at the till and already knows
        }
        raise(new Draft(e.restaurantId(), Type.ONLINE_PAYMENT, Severity.INFO, Audience.STAFF,
            params("billId", e.billId(), "paymentId", e.paymentId()), "PAYMENT", e.paymentId(), "payment:" + e.paymentId()));
    }

    /** A ticket may be missing in the kitchen: everyone on duty should know (FR-IMP-06). */
    @TransactionalEventListener
    void on(PrintingEvents.JobNeedsAttention e) {
        raise(new Draft(e.restaurantId(), Type.PRINT_INCIDENT, Severity.CRITICAL, Audience.STAFF,
            params("jobId", e.jobId(), "status", e.status().name()), "PRINT_JOB", e.jobId(),
            "print:" + e.jobId() + ":" + e.status()));
    }

    /** A manual check found a problem; one alert per ingredient and day (STK-05). */
    @TransactionalEventListener
    void on(StockEvents.ManualCheckAlert e) {
        raise(new Draft(e.restaurantId(), Type.MANUAL_CHECK, Severity.WARNING, Audience.MANAGER,
            params("ingredientId", e.ingredientId(), "ingredient", e.ingredient(), "state", e.state()), "INGREDIENT",
            e.ingredientId(), "check:" + e.ingredientId() + ":" + today()));
    }

    /** A sale crossed the alert threshold; one alert per ingredient and day (STK-06). */
    @TransactionalEventListener
    void on(StockEvents.LowStock e) {
        raise(new Draft(e.restaurantId(), Type.LOW_STOCK, Severity.WARNING, Audience.MANAGER,
            params("ingredientId", e.ingredientId(), "ingredient", e.ingredient(), "quantity", e.quantity(),
                "threshold", e.threshold(), "unit", e.unit()),
            "INGREDIENT", e.ingredientId(), "low:" + e.ingredientId() + ":" + today()));
    }

    /**
     * An order was refused for lack of stock (STK-04). Handled immediately, not after commit,
     * because the order's transaction is about to roll back.
     */
    @EventListener
    void on(StockEvents.ShortageRefused e) {
        raise(new Draft(e.restaurantId(), Type.STOCK_OUT, Severity.CRITICAL, Audience.MANAGER,
            params("ingredientId", e.ingredientId(), "ingredient", e.ingredient(), "needed", e.needed(),
                "available", e.available()),
            "INGREDIENT", e.ingredientId(), "out:" + e.ingredientId() + ":" + today()));
    }

    private void raise(Draft d) {
        try {
            service.raise(d).ifPresent(id -> hub.publish(d.restaurantId(), new RealtimeHub.Notice("notification", null, null, null, null)));
        } catch (RuntimeException ex) {
            log.warn("Could not record a {} notification for restaurant {}", d.type(), d.restaurantId(), ex);
        }
    }

    /** Parameters in a stable order, without null values (JSON readers get absent keys instead). */
    private static Map<String, Object> params(Object... kv) {
        Map<String, Object> m = new LinkedHashMap<>();
        for (int i = 0; i < kv.length; i += 2) {
            if (kv[i + 1] != null) {
                m.put((String) kv[i], kv[i + 1] instanceof UUID u ? u.toString() : kv[i + 1]);
            }
        }
        return m;
    }

    private static LocalDate today() {
        return LocalDate.now(ZONE);
    }
}
