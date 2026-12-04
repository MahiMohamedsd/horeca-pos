package com.horeca.pos.catalog;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A menu category. Its printer decides where its items' tickets print (FR-CAT-04). */
@Entity
@Table(name = "category")
@Getter
@Setter
@NoArgsConstructor
public class Category {
    @Id
    private UUID id = UUID.randomUUID();
    private UUID restaurantId;
    private String name;
    /** Display order, ascending. */
    private int sort;
    /** Preparation printer (kitchen, bar...); null means no preparation ticket. */
    private UUID printerId;
    private boolean active = true;
}
