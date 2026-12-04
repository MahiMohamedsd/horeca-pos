/**
 * Ingredients (FR-CAT-02, STK-05, STK-06): reference unit, purchase cost, how stock is
 * followed (automatic by recipe, or manual checks), alert threshold, and sub-recipes such as
 * dough or sauces with their own recipe and yield.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { formatMoney, formatQty } from '../../lib/money';
import { RecipeDialog, UNITS_FOR } from './Menu';

export interface IngredientView {
  id: string;
  name: string;
  baseUnit: 'G' | 'ML' | 'UNIT';
  tracking: 'AUTOMATIC' | 'MANUAL';
  subRecipe: boolean;
  unitCost: number | null;
  lowThreshold: number | null;
  active: boolean;
  recipeVersion: number | null;
  yieldQuantity: number | null;
  recipe: { ingredientId: string; ingredient: string; quantity: number; unit: string; removable: boolean }[];
}

/** Costs are stored per gram, millilitre or unit; people read them per kilo or litre. */
export function costLabel(i: IngredientView, lang: string, t: (k: string) => string): string {
  if (i.unitCost == null) return '';
  const factor = i.baseUnit === 'UNIT' ? 1 : 1000;
  const per = i.baseUnit === 'G' ? 'KG' : i.baseUnit === 'ML' ? 'L' : 'UNIT';
  return `${formatMoney(i.unitCost * factor, lang)} / ${t(`unit.${per}`)}`;
}

export function Ingredients() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const list = useLoad(() => api<IngredientView[]>('GET', '/api/ingredients'));
  const [editing, setEditing] = useState<IngredientView | 'new' | null>(null);
  const [recipe, setRecipe] = useState<IngredientView | null>(null);
  const [history, setHistory] = useState<IngredientView | null>(null);
  const [schedule, setSchedule] = useState<IngredientView | null>(null);
  const [filter, setFilter] = useState('');
  if (list.error) return <LoadError error={list.error} retry={list.reload} />;
  if (!list.data) return <Loading />;
  const shown = list.data.filter((i) => i.name.toLowerCase().includes(filter.trim().toLowerCase()));
  const close = () => { setEditing(null); setRecipe(null); setSchedule(null); void list.reload(); };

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
                    {i.name} {i.subRecipe && <span className="badge info">{t('ingredients.subRecipe')}</span>} {!i.active && <span className="badge">{t('common.inactive')}</span>}
                  </td>
                  <td>{t(`tracking.${i.tracking}`)}</td>
                  <td className="n">{i.unitCost == null ? <span className="muted">—</span> : costLabel(i, lang, t)}</td>
                  <td className="n">{i.lowThreshold == null ? '' : `${formatQty(i.lowThreshold, lang)} ${t(`unit.${i.baseUnit}`)}`}</td>
                  <td className="end">
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {i.subRecipe && <button className="btn ghost small" onClick={() => setRecipe(i)}>{t('menu.editRecipe')}</button>}
                      {i.tracking === 'MANUAL' && <button className="btn ghost small" onClick={() => setSchedule(i)}>{t('ingredients.schedule')}</button>}
                      {has('PURCHASES') && !i.subRecipe && <button className="btn ghost small" onClick={() => setHistory(i)}>{t('ingredients.prices')}</button>}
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
      {recipe && <RecipeDialog subRecipe={recipe} onClose={close} />}
      {history && <PriceHistory ingredient={history} onClose={() => setHistory(null)} />}
      {schedule && <ScheduleDialog ingredient={schedule} onClose={close} />}
    </div>
  );
}

function IngredientDialog({ value, onClose }: { value?: IngredientView; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [name, setName] = useState(value?.name ?? '');
  const [baseUnit, setBaseUnit] = useState<'G' | 'ML' | 'UNIT'>(value?.baseUnit ?? 'G');
  const [tracking, setTracking] = useState(value?.tracking ?? 'AUTOMATIC');
  const [subRecipe, setSubRecipe] = useState(value?.subRecipe ?? false);
  const [cost, setCost] = useState('');
  const [costPer, setCostPer] = useState(baseUnit === 'G' ? 'KG' : baseUnit === 'ML' ? 'L' : 'UNIT');
  const [threshold, setThreshold] = useState(value?.lowThreshold != null ? String(value.lowThreshold) : '');
  const [active, setActive] = useState(value?.active ?? true);
  const save = async () => {
    const body: Record<string, unknown> = {
      name: name.trim(), tracking, lowThreshold: threshold ? Number(threshold.replace(',', '.')) : null, active,
    };
    if (!value) { body.baseUnit = baseUnit; body.subRecipe = subRecipe; }
    if (cost && !subRecipe) body.cost = { amount: Number(cost.replace(',', '.')), per: costPer };
    const ok = await run(() => value ? api('PATCH', `/api/ingredients/${value.id}`, body) : api('POST', '/api/ingredients', body), t('common.saved'));
    if (ok !== undefined) onClose();
  };
  return (
    <Dialog title={value ? value.name : t('ingredients.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim()} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {!value && (
          <div className="grid">
            <Field label={t('ingredients.baseUnit')} hint={t('ingredients.baseUnitHint')}>
              <select className="input" value={baseUnit} onChange={(e) => { const u = e.target.value as 'G' | 'ML' | 'UNIT'; setBaseUnit(u); setCostPer(u === 'G' ? 'KG' : u === 'ML' ? 'L' : 'UNIT'); }}>
                <option value="G">{t('unit.G')}</option><option value="ML">{t('unit.ML')}</option><option value="UNIT">{t('unit.UNIT')}</option>
              </select>
            </Field>
            <label className="check"><input type="checkbox" checked={subRecipe} onChange={(e) => setSubRecipe(e.target.checked)} />{t('ingredients.isSubRecipe')}</label>
          </div>
        )}
        <Field label={t('ingredients.tracking')}>
          <select className="input" value={tracking} onChange={(e) => setTracking(e.target.value as 'AUTOMATIC' | 'MANUAL')}>
            <option value="AUTOMATIC">{t('tracking.AUTOMATIC')}</option><option value="MANUAL">{t('tracking.MANUAL')}</option>
          </select>
        </Field>
        <span className="muted small">{t(`tracking.hint.${tracking}`)}</span>
        {!subRecipe && (
          <div className="row">
            <Field label={value?.unitCost != null ? t('ingredients.newCost') : t('ingredients.cost')}>
              <input className="input num" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
            </Field>
            <Field label={t('ingredients.per')}>
              <select className="input" value={costPer} onChange={(e) => setCostPer(e.target.value)}>
                {(UNITS_FOR[value?.baseUnit ?? baseUnit] ?? []).map((u) => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}
              </select>
            </Field>
          </div>
        )}
        <Field label={t('ingredients.thresholdIn', { unit: t(`unit.${value?.baseUnit ?? baseUnit}`) })}>
          <input className="input num" inputMode="decimal" value={threshold} onChange={(e) => setThreshold(e.target.value)} />
        </Field>
        {value && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

function PriceHistory({ ingredient, onClose }: { ingredient: IngredientView; onClose(): void }) {
  const { t, lang } = useI18n();
  const points = useLoad(() => api<{ purchasedOn: string; supplier: string; quantity: number; unitCost: number }[]>('GET', `/api/ingredients/${ingredient.id}/price-history`));
  const factor = ingredient.baseUnit === 'UNIT' ? 1 : 1000;
  return (
    <Dialog title={t('ingredients.pricesOf', { name: ingredient.name })} onClose={onClose}>
      {!points.data ? <Loading /> : points.data.length === 0 ? <Empty>{t('ingredients.noPurchases')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('purchases.supplier')}</th><th className="n">{t('order.quantity')}</th><th className="n">{t('ingredients.cost')}</th></tr></thead>
            <tbody>
              {points.data.map((p, i) => (
                <tr key={i}><td>{p.purchasedOn}</td><td>{p.supplier}</td><td className="n">{formatQty(p.quantity, lang)} {t(`unit.${ingredient.baseUnit}`)}</td><td className="n"><Money value={p.unitCost * factor} /></td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}

function ScheduleDialog({ ingredient, onClose }: { ingredient: IngredientView; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [frequency, setFrequency] = useState('DAILY');
  const [mode, setMode] = useState('STATE');
  return (
    <Dialog title={t('ingredients.scheduleOf', { name: ingredient.name })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy} onClick={async () => {
        if (await run(() => api('PUT', `/api/ingredients/${ingredient.id}/check-schedule`, { frequency, mode }), t('common.saved')) !== undefined) onClose();
      }}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('ingredients.frequency')}>
          <select className="input" value={frequency} onChange={(e) => setFrequency(e.target.value)}>
            <option value="DAILY">{t('frequency.DAILY')}</option><option value="WEEKLY">{t('frequency.WEEKLY')}</option>
          </select>
        </Field>
        <Field label={t('ingredients.checkMode')}>
          <select className="input" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="STATE">{t('checkMode.STATE')}</option><option value="QUANTITY">{t('checkMode.QUANTITY')}</option><option value="BOTH">{t('checkMode.BOTH')}</option>
          </select>
        </Field>
      </div>
    </Dialog>
  );
}
