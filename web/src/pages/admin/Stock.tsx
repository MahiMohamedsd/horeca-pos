/**
 * Stock (STK-01 to STK-08, INV): live levels with low and below-zero flags, quick delivery,
 * physical count, declared losses to confirm or reject, manual checks, sub-recipe production,
 * the "fix later" tasks left by a manager stock override, and each ingredient's journal.
 * Every change goes through the movement journal, never by editing a level.
 */
import { useState } from 'react';
import { Confirm, Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { formatQty } from '../../lib/money';
import { UNITS_FOR, parseNum, toBase, unitKey } from '../../lib/units';
import type { IngredientView } from './Ingredients';

interface Level { id: string; name: string; unit: string; tracking: 'AUTO' | 'MANUAL'; quantity: string; negative: boolean; low: boolean; avgCost: string }
interface LossView { id: string; origin: string; status: string; description: string; ingredientId: string | null; quantity: string | null; value: string; reason: string | null; declaredAt: string }
interface Task { id: string; ingredientIds: string[]; reason: string; createdAt: string; task: 'OPEN' | 'RESOLVED'; resolvedAt: string | null }
interface Movement { id: string; kind: string; quantity: string; unitCost: string; note: string | null; at: string; refType: string | null }

type Tab = 'levels' | 'tasks' | 'losses';
type Action = 'receive' | 'count' | 'loss' | 'production' | 'check';
const LOSS_ORIGINS = ['BREAKAGE', 'EXPIRED', 'OTHER'] as const;
const dateTime = (iso: string, lang: string) => new Date(iso).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang);

export function Stock() {
  const { t } = useI18n();
  const [tab, setTab] = useState<Tab>('levels');
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.stock')}</h1></div>
      <div className="chips">
        {(['levels', 'tasks', 'losses'] as Tab[]).map((x) => (
          <button key={x} className={`chip${tab === x ? ' active' : ''}`} onClick={() => setTab(x)}>{t(`stock.tab.${x}`)}</button>
        ))}
      </div>
      {tab === 'levels' && <Levels />}
      {tab === 'tasks' && <Tasks />}
      {tab === 'losses' && <Losses />}
    </div>
  );
}

function Levels() {
  const { t, lang } = useI18n();
  const levels = useLoad(() => api<Level[]>('GET', '/stock'));
  const ingredients = useLoad(() => api<IngredientView[]>('GET', '/ingredients'));
  const [action, setAction] = useState<{ kind: Action; level?: Level } | null>(null);
  const [journal, setJournal] = useState<Level | null>(null);
  if (levels.error) return <LoadError error={levels.error} retry={levels.reload} />;
  if (!levels.data) return <Loading />;
  const active = (ingredients.data ?? []).filter((i) => i.active);
  const subRecipes = active.filter((i) => i.isSubRecipe);
  const optionsFor = (kind: Action) => (kind === 'production' ? subRecipes : kind === 'receive' ? active.filter((i) => !i.isSubRecipe) : active)
    .map((i) => ({ id: i.id, name: i.name, unit: i.baseUnit }));
  return (
    <div className="stack">
      <div className="row wrap">
        <button className="btn primary" onClick={() => setAction({ kind: 'receive' })}>{t('stock.receive')}</button>
        <button className="btn" onClick={() => setAction({ kind: 'count' })}>{t('stock.count')}</button>
        <button className="btn" onClick={() => setAction({ kind: 'loss' })}>{t('stock.declareLoss')}</button>
        {subRecipes.length > 0 && <button className="btn" onClick={() => setAction({ kind: 'production' })}>{t('stock.produce')}</button>}
      </div>
      {levels.data.length === 0 ? <Empty>{t('stock.empty')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('stock.ingredient')}</th><th className="n">{t('stock.level')}</th><th>{t('ingredients.tracking')}</th><th /></tr></thead>
            <tbody>
              {levels.data.map((l) => (
                <tr key={l.id}>
                  <td>
                    {l.name} {l.negative ? <span className="badge bad">{t('stock.negative')}</span> : l.low && <span className="badge warn">{t('stock.low')}</span>}
                  </td>
                  <td className="n" style={l.negative ? { color: 'var(--bad)' } : undefined}>{formatQty(Number(l.quantity), lang)} {t(unitKey(l.unit))}</td>
                  <td className="small">{t(`tracking.${l.tracking === 'AUTO' ? 'AUTOMATIC' : 'MANUAL'}`)}</td>
                  <td className="end">
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {l.tracking === 'MANUAL' && <button className="btn ghost small" onClick={() => setAction({ kind: 'check', level: l })}>{t('stock.check')}</button>}
                      <button className="btn ghost small" onClick={() => setAction({ kind: 'count', level: l })}>{t('stock.count')}</button>
                      <button className="btn ghost small" onClick={() => setJournal(l)}>{t('stock.tab.journal')}</button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {action?.kind === 'check' && action.level && <CheckDialog level={action.level} onClose={() => { setAction(null); void levels.reload(); }} />}
      {action && action.kind !== 'check' && (
        <QuantityDialog kind={action.kind} level={action.level} options={optionsFor(action.kind)} onClose={() => { setAction(null); void levels.reload(); }} />
      )}
      {journal && <JournalDialog level={journal} onClose={() => setJournal(null)} />}
    </div>
  );
}

/** Delivery (feeds stock and average cost), count (sets the level), loss declaration or production. */
function QuantityDialog({ kind, level, options, onClose }: {
  kind: Exclude<Action, 'check'>;
  level?: Level;
  options: { id: string; name: string; unit: string }[];
  onClose(): void;
}) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [ingredientId, setIngredientId] = useState(level?.id ?? '');
  const [quantity, setQuantity] = useState('');
  const base = options.find((o) => o.id === ingredientId)?.unit ?? level?.unit ?? 'g';
  const [unit, setUnit] = useState(base);
  const [cost, setCost] = useState('');
  const [origin, setOrigin] = useState<(typeof LOSS_ORIGINS)[number]>('BREAKAGE');
  const [text, setText] = useState('');
  const qty = parseNum(quantity);
  const inBase = String(toBase(qty, unit));

  const save = async () => {
    const call = kind === 'receive'
      ? api('POST', '/stock/receipts', { ingredientId, quantity: String(qty), unit, ...(cost.trim() ? { unitCost: String(parseNum(cost)) } : {}) })
      : kind === 'count'
        ? api('POST', '/inventories', { lines: [{ ingredientId, counted: inBase, ...(text.trim() ? { reason: text.trim() } : {}) }] })
        : kind === 'loss'
          ? api('POST', '/losses', { origin, description: text.trim(), ingredientId, quantity: inBase })
          : api('POST', '/stock/productions', { ingredientId, quantity: inBase });
    if (await run(() => call, t(kind === 'loss' ? 'stock.lossDeclared' : 'common.saved')) !== undefined) onClose();
  };
  const valid = ingredientId && Number.isFinite(qty) && (kind === 'count' ? qty >= 0 : qty > 0) && (kind !== 'loss' || text.trim().length >= 3);
  const title = { receive: 'stock.receive', count: 'stock.count', loss: 'stock.declareLoss', production: 'stock.produce' }[kind];
  return (
    <Dialog title={t(title)} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('stock.ingredient')}>
          <select className="input" value={ingredientId} onChange={(e) => { setIngredientId(e.target.value); setUnit(options.find((o) => o.id === e.target.value)?.unit ?? 'g'); }}>
            <option value="" />
            {options.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}
          </select>
        </Field>
        <div className="row">
          <Field label={kind === 'count' ? t('stock.countedQty') : t('order.quantity')}><input className="input num" inputMode="decimal" value={quantity} onChange={(e) => setQuantity(e.target.value)} /></Field>
          <Field label={t('common.unit')}><select className="input" value={unit} onChange={(e) => setUnit(e.target.value)}>{(UNITS_FOR[base] ?? []).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}</select></Field>
        </div>
        {kind === 'receive' && (
          <Field label={t('stock.unitCost', { unit: t(unitKey(unit)) })} hint={t('stock.unitCostHint')}>
            <input className="input num" inputMode="decimal" value={cost} onChange={(e) => setCost(e.target.value)} />
          </Field>
        )}
        {kind === 'production' && <span className="muted small">{t('stock.produceHint')}</span>}
        {kind === 'loss' && (
          <Field label={t('stock.lossOrigin')}>
            <select className="input" value={origin} onChange={(e) => setOrigin(e.target.value as typeof origin)}>
              {LOSS_ORIGINS.map((o) => <option key={o} value={o}>{t(`loss.origin.${o}`)}</option>)}
            </select>
          </Field>
        )}
        {(kind === 'count' || kind === 'loss') && (
          <Field label={kind === 'count' ? t('stock.note') : t('stock.description')}><input className="input" maxLength={200} value={text} onChange={(e) => setText(e.target.value)} /></Field>
        )}
      </div>
    </Dialog>
  );
}

/** Manual check of an item followed by hand (oil, napkins): OK, low or out (STK-05). */
function CheckDialog({ level, onClose }: { level: Level; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const record = async (state: 'OK' | 'LOW' | 'OUT') => {
    if (await run(() => api('POST', '/stock/checks', { ingredientId: level.id, state }), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={`${t('stock.check')} · ${level.name}`} onClose={onClose}>
      <div className="row">
        {(['OK', 'LOW', 'OUT'] as const).map((s) => (
          <button key={s} disabled={busy} className={`btn grow${s === 'OUT' ? ' danger' : ''}`} onClick={() => record(s)}>{t(`stock.state.${s}`)}</button>
        ))}
      </div>
    </Dialog>
  );
}

/**
 * Sales a manager allowed with too little stock ("allow anyway, fix later"). A task closes by
 * itself as soon as a delivery or a count brings every ingredient back to zero or above.
 */
function Tasks() {
  const { t, lang } = useI18n();
  const tasks = useLoad(() => api<Task[]>('GET', '/stock/overrides'));
  const ingredients = useLoad(() => api<IngredientView[]>('GET', '/ingredients'));
  if (tasks.error) return <LoadError error={tasks.error} retry={tasks.reload} />;
  if (!tasks.data) return <Loading />;
  const name = (id: string) => ingredients.data?.find((i) => i.id === id)?.name ?? '…';
  const open = tasks.data.filter((x) => x.task === 'OPEN');
  return (
    <div className="stack">
      <p className="muted" style={{ margin: 0 }}>{t('stock.tasksHint')}</p>
      {tasks.data.length === 0 ? <Empty>{t('stock.noTasks')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('stock.ingredient')}</th><th>{t('common.reason')}</th><th>{t('common.status')}</th></tr></thead>
            <tbody>
              {[...open, ...tasks.data.filter((x) => x.task !== 'OPEN')].map((x) => (
                <tr key={x.id}>
                  <td className="muted">{dateTime(x.createdAt, lang)}</td>
                  <td>{x.ingredientIds.map(name).join(', ')}</td>
                  <td className="small">{x.reason}</td>
                  <td>{x.task === 'OPEN' ? <span className="badge warn">{t('stock.taskOpen')}</span> : <span className="badge ok">{t('stock.taskResolved')}</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Losses() {
  const { t, lang } = useI18n();
  const losses = useLoad(() => api<LossView[]>('GET', '/losses?status=DECLARED'));
  const ingredients = useLoad(() => api<IngredientView[]>('GET', '/ingredients'));
  const { run } = useAction();
  const [rejecting, setRejecting] = useState<LossView | null>(null);
  if (losses.error) return <LoadError error={losses.error} retry={losses.reload} />;
  if (!losses.data) return <Loading />;
  if (losses.data.length === 0) return <Empty>{t('stock.noPendingLosses')}</Empty>;
  const ing = (id: string | null) => ingredients.data?.find((i) => i.id === id);
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>{t('common.date')}</th><th>{t('stock.lossOrigin')}</th><th>{t('stock.description')}</th><th className="n">{t('stock.value')}</th><th /></tr></thead>
        <tbody>
          {losses.data.map((l) => (
            <tr key={l.id}>
              <td>{dateTime(l.declaredAt, lang)}</td>
              <td>{t(`loss.origin.${l.origin}`)}</td>
              <td>{l.description}{l.quantity && ing(l.ingredientId) ? ` · ${ing(l.ingredientId)!.name} ${formatQty(Number(l.quantity), lang)} ${t(unitKey(ing(l.ingredientId)!.baseUnit))}` : ''}</td>
              <td className="n">{Number(l.value) ? <Money value={l.value} /> : '—'}</td>
              <td className="end">
                <div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button className="btn small primary" onClick={() => run(() => api('POST', `/losses/${l.id}/decide`, { decision: 'CONFIRMED' }), t('stock.lossConfirmed')).then(losses.reload)}>{t('common.confirm')}</button>
                  <button className="btn small danger" onClick={() => setRejecting(l)}>{t('stock.reject')}</button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rejecting && <Confirm title={t('stock.rejectLoss')} needReason danger onClose={() => setRejecting(null)}
        onConfirm={async (reason) => { await api('POST', `/losses/${rejecting.id}/decide`, { decision: 'REJECTED', reason }); void losses.reload(); }} />}
    </div>
  );
}

/** Every movement of one ingredient, newest first: the level is always their sum. */
function JournalDialog({ level, onClose }: { level: Level; onClose(): void }) {
  const { t, lang } = useI18n();
  const moves = useLoad(() => api<Movement[]>('GET', `/stock/${level.id}/movements`));
  return (
    <Dialog wide title={`${t('stock.tab.journal')} · ${level.name}`} onClose={onClose}>
      {!moves.data ? <Loading /> : moves.data.length === 0 ? <Empty>{t('stock.noMovements')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('stock.kind')}</th><th className="n">{t('order.quantity')}</th><th>{t('stock.note')}</th></tr></thead>
            <tbody>
              {moves.data.map((m) => {
                const q = Number(m.quantity);
                return (
                  <tr key={m.id}>
                    <td className="muted">{dateTime(m.at, lang)}</td>
                    <td>{t(`movement.${m.kind}`)}</td>
                    <td className="n" style={{ color: q < 0 ? 'var(--bad)' : 'var(--ok)' }}>{q > 0 ? '+' : ''}{formatQty(q, lang)} {t(unitKey(level.unit))}</td>
                    <td className="small">{m.note}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Dialog>
  );
}
