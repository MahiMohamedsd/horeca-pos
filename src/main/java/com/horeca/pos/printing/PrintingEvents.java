package com.horeca.pos.printing;

import java.util.UUID;

/** Events of the printing module, published for live alerts on the staff screens (FR-IMP-06). */
public final class PrintingEvents {

    private PrintingEvents() {}

    /** A job failed or its outcome is unknown: someone should look at the printer. */
    public record JobNeedsAttention(UUID restaurantId, UUID jobId, PrintJob.Status status) {}
}
