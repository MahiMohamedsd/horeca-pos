package com.horeca.pos.purchasing;

import jakarta.persistence.*;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A supplier and its contact details (ACH-01). */
@Entity
@Table(name = "supplier")
@Getter
@Setter(AccessLevel.PACKAGE)
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class Supplier {

    @Id
    private UUID id;
    private UUID restaurantId;
    private String name;
    private String phone;
    private String email;
    private String address;
    private String note;
    private boolean active;

    static Supplier create(UUID restaurantId, String name) {
        Supplier s = new Supplier();
        s.id = UUID.randomUUID();
        s.restaurantId = restaurantId;
        s.name = name;
        s.active = true;
        return s;
    }
}
