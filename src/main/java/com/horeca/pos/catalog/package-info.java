/**
 * What the restaurant sells and what it is made of (SRS B3): printers and category routing,
 * menu items with variants and options, ingredients in reference units, versioned recipes,
 * sub-recipes, and material cost and margin.
 *
 * <p>Quantities are always stored in the ingredient's reference unit (grams, millilitres or
 * units). Recipes are never edited in place: each change creates a new version, so order
 * lines keep the exact recipe they were sold with (FR-CAT-07, FR-CMD-03).
 */
package com.horeca.pos.catalog;
