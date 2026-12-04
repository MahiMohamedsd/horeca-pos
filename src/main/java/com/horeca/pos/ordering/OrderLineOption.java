package com.horeca.pos.ordering;

import jakarta.persistence.*;
import java.math.BigDecimal;
import java.util.UUID;
import lombok.AccessLevel;
import lombok.Getter;
import lombok.NoArgsConstructor;

/** An option chosen on a line, copied with its name and supplement at the time of sale. */
@Entity
@Table(name = "order_line_option")
@Getter
@NoArgsConstructor(access = AccessLevel.PROTECTED)
public class OrderLineOption {

    @Id
    private UUID id;
    private UUID lineId;
    private UUID optionId;
    private String name;
    /** ADD or REMOVE, as in {@link com.horeca.pos.catalog.ItemOption.Kind}. */
    private String kind;
    private BigDecimal priceDelta;

    public OrderLineOption(UUID lineId, UUID optionId, String name, String kind, BigDecimal priceDelta) {
        this.id = UUID.randomUUID();
        this.lineId = lineId;
        this.optionId = optionId;
        this.name = name;
        this.kind = kind;
        this.priceDelta = priceDelta;
    }
}
