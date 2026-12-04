package com.horeca.pos.ordering;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.*;

/**
 * Ordering API for the server app and the till.
 *
 * <ul>
 *   <li>Taking and cancelling orders needs {@link Permission#ORDER_TAKE} (servers, cashiers).</li>
 *   <li>Reading the floor and bills is open to order takers and to whoever runs the till.</li>
 *   <li>Transfers and merges are a till operation ({@link Permission#CASH_OPERATE}).</li>
 * </ul>
 */
@RestController
@RequestMapping("/api")
public class OrderController {

    public record LineRequest(@NotNull UUID variantId, @Min(1) @Max(999) int quantity, List<UUID> optionIds,
                              @Size(max = 300) String note) {}

    /**
     * An order. Exactly one of {@code tableId} (dine-in) or {@code channel} (takeaway, phone,
     * social, platform) is expected; {@code billId} adds to an existing bill without a table.
     */
    public record OrderRequest(@NotNull UUID requestId, UUID tableId, Channel channel, UUID billId,
                               @NotEmpty @Size(max = 100) List<@Valid LineRequest> lines) {}

    public record CancelRequest(@Min(1) int quantity, @NotNull Boolean prepared, @Size(max = 300) String reason,
                                @NotNull Integer expectedVersion) {}

    public record TransferRequest(@NotNull UUID toTableId) {}
    public record MergeRequest(@NotNull UUID sourceBillId) {}

    private final AccessGuard guard;
    private final OrderService service;
    private final OrderQueries queries;

    public OrderController(AccessGuard guard, OrderService service, OrderQueries queries) {
        this.guard = guard;
        this.service = service;
        this.queries = queries;
    }

    /**
     * Submits an order. Answers 201 the first time and 200 with the same order when the
     * request id was already used (a retry), so the client can tell the two apart.
     */
    @PostMapping("/orders")
    public ResponseEntity<OrderQueries.BillView> submit(@Valid @RequestBody OrderRequest req) {
        Actor staff = guard.restaurant(Permission.ORDER_TAKE);
        if (req.tableId() != null && (req.billId() != null || (req.channel() != null && req.channel() != Channel.DINE_IN))) {
            throw ApiException.invalid("A table order cannot also name a bill or another channel");
        }
        boolean replay = service.isKnownRequest(staff, req.requestId());
        CustomerOrder order = service.submit(staff, new OrderService.SubmitCommand(req.requestId(), req.tableId(),
            req.channel(), req.billId(), req.lines().stream()
                .map(l -> new OrderService.LineCommand(l.variantId(), l.quantity(), l.optionIds(), l.note())).toList()));
        return ResponseEntity.status(replay ? HttpStatus.OK : HttpStatus.CREATED).body(queries.bill(staff, order.getBillId()));
    }

    @GetMapping("/orders/{id}")
    public OrderQueries.OrderView order(@PathVariable UUID id) {
        return queries.order(reader(), id);
    }

    /** Cancels some units of a line; answers with the updated bill. */
    @PostMapping("/orders/{orderId}/lines/{lineId}/cancel")
    public OrderQueries.BillView cancel(@PathVariable UUID orderId, @PathVariable UUID lineId,
                                        @Valid @RequestBody CancelRequest req) {
        Actor staff = guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE);
        CustomerOrder o = service.cancelLine(staff, orderId, lineId, req.quantity(), req.prepared(), req.reason(),
            req.expectedVersion());
        return queries.bill(staff, o.getBillId());
    }

    /** Floor plan with table states (free, occupied, paid). */
    @GetMapping("/floor")
    public List<OrderQueries.TableStatus> floor() {
        return queries.floor(reader());
    }

    /** Opens a free table without ordering yet (customers seated); returns its bill. */
    @PostMapping("/tables/{tableId}/open")
    public OrderQueries.BillView openTable(@PathVariable UUID tableId) {
        Actor staff = guard.restaurant(Permission.ORDER_TAKE);
        return queries.bill(staff, service.openTableBill(staff, tableId).getId());
    }

    @GetMapping("/bills")
    public List<OrderQueries.BillSummary> openBills() {
        return queries.openBills(reader());
    }

    @GetMapping("/bills/{id}")
    public OrderQueries.BillView bill(@PathVariable UUID id) {
        return queries.bill(reader(), id);
    }

    @PostMapping("/bills/{id}/transfer")
    public OrderQueries.BillView transfer(@PathVariable UUID id, @Valid @RequestBody TransferRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        return queries.bill(cashier, service.transfer(cashier, id, req.toTableId()).getId());
    }

    /** Merges another bill into this one. */
    @PostMapping("/bills/{id}/merge")
    public OrderQueries.BillView merge(@PathVariable UUID id, @Valid @RequestBody MergeRequest req) {
        Actor cashier = guard.restaurant(Permission.CASH_OPERATE);
        return queries.bill(cashier, service.merge(cashier, id, req.sourceBillId()).getId());
    }

    private Actor reader() {
        return guard.restaurantAny(Permission.ORDER_TAKE, Permission.CASH_OPERATE);
    }
}
