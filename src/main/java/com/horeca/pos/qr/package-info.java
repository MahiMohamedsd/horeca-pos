/**
 * The customer's table QR page (CDC section 12, QRP-01..04, PRO-02, AT-07).
 *
 * <p>The QR code stuck on a table is permanent. Scanning it gives access to the table's
 * <em>current</em> occupation only, through a secret created when the table is opened and
 * discarded when it is freed: a customer who keeps the page open cannot see the next customers'
 * bill, and old bills are never exposed. The page shows the bill and lets the customer pay
 * selected items or the whole balance online; it can never order, change or cancel anything.
 *
 * <p>Open point kept from the CDC: anyone holding a photo of the QR code can reach the current
 * bill while the table is occupied. This is limited to reading and paying, which harms nobody,
 * and a stronger protection remains to be decided with the client.
 */
package com.horeca.pos.qr;
