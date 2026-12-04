/**
 * Builds an order: menu on one side, the lines being added on the other.
 *
 * Used by the server app (table orders) and by the till (takeaway, phone, platform orders).
 * The composer only prepares lines; the parent submits them. A stable request id is kept for
 * the current draft so that a retry after a network error can never create the order twice
 * (the backend answers the same bill for the same id, AT-01).
 */
import { useMemo, useState } from 'react';
import { useI18n } from '../i18n';
import { formatMoney } from '../lib/money';
import type { DraftLine, MenuCategory, MenuItem, MenuVariant } from '../lib/types';
import { Dialog, Field, Money, Stepper } from './ui';

interface Props {
  menu: MenuCategory[];
  lines: DraftLine[];
  onChange(lines: DraftLine[]): void;
}

/** The menu grid, with category chips and a search box. */
export function MenuPicker({ menu, lines, onChange }: Props) {
  const { t, lang } = useI18n();
  const categories = useMemo(() => menu.filter((c) => c.active && c.items.some(sellable)), [menu]);
  const [category, setCategory] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const current = category ?? categories[0]?.id ?? null;

  const items = useMemo(() => {
    const q = search.trim().toLowerCase();
    const all = categories.flatMap((c) => c.items).filter((i) => i.active);
    if (q) return all.filter((i) => i.name.toLowerCase().includes(q) || (i.reference ?? '').toLowerCase().includes(q));
    return all.filter((i) => i.categoryId === current);
  }, [categories, current, search]);

  const add = (item: MenuItem, variant: MenuVariant, quantity: number, optionIds: string[], note: string) => {
    const options = item.options.filter((o) => optionIds.includes(o.id));
    const unitPrice = variant.price + options.reduce((s, o) => s + (o.priceDelta || 0), 0);
    const label = item.variants.filter((v) => v.active).length > 1 ? `${item.name} · ${variant.name}` : item.name;
    // Same product with the same options and no note: increase the quantity instead of a new line.
    const same = lines.find((l) => l.variantId === variant.id && !l.note && !note && sameSet(l.optionIds, optionIds));
    if (same) {
      onChange(lines.map((l) => (l === same ? { ...l, quantity: Math.min(999, l.quantity + quantity) } : l)));
    } else {
      onChange([...lines, {
        key: crypto.randomUUID(), variantId: variant.id, label, unitPrice, quantity, optionIds,
        optionLabels: options.map((o) => `${o.kind === 'REMOVE' ? '−' : '+'} ${o.name}`), note,
      }]);
    }
  };

  const tap = (item: MenuItem) => {
    const variants = item.variants.filter((v) => v.active);
    const options = item.options.filter((o) => o.active);
    if (variants.length === 1 && options.length === 0) add(item, variants[0], 1, [], '');
    else setPicking(item);
  };

  return (
    <div className="stack">
      <input className="input" type="search" placeholder={t('order.search')} value={search} onChange={(e) => setSearch(e.target.value)} />
      {!search && (
        <div className="chips" role="tablist">
          {categories.map((c) => (
            <button key={c.id} role="tab" aria-selected={c.id === current} className={`chip${c.id === current ? ' active' : ''}`} onClick={() => setCategory(c.id)}>
              {c.name}
            </button>
          ))}
        </div>
      )}
      <div className="menu-grid">
        {items.map((item) => {
          const prices = item.variants.filter((v) => v.active).map((v) => v.price);
          const from = prices.length ? Math.min(...prices) : null;
          return (
            <button key={item.id} className="menu-tile" disabled={!sellable(item)} onClick={() => tap(item)}>
              <b>{item.name}</b>
              <span className="muted small">
                {!item.available ? t('order.unavailable') : from === null ? '' : `${prices.length > 1 ? t('order.from') + ' ' : ''}${formatMoney(from, lang)}`}
              </span>
            </button>
          );
        })}
        {items.length === 0 && <div className="muted">{t('order.noItems')}</div>}
      </div>
      {picking && <ItemDialog item={picking} onClose={() => setPicking(null)} onAdd={(v, q, o, n) => { add(picking, v, q, o, n); setPicking(null); }} />}
    </div>
  );
}

/** Choice of size, extras/removals, quantity and kitchen note for one product. */
function ItemDialog({ item, onClose, onAdd }: {
  item: MenuItem;
  onClose(): void;
  onAdd(variant: MenuVariant, quantity: number, optionIds: string[], note: string): void;
}) {
  const { t } = useI18n();
  const variants = item.variants.filter((v) => v.active);
  const options = item.options.filter((o) => o.active);
  const [variant, setVariant] = useState(variants[0]);
  const [quantity, setQuantity] = useState(1);
  const [chosen, setChosen] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const unit = (variant?.price ?? 0) + options.filter((o) => chosen.includes(o.id)).reduce((s, o) => s + (o.priceDelta || 0), 0);
  return (
    <Dialog title={item.name} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={!variant} onClick={() => onAdd(variant, quantity, chosen, note.trim())}>
          {t('order.addFor')} <Money value={unit * quantity} />
        </button>
      </>
    }>
      <div className="stack">
        {variants.length > 1 && (
          <div className="stack tight">
            <h3>{t('order.size')}</h3>
            <div className="row wrap">
              {variants.map((v) => (
                <button key={v.id} className={`btn${v.id === variant?.id ? ' selected' : ''}`} onClick={() => setVariant(v)}>
                  {v.name} · <Money value={v.price} />
                </button>
              ))}
            </div>
          </div>
        )}
        {options.length > 0 && (
          <div className="stack tight">
            <h3>{t('order.options')}</h3>
            {options.map((o) => (
              <label key={o.id} className="check">
                <input type="checkbox" checked={chosen.includes(o.id)}
                  onChange={(e) => setChosen(e.target.checked ? [...chosen, o.id] : chosen.filter((x) => x !== o.id))} />
                <span className="grow">{o.kind === 'REMOVE' ? t('order.without', { name: o.name }) : t('order.extra', { name: o.name })}</span>
                {o.priceDelta ? <span className="muted">+<Money value={o.priceDelta} /></span> : null}
              </label>
            ))}
          </div>
        )}
        <div className="row between">
          <h3>{t('order.quantity')}</h3>
          <Stepper value={quantity} onChange={setQuantity} min={1} />
        </div>
        <Field label={t('order.note')}>
          <input className="input" maxLength={300} value={note} placeholder={t('order.notePlaceholder')} onChange={(e) => setNote(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

/** The draft lines with quantity steppers; zero removes a line. */
export function DraftLines({ lines, onChange }: { lines: DraftLine[]; onChange(lines: DraftLine[]): void }) {
  const { t } = useI18n();
  if (lines.length === 0) return <div className="muted small">{t('order.emptyDraft')}</div>;
  return (
    <div className="lines">
      {lines.map((l) => (
        <div key={l.key} className="line">
          <div className="grow">
            <div><b>{l.label}</b></div>
            {l.optionLabels.length > 0 && <div className="muted small">{l.optionLabels.join(', ')}</div>}
            {l.note && <div className="small">“{l.note}”</div>}
            <div className="muted small"><Money value={l.unitPrice * l.quantity} /></div>
          </div>
          <Stepper value={l.quantity} min={0} onChange={(q) => onChange(q === 0 ? lines.filter((x) => x !== l) : lines.map((x) => (x === l ? { ...x, quantity: q } : x)))} />
        </div>
      ))}
    </div>
  );
}

/** Total of the draft, for display only; the backend prices the order. */
export function draftTotal(lines: DraftLine[]): number {
  return Math.round(lines.reduce((s, l) => s + l.unitPrice * 100 * l.quantity, 0)) / 100;
}

/** Converts draft lines to the order request of the backend. */
export function toOrderLines(lines: DraftLine[]) {
  return lines.map((l) => ({ variantId: l.variantId, quantity: l.quantity, optionIds: l.optionIds, note: l.note || null }));
}

function sellable(item: MenuItem): boolean {
  return item.active && item.available && item.variants.some((v) => v.active);
}

function sameSet(a: string[], b: string[]): boolean {
  return a.length === b.length && a.every((x) => b.includes(x));
}
