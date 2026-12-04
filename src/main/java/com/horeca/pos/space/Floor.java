package com.horeca.pos.space;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "floor")
public class Floor {
    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public String name;
    public int sort;
    public boolean active = true;
}
