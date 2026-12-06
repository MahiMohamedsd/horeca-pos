/**
 * Promotions (PRO-01 to PRO-03) and delivery platforms (EXT-04, EXT-05, PLT-01 to PLT-04).
 *
 * A promotion code gives a percentage or a fixed discount, within dates, above a minimum and
 * up to a number of uses. A platform code marks an order as coming from Yassir, Qooxy...: its
 * commission rule is frozen on the order, and payouts received from the platform are matched
 * against what it owes.
 */
import { useState } from 'react';
import { Dialog, Empty, Field, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface Promo { id: string; code: string; kind: 'PERCENT' | 'AMOUNT'; value: string; startsOn: string | null; endsOn: string | null; minAmount: string | null; maxUses: number | null; uses: number; active: boolean }
interface Partner { id: string; name: string; code: string; commissionKind: 'PERCENT' | 'AMOUNT'; commissionValue: string; active: boolean }
interface Statement { partner: string; orders: number; grossSales: number; commission: number; netExpected: number; received: number; balance: number }

/** Partner statement = the "partners" report (sales, commission, payouts received, balance). */
async function loadStatements(from: string, to: string): Promise<Statement[]> {
  const r = await api<{ tables: { rows: [string, number, number, number, number, number, number][] }[] }>('GET', `/reports/partners?from=${from}&to=${to}&format=json`);
  return (r.tables[0]?.rows ?? []).map(([partner, orders, grossSales, commission, netExpected, received, balance]) => ({ partner, orders, grossSales, commission, netExpected, received, balance }));
}
const dayOnly = (d: string | null) => (d ? d.slice(0, 10) : null);

const rate = (kind: string, value: string, money: (v: string) => JSX.Element) => (kind === 'PERCENT' ? <span className="num">{Number(value)} %</span> : money(value));

export function Promotions() {
  const { t } = useI18n();
  const promos = useLoad(() => api<Promo[]>('GET', '/promo-codes'));
  const [editing, setEditing] = useState<Promo | 'new' | null>(null);
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.promotions')}</h1><button className="btn primary" onClick={() => setEditing('new')}>{t('promo.new')}</button></div>
      {!promos.data ? <Loading /> : promos.data.length === 0 ? <Empty>{t('promo.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('promo.code')}</th><th className="n">{t('promo.discount')}</th><th>{t('promo.validity')}</th><th className="n">{t('promo.uses')}</th><th /></tr></thead>
            <tbody>
              {promos.data.map((p) => (
                <tr key={p.id} style={p.active ? undefined : { opacity: 0.5 }}>
                  <td className="num"><b>{p.code}</b></td>
                  <td className="n">{rate(p.kind, p.value, (v) => <Money value={v} />)}</td>
                  <td className="small">{dayOnly(p.startsOn) ?? '…'} → {dayOnly(p.endsOn) ?? '…'}{p.minAmount ? ` · ≥ ${Number(p.minAmount)}` : ''}</td>
                  <td className="n">{p.uses}{p.maxUses ? ` / ${p.maxUses}` : ''}</td>
                  <td className="end"><button className="btn ghost small" onClick={() => setEditing(p)}>{t('common.edit')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {editing && <PromoDialog value={editing === 'new' ? undefined : editing} onClose={() => { setEditing(null); void promos.reload(); }} />}
    </div>
  );
}

function PromoDialog({ value, onClose }: { value?: Promo; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({
    code: value?.code ?? '', kind: value?.kind ?? 'PERCENT', value: value ? String(Number(value.value)) : '', startsOn: dayOnly(value?.startsOn ?? null) ?? '',
    endsOn: dayOnly(value?.endsOn ?? null) ?? '', minAmount: value?.minAmount != null ? String(Number(value.minAmount)) : '', maxUses: value?.maxUses != null ? String(value.maxUses) : '', active: value?.active ?? true,
  });
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
  const save = async () => {
    // The API wants numbers as strings and leaves out what is empty.
    const body = {
      code: f.code.trim().toUpperCase(), kind: f.kind, value: String(num(f.value)),
      ...(f.startsOn ? { startsOn: f.startsOn } : {}), ...(f.endsOn ? { endsOn: f.endsOn } : {}),
      ...(num(f.minAmount) != null ? { minAmount: String(num(f.minAmount)) } : {}), ...(num(f.maxUses) != null ? { maxUses: num(f.maxUses) } : {}),
      ...(value ? { active: f.active } : {}),
    };
    if (await run(() => value ? api('PATCH', `/promo-codes/${value.id}`, body) : api('POST', '/promo-codes', body), t('common.saved')) !== undefined) onClose();
  };
  const v = num(f.value);
  return (
    <Dialog title={value ? value.code : t('promo.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !f.code.trim() || v == null || v <= 0 || (f.kind === 'PERCENT' && v > 100)} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('promo.code')}><input className="input" maxLength={40} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <div className="row">
          <Field label={t('promo.kind')}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'PERCENT' | 'AMOUNT' })}><option value="PERCENT">%</option><option value="AMOUNT">DA</option></select></Field>
          <Field label={t('promo.value')}><input className="input num" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
        </div>
        <div className="grid">
          <Field label={t('promo.startsOn')}><input className="input" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
          <Field label={t('promo.endsOn')}><input className="input" type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
          <Field label={t('promo.minAmount')}><input className="input num" inputMode="decimal" value={f.minAmount} onChange={(e) => setF({ ...f, minAmount: e.target.value })} /></Field>
          <Field label={t('promo.maxUses')}><input className="input num" type="number" min={1} value={f.maxUses} onChange={(e) => setF({ ...f, maxUses: e.target.value })} /></Field>
        </div>
        {value && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

export function Partners() {
  const { t } = useI18n();
  const partners = useLoad(() => api<Partner[]>('GET', '/partners'));
  const month = new Date().toISOString().slice(0, 7);
  const [from, setFrom] = useState(`${month}-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const statements = useLoad(() => loadStatements(from, to), [from, to]);
  const [editing, setEditing] = useState<Partner | 'new' | null>(null);
  const [payout, setPayout] = useState<Partner | null>(null);
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.partners')}</h1><button className="btn primary" onClick={() => setEditing('new')}>{t('partners.new')}</button></div>
      {!partners.data ? <Loading /> : partners.data.length === 0 ? <Empty>{t('partners.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('promo.code')}</th><th className="n">{t('partners.commission')}</th><th /></tr></thead>
            <tbody>
              {partners.data.map((p) => (
                <tr key={p.id} style={p.active ? undefined : { opacity: 0.5 }}>
                  <td>{p.name}</td><td className="num">{p.code}</td>
                  <td className="n">{rate(p.commissionKind, p.commissionValue, (v) => <Money value={v} />)}</td>
                  <td className="end"><div className="row" style={{ justifyContent: 'flex-end' }}>
                    <button className="btn ghost small" onClick={() => setPayout(p)}>{t('partners.recordPayout')}</button>
                    <button className="btn ghost small" onClick={() => setEditing(p)}>{t('common.edit')}</button>
                  </div></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <section className="stack tight">
        <div className="row wrap between">
          <h2>{t('partners.statements')}</h2>
          <div className="row">
            <input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
            <input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} />
          </div>
        </div>
        {!statements.data ? <Loading /> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('partners.platform')}</th><th className="n">{t('partners.orders')}</th><th className="n">{t('partners.gross')}</th><th className="n">{t('partners.commission')}</th><th className="n">{t('partners.netExpected')}</th><th className="n">{t('partners.received')}</th><th className="n">{t('partners.balance')}</th></tr></thead>
              <tbody>
                {statements.data.map((s) => (
                  <tr key={s.partner}><td>{s.partner}</td><td className="n">{s.orders}</td><td className="n"><Money value={s.grossSales} /></td><td className="n"><Money value={s.commission} /></td>
                    <td className="n"><Money value={s.netExpected} /></td><td className="n"><Money value={s.received} /></td><td className="n"><b><Money value={s.balance} /></b></td></tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
      {editing && <PartnerDialog value={editing === 'new' ? undefined : editing} onClose={() => { setEditing(null); void partners.reload(); }} />}
      {payout && <PayoutDialog partner={payout} onClose={() => { setPayout(null); void statements.reload(); }} />}
    </div>
  );
}

function PartnerDialog({ value, onClose }: { value?: Partner; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: value?.name ?? '', code: value?.code ?? '', commissionKind: value?.commissionKind ?? 'PERCENT', commissionValue: value ? String(Number(value.commissionValue)) : '', active: value?.active ?? true });
  const save = async () => {
    const { active, ...rest } = f;
    const body = { ...rest, name: f.name.trim(), code: f.code.trim(), commissionValue: String(Number(f.commissionValue.replace(',', '.'))), ...(value ? { active } : {}) };
    if (await run(() => value ? api('PATCH', `/partners/${value.id}`, body) : api('POST', '/partners', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={value ? value.name : t('partners.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || f.name.trim().length < 2 || f.code.trim().length < 2 || f.commissionValue === ''} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('promo.code')}><input className="input" maxLength={20} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <div className="row">
          <Field label={t('promo.kind')}><select className="input" value={f.commissionKind} onChange={(e) => setF({ ...f, commissionKind: e.target.value as 'PERCENT' | 'AMOUNT' })}><option value="PERCENT">%</option><option value="AMOUNT">DA</option></select></Field>
          <Field label={t('partners.commission')}><input className="input num" inputMode="decimal" value={f.commissionValue} onChange={(e) => setF({ ...f, commissionValue: e.target.value })} /></Field>
        </div>
        <span className="muted small">{t('partners.frozenHint')}</span>
        {value && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

function PayoutDialog({ partner, onClose }: { partner: Partner; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState({ receivedOn: today, amount: '', reference: '', periodFrom: `${today.slice(0, 7)}-01`, periodTo: today, note: '' });
  const amount = Number(f.amount.replace(',', '.'));
  const save = async () => {
    const body = {
      partnerId: partner.id, receivedOn: f.receivedOn, amount: amount.toFixed(2), periodFrom: f.periodFrom, periodTo: f.periodTo,
      ...(f.reference.trim() ? { reference: f.reference.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}),
    };
    if (await run(() => api('POST', '/partner-payouts', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('partners.payoutFrom', { name: partner.name })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !(amount > 0) || !f.periodFrom || !f.periodTo || f.periodFrom > f.periodTo} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="grid">
        <Field label={t('common.date')}><input className="input" type="date" value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
        <Field label={t('register.amount')}><input className="input num" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t('purchases.reference')}><input className="input" maxLength={60} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label={t('reports.from')}><input className="input" type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></Field>
        <Field label={t('reports.to')}><input className="input" type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></Field>
        <Field label={t('stock.note')}><input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
