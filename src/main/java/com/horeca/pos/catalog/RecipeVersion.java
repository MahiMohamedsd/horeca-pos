package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.util.UUID;

/** Immutable once written. Belongs to a variant (dish) or to a sub-recipe ingredient. */
@Entity
@Table(name = "recipe_version")
public class RecipeVersion {
    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public UUID variantId;
    public UUID ingredientId;
    public int version;
    public BigDecimal yieldQty;
    public Instant createdAt = Instant.now();
    public UUID createdBy;
}
