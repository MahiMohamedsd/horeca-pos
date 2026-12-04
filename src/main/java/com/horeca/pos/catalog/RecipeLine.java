package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** One ingredient of a recipe version. */
@Entity
@Table(name = "recipe_line")
@Getter
@Setter
@NoArgsConstructor
public class RecipeLine {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID recipeVersionId;
    private UUID ingredientId;
    /** Quantity in the ingredient's reference unit. */
    private BigDecimal quantity;
    /** The customer may ask for it to be left out. */
    private boolean removable;
}
