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

interface Promo { id: string; code: string; kind: 'PERCENT' | 'FIXED'; value: number; startsOn: string | null; endsOn: string | null; minAmount: number | null; maxUses: number | null; uses: number; active: boolean }
interface Partner { id: string; name: string; code: string; commissionKind: 'PERCENT' | 'FIXED'; commissionValue: number; active: boolean }
interface Statement { partnerId: string; partner: string; orders: number; grossSales: number; commission: number; netExpected: number; received: number; balance: number; outstandingToDate: number }

const rate = (kind: string, value: number, money: (v: number) => JSX.Element) => (kind === 'PERCENT' ? <span className="num">{value} %</span> : money(value));

export function Promotions() {
  const { t } = useI18n();
  const promos = useLoad(() => api<Promo[]>('GET', '/api/promo-codes'));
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
                  <td className="small">{p.startsOn ?? '…'} → {p.endsOn ?? '…'}{p.minAmount ? ` · ≥ ${p.minAmount}` : ''}</td>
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
    code: value?.code ?? '', kind: value?.kind ?? 'PERCENT', value: value ? String(value.value) : '', startsOn: value?.startsOn ?? '',
    endsOn: value?.endsOn ?? '', minAmount: value?.minAmount != null ? String(value.minAmount) : '', maxUses: value?.maxUses != null ? String(value.maxUses) : '', active: value?.active ?? true,
  });
  const num = (s: string) => (s.trim() === '' ? null : Number(s.replace(',', '.')));
  const save = async () => {
    const body = { code: f.code.trim().toUpperCase(), kind: f.kind, value: num(f.value), startsOn: f.startsOn || null, endsOn: f.endsOn || null, minAmount: num(f.minAmount), maxUses: num(f.maxUses), active: f.active };
    if (await run(() => value ? api('PATCH', `/api/promo-codes/${value.id}`, body) : api('POST', '/api/promo-codes', body), t('common.saved')) !== undefined) onClose();
  };
  const v = num(f.value);
  return (
    <Dialog title={value ? value.code : t('promo.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !f.code.trim() || v == null || v <= 0 || (f.kind === 'PERCENT' && v > 100)} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('promo.code')}><input className="input" maxLength={40} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <div className="row">
          <Field label={t('promo.kind')}><select className="input" value={f.kind} onChange={(e) => setF({ ...f, kind: e.target.value as 'PERCENT' | 'FIXED' })}><option value="PERCENT">%</option><option value="FIXED">DA</option></select></Field>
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
  const partners = useLoad(() => api<Partner[]>('GET', '/api/partners'));
  const month = new Date().toISOString().slice(0, 7);
  const [from, setFrom] = useState(`${month}-01`);
  const [to, setTo] = useState(new Date().toISOString().slice(0, 10));
  const statements = useLoad(() => api<Statement[]>('GET', `/api/partner-statements?from=${from}&to=${to}`), [from, to]);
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
                  <tr key={s.partnerId}><td>{s.partner}</td><td className="n">{s.orders}</td><td className="n"><Money value={s.grossSales} /></td><td className="n"><Money value={s.commission} /></td>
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
  const [f, setF] = useState({ name: value?.name ?? '', code: value?.code ?? '', commissionKind: value?.commissionKind ?? 'PERCENT', commissionValue: value ? String(value.commissionValue) : '', active: value?.active ?? true });
  const save = async () => {
    const body = { ...f, name: f.name.trim(), code: f.code.trim(), commissionValue: Number(f.commissionValue.replace(',', '.')) };
    if (await run(() => value ? api('PATCH', `/api/partners/${value.id}`, body) : api('POST', '/api/partners', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={value ? value.name : t('partners.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !f.name.trim() || !f.code.trim() || f.commissionValue === ''} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={80} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('promo.code')}><input className="input" maxLength={40} value={f.code} onChange={(e) => setF({ ...f, code: e.target.value })} /></Field>
        <div className="row">
          <Field label={t('promo.kind')}><select className="input" value={f.commissionKind} onChange={(e) => setF({ ...f, commissionKind: e.target.value as 'PERCENT' | 'FIXED' })}><option value="PERCENT">%</option><option value="FIXED">DA</option></select></Field>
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
  const [f, setF] = useState({ receivedOn: new Date().toISOString().slice(0, 10), amount: '', reference: '', periodFrom: '', periodTo: '', note: '' });
  const amount = Number(f.amount.replace(',', '.'));
  const save = async () => {
    const body = { partnerId: partner.id, receivedOn: f.receivedOn, amount, reference: f.reference.trim() || null, periodFrom: f.periodFrom || null, periodTo: f.periodTo || null, note: f.note.trim() || null };
    if (await run(() => api('POST', '/api/partner-payouts', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('partners.payoutFrom', { name: partner.name })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !(amount > 0)} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="grid">
        <Field label={t('common.date')}><input className="input" type="date" value={f.receivedOn} onChange={(e) => setF({ ...f, receivedOn: e.target.value })} /></Field>
        <Field label={t('register.amount')}><input className="input num" inputMode="decimal" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} /></Field>
        <Field label={t('purchases.reference')}><input className="input" maxLength={80} value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label={t('reports.from')}><input className="input" type="date" value={f.periodFrom} onChange={(e) => setF({ ...f, periodFrom: e.target.value })} /></Field>
        <Field label={t('reports.to')}><input className="input" type="date" value={f.periodTo} onChange={(e) => setF({ ...f, periodTo: e.target.value })} /></Field>
        <Field label={t('stock.note')}><input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
