package com.horeca.pos.printing;

import jakarta.persistence.*;
import java.time.Instant;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** One ticket to print and where it stands. See the V4 migration for the meaning of each state. */
@Entity
@Table(name = "print_job")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PrintJob {

    public enum Kind { ORDER, CANCELLATION, BILL, RECEIPT }

    public enum Status { PENDING, CLAIMED, PRINTED, ERROR, UNKNOWN }

    @Id
    private UUID id;
    private UUID restaurantId;

    /** Null when no printer is configured for the station: the job is created in ERROR so it shows up. */
    private UUID printerId;

    @Enumerated(EnumType.STRING)
    private Kind kind;

    /** What the ticket is about: an order, a bill, a payment. */
    private String refType;
    private UUID refId;

    /** 0 for the original; reprints count up and are marked DUPLICATA. */
    private int copyNumber;

    @Enumerated(EnumType.STRING)
    private Status status;

    /** The ticket as plain text, one line per printed line. */
    private String content;

    private int attempts;
    private String error;
    private Instant createdAt;
    private UUID createdBy;
    private Instant claimedAt;
    private Instant finishedAt;

    static PrintJob create(UUID restaurantId, UUID printerId, Kind kind, String refType, UUID refId, int copyNumber,
                           String content, UUID createdBy) {
        PrintJob j = new PrintJob();
        j.id = UUID.randomUUID();
        j.restaurantId = restaurantId;
        j.printerId = printerId;
        j.kind = kind;
        j.refType = refType;
        j.refId = refId;
        j.copyNumber = copyNumber;
        j.content = content;
        j.createdBy = createdBy;
        j.createdAt = Instant.now();
        if (printerId == null) {
            j.status = Status.ERROR;
            j.error = "No printer configured for this ticket";
        } else {
            j.status = Status.PENDING;
        }
        return j;
    }

    /**
     * Puts a failed or uncertain job back in the queue, possibly to another printer.
     *
     * @param newContent replacement text (a reprint banner added), or null to keep it
     */
    void retry(UUID printerId, String newContent) {
        this.printerId = printerId;
        if (newContent != null) {
            this.content = newContent;
        }
        this.status = Status.PENDING;
        this.error = null;
        this.claimedAt = null;
        this.finishedAt = null;
    }

    /** Records the bridge's answer for a claimed job. */
    void finish(boolean printed, String error) {
        this.status = printed ? Status.PRINTED : Status.ERROR;
        this.error = printed ? null : error;
        this.finishedAt = Instant.now();
    }

    /** Whether a person may send it again. */
    boolean isRetryable() {
        return status == Status.ERROR || status == Status.UNKNOWN;
    }
}
