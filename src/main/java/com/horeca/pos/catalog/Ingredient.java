package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;

@Entity
@Table(name = "ingredient")
public class Ingredient {
    public enum Tracking { AUTOMATIC, MANUAL }

    @Id public UUID id = UUID.randomUUID();
    public UUID restaurantId;
    public String name;
    @Enumerated(EnumType.STRING) public Unit baseUnit;
    @Enumerated(EnumType.STRING) public Tracking tracking;
    /** Cost of one base unit. Null for sub-recipes, whose cost comes from their recipe. */
    public BigDecimal unitCost;
    public boolean subRecipe;
    public BigDecimal lowThreshold;
    public boolean active = true;
}
