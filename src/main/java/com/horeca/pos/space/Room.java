package com.horeca.pos.space;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "room")
public class Room {
    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID floorId;
    public String name;
    public int sort;
    public boolean active = true;
}
