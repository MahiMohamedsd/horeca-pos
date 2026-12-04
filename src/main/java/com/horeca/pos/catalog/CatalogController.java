package com.horeca.pos.catalog;

import com.horeca.pos.audit.AuditService;
import com.horeca.pos.common.ApiException;
import com.horeca.pos.common.ErrorCode;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.math.RoundingMode;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.http.HttpStatus;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** Printers, categories, ingredients, menu items, variants, recipes and options (B3). */
@RestController
@RequestMapping("/api")
public class CatalogController {

    // ---- requests
    public record NewPrinter(@NotBlank @Size(max = 80) String name, @NotNull Printer.Station station,
                             @Size(max = 200) String address) {}
    public record PrinterChange(@Size(min = 1, max = 80) String name, Printer.Station station,
                                @Size(max = 200) String address, Boolean active) {}
    public record NewCategory(@NotBlank @Size(max = 80) String name, Integer sort, UUID printerId) {}
    public record CategoryChange(@Size(min = 1, max = 80) String name, Integer sort, UUID printerId,
                                 Boolean clearPrinter, Boolean active) {}
    /** Purchase price as people say it: 1,200 DA per KG. */
    public record Cost(@NotNull @DecimalMin("0") BigDecimal amount, @NotNull Unit per) {}
    public record NewIngredient(@NotBlank @Size(max = 120) String name, @NotNull Unit baseUnit,
                                @NotNull Ingredient.Tracking tracking, @Valid Cost cost, Boolean subRecipe,
                                @DecimalMin("0") BigDecimal lowThreshold) {}
    public record IngredientChange(@Size(min = 1, max = 120) String name, Ingredient.Tracking tracking,
                                   @Valid Cost cost, @DecimalMin("0") BigDecimal lowThreshold, Boolean active) {}
    public record NewVariant(@NotBlank @Size(max = 80) String name, @NotNull @DecimalMin("0") BigDecimal price) {}
    public record NewItem(@NotNull UUID categoryId, @NotBlank @Size(max = 120) String name,
                          @Size(max = 40) String reference, @Size(max = 2000) String description,
                          @Size(max = 4000) String instructions, @NotNull MenuItem.Kind kind,
                          UUID directIngredientId, @NotEmpty List<@Valid NewVariant> variants) {}
    public record ItemChange(UUID categoryId, @Size(min = 1, max = 120) String name, @Size(max = 40) String reference,
                             @Size(max = 2000) String description, @Size(max = 4000) String instructions,
                             Boolean available, Boolean active) {}
    public record VariantChange(@Size(min = 1, max = 80) String name, @DecimalMin("0") BigDecimal price,
                                Boolean active) {}
    public record Line(@NotNull UUID ingredientId, @NotNull BigDecimal quantity, Unit unit, Boolean removable) {}
    public record RecipeInput(@NotEmpty List<@Valid Line> lines) {}
    public record SubRecipeInput(@NotNull BigDecimal yieldQuantity, Unit yieldUnit, @NotEmpty List<@Valid Line> lines) {}
    public record NewOption(@NotBlank @Size(max = 80) String name, @NotNull ItemOption.Kind kind,
                            UUID ingredientId, BigDecimal quantity, Unit unit, @DecimalMin("0") BigDecimal priceDelta) {}

    // ---- views
    public record PrinterView(UUID id, String name, Printer.Station station, String address, boolean active) {}
    public record IngredientView(UUID id, String name, Unit baseUnit, Ingredient.Tracking tracking, boolean subRecipe,
                                 BigDecimal unitCost, BigDecimal lowThreshold, boolean active, Integer recipeVersion,
                                 BigDecimal yieldQuantity, List<LineView> recipe) {}
    public record LineView(UUID ingredientId, String ingredient, BigDecimal quantity, Unit unit, boolean removable) {}
    public record VariantView(UUID id, String name, BigDecimal price, boolean active, Integer recipeVersion,
                              UUID recipeVersionId, List<LineView> recipe, BigDecimal cost, BigDecimal margin) {}
    public record OptionView(UUID id, String name, ItemOption.Kind kind, UUID ingredientId, BigDecimal quantity,
                             BigDecimal priceDelta, boolean active) {}
    public record ItemView(UUID id, String name, String reference, String description, String instructions,
                           MenuItem.Kind kind, boolean available, boolean active,
                           List<VariantView> variants, List<OptionView> options) {}
    public record CategoryView(UUID id, String name, int sort, UUID printerId, boolean active, List<ItemView> items) {}

    private final AccessGuard guard;
    private final CatalogRepositories.Printers printers;
    private final CatalogRepositories.Categories categories;
    private final CatalogRepositories.Ingredients ingredients;
    private final CatalogRepositories.Items items;
    private final CatalogRepositories.Variants variants;
    private final CatalogRepositories.Recipes recipes;
    private final CatalogRepositories.RecipeLines recipeLines;
    private final CatalogRepositories.Options options;
    private final RecipeService recipeService;
    private final AuditService audit;

    public CatalogController(AccessGuard guard, CatalogRepositories.Printers printers,
                             CatalogRepositories.Categories categories, CatalogRepositories.Ingredients ingredients,
                             CatalogRepositories.Items items, CatalogRepositories.Variants variants,
                             CatalogRepositories.Recipes recipes, CatalogRepositories.RecipeLines recipeLines,
                             CatalogRepositories.Options options, RecipeService recipeService, AuditService audit) {
        this.guard = guard;
        this.printers = printers;
        this.categories = categories;
        this.ingredients = ingredients;
        this.items = items;
        this.variants = variants;
        this.recipes = recipes;
        this.recipeLines = recipeLines;
        this.options = options;
        this.recipeService = recipeService;
        this.audit = audit;
    }

    // ---------------------------------------------------------------- printers

    @PostMapping("/printers")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public PrinterView newPrinter(@Valid @RequestBody NewPrinter req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Printer p = new Printer();
        p.restaurantId = me.restaurantId();
        p.name = req.name().trim();
        p.station = req.station();
        p.address = req.address();
        return view(printers.save(p));
    }

    @PatchMapping("/printers/{id}")
    @Transactional
    public PrinterView changePrinter(@PathVariable UUID id, @Valid @RequestBody PrinterChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Printer p = printers.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) p.name = req.name().trim();
        if (req.station() != null) p.station = req.station();
        if (req.address() != null) p.address = req.address();
        if (req.active() != null) p.active = req.active();
        return view(p);
    }

    @GetMapping("/printers")
    @Transactional(readOnly = true)
    public List<PrinterView> printers() {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        return printers.findByRestaurantIdOrderByNameAsc(me.restaurantId()).stream().map(CatalogController::view).toList();
    }

    // ---------------------------------------------------------------- categories

    @PostMapping("/categories")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public Map<String, UUID> newCategory(@Valid @RequestBody NewCategory req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Category c = new Category();
        c.restaurantId = me.restaurantId();
        c.name = req.name().trim();
        c.sort = req.sort() == null ? 0 : req.sort();
        c.printerId = ownPrinter(req.printerId(), me);
        return Map.of("id", categories.save(c).id);
    }

    @PatchMapping("/categories/{id}")
    @Transactional
    public Map<String, UUID> changeCategory(@PathVariable UUID id, @Valid @RequestBody CategoryChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Category c = categories.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) c.name = req.name().trim();
        if (req.sort() != null) c.sort = req.sort();
        if (req.printerId() != null) c.printerId = ownPrinter(req.printerId(), me);
        if (Boolean.TRUE.equals(req.clearPrinter())) c.printerId = null;
        if (req.active() != null) c.active = req.active();
        return Map.of("id", c.id);
    }

    // ---------------------------------------------------------------- ingredients

    @PostMapping("/ingredients")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public IngredientView newIngredient(@Valid @RequestBody NewIngredient req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        if (!req.baseUnit().isBase()) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Base unit must be G, ML or UNIT");
        }
        if (ingredients.existsByRestaurantIdAndNameIgnoreCase(me.restaurantId(), req.name().trim())) {
            throw new ApiException(ErrorCode.CONFLICT, "Ingredient already exists: " + req.name());
        }
        boolean isSub = Boolean.TRUE.equals(req.subRecipe());
        if (isSub && req.cost() != null) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "A sub-recipe's cost comes from its recipe");
        }
        Ingredient i = new Ingredient();
        i.restaurantId = me.restaurantId();
        i.name = req.name().trim();
        i.baseUnit = req.baseUnit();
        i.tracking = req.tracking();
        i.subRecipe = isSub;
        i.unitCost = req.cost() == null ? null : baseCost(req.cost(), i.baseUnit);
        i.lowThreshold = req.lowThreshold();
        ingredients.save(i);
        return ingredientView(i, recipeService.costs(me.restaurantId()), names(me));
    }

    @PatchMapping("/ingredients/{id}")
    @Transactional
    public IngredientView changeIngredient(@PathVariable UUID id, @Valid @RequestBody IngredientChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Ingredient i = ingredients.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) i.name = req.name().trim();
        if (req.tracking() != null) i.tracking = req.tracking();
        if (req.lowThreshold() != null) i.lowThreshold = req.lowThreshold();
        if (req.active() != null) i.active = req.active();
        if (req.cost() != null) {
            if (i.subRecipe) throw new ApiException(ErrorCode.VALIDATION_FAILED, "A sub-recipe's cost comes from its recipe");
            BigDecimal before = i.unitCost;
            i.unitCost = baseCost(req.cost(), i.baseUnit);
            audit.ok(me.restaurantId(), "INGREDIENT_COST", "ingredient", i.id, before + " -> " + i.unitCost);
        }
        ingredients.flush();
        return ingredientView(i, recipeService.costs(me.restaurantId()), names(me));
    }

    @GetMapping("/ingredients")
    @Transactional(readOnly = true)
    public List<IngredientView> ingredients() {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        var costs = recipeService.costs(me.restaurantId());
        var names = names(me);
        return ingredients.findByRestaurantIdOrderByNameAsc(me.restaurantId()).stream()
            .map(i -> ingredientView(i, costs, names)).toList();
    }

    @PutMapping("/ingredients/{id}/recipe")
    @Transactional
    public IngredientView subRecipe(@PathVariable UUID id, @Valid @RequestBody SubRecipeInput req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        Ingredient i = ingredients.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        recipeService.saveForSubRecipe(me.restaurantId(), i, req.yieldQuantity(),
            req.yieldUnit() == null ? i.baseUnit : req.yieldUnit(), toInput(req.lines()), me.userId());
        return ingredientView(i, recipeService.costs(me.restaurantId()), names(me));
    }

    // ---------------------------------------------------------------- items and variants

    @PostMapping("/items")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ItemView newItem(@Valid @RequestBody NewItem req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        categories.findByIdAndRestaurantId(req.categoryId(), me.restaurantId()).orElseThrow(ApiException::notFound);
        Ingredient direct = null;
        if (req.kind() == MenuItem.Kind.DIRECT) {
            if (req.directIngredientId() == null) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED, "A resold item needs its stock product");
            }
            direct = ingredients.findByIdAndRestaurantId(req.directIngredientId(), me.restaurantId())
                .orElseThrow(ApiException::notFound);
            if (direct.baseUnit != Unit.UNIT) {
                throw new ApiException(ErrorCode.VALIDATION_FAILED, "A resold item's stock is counted in units");
            }
        }
        MenuItem it = new MenuItem();
        it.restaurantId = me.restaurantId();
        it.categoryId = req.categoryId();
        it.name = req.name().trim();
        it.reference = req.reference();
        it.description = req.description();
        it.instructions = req.instructions();
        it.kind = req.kind();
        items.saveAndFlush(it);
        int sort = 0;
        for (NewVariant nv : req.variants()) {
            ItemVariant v = new ItemVariant();
            v.restaurantId = me.restaurantId();
            v.itemId = it.id;
            v.name = nv.name().trim();
            v.price = money(nv.price());
            v.sort = sort++;
            variants.saveAndFlush(v);
            if (direct != null) {
                // FR-CAT-05: selling one deducts one unit, without a production recipe.
                recipeService.saveForVariant(me.restaurantId(), v.id,
                    List.of(new RecipeService.LineInput(direct.id, BigDecimal.ONE, Unit.UNIT, false)), me.userId());
            }
        }
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    @PatchMapping("/items/{id}")
    @Transactional
    public ItemView changeItem(@PathVariable UUID id, @Valid @RequestBody ItemChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        MenuItem it = items.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.categoryId() != null) {
            categories.findByIdAndRestaurantId(req.categoryId(), me.restaurantId()).orElseThrow(ApiException::notFound);
            it.categoryId = req.categoryId();
        }
        if (req.name() != null) it.name = req.name().trim();
        if (req.reference() != null) it.reference = req.reference();
        if (req.description() != null) it.description = req.description();
        if (req.instructions() != null) it.instructions = req.instructions();
        if (req.available() != null) it.available = req.available();
        if (req.active() != null) it.active = req.active();
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    @PostMapping("/items/{id}/variants")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ItemView addVariant(@PathVariable UUID id, @Valid @RequestBody NewVariant req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        MenuItem it = items.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (it.kind == MenuItem.Kind.DIRECT) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Resold items have a single variant");
        }
        ItemVariant v = new ItemVariant();
        v.restaurantId = me.restaurantId();
        v.itemId = it.id;
        v.name = req.name().trim();
        v.price = money(req.price());
        v.sort = variants.findByItemIdOrderBySortAscNameAsc(it.id).size();
        variants.saveAndFlush(v);
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    @PatchMapping("/variants/{id}")
    @Transactional
    public ItemView changeVariant(@PathVariable UUID id, @Valid @RequestBody VariantChange req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        ItemVariant v = variants.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        if (req.name() != null) v.name = req.name().trim();
        if (req.active() != null) v.active = req.active();
        if (req.price() != null && req.price().compareTo(v.price) != 0) {
            audit.ok(me.restaurantId(), "PRICE_CHANGE", "variant", v.id, v.price + " -> " + money(req.price()));
            v.price = money(req.price());
        }
        variants.flush();
        MenuItem it = items.findByIdAndRestaurantId(v.itemId, me.restaurantId()).orElseThrow();
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    /** New recipe version. Lines already sold keep the version they were sold with. */
    @PutMapping("/variants/{id}/recipe")
    @Transactional
    public ItemView variantRecipe(@PathVariable UUID id, @Valid @RequestBody RecipeInput req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        ItemVariant v = variants.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        MenuItem it = items.findByIdAndRestaurantId(v.itemId, me.restaurantId()).orElseThrow();
        if (it.kind == MenuItem.Kind.DIRECT) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "Resold items have no recipe");
        }
        recipeService.saveForVariant(me.restaurantId(), v.id, toInput(req.lines()), me.userId());
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    @PostMapping("/items/{id}/options")
    @ResponseStatus(HttpStatus.CREATED)
    @Transactional
    public ItemView newOption(@PathVariable UUID id, @Valid @RequestBody NewOption req) {
        Actor me = guard.restaurant(Permission.SETUP_MANAGE);
        MenuItem it = items.findByIdAndRestaurantId(id, me.restaurantId()).orElseThrow(ApiException::notFound);
        ItemOption o = new ItemOption();
        o.restaurantId = me.restaurantId();
        o.itemId = it.id;
        o.name = req.name().trim();
        o.kind = req.kind();
        o.priceDelta = money(req.priceDelta() == null ? BigDecimal.ZERO : req.priceDelta());
        if (req.ingredientId() != null) {
            Ingredient ing = ingredients.findByIdAndRestaurantId(req.ingredientId(), me.restaurantId())
                .orElseThrow(ApiException::notFound);
            o.ingredientId = ing.id;
            if (req.kind() == ItemOption.Kind.ADD) {
                if (req.quantity() == null || req.quantity().signum() <= 0) {
                    throw new ApiException(ErrorCode.VALIDATION_FAILED, "An extra needs a positive quantity");
                }
                o.quantity = (req.unit() == null ? ing.baseUnit : req.unit()).toBase(req.quantity(), ing.baseUnit);
            }
        } else if (req.kind() == ItemOption.Kind.REMOVE) {
            throw new ApiException(ErrorCode.VALIDATION_FAILED, "A removal names the ingredient left out");
        }
        options.save(o);
        options.flush();
        return itemView(it, recipeService.costs(me.restaurantId()), names(me), true);
    }

    /** The whole menu. Staff see prices; only the manager sees costs and margins. */
    @GetMapping("/menu")
    @Transactional(readOnly = true)
    public List<CategoryView> menu() {
        Actor me = guard.restaurant(Permission.RESTAURANT_VIEW);
        boolean manager = Permission.SETUP_MANAGE.grantedTo(me.role());
        var costs = recipeService.costs(me.restaurantId());
        var names = names(me);
        Map<UUID, List<MenuItem>> byCat = items.findByRestaurantIdOrderByNameAsc(me.restaurantId()).stream()
            .filter(i -> manager || i.active)
            .collect(Collectors.groupingBy(i -> i.categoryId, LinkedHashMap::new, Collectors.toList()));
        return categories.findByRestaurantIdOrderBySortAscNameAsc(me.restaurantId()).stream()
            .filter(c -> manager || c.active)
            .map(c -> new CategoryView(c.id, c.name, c.sort, c.printerId, c.active,
                byCat.getOrDefault(c.id, List.of()).stream().map(i -> itemView(i, costs, names, manager)).toList()))
            .toList();
    }

    // ---------------------------------------------------------------- helpers

    private UUID ownPrinter(UUID printerId, Actor me) {
        if (printerId == null) return null;
        return printers.findByIdAndRestaurantId(printerId, me.restaurantId()).orElseThrow(ApiException::notFound).id;
    }

    private Map<UUID, Ingredient> names(Actor me) {
        Map<UUID, Ingredient> m = new HashMap<>();
        ingredients.findByRestaurantIdOrderByNameAsc(me.restaurantId()).forEach(i -> m.put(i.id, i));
        return m;
    }

    private static BigDecimal baseCost(Cost c, Unit base) {
        // 1,200 per KG -> 1.2 per G. Incompatible units are refused by toBase.
        BigDecimal perBase = c.per().toBase(BigDecimal.ONE, base);
        return c.amount().divide(perBase, 6, RoundingMode.HALF_UP);
    }

    private static BigDecimal money(BigDecimal v) {
        return v.setScale(2, RoundingMode.HALF_UP);
    }

    private static List<RecipeService.LineInput> toInput(List<Line> lines) {
        return lines.stream().map(l -> new RecipeService.LineInput(l.ingredientId(), l.quantity(), l.unit(), Boolean.TRUE.equals(l.removable()))).toList();
    }

    private List<LineView> lineViews(UUID recipeVersionId, Map<UUID, Ingredient> names) {
        return recipeLines.findByRecipeVersionId(recipeVersionId).stream().map(l -> {
            Ingredient i = names.get(l.ingredientId);
            return new LineView(l.ingredientId, i == null ? null : i.name, l.quantity, i == null ? null : i.baseUnit, l.removable);
        }).toList();
    }

    private IngredientView ingredientView(Ingredient i, RecipeService.Costs costs, Map<UUID, Ingredient> names) {
        var r = i.subRecipe ? recipes.findFirstByIngredientIdOrderByVersionDesc(i.id).orElse(null) : null;
        return new IngredientView(i.id, i.name, i.baseUnit, i.tracking, i.subRecipe, costs.unitCost(i.id),
            i.lowThreshold, i.active, r == null ? null : r.version, r == null ? null : r.yieldQty,
            r == null ? List.of() : lineViews(r.id, names));
    }

    private ItemView itemView(MenuItem it, RecipeService.Costs costs, Map<UUID, Ingredient> names, boolean withCosts) {
        List<VariantView> vs = variants.findByItemIdOrderBySortAscNameAsc(it.id).stream()
            .filter(v -> withCosts || v.active)
            .map(v -> {
                var r = recipes.findFirstByVariantIdOrderByVersionDesc(v.id).orElse(null);
                BigDecimal cost = withCosts && r != null ? costs.recipeCost(r.id) : null;
                BigDecimal margin = cost == null ? null : v.price.subtract(cost);
                return new VariantView(v.id, v.name, v.price, v.active, r == null ? null : r.version,
                    r == null ? null : r.id, r == null ? List.of() : lineViews(r.id, names), cost, margin);
            }).toList();
        List<OptionView> os = options.findByRestaurantId(it.restaurantId).stream()
            .filter(o -> o.itemId.equals(it.id) && (withCosts || o.active))
            .map(o -> new OptionView(o.id, o.name, o.kind, o.ingredientId, o.quantity, o.priceDelta, o.active)).toList();
        return new ItemView(it.id, it.name, it.reference, it.description, it.instructions, it.kind,
            it.available, it.active, vs, os);
    }

    private static PrinterView view(Printer p) {
        return new PrinterView(p.id, p.name, p.station, p.address, p.active);
    }
}
