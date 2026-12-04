package com.horeca.pos.purchasing;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.catalog.CatalogRepositories;
import com.horeca.pos.catalog.Ingredient;
import com.horeca.pos.catalog.Unit;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Counters;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.stock.MovementKind;
import com.horeca.pos.stock.StockService;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.LocalDate;
import java.util.*;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Suppliers (ACH-01) and paid purchases that feed the stock and the costs (ACH-02, ACH-03). */
@Service
public class PurchaseService {

    public record SupplierData(String name, String phone, String email, String address, String note, Boolean active) {}

    /** One line as typed: 5 KG for 6,000 DA in total. */
    public record LineData(UUID ingredientId, BigDecimal quantity, Unit unit, BigDecimal total) {}

    public record PurchaseData(UUID supplierId, LocalDate purchasedOn, String reference, String note, List<LineData> lines) {}

    /** A past purchase price of an ingredient, newest first. */
    public record PricePoint(LocalDate purchasedOn, String supplier, BigDecimal quantity, BigDecimal unitCost) {}

    private final PurchasingRepositories.Suppliers suppliers;
    private final PurchasingRepositories.Purchases purchases;
    private final PurchasingRepositories.Lines lines;
    private final CatalogRepositories.Ingredients ingredients;
    private final StockService stock;
    private final Counters counters;
    private final AuditService audit;

    public PurchaseService(PurchasingRepositories.Suppliers suppliers, PurchasingRepositories.Purchases purchases,
                           PurchasingRepositories.Lines lines, CatalogRepositories.Ingredients ingredients,
                           StockService stock, Counters counters, AuditService audit) {
        this.suppliers = suppliers;
        this.purchases = purchases;
        this.lines = lines;
        this.ingredients = ingredients;
        this.stock = stock;
        this.counters = counters;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ suppliers

    @Transactional
    public Supplier createSupplier(Actor manager, SupplierData d) {
        if (d.name() == null || d.name().isBlank()) {
            throw ApiException.invalid("Name is required");
        }
        Supplier s = Supplier.create(manager.restaurantId(), d.name().strip());
        apply(s, d);
        try {
            return suppliers.saveAndFlush(s);
        } catch (DataIntegrityViolationException duplicate) {
            throw ApiException.conflict("A supplier with this name already exists");
        }
    }

    @Transactional
    public Supplier updateSupplier(Actor manager, UUID id, SupplierData d) {
        Supplier s = suppliers.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.name() != null && !d.name().isBlank()) s.setName(d.name().strip());
        apply(s, d);
        return s;
    }

    @Transactional(readOnly = true)
    public List<Supplier> suppliers(Actor manager) {
        return suppliers.findByRestaurantIdOrderByNameAsc(manager.restaurantId());
    }

    private static void apply(Supplier s, SupplierData d) {
        if (d.phone() != null) s.setPhone(blankToNull(d.phone()));
        if (d.email() != null) s.setEmail(blankToNull(d.email()));
        if (d.address() != null) s.setAddress(blankToNull(d.address()));
        if (d.note() != null) s.setNote(blankToNull(d.note()));
        if (d.active() != null) s.setActive(d.active());
    }

    // ------------------------------------------------------------------ purchases

    /**
     * Records a paid and received purchase. In one transaction: the purchase and its lines,
     * a RECEIPT movement per line, and each ingredient's new weighted-average cost:
     * <pre>  new cost = (stock x old cost + bought x purchase cost) / (stock + bought)</pre>
     * When the old cost is unknown or the stock is empty, the purchase cost is taken as is.
     */
    @Transactional
    public Purchase record(Actor manager, PurchaseData d) {
        Supplier supplier = suppliers.findByIdAndRestaurantId(d.supplierId(), manager.restaurantId())
            .filter(Supplier::isActive).orElseThrow(() -> ApiException.invalid("Unknown supplier"));
        if (d.lines() == null || d.lines().isEmpty()) {
            throw ApiException.invalid("A purchase needs at least one line");
        }
        LocalDate on = d.purchasedOn() == null ? LocalDate.now() : d.purchasedOn();
        if (on.isAfter(LocalDate.now().plusDays(1))) {
            throw ApiException.invalid("The purchase date is in the future");
        }
        BigDecimal total = d.lines().stream().map(l -> l.total() == null ? BigDecimal.ZERO : l.total())
            .reduce(BigDecimal.ZERO, BigDecimal::add);
        Purchase p = purchases.save(Purchase.create(manager.restaurantId(), counters.next(manager.restaurantId(), "purchase"),
            supplier.getId(), on, blankToNull(d.reference()), Money.of(total), blankToNull(d.note()), manager.userId()));

        Set<UUID> seen = new HashSet<>();
        for (LineData l : d.lines()) {
            Ingredient ing = ingredients.findByIdAndRestaurantId(l.ingredientId(), manager.restaurantId())
                .orElseThrow(() -> ApiException.invalid("Unknown ingredient"));
            if (ing.isSubRecipe()) {
                throw ApiException.invalid(ing.getName() + " is made in house: record a production, not a purchase");
            }
            if (!seen.add(ing.getId())) {
                throw ApiException.invalid(ing.getName() + " appears twice");
            }
            if (l.quantity() == null || l.quantity().signum() <= 0 || l.total() == null || l.total().signum() < 0) {
                throw ApiException.invalid("Quantity must be positive and price not negative");
            }
            Unit unit = l.unit() == null ? ing.getBaseUnit() : l.unit();
            BigDecimal qty = unit.toBase(l.quantity(), ing.getBaseUnit());
            BigDecimal unitCost = l.total().divide(qty, 6, RoundingMode.HALF_UP);

            BigDecimal before = stock.level(ing.getId()).max(BigDecimal.ZERO);
            ing.setUnitCost(weightedAverage(before, ing.getUnitCost(), qty, unitCost));
            lines.save(new PurchaseLine(p.getId(), ing.getId(), qty, l.quantity(), unit, unitCost, Money.of(l.total())));
            stock.move(manager.restaurantId(), ing.getId(), qty, MovementKind.RECEIPT,
                new StockService.Ref("purchase", p.getId().toString()), supplier.getName(), manager.userId());
        }
        audit.okWithDetails(manager.restaurantId(), "PURCHASE", "purchase", p.getId(), null,
            "supplier=" + supplier.getName() + " total=" + p.getTotal().toPlainString());
        return p;
    }

    /** Weighted average cost (DEC-09 default). */
    static BigDecimal weightedAverage(BigDecimal stockQty, BigDecimal stockCost, BigDecimal boughtQty, BigDecimal boughtCost) {
        if (stockCost == null || stockQty.signum() <= 0) {
            return boughtCost;
        }
        BigDecimal value = stockQty.multiply(stockCost).add(boughtQty.multiply(boughtCost));
        return value.divide(stockQty.add(boughtQty), 6, RoundingMode.HALF_UP);
    }

    @Transactional(readOnly = true)
    public List<Purchase> purchases(Actor manager, LocalDate from, LocalDate to) {
        return purchases.findByRestaurantIdAndPurchasedOnBetweenOrderByPurchasedOnDescNumberDesc(manager.restaurantId(),
            from == null ? LocalDate.of(2000, 1, 1) : from, to == null ? LocalDate.of(2999, 12, 31) : to);
    }

    @Transactional(readOnly = true)
    public Purchase purchase(Actor manager, UUID id) {
        return purchases.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
    }

    @Transactional(readOnly = true)
    public List<PurchaseLine> linesOf(Actor manager, UUID purchaseId) {
        purchases.findByIdAndRestaurantId(purchaseId, manager.restaurantId()).orElseThrow(ApiException::notFound);
        return lines.findByPurchaseId(purchaseId);
    }

    /** Purchase prices of one ingredient over time (ACH-03). */
    @Transactional(readOnly = true)
    public List<PricePoint> priceHistory(Actor manager, UUID ingredientId) {
        ingredients.findByIdAndRestaurantId(ingredientId, manager.restaurantId()).orElseThrow(ApiException::notFound);
        Map<UUID, Purchase> byId = new HashMap<>();
        Map<UUID, String> supplierNames = new HashMap<>();
        List<PricePoint> out = new ArrayList<>();
        for (PurchaseLine l : lines.findByIngredientIdOrderByIdDesc(ingredientId)) {
            Purchase p = byId.computeIfAbsent(l.getPurchaseId(), id -> purchases.findById(id).orElseThrow());
            String supplier = supplierNames.computeIfAbsent(p.getSupplierId(),
                id -> suppliers.findById(id).map(Supplier::getName).orElse(""));
            out.add(new PricePoint(p.getPurchasedOn(), supplier, l.getQuantity(), l.getUnitCost()));
        }
        out.sort(Comparator.comparing(PricePoint::purchasedOn).reversed());
        return out;
    }

    private static String blankToNull(String s) {
        return s == null || s.isBlank() ? null : s.strip();
    }
}
