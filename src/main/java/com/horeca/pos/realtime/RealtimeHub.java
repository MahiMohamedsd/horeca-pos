package com.horeca.pos.realtime;

import com.horeca.pos.ordering.OrderingEvents;
import com.horeca.pos.printing.PrintingEvents;
import java.io.IOException;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.CopyOnWriteArrayList;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.transaction.event.TransactionalEventListener;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;

/**
 * Keeps the open streams of each restaurant and pushes change notices to them.
 *
 * <p>Notices are sent only after the transaction that caused them commits
 * ({@link TransactionalEventListener} defaults to AFTER_COMMIT), so a screen never reloads
 * data that was rolled back. Delivery is best effort: a screen that missed a notice catches up
 * on its next reload, and every stream reconnects automatically after a network cut.
 */
@Component
public class RealtimeHub {

    /** A change notice as sent on the wire. */
    public record Notice(String type, UUID billId, UUID tableId, UUID orderId, UUID jobId) {}

    private static final Logger log = LoggerFactory.getLogger(RealtimeHub.class);

    /** Streams are closed by the server after this long; the browser reconnects by itself. */
    static final long STREAM_TIMEOUT_MS = 30L * 60 * 1000;

    /** Staff streams, by restaurant. */
    private final Map<UUID, List<SseEmitter>> streams = new ConcurrentHashMap<>();

    /** Customer streams of the table QR page, by bill: they only hear about their own bill. */
    private final Map<UUID, List<SseEmitter>> billStreams = new ConcurrentHashMap<>();

    /** Opens a stream for one restaurant. */
    public SseEmitter open(UUID restaurantId) {
        SseEmitter emitter = new SseEmitter(STREAM_TIMEOUT_MS);
        List<SseEmitter> list = streams.computeIfAbsent(restaurantId, k -> new CopyOnWriteArrayList<>());
        list.add(emitter);
        Runnable remove = () -> list.remove(emitter);
        emitter.onCompletion(remove);
        emitter.onTimeout(remove);
        emitter.onError(e -> remove.run());
        send(restaurantId, emitter, "ready", Map.of());
        return emitter;
    }

    /** Opens a customer stream on one bill (table QR page, QRP-03). */
    public SseEmitter openForBill(UUID billId) {
        SseEmitter emitter = new SseEmitter(STREAM_TIMEOUT_MS);
        List<SseEmitter> list = billStreams.computeIfAbsent(billId, k -> new CopyOnWriteArrayList<>());
        list.add(emitter);
        Runnable remove = () -> list.remove(emitter);
        emitter.onCompletion(remove);
        emitter.onTimeout(remove);
        emitter.onError(e -> remove.run());
        trySend(emitter, "ready", Map.of(), list);
        return emitter;
    }

    @TransactionalEventListener
    void on(OrderingEvents.BillChanged e) {
        publish(e.restaurantId(), new Notice("bill", e.billId(), e.tableId(), null, null));
        Map<String, UUID> customerNotice = Map.of("billId", e.billId());
        for (SseEmitter emitter : billStreams.getOrDefault(e.billId(), List.of())) {
            trySend(emitter, "bill", customerNotice, billStreams.get(e.billId()));
        }
    }

    @TransactionalEventListener
    void on(OrderingEvents.OrderSubmitted e) {
        publish(e.restaurantId(), new Notice("order", e.billId(), null, e.orderId(), null));
    }

    @TransactionalEventListener
    void on(OrderingEvents.LineCancelled e) {
        publish(e.restaurantId(), new Notice("cancel", e.billId(), null, e.orderId(), null));
    }

    /** A ticket failed or may not have printed: the staff screens show an alert (FR-IMP-06). */
    @TransactionalEventListener
    void on(PrintingEvents.JobNeedsAttention e) {
        publish(e.restaurantId(), new Notice("print", null, null, null, e.jobId()));
    }

    /** Sends a notice to every open stream of the restaurant. */
    public void publish(UUID restaurantId, Notice notice) {
        for (SseEmitter emitter : streams.getOrDefault(restaurantId, List.of())) {
            send(restaurantId, emitter, notice.type(), notice);
        }
    }

    /** A comment line every 25 s keeps proxies from closing idle streams and reveals dead ones. */
    @Scheduled(fixedDelay = 25_000)
    void heartbeat() {
        for (Map<UUID, List<SseEmitter>> all : List.of(streams, billStreams)) {
            all.forEach((key, list) -> list.forEach(emitter -> {
                try {
                    emitter.send(SseEmitter.event().comment("ping"));
                } catch (IOException | IllegalStateException gone) {
                    list.remove(emitter);
                }
            }));
        }
    }

    /** Number of open streams of a restaurant (monitoring and tests). */
    public int openStreams(UUID restaurantId) {
        return streams.getOrDefault(restaurantId, List.of()).size();
    }

    private static void trySend(SseEmitter emitter, String name, Object data, List<SseEmitter> owner) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data));
        } catch (IOException | IllegalStateException gone) {
            if (owner != null) {
                owner.remove(emitter);
            }
        }
    }

    private void send(UUID restaurantId, SseEmitter emitter, String name, Object data) {
        try {
            emitter.send(SseEmitter.event().name(name).data(data));
        } catch (IOException | IllegalStateException gone) {
            // The client went away; forget the stream rather than failing the business operation.
            log.debug("Dropping a closed stream of restaurant {}", restaurantId);
            streams.getOrDefault(restaurantId, new ArrayList<>()).remove(emitter);
        }
    }
}
