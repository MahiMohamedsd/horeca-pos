/**
 * Printing (SRS FR-IMP-01 to FR-IMP-06).
 *
 * <p>Tickets are rendered in the cloud as plain text, stored as {@link com.horeca.pos.printing.PrintJob}s
 * in the same transaction as the order that caused them, and fetched by the restaurant's print
 * bridge, which sends them to network printers and reports back. Order lines go to the printer
 * of their category (kitchen, bar...); bills and receipts go to the cash printer.
 *
 * <p>A job that was handed to the bridge but never confirmed becomes UNKNOWN instead of being
 * printed again automatically: printing a kitchen ticket twice makes a dish twice, so a person
 * decides whether to retry.
 */
package com.horeca.pos.printing;
