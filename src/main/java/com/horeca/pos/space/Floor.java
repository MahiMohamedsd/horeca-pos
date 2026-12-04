package com.horeca.pos.space;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A floor of the restaurant (ground floor, first floor...). Holds rooms. */
@Entity
@Table(name = "floor")
@Getter
@Setter
@NoArgsConstructor
public class Floor {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private String name;
    /** Display order, ascending. */
    private int sort;
    /** Inactive floors are hidden from service and count no seats. */
    private boolean active = true;
}
