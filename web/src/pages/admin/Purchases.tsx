/**
 * Suppliers and purchases (ACH-01 to ACH-04). Recording a purchase adds the goods to stock
 * and updates each ingredient's cost as a weighted average (CUMP, DEC-09).
 */
import { useState } from 'react';
import { Dialog, Empty, Field, LoadError, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { formatQty } from '../../lib/money';
import { UNITS_FOR, parseNum, unitKey } from '../../lib/units';
import { bigUnit, type IngredientView } from './Ingredients';

interface Supplier { id: string; name: string; phone: string | null; email: string | null; address: string | null; note: string | null; active: boolean }
interface Purchase { id: string; number: number; supplierId: string | null; purchasedOn: string; reference: string | null; total: string; lines: { ingredientId: string; enteredQty: string; enteredUnit: string; lineTotal: string }[] }

export function Purchases() {
  const { t, lang } = useI18n();
  const suppliers = useLoad(() => api<Supplier[]>('GET', '/suppliers'));
  const purchases = useLoad(() => api<Purchase[]>('GET', '/purchases'));
  const ingredients = useLoad(() => api<IngredientView[]>('GET', '/ingredients'));
  const [dialog, setDialog] = useState<'purchase' | Supplier | 'supplier' | null>(null);
  if (suppliers.error) return <LoadError error={suppliers.error} retry={suppliers.reload} />;
  if (!suppliers.data || !purchases.data) return <Loading />;
  const name = (id: string | null) => suppliers.data!.find((s) => s.id === id)?.name ?? '';
  const ingredient = (id: string) => ingredients.data?.find((i) => i.id === id)?.name ?? '';
  const close = () => { setDialog(null); void suppliers.reload(); void purchases.reload(); };

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.purchases')}</h1>
        <div className="row">
          <button className="btn" onClick={() => setDialog('supplier')}>{t('purchases.newSupplier')}</button>
          <button className="btn primary" disabled={suppliers.data.length === 0} onClick={() => setDialog('purchase')}>{t('purchases.new')}</button>
        </div>
      </div>
      <section className="stack tight">
        <h2>{t('purchases.suppliers')}</h2>
        {suppliers.data.length === 0 ? <Empty>{t('purchases.noSuppliers')}</Empty> : (
          <div className="row wrap">
            {suppliers.data.map((s) => (
              <button key={s.id} className="btn" onClick={() => setDialog(s)}>{s.name}{!s.active ? ` (${t('common.inactive')})` : ''}{s.phone ? ` · ${s.phone}` : ''}</button>
            ))}
          </div>
        )}
      </section>
      <section className="stack tight">
        <h2>{t('purchases.history')}</h2>
        {purchases.data.length === 0 ? <Empty>{t('purchases.none')}</Empty> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>#</th><th>{t('common.date')}</th><th>{t('purchases.supplier')}</th><th>{t('purchases.lines')}</th><th className="n">{t('bill.total')}</th></tr></thead>
              <tbody>
                {purchases.data.map((p) => (
                  <tr key={p.id}>
                    <td className="num">{p.number}</td><td>{p.purchasedOn.slice(0, 10)}</td><td>{name(p.supplierId)}{p.reference ? ` · ${p.reference}` : ''}</td>
                    <td className="small">{p.lines.map((l) => `${ingredient(l.ingredientId)} ${formatQty(Number(l.enteredQty), lang)} ${t(unitKey(l.enteredUnit))}`).join(', ')}</td>
                    <td className="n"><Money value={p.total} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {dialog === 'purchase' && <PurchaseDialog suppliers={suppliers.data.filter((s) => s.active)} ingredients={(ingredients.data ?? []).filter((i) => i.active && !i.isSubRecipe)} onClose={close} />}
      {(dialog === 'supplier' || (dialog && typeof dialog === 'object')) && <SupplierDialog value={typeof dialog === 'object' ? dialog : undefined} onClose={close} />}
    </div>
  );
}

function SupplierDialog({ value, onClose }: { value?: Supplier; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: value?.name ?? '', phone: value?.phone ?? '', email: value?.email ?? '', address: value?.address ?? '', note: value?.note ?? '', active: value?.active ?? true });
  const save = async () => {
    const { active, ...rest } = f;
    const body = { ...rest, name: f.name.trim(), ...(value ? { active } : {}) };
    if (await run(() => value ? api('PATCH', `/suppliers/${value.id}`, body) : api('POST', '/suppliers', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={value ? value.name : t('purchases.newSupplier')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || f.name.trim().length < 2} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid">
          <Field label={t('common.phone')}><input className="input" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t('common.email')}><input className="input" type="email" maxLength={80} value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        </div>
        <Field label={t('common.address')}><input className="input" maxLength={250} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label={t('stock.note')}><textarea className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        {value && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

function PurchaseDialog({ suppliers, ingredients, onClose }: { suppliers: Supplier[]; ingredients: IngredientView[]; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? '');
  const [purchasedOn, setPurchasedOn] = useState(new Date().toISOString().slice(0, 10));
  const [reference, setReference] = useState('');
  const [lines, setLines] = useState([{ ingredientId: '', quantity: '', unit: 'kg', total: '' }]);
  const n = parseNum;
  const total = lines.reduce((s, l) => s + (n(l.total) || 0), 0);
  const unitOf = (id: string) => ingredients.find((i) => i.id === id)?.baseUnit ?? 'g';
  const valid = supplierId && lines.length > 0 && lines.every((l) => l.ingredientId && n(l.quantity) > 0 && n(l.total) >= 0 && l.total !== '');
  const save = async () => {
    // The person types what the line cost in total; the API wants the price per entered unit.
    const body = {
      supplierId, purchasedOn, ...(reference.trim() ? { reference: reference.trim() } : {}),
      lines: lines.map((l) => ({ ingredientId: l.ingredientId, quantity: String(n(l.quantity)), unit: l.unit, unitCost: (n(l.total) / n(l.quantity)).toFixed(4) })),
    };
    if (await run(() => api('POST', '/purchases', body), t('purchases.recorded')) !== undefined) onClose();
  };
  return (
    <Dialog wide title={t('purchases.new')} onClose={onClose} footer={
      <><span className="grow">{t('bill.total')} <Money value={total} currency /></span><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <div className="grid">
          <Field label={t('purchases.supplier')}><select className="input" value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>{suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
          <Field label={t('common.date')}><input className="input" type="date" value={purchasedOn} onChange={(e) => setPurchasedOn(e.target.value)} /></Field>
          <Field label={t('purchases.reference')}><input className="input" maxLength={60} value={reference} onChange={(e) => setReference(e.target.value)} /></Field>
        </div>
        <p className="muted small" style={{ margin: 0 }}>{t('purchases.lineHint')}</p>
        {lines.map((l, i) => {
          const set = (p: Partial<typeof l>) => setLines(lines.map((x, j) => (j === i ? { ...x, ...p } : x)));
          return (
            <div key={i} className="row wrap">
              <select className="input grow" value={l.ingredientId} onChange={(e) => { const u = unitOf(e.target.value); set({ ingredientId: e.target.value, unit: bigUnit(u) }); }}>
                <option value="">{t('menu.pickIngredient')}</option>
                {ingredients.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
              </select>
              <input className="input num" style={{ width: 100 }} inputMode="decimal" placeholder={t('order.quantity')} value={l.quantity} onChange={(e) => set({ quantity: e.target.value })} />
              <select className="input" style={{ width: 90 }} value={l.unit} onChange={(e) => set({ unit: e.target.value })}>{(UNITS_FOR[unitOf(l.ingredientId)] ?? []).map((u) => <option key={u} value={u}>{t(unitKey(u))}</option>)}</select>
              <input className="input num" style={{ width: 130 }} inputMode="decimal" placeholder={t('purchases.lineTotal')} value={l.total} onChange={(e) => set({ total: e.target.value })} />
              {lines.length > 1 && <button className="btn ghost small" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>}
            </div>
          );
        })}
        <button className="btn ghost" onClick={() => setLines([...lines, { ingredientId: '', quantity: '', unit: 'kg', total: '' }])}>+ {t('purchases.addLine')}</button>
      </div>
    </Dialog>
  );
}
