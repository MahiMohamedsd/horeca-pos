package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;

@Entity
@Table(name = "category")
public class Category {
    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public String name;
    public int sort;
    /** Where this category's tickets print (FR-CAT-04). */
    public UUID printerId;
    public boolean active = true;
}
