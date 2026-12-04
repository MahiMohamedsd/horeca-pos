package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A sellable version of an item (size, recipe) with its own price and recipe (FR-CAT-03). */
@Entity
@Table(name = "item_variant")
@Getter
@Setter
@NoArgsConstructor
public class ItemVariant {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private UUID itemId;
    private String name;
    /** Current selling price; order lines copy it at the time of sale. */
    private BigDecimal price;
    private int sort;
    private boolean active = true;
}
