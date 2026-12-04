package com.horeca.pos;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.payment.Denominations;
import java.math.BigDecimal;
import java.util.Map;
import org.junit.jupiter.api.Test;

/** Change-making (CAI-03): exact, fewest pieces, only what the drawer holds. */
class DenominationsTest {

    private static Map<BigDecimal, Integer> drawer(Map<String, Integer> raw) {
        return Denominations.parse(raw);
    }

    @Test
    void cdcExample() {
        // 4,500 due, 2,000 + 3 x 1,000 received: give back one 500 note.
        var available = Denominations.combine(drawer(Map.of("500", 2)), drawer(Map.of("2000", 1, "1000", 3)), 1);
        assertThat(Denominations.format(Denominations.exact(new BigDecimal("500"), available).orElseThrow()))
            .containsExactly(Map.entry("500", 1));
    }

    @Test
    void findsCombinationsGreedyMisses() {
        // Greedy takes the 500 and is stuck at 100; the exact answer is three 200s.
        var given = Denominations.exact(new BigDecimal("600"), drawer(Map.of("500", 1, "200", 3))).orElseThrow();
        assertThat(Denominations.format(given)).containsExactly(Map.entry("200", 3));
    }

    @Test
    void prefersFewestPieces() {
        var given = Denominations.exact(new BigDecimal("1000"), drawer(Map.of("1000", 1, "500", 2, "100", 10))).orElseThrow();
        assertThat(Denominations.format(given)).containsExactly(Map.entry("1000", 1));
    }

    @Test
    void reportsImpossibleChangeAndClosestBelow() {
        var available = drawer(Map.of("2000", 2, "200", 1));
        assertThat(Denominations.exact(new BigDecimal("500"), available)).isEmpty();
        assertThat(Denominations.total(Denominations.closestBelow(new BigDecimal("500"), available)))
            .isEqualByComparingTo("200");
    }

    @Test
    void refusesUnknownPiecesAndCents() {
        assertThatThrownBy(() -> Denominations.parse(Map.of("300", 1))).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> Denominations.parse(Map.of("500", -1))).isInstanceOf(ApiException.class);
        assertThatThrownBy(() -> Denominations.exact(new BigDecimal("10.50"), drawer(Map.of("10", 1))))
            .isInstanceOf(ApiException.class);
    }
}
