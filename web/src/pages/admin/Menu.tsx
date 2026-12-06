/**
 * Menu management (CAT-01 to 07): categories routed to a printer, items with sizes and prices,
 * extras and removals, and versioned recipes with their material cost and margin.
 * Saving a recipe creates a new version; orders already sent keep the version they used.
 * Reads GET /catalog (everything, inactive rows included); writes go through the catalogue routes.
 */
import { useState } from 'react';
import { Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { UNITS_FOR, parseNum, toBase, unitKey } from '../../lib/units';

interface Printer { id: string; name: string; station: string; active: boolean }
export interface Ingredient { id: string; name: string; baseUnit: string; active: boolean; isSubRecipe: boolean }
interface RecipeLine { ingredientId: string; ingredient: string; unit: string; quantity: string; removable: boolean }
interface Variant { id: string; name: string; price: string; active: boolean; recipeVersion: number | null; recipe: RecipeLine[]; cost: string | null; margin: string | null }
interface Option { id: string; name: string; kind: 'ADD' | 'REMOVE'; ingredientId: string | null; quantity: string; priceDelta: string; active: boolean }
interface Item { id: string; categoryId: string; name: string; description: string | null; kind: 'SIMPLE' | 'RECIPE'; available: boolean; active: boolean; variants: Variant[]; options: Option[] }
interface Category { id: string; name: string; sort: number; printerId: string | null; active: boolean; items: Item[] }

export function Menu() {
  const { t } = useI18n();
  const menu = useLoad(() => api<Category[]>('GET', '/catalog'));
  const printers = useLoad(() => api<Printer[]>('GET', '/printers'));
  const [category, setCategory] = useState<string | null>(null);
  const [dialog, setDialog] = useState<{ kind: 'category'; value?: Category } | { kind: 'item'; value?: Item } | { kind: 'recipe'; item: Item; variant: Variant } | { kind: 'option'; item: Item } | null>(null);
  const { run } = useAction();

  if (menu.error) return <LoadError error={menu.error} retry={menu.reload} />;
  if (!menu.data) return <Loading />;
  const current = menu.data.find((c) => c.id === category) ?? menu.data[0];
  const close = () => { setDialog(null); void menu.reload(); };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.menu')}</h1>
        <div className="row">
          <button className="btn" onClick={() => setDialog({ kind: 'category' })}>{t('menu.newCategory')}</button>
          {current && <button className="btn primary" onClick={() => setDialog({ kind: 'item' })}>{t('menu.newItem')}</button>}
        </div>
      </div>
      {menu.data.length === 0 ? <Empty>{t('menu.empty')}</Empty> : (
        <>
          <div className="chips">
            {menu.data.map((c) => (
              <button key={c.id} className={`chip${c.id === current?.id ? ' active' : ''}`} onClick={() => setCategory(c.id)}>
                {c.name}{!c.active ? ` (${t('common.inactive')})` : ''}
              </button>
            ))}
          </div>
          {current && (
            <div className="row between">
              <span className="muted">{t('menu.printer')}: {printers.data?.find((p) => p.id === current.printerId)?.name ?? t('menu.noPrinter')}</span>
              <button className="btn ghost small" onClick={() => setDialog({ kind: 'category', value: current })}>{t('common.edit')}</button>
            </div>
          )}
          <div className="stack">
            {current?.items.map((item) => (
              <div key={item.id} className="card flat stack tight">
                <div className="row between wrap">
                  <div className="row wrap">
                    <h3>{item.name}</h3>
                    {!item.active && <span className="badge">{t('common.inactive')}</span>}
                    {!item.available && <span className="badge warn">{t('order.unavailable')}</span>}
                    {item.kind === 'SIMPLE' && <span className="badge info">{t('menu.direct')}</span>}
                  </div>
                  <div className="row">
                    <button className="btn small" onClick={() => run(() => api('PATCH', `/items/${item.id}`, { available: !item.available }).then(menu.reload))}>
                      {item.available ? t('menu.markUnavailable') : t('menu.markAvailable')}
                    </button>
                    <button className="btn small" onClick={() => setDialog({ kind: 'option', item })}>{t('menu.addOption')}</button>
                    <button className="btn small" onClick={() => setDialog({ kind: 'item', value: item })}>{t('common.edit')}</button>
                  </div>
                </div>
                <div className="table-wrap">
                  <table className="data">
                    <thead><tr><th>{t('menu.variant')}</th><th className="n">{t('menu.price')}</th><th className="n">{t('menu.cost')}</th><th className="n">{t('menu.margin')}</th><th>{t('menu.recipe')}</th><th /></tr></thead>
                    <tbody>
                      {item.variants.map((v) => (
                        <tr key={v.id}>
                          <td>{v.name}{!v.active ? ` (${t('common.inactive')})` : ''}</td>
                          <td className="n"><Money value={v.price} /></td>
                          <td className="n">{v.cost == null ? <span className="muted">—</span> : <Money value={v.cost} />}</td>
                          <td className="n">{v.margin == null ? <span className="muted">—</span> : <Money value={v.margin} />}</td>
                          <td className="small">{v.recipe.length === 0 ? <span className="badge warn">{t('menu.noRecipe')}</span> : `v${v.recipeVersion} · ${v.recipe.map((l) => l.ingredient).join(', ')}`}</td>
                          <td className="end"><button className="btn ghost small" onClick={() => setDialog({ kind: 'recipe', item, variant: v })}>{t('menu.editRecipe')}</button></td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {item.options.length > 0 && (
                  <div className="row wrap small">
                    {item.options.filter((o) => o.active).map((o) => <span key={o.id} className="badge">{o.kind === 'REMOVE' ? '−' : '+'} {o.name}{Number(o.priceDelta) ? ` (${o.priceDelta})` : ''}</span>)}
                  </div>
                )}
              </div>
            ))}
            {current && current.items.length === 0 && <Empty>{t('menu.noItems')}</Empty>}
          </div>
        </>
      )}
      {dialog?.kind === 'category' && <CategoryDialog value={dialog.value} printers={printers.data ?? []} onClose={close} />}
      {dialog?.kind === 'item' && current && <ItemDialog value={dialog.value} categories={menu.data} categoryId={current.id} onClose={close} />}
      {dialog?.kind === 'recipe' && <RecipeDialog variant={dialog.variant} item={dialog.item} onClose={close} />}
      {dialog?.kind === 'option' && <OptionDialog item={dialog.item} onClose={close} />}
    </div>
  );
}

function CategoryDialog({ value, printers, onClose }: { value?: Category; printers: Printer[]; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [name, setName] = useState(value?.name ?? '');
  const [printerId, setPrinterId] = useState(value?.printerId ?? '');
  const [active, setActive] = useState(value?.active ?? true);
  const save = async () => {
    const body = value ? { name: name.trim(), printerId: printerId || null, active } : { name: name.trim(), ...(printerId ? { printerId } : {}) };
    const ok = await run(() => value ? api('PATCH', `/categories/${value.id}`, body) : api('POST', '/categories', body), t('common.saved'));
    if (ok !== undefined) onClose();
  };
  return (
    <Dialog title={value ? t('menu.editCategory') : t('menu.newCategory')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('menu.printer')} hint={t('menu.printerHint')}>
          <select className="input" value={printerId} onChange={(e) => setPrinterId(e.target.value)}>
            <option value="">{t('menu.noPrinter')}</option>
            {printers.filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name} · {t(`station.${p.station}`)}</option>)}
          </select>
        </Field>
        {value && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

function ItemDialog({ value, categories, categoryId, onClose }: { value?: Item; categories: Category[]; categoryId: string; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const ingredients = useLoad(() => api<Ingredient[]>('GET', '/ingredients'));
  const [name, setName] = useState(value?.name ?? '');
  const [description, setDescription] = useState(value?.description ?? '');
  const [category, setCategory] = useState(value?.categoryId ?? categoryId);
  const [kind, setKind] = useState<'RECIPE' | 'SIMPLE'>(value?.kind ?? 'RECIPE');
  const [stockItemId, setStockItem] = useState('');
  const [active, setActive] = useState(value?.active ?? true);
  const [variants, setVariants] = useState<{ id?: string; name: string; price: string; active: boolean }[]>(
    value?.variants.map((v) => ({ id: v.id, name: v.name, price: v.price, active: v.active })) ?? [{ name: 'Normal', price: '', active: true }]);
  const price = (s: string) => parseNum(s).toFixed(2);

  const save = async () => {
    const ok = await run(async () => {
      if (!value) {
        const created = await api<{ variants: { id: string }[] }>('POST', '/items', {
          categoryId: category, name: name.trim(), kind, ...(description.trim() ? { description: description.trim() } : {}),
          variants: variants.map((v, i) => ({ name: v.name.trim(), price: price(v.price), sort: i })),
        });
        // A resold item takes one stock unit per sale: its "recipe" is that single ingredient.
        if (kind === 'SIMPLE') {
          for (const v of created.variants) await api('PUT', `/variants/${v.id}/recipe`, { lines: [{ ingredientId: stockItemId, quantity: '1' }] });
        }
        return true;
      }
      await api('PATCH', `/items/${value.id}`, {
        categoryId: category, name: name.trim(), description: description.trim(), active,
        variants: variants.map((v, i) => ({ ...(v.id ? { id: v.id, active: v.active } : {}), name: v.name.trim(), price: price(v.price), sort: i })),
      });
      return true;
    }, t('common.saved'));
    if (ok) onClose();
  };

  const valid = name.trim() && variants.every((v) => v.name.trim() && parseNum(v.price) >= 0) && (kind === 'RECIPE' || value || stockItemId);
  return (
    <Dialog title={value ? t('menu.editItem') : t('menu.newItem')} wide onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <div className="grid">
          <Field label={t('common.name')}><input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
          <Field label={t('menu.category')}>
            <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
              {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
            </select>
          </Field>
        </div>
        <Field label={t('menu.description')}><textarea className="input" maxLength={300} value={description} onChange={(e) => setDescription(e.target.value)} /></Field>
        {!value && (
          <div className="grid">
            <Field label={t('menu.kind')}>
              <select className="input" value={kind} onChange={(e) => setKind(e.target.value as 'RECIPE' | 'SIMPLE')}>
                <option value="RECIPE">{t('menu.kindRecipe')}</option>
                <option value="SIMPLE">{t('menu.kindDirect')}</option>
              </select>
            </Field>
            {kind === 'SIMPLE' && (
              <Field label={t('menu.stockItem')}>
                <select className="input" value={stockItemId} onChange={(e) => setStockItem(e.target.value)}>
                  <option value="" />
                  {(ingredients.data ?? []).filter((i) => i.active && i.baseUnit === 'unit').map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                </select>
              </Field>
            )}
          </div>
        )}
        <h3>{t('menu.variants')}</h3>
        {variants.map((v, i) => (
          <div key={i} className="row wrap">
            <input className="input grow" maxLength={40} placeholder={t('menu.variant')} value={v.name} onChange={(e) => setVariants(variants.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
            <input className="input num" style={{ width: 140 }} inputMode="decimal" placeholder={t('menu.price')} value={v.price} onChange={(e) => setVariants(variants.map((x, j) => (j === i ? { ...x, price: e.target.value } : x)))} />
            {v.id ? (
              <label className="check"><input type="checkbox" checked={v.active} onChange={(e) => setVariants(variants.map((x, j) => (j === i ? { ...x, active: e.target.checked } : x)))} />{t('common.active')}</label>
            ) : variants.length > 1 && <button className="btn ghost small" onClick={() => setVariants(variants.filter((_, j) => j !== i))}>✕</button>}
          </div>
        ))}
        <button className="btn ghost" onClick={() => setVariants([...variants, { name: '', price: '', active: true }])}>+ {t('menu.addVariant')}</button>
        {value && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

/**
 * Recipe lines of one size, or of a sub-recipe (dough). Quantities may be typed in kg or l;
 * they are converted to the ingredient's base unit before saving.
 */
export function RecipeDialog({ item, variant, onClose, subRecipe }: {
  item?: Item;
  variant?: Variant;
  subRecipe?: { id: string; name: string; baseUnit: string; lines: { ingredientId: string; quantity: string }[]; yieldQty: string | null };
  onClose(): void;
}) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const ingredients = useLoad(() => api<Ingredient[]>('GET', '/ingredients'));
  const usable = (ingredients.data ?? []).filter((i) => i.active && i.id !== subRecipe?.id);
  const unitOf = (id: string) => (ingredients.data ?? []).find((i) => i.id === id)?.baseUnit ?? 'g';
  const initial: { ingredientId: string; quantity: string; unit: string; removable: boolean }[] = variant
    ? variant.recipe.map((l) => ({ ingredientId: l.ingredientId, quantity: String(Number(l.quantity)), unit: l.unit, removable: l.removable }))
    : (subRecipe?.lines ?? []).map((l) => ({ ingredientId: l.ingredientId, quantity: String(Number(l.quantity)), unit: '', removable: false }));
  const [lines, setLines] = useState(initial.length ? initial : [{ ingredientId: '', quantity: '', unit: '', removable: false }]);
  const [yieldQty, setYieldQty] = useState(subRecipe?.yieldQty ? String(Number(subRecipe.yieldQty)) : '');
  const unit = (l: { ingredientId: string; unit: string }) => l.unit || unitOf(l.ingredientId);

  const save = async () => {
    const body = {
      lines: lines.map((l) => ({
        ingredientId: l.ingredientId, quantity: String(toBase(parseNum(l.quantity), unit(l))),
        ...(subRecipe ? {} : { removable: l.removable }),
      })),
      ...(subRecipe ? { yieldQty: String(parseNum(yieldQty)) } : {}),
    };
    const ok = await run(() => subRecipe ? api('PUT', `/ingredients/${subRecipe.id}/recipe`, body) : api('PUT', `/variants/${variant!.id}/recipe`, body), t('menu.recipeSaved'));
    if (ok !== undefined) onClose();
  };
  const valid = lines.length > 0 && lines.every((l) => l.ingredientId && parseNum(l.quantity) > 0) && (!subRecipe || parseNum(yieldQty) > 0);

  return (
    <Dialog wide title={subRecipe ? t('menu.subRecipeOf', { name: subRecipe.name }) : t('menu.recipeOf', { name: `${item?.name} · ${variant?.name}` })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('menu.saveVersion')}</button></>
    }>
      {!ingredients.data ? <Loading /> : (
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>{t('menu.recipeHint')}</p>
          {subRecipe && (
            <Field label={t('menu.yield', { unit: t(unitKey(subRecipe.baseUnit)) })}>
              <input className="input num" inputMode="decimal" value={yieldQty} onChange={(e) => setYieldQty(e.target.value)} />
            </Field>
          )}
          {lines.map((l, i) => {
            const set = (patch: Partial<typeof l>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...patch } : x)));
            return (
              <div key={i} className="row wrap">
                <select className="input grow" value={l.ingredientId} onChange={(e) => set({ ingredientId: e.target.value, unit: unitOf(e.target.value) })}>
                  <option value="">{t('menu.pickIngredient')}</option>
                  {usable.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
                </select>
                <input className="input num" style={{ width: 110 }} inputMode="decimal" value={l.quantity} placeholder="0" onChange={(e) => set({ quantity: e.target.value })} />
                <select className="input" style={{ width: 90 }} value={unit(l)} onChange={(e) => set({ unit: e.target.value })}>
                  {(UNITS_FOR[unitOf(l.ingredientId)] ?? ['g']).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}
                </select>
                {!subRecipe && <label className="check small"><input type="checkbox" checked={l.removable} onChange={(e) => set({ removable: e.target.checked })} />{t('menu.removable')}</label>}
                <button className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={t('common.remove')}>✕</button>
              </div>
            );
          })}
          <button className="btn ghost" onClick={() => setLines([...lines, { ingredientId: '', quantity: '', unit: '', removable: false }])}>+ {t('menu.addIngredient')}</button>
          {variant && variant.cost != null && <div className="muted small">{t('menu.currentCost')} <Money value={variant.cost} /> · {t('menu.version', { n: variant.recipeVersion ?? 0 })}</div>}
        </div>
      )}
    </Dialog>
  );
}

/** Adds an extra (+ cheese, priced) or a removal (no onions) to an item; stock follows the ingredient. */
function OptionDialog({ item, onClose }: { item: Item; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const ingredients = useLoad(() => api<Ingredient[]>('GET', '/ingredients'));
  const [name, setName] = useState('');
  const [kind, setKind] = useState<'ADD' | 'REMOVE'>('ADD');
  const [ingredientId, setIngredientId] = useState('');
  const [quantity, setQuantity] = useState('');
  const [unit, setUnit] = useState('g');
  const [price, setPrice] = useState('0');
  const base = ingredients.data?.find((i) => i.id === ingredientId)?.baseUnit ?? 'g';
  const save = async () => {
    const option = {
      name: name.trim(), kind,
      ...(ingredientId ? { ingredientId, quantity: String(kind === 'ADD' && quantity ? toBase(parseNum(quantity), unit) : 0) } : {}),
      priceDelta: (kind === 'ADD' ? parseNum(price) || 0 : 0).toFixed(2),
    };
    const ok = await run(() => api('PATCH', `/items/${item.id}`, { options: [option] }), t('common.saved'));
    if (ok !== undefined) onClose();
  };
  return (
    <Dialog title={t('menu.addOptionTo', { name: item.name })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <div className="row">
          <button className={`btn grow${kind === 'ADD' ? ' selected' : ''}`} onClick={() => setKind('ADD')}>{t('menu.optionAdd')}</button>
          <button className={`btn grow${kind === 'REMOVE' ? ' selected' : ''}`} onClick={() => setKind('REMOVE')}>{t('menu.optionRemove')}</button>
        </div>
        <Field label={t('common.name')}><input className="input" maxLength={60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        <Field label={t('menu.optionIngredient')} hint={t('menu.optionIngredientHint')}>
          <select className="input" value={ingredientId} onChange={(e) => { setIngredientId(e.target.value); setUnit(ingredients.data?.find((i) => i.id === e.target.value)?.baseUnit ?? 'g'); }}>
            <option value="">—</option>
            {(ingredients.data ?? []).filter((i) => i.active).map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
          </select>
        </Field>
        {ingredientId && kind === 'ADD' && (
          <div className="row">
            <Field label={t('order.quantity')}><input className="input num" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
            <Field label={t('common.unit')}>
              <select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>{(UNITS_FOR[base] ?? ['g']).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}</select>
            </Field>
          </div>
        )}
        {kind === 'ADD' && <Field label={t('menu.priceDelta')}><input className="input num" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} /></Field>}
      </div>
    </Dialog>
  );
}
