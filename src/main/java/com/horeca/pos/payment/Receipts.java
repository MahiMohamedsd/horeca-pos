package com.horeca.pos.payment;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.ordering.*;
import com.horeca.pos.platform.Restaurant;
import com.horeca.pos.platform.RestaurantRepository;
import com.horeca.pos.space.DiningTable;
import com.horeca.pos.space.TableRepository;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import org.springframework.jdbc.core.simple.JdbcClient;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Receipts (PAY-05): one per confirmed transaction, partial ones included, with reference,
 * method, amount and the balance left after it. Printed at the till and shown to the customer
 * on the QR page.
 */
@Service
@Transactional(readOnly = true)
public class Receipts {

    public record Receipt(UUID paymentId, String restaurant, String address, String phone, String footer, String currency,
                          long number, Instant at, long billNumber, String table, Channel channel, Payment.Method method,
                          String reference, BigDecimal amount, BigDecimal received, BigDecimal change,
                          BigDecimal balanceAfter) {}

    private final PaymentRepositories.Payments payments;
    private final OrderingRepositories.Bills bills;
    private final OrderingRepositories.Lines lines;
    private final OrderingRepositories.Sessions sessions;
    private final TableRepository tables;
    private final RestaurantRepository restaurants;
    private final JdbcClient jdbc;

    public Receipts(PaymentRepositories.Payments payments, OrderingRepositories.Bills bills, OrderingRepositories.Lines lines,
                    OrderingRepositories.Sessions sessions, TableRepository tables, RestaurantRepository restaurants,
                    JdbcClient jdbc) {
        this.payments = payments;
        this.bills = bills;
        this.lines = lines;
        this.sessions = sessions;
        this.tables = tables;
        this.restaurants = restaurants;
        this.jdbc = jdbc;
    }

    public Receipt of(UUID restaurantId, UUID paymentId) {
        Payment p = payments.findByIdAndRestaurantId(paymentId, restaurantId).orElseThrow(ApiException::notFound);
        if (p.getStatus() != Payment.Status.CONFIRMED) {
            throw ApiException.conflict("No receipt: the payment is not confirmed");
        }
        Bill bill = bills.findById(p.getBillId()).orElseThrow();
        Restaurant r = restaurants.findById(restaurantId).orElseThrow();
        BigDecimal net = BillMath.totals(bill, lines.findByBillId(bill.getId())).net();
        BigDecimal paidUpToThis = payments.findByBillIdOrderByNumberAsc(bill.getId()).stream()
            .filter(x -> x.getStatus() == Payment.Status.CONFIRMED && x.getNumber() <= p.getNumber())
            .map(Payment::getAmount).reduce(BigDecimal.ZERO, BigDecimal::add);
        String table = bill.getSessionId() == null ? null
            : sessions.findById(bill.getSessionId()).flatMap(s -> tables.findById(s.getTableId()))
                .map(DiningTable::getNumber).orElse(null);

        BigDecimal received = null;
        BigDecimal change = null;
        if (p.getMethod() == Payment.Method.CASH) {
            // Received and given back are kept note by note on the cash movement of the sale.
            var amounts = jdbc.sql("""
                    select (select coalesce(sum(key::numeric * value::int), 0) from jsonb_each_text(received)),
                           (select coalesce(sum(key::numeric * value::int), 0) from jsonb_each_text(given))
                    from cash_movement where payment_id = :pid and kind = 'SALE'""")
                .param("pid", p.getId())
                .query((rs, n) -> new BigDecimal[] {rs.getBigDecimal(1), rs.getBigDecimal(2)})
                .optional();
            if (amounts.isPresent()) {
                received = Money.of(amounts.get()[0]);
                change = Money.of(amounts.get()[1]);
            }
        }
        return new Receipt(p.getId(), r.getName(), r.getAddress(), r.getPhone(), r.getReceiptFooter(), r.getCurrency(),
            p.getNumber(), p.getConfirmedAt(), bill.getNumber(), table, bill.getChannel(), p.getMethod(), p.getReference(),
            p.getAmount(), received, change, Money.of(net.subtract(paidUpToThis).max(BigDecimal.ZERO)));
    }
}
