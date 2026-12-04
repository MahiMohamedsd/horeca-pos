package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;

@Entity
@Table(name = "item_variant")
public class ItemVariant {
    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID itemId;
    public String name;
    public BigDecimal price;
    public int sort;
    public boolean active = true;
}
