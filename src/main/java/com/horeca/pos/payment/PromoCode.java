package com.horeca.pos.payment;

import com.horeca.pos.ordering.Rate;
import jakarta.persistence.*;
import java.math.BigDecimal;
import java.time.Instant;
import java.time.LocalDate;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

/** A promotional code (PRO-01): percentage or fixed amount, validity dates, minimum, usage limit. */
@Entity
@Table(name = "promo_code")
@Getter
@Setter(AccessLevel.PACKAGE)
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class PromoCode {

    @Id
    private UUID id;
    private UUID restaurantId;
    /** Stored upper-case; customers may type it in any case. */
    private String code;

    @Enumerated(EnumType.STRING)
    private Rate.Kind kind;
    private BigDecimal value;
    private LocalDate startsOn;
    private LocalDate endsOn;
    private BigDecimal minAmount;
    private Integer maxUses;
    private int uses;
    private boolean active;
    private Instant createdAt;

    static PromoCode create(UUID restaurantId, String code, Rate rate) {
        PromoCode p = new PromoCode();
        p.id = UUID.randomUUID();
        p.restaurantId = restaurantId;
        p.code = code;
        p.kind = rate.kind();
        p.value = rate.value();
        p.active = true;
        p.createdAt = Instant.now();
        return p;
    }

    Rate rate() {
        return new Rate(kind, value);
    }

    /** Why the code cannot be used today on a bill of {@code gross}, or null when it can. */
    String refusal(LocalDate today, BigDecimal gross) {
        if (!active) return "This code is no longer valid";
        if (startsOn != null && today.isBefore(startsOn)) return "This code is not valid yet";
        if (endsOn != null && today.isAfter(endsOn)) return "This code has expired";
        if (maxUses != null && uses >= maxUses) return "This code has reached its usage limit";
        if (minAmount != null && gross.compareTo(minAmount) < 0) return "The bill is below this code's minimum";
        return null;
    }

    void use() {
        this.uses++;
    }
}
