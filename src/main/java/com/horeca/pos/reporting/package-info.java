/**
 * Reports, the finance dashboard and exports (CDC section 16: RAP-01..02, FIN-02..03).
 *
 * <p>Every report is built as a {@link com.horeca.pos.reporting.ReportDocument}: titled tables
 * of typed columns. The same document is returned as JSON for the screens, or rendered to Excel
 * or PDF, so the three always agree with each other and with the source transactions (AT-12).
 *
 * <p>Sales are dated by the bill's opening, payments by their confirmation, refunds, expenses,
 * purchases and payouts by their own dates. Material cost is the cost frozen on each order line
 * at the time of sale; lines whose cost was unknown are counted and reported, never estimated.
 * The result shown is a management indicator, not certified accounts (CDC point of vigilance).
 */
package com.horeca.pos.reporting;
