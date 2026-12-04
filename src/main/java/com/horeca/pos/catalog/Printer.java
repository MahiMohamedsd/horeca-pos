package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A thermal printer reached through the restaurant's local print bridge (FR-IMP-01). */
@Entity
@Table(name = "printer")
@Getter
@Setter
@NoArgsConstructor
public class Printer {

    /** What the printer is for. CASH prints receipts; the others print preparation tickets. */
    public enum Station { KITCHEN, BAR, CASH, OTHER }

    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private String name;

    @Enumerated(EnumType.STRING)
    private Station station;

    /** Network address ({@code ip:port}) or device name, used by the print bridge only. */
    private String address;

    private boolean active = true;
}
