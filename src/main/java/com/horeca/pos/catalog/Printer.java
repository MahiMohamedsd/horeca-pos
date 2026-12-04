package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "printer")
public class Printer {
    public enum Station { KITCHEN, BAR, OTHER }

    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public String name;
    @Enumerated(EnumType.STRING) public Station station;
    /** Network address (ip:port) or device name, used by the local print bridge. */
    public String address;
    public boolean active = true;
}
