/**
 * Suppliers and purchases (CDC section 14, ACH-01..03).
 *
 * <p>A purchase is recorded once it is paid and received: its lines enter the stock as
 * RECEIPT movements and update each ingredient's cost by weighted average (DEC-09 default,
 * "CUMP"). Purchase lines are kept as the history of prices. Supplier credit is out of scope.
 */
package com.horeca.pos.purchasing;
