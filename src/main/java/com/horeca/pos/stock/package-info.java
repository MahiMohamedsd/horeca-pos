/**
 * Stock: current levels, the movement journal and losses (SRS E1, STK-01 to STK-08, INV-03).
 *
 * <p>Two rules hold everywhere: stock of automatically tracked ingredients never goes negative,
 * and every change of quantity is a journal entry in the same transaction as the change.
 * {@code stock_level} is a running total of {@code stock_movement}, kept for fast, lockable checks.
 */
package com.horeca.pos.stock;
