/**
 * Stock (STK-01 to STK-08): live levels with low-stock flags, counts, declared losses to
 * confirm or reject, manual checks that are due, sub-recipe production and the movement
 * journal. Every change goes through the backend journal, never by editing a level.
 */
import { useState } from 'react';
import { Confirm, Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { formatQty } from '../../lib/money';
import type { IngredientView } from './Ingredients';
import { UNITS_FOR } from './Menu';

interface Level { ingredientId: string; name: string; unit: string; tracking: string; quantity: number; lowThreshold: number | null; low: boolean }
interface LossView { id: string; origin: string; status: string; description: string; quantity: number; value: number | null; reason: string | null; declaredAt: string }
interface DueCheck { ingredientId: string; ingredient: string; frequency: string; mode: string; lastCheckedAt: string | null; lastState: string | null }
interface Movement { id: number; ingredient: string; kind: string; quantity: number; unitCost: number | null; note: string | null; at: string }

type Tab = 'levels' | 'losses' | 'checks' | 'journal';

export function Stock() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('levels');
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.stock')}</h1></div>
      <div className="chips">
        {(['levels', 'losses', 'checks', 'journal'] as Tab[]).map((x) => (
          <button key={x} className={`chip${tab === x ? ' active' : ''}`} onClick={() => setTab(x)}>{t(`stock.tab.${x}`)}</button>
        ))}
      </div>
      {tab === 'levels' && <Levels />}
      {tab === 'losses' && <Losses />}
      {tab === 'checks' && <Checks />}
      {tab === 'journal' && <Journal />}
    </div>
  );
}

function Levels() {
  const { t, lang } = useI18n();
  const levels = useLoad(() => api<Level[]>('GET', '/api/stock'));
  const ingredients = useLoad(() => api<IngredientView[]>('GET', '/api/ingredients'));
  const [action, setAction] = useState<{ kind: 'count' | 'loss' | 'production'; level?: Level } | null>(null);
  if (levels.error) return <LoadError error={levels.error} retry={levels.reload} />;
  if (!levels.data) return <Loading />;
  const subRecipes = (ingredients.data ?? []).filter((i) => i.subRecipe && i.active);
  return (
    <div className="stack">
      <div className="row wrap">
        <button className="btn" onClick={() => setAction({ kind: 'count' })}>{t('stock.count')}</button>
        <button className="btn" onClick={() => setAction({ kind: 'loss' })}>{t('stock.declareLoss')}</button>
        {subRecipes.length > 0 && <button className="btn" onClick={() => setAction({ kind: 'production' })}>{t('stock.produce')}</button>}
      </div>
      {levels.data.length === 0 ? <Empty>{t('stock.empty')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('stock.ingredient')}</th><th className="n">{t('stock.level')}</th><th className="n">{t('ingredients.threshold')}</th><th /></tr></thead>
            <tbody>
              {levels.data.map((l) => (
                <tr key={l.ingredientId}>
                  <td>{l.name} {l.low && <span className="badge bad">{t('stock.low')}</span>}</td>
                  <td className="n">{formatQty(l.quantity, lang)} {t(`unit.${l.unit}`)}</td>
                  <td className="n">{l.lowThreshold == null ? '' : formatQty(l.lowThreshold, lang)}</td>
                  <td className="end"><button className="btn ghost small" onClick={() => setAction({ kind: 'count', level: l })}>{t('stock.count')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {action && (
        <QuantityDialog kind={action.kind} level={action.level}
          options={action.kind === 'production' ? subRecipes.map((s) => ({ id: s.id, name: s.name, unit: s.baseUnit })) : (ingredients.data ?? []).filter((i) => i.active).map((i) => ({ id: i.id, name: i.name, unit: i.baseUnit }))}
          onClose={() => { setAction(null); void levels.reload(); }} />
      )}
    </div>
  );
}

/** Count (sets the level), loss declaration (to be confirmed) or production of a sub-recipe. */
function QuantityDialog({ kind, level, options, onClose }: {
  kind: 'count' | 'loss' | 'production';
  level?: Level;
  options: { id: string; name: string; unit: string }[];
  onClose(): void;
}) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [ingredientId, setIngredientId] = useState(level?.ingredientId ?? '');
  const [quantity, setQuantity] = useState('');
  const base = options.find((o) => o.id === ingredientId)?.unit ?? level?.unit ?? 'G';
  const [unit, setUnit] = useState(base);
  const [reason, setReason] = useState('');
  const path = kind === 'count' ? '/api/stock/counts' : kind === 'loss' ? '/api/losses' : '/api/productions';
  const save = async () => {
    const body = { ingredientId, quantity: Number(quantity.replace(',', '.')), unit, [kind === 'count' ? 'note' : 'reason']: reason.trim() || null };
    if (await run(() => api('POST', path, body), t(kind === 'loss' ? 'stock.lossDeclared' : 'common.saved')) !== undefined) onClose();
  };
  const valid = ingredientId && quantity !== '' && Number(quantity.replace(',', '.')) >= (kind === 'count' ? 0 : 0.0001) && (kind !== 'loss' || reason.trim());
  return (
    <Dialog title={t(kind === 'count' ? 'stock.count' : kind === 'loss' ? 'stock.declareLoss' : 'stock.produce')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('stock.ingredient')}>
          <select className="input" value={ingredientId} onChange={(e) => { setIngredientId(e.target.value); setUnit(options.find((o) => o.id === e.target.value)?.unit ?? 'G'); }}>
            <option value="" />
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <div className="row">
          <Field label={kind === 'count' ? t('stock.countedQty') : t('order.quantity')}><input className="input num" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label={t('common.unit')}><select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>{(UNITS_FOR[base] ?? []).map((u) => <option key={u} value={u}>{t(`unit.${u}`)}</option>)}</select></Field>
        </div>
        {kind === 'production' && <span className="muted small">{t('stock.produceHint')}</span>}
        <Field label={kind === 'count' ? t('stock.note') : t('common.reason')}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

function Losses() {
  const { t, lang } = useI18n();
  const losses = useLoad(() => api<LossView[]>('GET', '/api/losses/pending'));
  const { run } = useAction();
  const [rejecting, setRejecting] = useState<LossView | null>(null);
  if (!losses.data) return <Loading />;
  if (losses.data.length === 0) return <Empty>{t('stock.noPendingLosses')}</Empty>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>{t('common.date')}</th><th>{t('stock.lossOrigin')}</th><th>{t('stock.description')}</th><th className="n">{t('stock.value')}</th><th>{t('common.reason')}</th><th /></tr></thead>
        <tbody>
          {losses.data.map((l) => (
            <tr key={l.id}>
              <td>{new Date(l.declaredAt).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</td>
              <td>{t(`loss.origin.${l.origin}`)}</td>
              <td>{l.description} · {formatQty(l.quantity, lang)}</td>
              <td className="n">{l.value == null ? '—' : <Money value={l.value} />}</td>
              <td>{l.reason}</td>
              <td className="end">
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn small primary" onClick={() => run(() => api('POST', `/api/losses/${l.id}/confirm`), t('stock.lossConfirmed')).then(losses.reload)}>{t('common.confirm')}</button>
                  <button className="btn small danger" onClick={() => setRejecting(l)}>{t('stock.reject')}</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rejecting && <Confirm title={t('stock.rejectLoss')} needReason danger onClose={() => setRejecting(null)}
        onConfirm={async (reason) => { await api('POST', `/api/losses/${rejecting.id}/reject`, { reason }); void losses.reload(); }} />}
    </div>
  );
}

function Checks() {
  const { t, lang } = useI18n();
  const due = useLoad(() => api<DueCheck[]>('GET', '/api/stock/checks/due'));
  const { run } = useAction();
  if (!due.data) return <Loading />;
  if (due.data.length === 0) return <Empty>{t('stock.noChecksDue')}</Empty>;
  const record = (d: DueCheck, state: string) => run(() => api('POST', '/api/stock/checks', { ingredientId: d.ingredientId, state }), t('common.saved')).then(due.reload);
  return (
    <div className="stack">
      {due.data.map((d) => (
        <div key={d.ingredientId} className="card flat row wrap between">
          <div>
            <b>{d.ingredient}</b>
            <div className="muted small">{t(`frequency.${d.frequency}`)} · {d.lastCheckedAt ? `${t('stock.lastCheck')} ${new Date(d.lastCheckedAt).toLocaleDateString(lang === 'ar' ? 'ar-DZ' : lang)}` : t('stock.neverChecked')}</div>
          </div>
          <div className="row">
            {['AVAILABLE', 'LOW', 'OUT'].map((s) => <button key={s} className={`btn small${s === 'OUT' ? ' danger' : ''}`} onClick={() => record(d, s)}>{t(`stock.state.${s}`)}</button>)}
          </div>
        </div>
      ))}
    </div>
  );
}

function Journal() {
  const { t, lang } = useI18n();
  const moves = useLoad(() => api<Movement[]>('GET', '/api/stock/movements?limit=300'));
  if (!moves.data) return <Loading />;
  if (moves.data.length === 0) return <Empty>{t('stock.noMovements')}</Empty>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>{t('common.date')}</th><th>{t('stock.ingredient')}</th><th>{t('stock.kind')}</th><th className="n">{t('order.quantity')}</th><th>{t('stock.note')}</th></tr></thead>
        <tbody>
          {moves.data.map((m) => (
            <tr key={m.id}>
              <td className="muted">{new Date(m.at).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</td>
              <td>{m.ingredient}</td>
              <td>{t(`movement.${m.kind}`)}</td>
              <td className="n" style={{ color: m.quantity < 0 ? 'var(--bad)' : 'var(--ok)' }}>{m.quantity > 0 ? '+' : ''}{formatQty(m.quantity, lang)}</td>
              <td className="small">{m.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
