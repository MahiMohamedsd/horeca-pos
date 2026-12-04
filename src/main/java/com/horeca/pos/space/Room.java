package com.horeca.pos.space;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A room or area on a floor (main hall, terrace...). Holds tables. */
@Entity
@Table(name = "room")
@Getter
@Setter
@NoArgsConstructor
public class Room {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private UUID floorId;
    private String name;
    /** Display order, ascending. */
    private int sort;
    /** Inactive rooms are hidden from service and count no seats. */
    private boolean active = true;
}
