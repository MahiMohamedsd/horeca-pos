package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "menu_item")
public class MenuItem {
    public enum Kind { RECIPE, DIRECT }

    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID categoryId;
    public String name;
    public String reference;
    public String description;
    public String instructions;
    @Enumerated(EnumType.STRING) public Kind kind;
    public boolean available = true;
    public boolean active = true;
}
