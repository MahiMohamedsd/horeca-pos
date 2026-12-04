package com.horeca.pos.licensing;

import jakarta.persistence.*;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** An optional feature of the catalogue (stock, QR payment, partners...). Seeded by migration. */
@Entity
@Table(name = "feature")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Feature {

    /** Stable code used by the access guard, for example {@code STOCK}. */
    @Id
    private String code;

    private String name;

    private String description;
}
