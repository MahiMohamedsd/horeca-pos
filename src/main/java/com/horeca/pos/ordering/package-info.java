/**
 * Taking orders (SRS B2, C1, C2, C3): table occupations, bills, orders and their lines,
 * additions and cancellations, orders without a table, and the order history.
 *
 * <p>Vocabulary: a <b>table session</b> is one occupation of a table, from opening to manual
 * release; it has exactly one <b>bill</b> (the "addition"). A bill gathers any number of
 * <b>orders</b>, possibly from several servers (FR-ESP-04). An order without a table has its
 * own bill (FR-EXT-01).
 */
package com.horeca.pos.ordering;
