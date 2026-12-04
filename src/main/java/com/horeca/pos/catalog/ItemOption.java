package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A structured change the customer can ask for (FR-CAT-03): an extra that adds an ingredient
 * and may cost more, or a removal that leaves one out. Options change the line's effective
 * recipe, hence its stock deduction.
 */
@Entity
@Table(name = "item_option")
@Getter
@Setter
@NoArgsConstructor
public class ItemOption {

    public enum Kind { ADD, REMOVE }

    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private UUID itemId;
    private String name;

    @Enumerated(EnumType.STRING)
    private Kind kind;

    /** Ingredient added or removed; null for an extra with no stock effect. */
    private UUID ingredientId;

    /** ADD only: quantity added, in the ingredient's reference unit. */
    private BigDecimal quantity;

    /** Price added to the line for each unit sold (0 for removals). */
    private BigDecimal priceDelta = BigDecimal.ZERO;

    private boolean active = true;
}
