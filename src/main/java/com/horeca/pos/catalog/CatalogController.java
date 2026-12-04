package com.horeca.pos.catalog;

import com.horeca.pos.common.ApiException;
import com.horeca.pos.identity.AccessGuard;
import com.horeca.pos.identity.Actor;
import com.horeca.pos.identity.Permission;
import jakarta.validation.Valid;
import jakarta.validation.constraints.*;
import java.math.BigDecimal;
import java.util.List;
import java.util.UUID;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.*;

/**
 * Catalogue API. Changes need the manager; every staff member reads the menu.
 * Quantities may be sent in any compatible unit; they are returned in reference units.
 */
@RestController
@RequestMapping("/api")
public class CatalogController {

    public record PrinterRequest(@Size(min = 1, max = 80) String name, Printer.Station station,
                                 @Size(max = 200) String address, Boolean active) {}
    public record PrinterView(UUID id, String name, Printer.Station station, String address, boolean active) {}

    public record CategoryRequest(@Size(min = 1, max = 80) String name, Integer sort, UUID printerId,
                                  Boolean clearPrinter, Boolean active) {}
    public record IdView(UUID id) {}

    public record CostRequest(@NotNull @DecimalMin("0") BigDecimal amount, @NotNull Unit per) {}
    public record IngredientRequest(@Size(min = 1, max = 120) String name, Unit baseUnit, Ingredient.Tracking tracking,
                                    @Valid CostRequest cost, Boolean subRecipe, @DecimalMin("0") BigDecimal lowThreshold,
                                    Boolean active) {}

    public record VariantRequest(@Size(min = 1, max = 80) String name, @DecimalMin("0") BigDecimal price, Boolean active) {}
    public record NewItem(@NotNull UUID categoryId, @NotBlank @Size(max = 120) String name,
                          @Size(max = 40) String reference, @Size(max = 2000) String description,
                          @Size(max = 4000) String instructions, @NotNull MenuItem.Kind kind,
                          UUID directIngredientId, @NotEmpty List<@Valid NewVariant> variants) {}
    public record NewVariant(@NotBlank @Size(max = 80) String name, @NotNull @DecimalMin("0") BigDecimal price) {}
    public record ItemChange(UUID categoryId, @Size(min = 1, max = 120) String name, @Size(max = 40) String reference,
                             @Size(max = 2000) String description, @Size(max = 4000) String instructions,
                             Boolean available, Boolean active) {}

    public record Line(@NotNull UUID ingredientId, @NotNull BigDecimal quantity, Unit unit, Boolean removable) {}
    public record RecipeRequest(@NotEmpty List<@Valid Line> lines) {}
    public record SubRecipeRequest(@NotNull BigDecimal yieldQuantity, Unit yieldUnit, @NotEmpty List<@Valid Line> lines) {}
    public record OptionRequest(@NotBlank @Size(max = 80) String name, @NotNull ItemOption.Kind kind,
                                UUID ingredientId, BigDecimal quantity, Unit unit, @DecimalMin("0") BigDecimal priceDelta) {}

    private final AccessGuard guard;
    private final CatalogService catalog;
    private final MenuQueries queries;

    public CatalogController(AccessGuard guard, CatalogService catalog, MenuQueries queries) {
        this.guard = guard;
        this.catalog = catalog;
        this.queries = queries;
    }

    // ---- printers

    @PostMapping("/printers")
    @ResponseStatus(HttpStatus.CREATED)
    public PrinterView newPrinter(@Valid @RequestBody PrinterRequest req) {
        requireAll(req.name(), req.station());
        return view(catalog.createPrinter(manager(), new CatalogService.PrinterData(req.name(), req.station(), req.address(), null)));
    }

    @PatchMapping("/printers/{id}")
    public PrinterView changePrinter(@PathVariable UUID id, @Valid @RequestBody PrinterRequest req) {
        return view(catalog.updatePrinter(manager(), id,
            new CatalogService.PrinterData(req.name(), req.station(), req.address(), req.active())));
    }

    @GetMapping("/printers")
    public List<PrinterView> printers() {
        return catalog.printers(manager()).stream().map(CatalogController::view).toList();
    }

    // ---- categories

    @PostMapping("/categories")
    @ResponseStatus(HttpStatus.CREATED)
    public IdView newCategory(@Valid @RequestBody CategoryRequest req) {
        requireAll(req.name());
        return new IdView(catalog.createCategory(manager(), categoryData(req)).getId());
    }

    @PatchMapping("/categories/{id}")
    public IdView changeCategory(@PathVariable UUID id, @Valid @RequestBody CategoryRequest req) {
        return new IdView(catalog.updateCategory(manager(), id, categoryData(req)).getId());
    }

    // ---- ingredients and sub-recipes

    @PostMapping("/ingredients")
    @ResponseStatus(HttpStatus.CREATED)
    public MenuQueries.IngredientView newIngredient(@Valid @RequestBody IngredientRequest req) {
        requireAll(req.name(), req.baseUnit(), req.tracking());
        Actor m = manager();
        return queries.ingredient(m, catalog.createIngredient(m, ingredientData(req)));
    }

    @PatchMapping("/ingredients/{id}")
    public MenuQueries.IngredientView changeIngredient(@PathVariable UUID id, @Valid @RequestBody IngredientRequest req) {
        Actor m = manager();
        return queries.ingredient(m, catalog.updateIngredient(m, id, ingredientData(req)));
    }

    @GetMapping("/ingredients")
    public List<MenuQueries.IngredientView> ingredients() {
        return queries.ingredients(manager());
    }

    @PutMapping("/ingredients/{id}/recipe")
    public MenuQueries.IngredientView subRecipe(@PathVariable UUID id, @Valid @RequestBody SubRecipeRequest req) {
        Actor m = manager();
        return queries.ingredient(m, catalog.saveSubRecipe(m, id, req.yieldQuantity(), req.yieldUnit(), lines(req.lines())));
    }

    // ---- items, variants, recipes, options

    @PostMapping("/items")
    @ResponseStatus(HttpStatus.CREATED)
    public MenuQueries.ItemView newItem(@Valid @RequestBody NewItem req) {
        Actor m = manager();
        var data = new CatalogService.ItemData(req.categoryId(), req.name(), req.reference(), req.description(),
            req.instructions(), req.kind(), req.directIngredientId(), null, null);
        var vs = req.variants().stream().map(v -> new CatalogService.VariantData(v.name(), v.price(), null)).toList();
        return queries.item(m, catalog.createItem(m, data, vs));
    }

    @PatchMapping("/items/{id}")
    public MenuQueries.ItemView changeItem(@PathVariable UUID id, @Valid @RequestBody ItemChange req) {
        Actor m = manager();
        var data = new CatalogService.ItemData(req.categoryId(), req.name(), req.reference(), req.description(),
            req.instructions(), null, null, req.available(), req.active());
        return queries.item(m, catalog.updateItem(m, id, data));
    }

    @PostMapping("/items/{id}/variants")
    @ResponseStatus(HttpStatus.CREATED)
    public MenuQueries.ItemView addVariant(@PathVariable UUID id, @Valid @RequestBody NewVariant req) {
        Actor m = manager();
        return queries.item(m, catalog.addVariant(m, id, new CatalogService.VariantData(req.name(), req.price(), null)));
    }

    @PatchMapping("/variants/{id}")
    public MenuQueries.ItemView changeVariant(@PathVariable UUID id, @Valid @RequestBody VariantRequest req) {
        Actor m = manager();
        return queries.item(m, catalog.updateVariant(m, id, new CatalogService.VariantData(req.name(), req.price(), req.active())));
    }

    @PutMapping("/variants/{id}/recipe")
    public MenuQueries.ItemView variantRecipe(@PathVariable UUID id, @Valid @RequestBody RecipeRequest req) {
        Actor m = manager();
        return queries.item(m, catalog.saveVariantRecipe(m, id, lines(req.lines())));
    }

    @PostMapping("/items/{id}/options")
    @ResponseStatus(HttpStatus.CREATED)
    public MenuQueries.ItemView newOption(@PathVariable UUID id, @Valid @RequestBody OptionRequest req) {
        Actor m = manager();
        return queries.item(m, catalog.addOption(m, id, new CatalogService.OptionData(req.name(), req.kind(),
            req.ingredientId(), req.quantity(), req.unit(), req.priceDelta())));
    }

    /** The menu for every app: staff see prices, the manager also sees costs and margins. */
    @GetMapping("/menu")
    public List<MenuQueries.CategoryView> menu() {
        return queries.menu(guard.restaurant(Permission.RESTAURANT_VIEW));
    }

    // ---- helpers

    private Actor manager() {
        return guard.restaurant(Permission.SETUP_MANAGE);
    }

    /** Fields that are optional on edits but required on creation. */
    private static void requireAll(Object... values) {
        for (Object v : values) {
            if (v == null) {
                throw ApiException.invalid("Missing required field");
            }
        }
    }

    private static CatalogService.CategoryData categoryData(CategoryRequest r) {
        return new CatalogService.CategoryData(r.name(), r.sort(), r.printerId(), Boolean.TRUE.equals(r.clearPrinter()), r.active());
    }

    private static CatalogService.IngredientData ingredientData(IngredientRequest r) {
        var cost = r.cost() == null ? null : new CatalogService.Cost(r.cost().amount(), r.cost().per());
        return new CatalogService.IngredientData(r.name(), r.baseUnit(), r.tracking(), cost, r.subRecipe(),
            r.lowThreshold(), r.active());
    }

    private static List<RecipeService.LineInput> lines(List<Line> lines) {
        return lines.stream()
            .map(l -> new RecipeService.LineInput(l.ingredientId(), l.quantity(), l.unit(), Boolean.TRUE.equals(l.removable())))
            .toList();
    }

    private static PrinterView view(Printer p) {
        return new PrinterView(p.getId(), p.getName(), p.getStation(), p.getAddress(), p.isActive());
    }
}
