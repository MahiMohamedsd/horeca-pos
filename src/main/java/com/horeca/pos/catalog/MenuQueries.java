package com.horeca.pos.catalog;

import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import java.math.BigDecimal;
import java.util.*;
import java.util.stream.Collectors;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Read models of the catalogue for the apps: the menu tree, items and ingredients with their
 * current recipes. Costs and margins are filled in only for the manager (they are management
 * data, not for servers).
 */
@Service
public class MenuQueries {

    public record LineView(UUID ingredientId, String ingredient, BigDecimal quantity, Unit unit, boolean removable) {}

    public record VariantView(UUID id, String name, BigDecimal price, boolean active, Integer recipeVersion,
                              UUID recipeVersionId, List<LineView> recipe, BigDecimal cost, BigDecimal margin) {}

    public record OptionView(UUID id, String name, ItemOption.Kind kind, UUID ingredientId, BigDecimal quantity,
                             BigDecimal priceDelta, boolean active) {}

    public record ItemView(UUID id, UUID categoryId, String name, String reference, String description,
                           String instructions, MenuItem.Kind kind, boolean available, boolean active,
                           List<VariantView> variants, List<OptionView> options) {}

    public record CategoryView(UUID id, String name, int sort, UUID printerId, boolean active, List<ItemView> items) {}

    public record IngredientView(UUID id, String name, Unit baseUnit, Ingredient.Tracking tracking, boolean subRecipe,
                                 BigDecimal unitCost, BigDecimal lowThreshold, boolean active, Integer recipeVersion,
                                 BigDecimal yieldQuantity, List<LineView> recipe) {}

    private final CatalogRepositories.Categories categories;
    private final CatalogRepositories.Items items;
    private final CatalogRepositories.Variants variants;
    private final CatalogRepositories.Ingredients ingredients;
    private final CatalogRepositories.Recipes recipes;
    private final CatalogRepositories.RecipeLines recipeLines;
    private final CatalogRepositories.Options options;
    private final RecipeService recipeService;

    public MenuQueries(CatalogRepositories.Categories categories, CatalogRepositories.Items items,
                       CatalogRepositories.Variants variants, CatalogRepositories.Ingredients ingredients,
                       CatalogRepositories.Recipes recipes, CatalogRepositories.RecipeLines recipeLines,
                       CatalogRepositories.Options options, RecipeService recipeService) {
        this.categories = categories;
        this.items = items;
        this.variants = variants;
        this.ingredients = ingredients;
        this.recipes = recipes;
        this.recipeLines = recipeLines;
        this.options = options;
        this.recipeService = recipeService;
    }

    /**
     * The whole menu by category. Staff see active entries with prices only; the manager also
     * sees inactive entries, costs and margins.
     */
    @Transactional(readOnly = true)
    public List<CategoryView> menu(Actor staff) {
        Context ctx = context(staff);
        Map<UUID, List<MenuItem>> byCategory = items.findByRestaurantIdOrderByNameAsc(staff.restaurantId()).stream()
            .filter(i -> ctx.manager || i.isActive())
            .collect(Collectors.groupingBy(MenuItem::getCategoryId, LinkedHashMap::new, Collectors.toList()));
        return categories.findByRestaurantIdOrderBySortAscNameAsc(staff.restaurantId()).stream()
            .filter(c -> ctx.manager || c.isActive())
            .map(c -> new CategoryView(c.getId(), c.getName(), c.getSort(), c.getPrinterId(), c.isActive(),
                byCategory.getOrDefault(c.getId(), List.of()).stream().map(i -> item(i, ctx)).toList()))
            .toList();
    }

    /** One item, as the manager sees it after a change. */
    @Transactional(readOnly = true)
    public ItemView item(Actor staff, MenuItem item) {
        return item(item, context(staff));
    }

    @Transactional(readOnly = true)
    public List<IngredientView> ingredients(Actor manager) {
        Context ctx = context(manager);
        return ingredients.findByRestaurantIdOrderByNameAsc(manager.restaurantId()).stream()
            .map(i -> ingredient(i, ctx)).toList();
    }

    @Transactional(readOnly = true)
    public IngredientView ingredient(Actor manager, Ingredient i) {
        return ingredient(i, context(manager));
    }

    /** Per-request lookups shared by the view builders. */
    private record Context(boolean manager, RecipeService.Costs costs, Map<UUID, Ingredient> ingredients) {}

    private Context context(Actor staff) {
        Map<UUID, Ingredient> byId = new HashMap<>();
        ingredients.findByRestaurantIdOrderByNameAsc(staff.restaurantId()).forEach(i -> byId.put(i.getId(), i));
        return new Context(staff.can(Permission.SETUP_MANAGE), recipeService.costs(staff.restaurantId()), byId);
    }

    private ItemView item(MenuItem it, Context ctx) {
        List<VariantView> vs = variants.findByItemIdOrderBySortAscNameAsc(it.getId()).stream()
            .filter(v -> ctx.manager || v.isActive())
            .map(v -> {
                RecipeVersion r = recipes.findFirstByVariantIdOrderByVersionDesc(v.getId()).orElse(null);
                BigDecimal cost = ctx.manager && r != null ? ctx.costs.recipeCost(r.getId()) : null;
                BigDecimal margin = cost == null ? null : v.getPrice().subtract(cost);
                return new VariantView(v.getId(), v.getName(), v.getPrice(), v.isActive(),
                    r == null ? null : r.getVersion(), r == null ? null : r.getId(),
                    r == null ? List.of() : lines(r.getId(), ctx), cost, margin);
            }).toList();
        List<OptionView> os = options.findByItemId(it.getId()).stream()
            .filter(o -> ctx.manager || o.isActive())
            .map(o -> new OptionView(o.getId(), o.getName(), o.getKind(), o.getIngredientId(), o.getQuantity(),
                o.getPriceDelta(), o.isActive()))
            .toList();
        return new ItemView(it.getId(), it.getCategoryId(), it.getName(), it.getReference(), it.getDescription(),
            it.getInstructions(), it.getKind(), it.isAvailable(), it.isActive(), vs, os);
    }

    private IngredientView ingredient(Ingredient i, Context ctx) {
        RecipeVersion r = i.isSubRecipe() ? recipes.findFirstByIngredientIdOrderByVersionDesc(i.getId()).orElse(null) : null;
        return new IngredientView(i.getId(), i.getName(), i.getBaseUnit(), i.getTracking(), i.isSubRecipe(),
            ctx.costs.unitCost(i.getId()), i.getLowThreshold(), i.isActive(),
            r == null ? null : r.getVersion(), r == null ? null : r.getYieldQty(),
            r == null ? List.of() : lines(r.getId(), ctx));
    }

    private List<LineView> lines(UUID recipeVersionId, Context ctx) {
        return recipeLines.findByRecipeVersionId(recipeVersionId).stream().map(l -> {
            Ingredient i = ctx.ingredients.get(l.getIngredientId());
            return new LineView(l.getIngredientId(), i == null ? null : i.getName(), l.getQuantity(),
                i == null ? null : i.getBaseUnit(), l.isRemovable());
        }).toList();
    }
}
