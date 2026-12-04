package com.horeca.pos.catalog;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.Money;
import com.horeca.pos.identity.Actor;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.List;
import java.util.UUID;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Changes to the catalogue: printers, categories, ingredients, items, variants, recipes and
 * options. Every lookup is scoped by the caller's restaurant. Price and purchase-cost changes
 * are written to the audit journal (NFR-TRV-02, price history).
 */
@Service
public class CatalogService {

    /** Field values for creating or editing; null means "leave unchanged" on edits. */
    public record PrinterData(String name, Printer.Station station, String address, Boolean active) {}
    public record CategoryData(String name, Integer sort, UUID printerId, boolean clearPrinter, Boolean active) {}
    public record IngredientData(String name, Unit baseUnit, Ingredient.Tracking tracking, Cost cost,
                                 Boolean subRecipe, BigDecimal lowThreshold, Boolean active) {}
    public record ItemData(UUID categoryId, String name, String reference, String description, String instructions,
                           MenuItem.Kind kind, UUID directIngredientId, Boolean available, Boolean active) {}
    public record VariantData(String name, BigDecimal price, Boolean active) {}
    public record OptionData(String name, ItemOption.Kind kind, UUID ingredientId, BigDecimal quantity, Unit unit,
                             BigDecimal priceDelta) {}

    /** A purchase price as people say it: 1,200 DA per KG. */
    public record Cost(BigDecimal amount, Unit per) {}

    private final CatalogRepositories.Printers printers;
    private final CatalogRepositories.Categories categories;
    private final CatalogRepositories.Ingredients ingredients;
    private final CatalogRepositories.Items items;
    private final CatalogRepositories.Variants variants;
    private final CatalogRepositories.Options options;
    private final RecipeService recipes;
    private final AuditService audit;

    public CatalogService(CatalogRepositories.Printers printers, CatalogRepositories.Categories categories,
                          CatalogRepositories.Ingredients ingredients, CatalogRepositories.Items items,
                          CatalogRepositories.Variants variants, CatalogRepositories.Options options,
                          RecipeService recipes, AuditService audit) {
        this.printers = printers;
        this.categories = categories;
        this.ingredients = ingredients;
        this.items = items;
        this.variants = variants;
        this.options = options;
        this.recipes = recipes;
        this.audit = audit;
    }

    // ------------------------------------------------------------------ printers

    @Transactional
    public Printer createPrinter(Actor manager, PrinterData d) {
        Printer p = new Printer();
        p.setRestaurantId(manager.restaurantId());
        p.setName(d.name().trim());
        p.setStation(d.station());
        p.setAddress(d.address());
        return printers.save(p);
    }

    @Transactional
    public Printer updatePrinter(Actor manager, UUID id, PrinterData d) {
        Printer p = printers.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.name() != null) p.setName(d.name().trim());
        if (d.station() != null) p.setStation(d.station());
        if (d.address() != null) p.setAddress(d.address());
        if (d.active() != null) p.setActive(d.active());
        return p;
    }

    @Transactional(readOnly = true)
    public List<Printer> printers(Actor manager) {
        return printers.findByRestaurantIdOrderByNameAsc(manager.restaurantId());
    }

    // ------------------------------------------------------------------ categories

    @Transactional
    public Category createCategory(Actor manager, CategoryData d) {
        Category c = new Category();
        c.setRestaurantId(manager.restaurantId());
        c.setName(d.name().trim());
        c.setSort(d.sort() == null ? 0 : d.sort());
        c.setPrinterId(ownPrinter(manager, d.printerId()));
        return categories.save(c);
    }

    @Transactional
    public Category updateCategory(Actor manager, UUID id, CategoryData d) {
        Category c = categories.findByIdAndRestaurantId(id, manager.restaurantId()).orElseThrow(ApiException::notFound);
        if (d.name() != null) c.setName(d.name().trim());
        if (d.sort() != null) c.setSort(d.sort());
        if (d.printerId() != null) c.setPrinterId(ownPrinter(manager, d.printerId()));
        if (d.clearPrinter()) c.setPrinterId(null);
        if (d.active() != null) c.setActive(d.active());
        return c;
    }

    // ------------------------------------------------------------------ ingredients

    @Transactional
    public Ingredient createIngredient(Actor manager, IngredientData d) {
        if (!d.baseUnit().isBase()) {
            throw ApiException.invalid("Base unit must be G, ML or UNIT");
        }
        if (ingredients.existsByRestaurantIdAndNameIgnoreCase(manager.restaurantId(), d.name().trim())) {
            throw ApiException.conflict("Ingredient already exists: " + d.name());
        }
        boolean sub = Boolean.TRUE.equals(d.subRecipe());
        if (sub && d.cost() != null) {
            throw ApiException.invalid("A sub-recipe's cost comes from its recipe");
        }
        Ingredient i = new Ingredient();
        i.setRestaurantId(manager.restaurantId());
        i.setName(d.name().trim());
        i.setBaseUnit(d.baseUnit());
        i.setTracking(d.tracking());
        i.setSubRecipe(sub);
        i.setUnitCost(d.cost() == null ? null : unitCost(d.cost(), d.baseUnit()));
        i.setLowThreshold(d.lowThreshold());
        return ingredients.save(i);
    }

    @Transactional
    public Ingredient updateIngredient(Actor manager, UUID id, IngredientData d) {
        Ingredient i = ingredient(manager, id);
        if (d.name() != null) i.setName(d.name().trim());
        if (d.tracking() != null) i.setTracking(d.tracking());
        if (d.lowThreshold() != null) i.setLowThreshold(d.lowThreshold());
        if (d.active() != null) i.setActive(d.active());
        if (d.cost() != null) {
            if (i.isSubRecipe()) {
                throw ApiException.invalid("A sub-recipe's cost comes from its recipe");
            }
            BigDecimal before = i.getUnitCost();
            i.setUnitCost(unitCost(d.cost(), i.getBaseUnit()));
            audit.okWithDetails(manager.restaurantId(), "INGREDIENT_COST", "ingredient", i.getId(), null,
                before + " -> " + i.getUnitCost());
        }
        ingredients.flush();
        return i;
    }

    @Transactional(readOnly = true)
    public Ingredient ingredient(Actor staff, UUID id) {
        return ingredients.findByIdAndRestaurantId(id, staff.restaurantId()).orElseThrow(ApiException::notFound);
    }

    @Transactional(readOnly = true)
    public List<Ingredient> ingredients(Actor staff) {
        return ingredients.findByRestaurantIdOrderByNameAsc(staff.restaurantId());
    }

    /** New version of a sub-recipe with its yield (FR-CAT-06). */
    @Transactional
    public Ingredient saveSubRecipe(Actor manager, UUID ingredientId, BigDecimal yieldQty, Unit yieldUnit,
                                    List<RecipeService.LineInput> lines) {
        Ingredient i = ingredient(manager, ingredientId);
        recipes.saveForSubRecipe(manager.restaurantId(), i, yieldQty, yieldUnit == null ? i.getBaseUnit() : yieldUnit,
            lines, manager.userId());
        return i;
    }

    // ------------------------------------------------------------------ items and variants

    /**
     * Creates an item with its variants. A resold item (DIRECT) gets, for each variant, a
     * recipe of exactly one unit of its stock product (FR-CAT-05), so stock deduction works
     * the same way for every item.
     */
    @Transactional
    public MenuItem createItem(Actor manager, ItemData d, List<VariantData> newVariants) {
        categories.findByIdAndRestaurantId(d.categoryId(), manager.restaurantId()).orElseThrow(ApiException::notFound);
        Ingredient direct = null;
        if (d.kind() == MenuItem.Kind.DIRECT) {
            if (d.directIngredientId() == null) {
                throw ApiException.invalid("A resold item needs its stock product");
            }
            direct = ingredient(manager, d.directIngredientId());
            if (direct.getBaseUnit() != Unit.UNIT) {
                throw ApiException.invalid("A resold item's stock is counted in units");
            }
            if (newVariants.size() != 1) {
                throw ApiException.invalid("Resold items have a single variant");
            }
        }
        MenuItem it = new MenuItem();
        it.setRestaurantId(manager.restaurantId());
        it.setCategoryId(d.categoryId());
        it.setName(d.name().trim());
        it.setReference(d.reference());
        it.setDescription(d.description());
        it.setInstructions(d.instructions());
        it.setKind(d.kind());
        items.saveAndFlush(it);
        int sort = 0;
        for (VariantData vd : newVariants) {
            ItemVariant v = newVariant(manager, it, vd, sort++);
            if (direct != null) {
                recipes.saveForVariant(manager.restaurantId(), v.getId(),
                    List.of(new RecipeService.LineInput(direct.getId(), BigDecimal.ONE, Unit.UNIT, false)), manager.userId());
            }
        }
        return it;
    }

    @Transactional
    public MenuItem updateItem(Actor manager, UUID id, ItemData d) {
        MenuItem it = item(manager, id);
        if (d.categoryId() != null) {
            categories.findByIdAndRestaurantId(d.categoryId(), manager.restaurantId()).orElseThrow(ApiException::notFound);
            it.setCategoryId(d.categoryId());
        }
        if (d.name() != null) it.setName(d.name().trim());
        if (d.reference() != null) it.setReference(d.reference());
        if (d.description() != null) it.setDescription(d.description());
        if (d.instructions() != null) it.setInstructions(d.instructions());
        if (d.available() != null) it.setAvailable(d.available());
        if (d.active() != null) it.setActive(d.active());
        return it;
    }

    @Transactional
    public MenuItem addVariant(Actor manager, UUID itemId, VariantData d) {
        MenuItem it = item(manager, itemId);
        if (it.getKind() == MenuItem.Kind.DIRECT) {
            throw ApiException.invalid("Resold items have a single variant");
        }
        newVariant(manager, it, d, variants.findByItemIdOrderBySortAscNameAsc(it.getId()).size());
        return it;
    }

    /** Renames, reprices or (de)activates a variant. A price change is journaled. */
    @Transactional
    public MenuItem updateVariant(Actor manager, UUID variantId, VariantData d) {
        ItemVariant v = variant(manager, variantId);
        if (d.name() != null) v.setName(d.name().trim());
        if (d.active() != null) v.setActive(d.active());
        if (d.price() != null && d.price().compareTo(v.getPrice()) != 0) {
            BigDecimal price = Money.of(d.price());
            audit.okWithDetails(manager.restaurantId(), "PRICE_CHANGE", "variant", v.getId(), null, v.getPrice() + " -> " + price);
            v.setPrice(price);
        }
        variants.flush();
        return item(manager, v.getItemId());
    }

    /** New recipe version for a dish variant. Lines already sold keep their version. */
    @Transactional
    public MenuItem saveVariantRecipe(Actor manager, UUID variantId, List<RecipeService.LineInput> lines) {
        ItemVariant v = variant(manager, variantId);
        MenuItem it = item(manager, v.getItemId());
        if (it.getKind() == MenuItem.Kind.DIRECT) {
            throw ApiException.invalid("Resold items have no recipe");
        }
        recipes.saveForVariant(manager.restaurantId(), v.getId(), lines, manager.userId());
        return it;
    }

    /** Adds an extra or a removal to an item. A removal must name the ingredient left out. */
    @Transactional
    public MenuItem addOption(Actor manager, UUID itemId, OptionData d) {
        MenuItem it = item(manager, itemId);
        ItemOption o = new ItemOption();
        o.setRestaurantId(manager.restaurantId());
        o.setItemId(it.getId());
        o.setName(d.name().trim());
        o.setKind(d.kind());
        o.setPriceDelta(Money.of(d.priceDelta() == null ? BigDecimal.ZERO : d.priceDelta()));
        if (d.ingredientId() != null) {
            Ingredient ing = ingredient(manager, d.ingredientId());
            o.setIngredientId(ing.getId());
            if (d.kind() == ItemOption.Kind.ADD) {
                if (d.quantity() == null || d.quantity().signum() <= 0) {
                    throw ApiException.invalid("An extra needs a positive quantity");
                }
                o.setQuantity((d.unit() == null ? ing.getBaseUnit() : d.unit()).toBase(d.quantity(), ing.getBaseUnit()));
            }
        } else if (d.kind() == ItemOption.Kind.REMOVE) {
            throw ApiException.invalid("A removal names the ingredient left out");
        }
        options.saveAndFlush(o);
        return it;
    }

    @Transactional(readOnly = true)
    public MenuItem item(Actor staff, UUID id) {
        return items.findByIdAndRestaurantId(id, staff.restaurantId()).orElseThrow(ApiException::notFound);
    }

    @Transactional(readOnly = true)
    public ItemVariant variant(Actor staff, UUID id) {
        return variants.findByIdAndRestaurantId(id, staff.restaurantId()).orElseThrow(ApiException::notFound);
    }

    // ------------------------------------------------------------------ helpers

    private ItemVariant newVariant(Actor manager, MenuItem it, VariantData d, int sort) {
        ItemVariant v = new ItemVariant();
        v.setRestaurantId(manager.restaurantId());
        v.setItemId(it.getId());
        v.setName(d.name().trim());
        v.setPrice(Money.of(d.price()));
        v.setSort(sort);
        return variants.saveAndFlush(v);
    }

    private UUID ownPrinter(Actor manager, UUID printerId) {
        if (printerId == null) {
            return null;
        }
        return printers.findByIdAndRestaurantId(printerId, manager.restaurantId()).orElseThrow(ApiException::notFound).getId();
    }

    /** 1,200 per KG becomes 1.2 per G. Incompatible units are refused by {@link Unit#toBase}. */
    private static BigDecimal unitCost(Cost c, Unit base) {
        BigDecimal referenceUnitsPerPriceUnit = c.per().toBase(BigDecimal.ONE, base);
        return c.amount().divide(referenceUnitsPerPriceUnit, 6, RoundingMode.HALF_UP);
    }
}
