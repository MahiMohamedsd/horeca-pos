/**
 * Payments and the cash register (CDC sections 10, 11, 12 and 15).
 *
 * <ul>
 *   <li>{@link com.horeca.pos.payment.PaymentService}: full or partial payments by items or free
 *       amount, by cash, card, online or platform (PAY-01..07); cash refunds (REM-01..02);
 *       freeing tables, with an authorised unpaid write-off (ESP-07..08).</li>
 *   <li>{@link com.horeca.pos.payment.RegisterService}: cash sessions counted note by note,
 *       exact change proposals, cash in and out, closing with the gap (CAI-01..07).</li>
 *   <li>{@link com.horeca.pos.payment.CommercialService}: promotional codes and partner
 *       platforms with their commission (PRO-01..02, EXT-04..07, PLT-01..02).</li>
 *   <li>{@link com.horeca.pos.payment.online}: the online payment provider adapter and its
 *       simulator (DEC-05 default).</li>
 * </ul>
 *
 * <p>Every operation on a bill takes a lock on the bill row first, so payments, cancellations
 * and codes on one bill are applied one at a time and a line is never paid twice (PAY-06, AT-07).
 */
package com.horeca.pos.payment;
