/**
 * Operating expenses (FIN-01): salaries, rent, energy... They feed the financial result.
 * An expense is never deleted: it is voided with a reason, so the history stays complete.
 */
import { useState } from 'react';
import { Confirm, Dialog, Empty, Field, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface Expense { id: string; spentOn: string; category: string; kind: string; amount: number; description: string; reference: string | null; voidedAt: string | null; voidReason: string | null }
const CATEGORIES = ['SALARY', 'RENT', 'ENERGY', 'PACKAGING', 'MAINTENANCE', 'OTHER'];

function monthBounds(month: string) {
  const [y, m] = month.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return { from: `${month}-01`, to: `${month}-${String(last).padStart(2, '0')}` };
}

export function Expenses() {
  const { t } = useI18n();
  const [month, setMonth] = useState(new Date().toISOString().slice(0, 7));
  const { from, to } = monthBounds(month);
  const list = useLoad(() => api<Expense[]>('GET', `/api/expenses?from=${from}&to=${to}`), [month]);
  const [adding, setAdding] = useState(false);
  const [voiding, setVoiding] = useState<Expense | null>(null);
  const total = (list.data ?? []).filter((e) => !e.voidedAt).reduce((s, e) => s + e.amount, 0);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.expenses')}</h1>
        <div className="row">
          <input className="input" type="month" value={month} onChange={(e) => setMonth(e.target.value)} />
          <button className="btn primary" onClick={() => setAdding(true)}>{t('expenses.new')}</button>
        </div>
      </div>
      {!list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('expenses.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('expenses.category')}</th><th>{t('stock.description')}</th><th className="n">{t('register.amount')}</th><th /></tr></thead>
            <tbody>
              {list.data.map((e) => (
                <tr key={e.id} style={e.voidedAt ? { opacity: 0.5, textDecoration: 'line-through' } : undefined}>
                  <td>{e.spentOn}</td>
                  <td>{t(`expense.${e.category}`)} <span className="muted small">· {t(`expenseKind.${e.kind}`)}</span></td>
                  <td>{e.description}{e.voidReason ? <div className="small muted">{e.voidReason}</div> : null}</td>
                  <td className="n"><Money value={e.amount} /></td>
                  <td className="end">{!e.voidedAt && <button className="btn ghost small danger" onClick={() => setVoiding(e)}>{t('expenses.void')}</button>}</td>
                </tr>
              ))}
            </tbody>
            <tfoot><tr><td colSpan={3}>{t('bill.total')}</td><td className="n"><Money value={total} /></td><td /></tr></tfoot>
          </table>
        </div>
      )}
      {adding && <ExpenseDialog onClose={() => { setAdding(false); void list.reload(); }} />}
      {voiding && <Confirm title={t('expenses.void')} danger needReason onClose={() => setVoiding(null)}
        onConfirm={async (reason) => { await api('POST', `/api/expenses/${voiding.id}/void`, { reason }); void list.reload(); }} />}
    </div>
  );
}

function ExpenseDialog({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ spentOn: new Date().toISOString().slice(0, 10), category: 'OTHER', kind: 'VARIABLE', amount: '', description: '', reference: '' });
  const amount = Number(f.amount.replace(',', '.'));
  const save = async () => {
    if (await run(() => api('POST', '/api/expenses', { ...f, amount, description: f.description.trim(), reference: f.reference.trim() || null }), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('expenses.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !(amount > 0) || !f.description.trim()} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <div className="grid">
          <Field label={t('common.date')}><input className="input" type="date" value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} /></Field>
          <Field label={t('expenses.category')}><select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{CATEGORIES.map((c) => <option key={c} value={c}>{t(`expense.${c}`)}</option>)}</select></Field>
          <Field label={t('expenses.kind')}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value })}><option value="FIXED">{t('expenseKind.FIXED')}</option><option value="VARIABLE">{t('expenseKind.VARIABLE')}</option></select></Field>
          <Field label={t('register.amount')}><input className="input num" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        </div>
        <Field label={t('stock.description')}><input className="input" maxLength={300} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></Field>
        <Field label={t('purchases.reference')}><input className="input" maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
