package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;

@Entity
@Table(name = "item_option")
public class ItemOption {
    public enum Kind { ADD, REMOVE }

    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID itemId;
    public String name;
    @Enumerated(EnumType.STRING) public Kind kind;
    public UUID ingredientId;
    /** Base-unit quantity added or removed. */
    public BigDecimal quantity;
    public BigDecimal priceDelta = BigDecimal.ZERO;
    public boolean active = true;
}
