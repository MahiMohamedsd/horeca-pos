/**
 * Ingredients (CAT-02, STK-01, STK-05): base unit, weighted average cost, how stock is followed
 * (automatic by recipe, or manual checks), alert threshold, and house preparations (dough,
 * sauces) with their own recipe and yield. Data: GET /ingredients and GET /sub-recipes.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { formatMoney, formatQty } from '../../lib/money';
import { FACTOR, UNITS_FOR, parseNum, unitKey } from '../../lib/units';
import { RecipeDialog } from './Menu';

export interface IngredientView {
  id: string;
  name: string;
  baseUnit: 'g' | 'ml' | 'unit';
  tracking: 'AUTO' | 'MANUAL';
  isSubRecipe: boolean;
  avgCost: string;
  lowThreshold: string | null;
  active: boolean;
  level: { quantity: string } | null;
}
interface SubRecipe { ingredientId: string; version: number; yieldQty: string; lines: { ingredientId: string; quantity: string }[] }

/** The unit people think in for prices: kilo, litre or piece. */
export const bigUnit = (base: string) => (base === 'g' ? 'kg' : base === 'ml' ? 'l' : 'unit');

/** Costs are stored per gram, millilitre or unit; people read them per kilo or litre. */
export function costLabel(i: IngredientView, lang: string, t: (k: string) => string): string {
  const per = bigUnit(i.baseUnit);
  return `${formatMoney(Number(i.avgCost) * FACTOR[per], lang)} / ${t(unitKey(per))}`;
}

export function Ingredients() {
  const { t, lang } = useI18n();
  const { can } = useAuth();
  const list = useLoad(() => api<IngredientView[]>('GET', '/ingredients'));
  const subs = useLoad(() => api<SubRecipe[]>('GET', '/sub-recipes'));
  const [editing, setEditing] = useState<IngredientView | 'new' | null>(null);
  const [recipe, setRecipe] = useState<IngredientView | null>(null);
  const [history, setHistory] = useState<IngredientView | null>(null);
  const [filter, setFilter] = useState('');
  if (list.error) return <LoadError error={list.error} retry={list.reload} />;
  if (!list.data) return <Loading />;
  const shown = list.data.filter((i) => i.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const close = () => { setEditing(null); setRecipe(null); void list.reload(); void subs.reload(); };
  const subOf = (id: string) => subs.data?.find((s) => s.ingredientId === id);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.ingredients')}</h1>
        <div className="row">
          <input className="input" type="search" placeholder={t('common.search')} value={filter} onChange={(e) => setFilter(e.target.value)} />
          <button className="btn primary" onClick={() => setEditing('new')}>{t('ingredients.new')}</button>
        </div>
      </div>
      {shown.length === 0 ? <Empty>{t('ingredients.empty')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('ingredients.tracking')}</th><th className="n">{t('ingredients.cost')}</th><th className="n">{t('ingredients.threshold')}</th><th /></tr></thead>
            <tbody>
              {shown.map((i) => (
                <tr key={i.id}>
                  <td>
                    {i.name} {i.isSubRecipe && <span className="badge info">{t('ingredients.subRecipe')}</span>} {!i.active && <span className="badge">{t('common.inactive')}</span>}
                    {i.isSubRecipe && !subOf(i.id) && <> <span className="badge warn">{t('menu.noRecipe')}</span></>}
                  </td>
                  <td>{t(`tracking.${i.tracking === 'AUTO' ? 'AUTOMATIC' : 'MANUAL'}`)}</td>
                  <td className="n">{Number(i.avgCost) === 0 ? <span className="muted">—</span> : costLabel(i, lang, t)}</td>
                  <td className="n">{i.lowThreshold == null ? '' : `${formatQty(Number(i.lowThreshold), lang)} ${t(unitKey(i.baseUnit))}`}</td>
                  <td className="end">
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {i.isSubRecipe && <button className="btn ghost small" onClick={() => setRecipe(i)}>{t('menu.editRecipe')}</button>}
                      {can('purchases.manage') && !i.isSubRecipe && <button className="btn ghost small" onClick={() => setHistory(i)}>{t('ingredients.prices')}</button>}
                      <button className="btn ghost small" onClick={() => setEditing(i)}>{t('common.edit')}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <IngredientDialog value={editing === 'new' ? undefined : editing} onClose={close} />}
      {recipe && (
        <RecipeDialog
          subRecipe={{ id: recipe.id, name: recipe.name, baseUnit: recipe.baseUnit, lines: subOf(recipe.id)?.lines ?? [], yieldQty: subOf(recipe.id)?.yieldQty ?? null }}
          onClose={close}
        />
      )}
      {history && <PriceHistory ingredient={history} onClose={() => setHistory(null)} />}
    </div>
  );
}

function IngredientDialog({ value, onClose }: { value?: IngredientView; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [name, setName] = useState(value?.name ?? '');
  const [baseUnit, setBaseUnit] = useState<'g' | 'ml' | 'unit'>(value?.baseUnit ?? 'g');
  const [tracking, setTracking] = useState<'AUTO' | 'MANUAL'>(value?.tracking ?? 'AUTO');
  const [isSubRecipe, setSubRecipe] = useState(value?.isSubRecipe ?? false);
  const [cost, setCost] = useState('');
  const [costPer, setCostPer] = useState(bigUnit(value?.baseUnit ?? 'g'));
  const [threshold, setThreshold] = useState(value?.lowThreshold != null ? String(Number(value.lowThreshold)) : '');
  const [active, setActive] = useState(value?.active ?? true);
  const save = async () => {
    const body: Record<string, unknown> = { name: name.trim(), tracking };
    if (threshold.trim()) body.lowThreshold = String(parseNum(threshold));
    if (value) body.active = active;
    else { body.baseUnit = baseUnit; body.isSubRecipe = isSubRecipe; }
    // The cost is typed per kilo or litre; the server keeps it per base unit.
    if (cost.trim() && !isSubRecipe) body.avgCost = String(parseNum(cost) / FACTOR[costPer]);
    const ok = await run(() => value ? api('PATCH', `/ingredients/${value.id}`, body) : api('POST', '/ingredients', body), t('common.saved'));
    if (ok !== undefined) onClose();
  };
  const unit = value?.baseUnit ?? baseUnit;
  return (
    <Dialog title={value ? value.name : t('ingredients.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {!value && (
          <div className="grid">
            <Field label={t('ingredients.baseUnit')} hint={t('ingredients.baseUnitHint')}>
              <select className="input" value={baseUnit} onChange={(e) => { const u = e.target.value as 'g' | 'ml' | 'unit'; setBaseUnit(u); setCostPer(bigUnit(u)); }}>
                {(['g', 'ml', 'unit'] as const).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}
              </select>
            </Field>
            <label className="check"><input type="checkbox" checked={isSubRecipe} onChange={(e) => setSubRecipe(e.target.checked)} />{t('ingredients.isSubRecipe')}</label>
          </div>
        )}
        <Field label={t('ingredients.tracking')}>
          <select className="input" value={tracking} onChange={(e) => setTracking(e.target.value as 'AUTO' | 'MANUAL')}>
            <option value="AUTO">{t('tracking.AUTOMATIC')}</option><option value="MANUAL">{t('tracking.MANUAL')}</option>
          </select>
        </Field>
        <span className="muted small">{t(`tracking.hint.${tracking === 'AUTO' ? 'AUTOMATIC' : 'MANUAL'}`)}</span>
        {!isSubRecipe && (
          <div className="row">
            <Field label={value && Number(value.avgCost) > 0 ? t('ingredients.newCost') : t('ingredients.cost')}>
              <input className="input num" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
            </Field>
            <Field label={t('ingredients.per')}>
              <select className="input" value={costPer} onChange={(e) => setCostPer(e.target.value)}>
                {(UNITS_FOR[unit] ?? []).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}
              </select>
            </Field>
          </div>
        )}
        <Field label={t('ingredients.thresholdIn', { unit: t(unitKey(unit)) })}>
          <input className="input num" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </Field>
        {value && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

function PriceHistory({ ingredient, onClose }: { ingredient: IngredientView; onClose(): void }) {
  const { t, lang } = useI18n();
  const points = useLoad(() => api<{ purchasedOn: string; supplier: string | null; quantity: string; unitCost: string }[]>('GET', `/ingredients/${ingredient.id}/price-history`));
  const per = bigUnit(ingredient.baseUnit);
  return (
    <Dialog title={t('ingredients.pricesOf', { name: ingredient.name })} onClose={onClose}>
      {!points.data ? <Loading /> : points.data.length === 0 ? <Empty>{t('ingredients.noPurchases')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('purchases.supplier')}</th><th className="n">{t('order.quantity')}</th><th className="n">{t('ingredients.cost')} / {t(unitKey(per))}</th></tr></thead>
            <tbody>
              {points.data.map((p, i) => (
                <tr key={i}>
                  <td>{p.purchasedOn}</td><td>{p.supplier ?? '—'}</td>
                  <td className="n">{formatQty(Number(p.quantity), lang)} {t(unitKey(ingredient.baseUnit))}</td>
                  <td className="n"><Money value={Number(p.unitCost) * FACTOR[per]} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
