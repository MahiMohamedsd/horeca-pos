package com.horeca.pos.payment;

import com.horeca.pos.common.ApiException;
import java.math.BigDecimal;
import java.util.*;

/**
 * Banknotes and coins accepted by the till, and the change-making algorithm (CAI-02, CAI-03).
 *
 * <p>Counts travel as maps from face value to quantity, for example {@code {"2000": 1, "500": 3}}.
 * V1 uses Algerian dinar values; the list will come from settings when other currencies or
 * hardware are supported (CDC point of vigilance, section 11).
 */
public final class Denominations {

    /** Algerian dinar notes and coins, largest first. */
    public static final List<BigDecimal> DZD = List.of(2000, 1000, 500, 200, 100, 50, 20, 10, 5, 2, 1).stream()
        .map(BigDecimal::valueOf).map(v -> v.setScale(2)).toList();

    /** Larger change amounts are refused: they are almost certainly typing mistakes. */
    static final int MAX_CHANGE = 100_000;

    private Denominations() {}

    /** Validates a count coming from the API: known values, no negative quantities. */
    public static SortedMap<BigDecimal, Integer> parse(Map<String, Integer> raw) {
        SortedMap<BigDecimal, Integer> result = new TreeMap<>(Comparator.reverseOrder());
        if (raw == null) {
            return result;
        }
        raw.forEach((face, qty) -> {
            BigDecimal value;
            try {
                value = new BigDecimal(face.trim()).setScale(2);
            } catch (ArithmeticException | NumberFormatException e) {
                throw ApiException.invalid("Unknown note or coin: " + face);
            }
            if (!DZD.contains(value)) {
                throw ApiException.invalid("Unknown note or coin: " + face);
            }
            if (qty == null || qty < 0) {
                throw ApiException.invalid("Quantities cannot be negative");
            }
            if (qty > 0) {
                result.merge(value, qty, Integer::sum);
            }
        });
        return result;
    }

    /** Converts a count back to its API form ({@code "2000" -> 1}). */
    public static Map<String, Integer> format(Map<BigDecimal, Integer> counts) {
        Map<String, Integer> out = new LinkedHashMap<>();
        counts.entrySet().stream()
            .filter(e -> e.getValue() > 0)
            .sorted(Map.Entry.<BigDecimal, Integer>comparingByKey().reversed())
            .forEach(e -> out.put(e.getKey().stripTrailingZeros().toPlainString(), e.getValue()));
        return out;
    }

    public static BigDecimal total(Map<BigDecimal, Integer> counts) {
        return counts.entrySet().stream()
            .map(e -> e.getKey().multiply(BigDecimal.valueOf(e.getValue())))
            .reduce(BigDecimal.ZERO, BigDecimal::add).setScale(2);
    }

    /** {@code a + b} or {@code a - b} quantity by quantity. */
    public static Map<BigDecimal, Integer> combine(Map<BigDecimal, Integer> a, Map<BigDecimal, Integer> b, int sign) {
        Map<BigDecimal, Integer> out = new TreeMap<>(Comparator.reverseOrder());
        out.putAll(a);
        b.forEach((v, q) -> out.merge(v, sign * q, Integer::sum));
        return out;
    }

    /**
     * The exact combination of available pieces that pays {@code amount} with the fewest
     * pieces, or empty when the drawer cannot make it.
     */
    public static Optional<Map<BigDecimal, Integer>> exact(BigDecimal amount, Map<BigDecimal, Integer> available) {
        int target = wholeDinars(amount);
        Solver s = new Solver(target, available);
        return s.reachable(target) ? Optional.of(s.pieces(target)) : Optional.empty();
    }

    /**
     * The largest amount not above {@code amount} that the drawer can pay exactly, with its
     * pieces. Used only after a manager authorised giving less change than due (CAI-04).
     */
    public static Map<BigDecimal, Integer> closestBelow(BigDecimal amount, Map<BigDecimal, Integer> available) {
        int target = wholeDinars(amount);
        Solver s = new Solver(target, available);
        for (int a = target; a > 0; a--) {
            if (s.reachable(a)) {
                return s.pieces(a);
            }
        }
        return Map.of();
    }

    private static int wholeDinars(BigDecimal amount) {
        if (amount.signum() < 0 || amount.stripTrailingZeros().scale() > 0) {
            throw ApiException.invalid("Cash amounts are whole dinars");
        }
        if (amount.compareTo(BigDecimal.valueOf(MAX_CHANGE)) > 0) {
            throw ApiException.invalid("Amount too large for the till");
        }
        return amount.intValueExact();
    }

    /**
     * Bounded change-making as a 0/1 knapsack: each stock of {@code n} identical pieces is split
     * into packs of 1, 2, 4... pieces (so any count up to n can be chosen), then dp[a] holds the
     * fewest pieces summing exactly to {@code a}. Cost is packs x target, a few million steps at
     * most for realistic amounts.
     */
    private static final class Solver {
        private static final int NONE = Integer.MAX_VALUE;
        private final List<int[]> packs = new ArrayList<>(); // {face in DA, pieces in pack}
        private final int[] dp;
        private final boolean[][] taken;

        Solver(int target, Map<BigDecimal, Integer> available) {
            available.forEach((face, qty) -> {
                int value = face.intValueExact();
                int left = Math.min(qty, value == 0 ? 0 : target / value);
                for (int size = 1; left > 0; size *= 2) {
                    int pack = Math.min(size, left);
                    packs.add(new int[] {value, pack});
                    left -= pack;
                }
            });
            dp = new int[target + 1];
            Arrays.fill(dp, NONE);
            dp[0] = 0;
            taken = new boolean[packs.size()][target + 1];
            for (int i = 0; i < packs.size(); i++) {
                int weight = packs.get(i)[0] * packs.get(i)[1];
                int pieces = packs.get(i)[1];
                for (int a = target; a >= weight; a--) {
                    if (dp[a - weight] != NONE && dp[a - weight] + pieces < dp[a]) {
                        dp[a] = dp[a - weight] + pieces;
                        taken[i][a] = true;
                    }
                }
            }
        }

        boolean reachable(int amount) {
            return dp[amount] != NONE;
        }

        Map<BigDecimal, Integer> pieces(int amount) {
            Map<BigDecimal, Integer> out = new TreeMap<>(Comparator.reverseOrder());
            int a = amount;
            for (int i = packs.size() - 1; i >= 0 && a > 0; i--) {
                if (taken[i][a]) {
                    out.merge(BigDecimal.valueOf(packs.get(i)[0]).setScale(2), packs.get(i)[1], Integer::sum);
                    a -= packs.get(i)[0] * packs.get(i)[1];
                }
            }
            return out;
        }
    }
}
