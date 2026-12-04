package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/**
 * A menu item. Prices live on its variants ({@link ItemVariant}); every item has at least one.
 * Deactivating an item hides it from service but keeps it in sales history (FR-CAT-01).
 */
@Entity
@Table(name = "menu_item")
@Getter
@Setter
@NoArgsConstructor
public class MenuItem {

    public enum Kind {
        /** Made from a recipe. */
        RECIPE,
        /** Resold as is (water, soda): each sale deducts one stock unit (FR-CAT-05). */
        DIRECT
    }

    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private UUID categoryId;
    private String name;
    /** Internal reference or SKU. */
    private String reference;
    /** Technical sheet: description shown to staff (FR-CAT-02). */
    private String description;
    /** Technical sheet: preparation instructions (FR-CAT-02). */
    private String instructions;

    @Enumerated(EnumType.STRING)
    private Kind kind;

    /** Temporarily unavailable (sold out for the day) while still active on the menu. */
    private boolean available = true;

    private boolean active = true;
}
