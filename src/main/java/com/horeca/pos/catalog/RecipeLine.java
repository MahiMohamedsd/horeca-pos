package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;

@Entity
@Table(name = "recipe_line")
public class RecipeLine {
    @Id public UUID id = UUID.randomUUID();
    public UUID recipeVersionId;
    public UUID ingredientId;
    /** In the ingredient's base unit. */
    public BigDecimal quantity;
    /** The customer may ask for it to be left out. */
    public boolean removable;
}
