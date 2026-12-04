package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * One version of a recipe. Belongs either to a variant (a dish) or to a sub-recipe ingredient,
 * never both. Never modified after creation: a change creates the next version.
 */
@Entity
@Table(name = "recipe_version")
@Getter
@Setter
@NoArgsConstructor
public class RecipeVersion {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    /** Set for a dish recipe. */
    private UUID variantId;
    /** Set for a sub-recipe. */
    private UUID ingredientId;
    /** 1, 2, 3... per owner. */
    private int version;
    /** Sub-recipes only: quantity one production yields, in the sub-recipe's reference unit. */
    private BigDecimal yieldQty;
    private Instant createdAt = Instant.now();
    private UUID createdBy;
}
