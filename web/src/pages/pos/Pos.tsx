/**
 * The cashier's till (POS).
 *
 * Left: the open bills (tables and orders without table), or a new takeaway / phone /
 * social / platform order. Right: the selected bill with its lines, payment, payments
 * already made (receipts, refunds) and bill actions (codes, transfer, merge, free the table).
 * The cash register status sits on top: payments in cash need the till open by this cashier.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { BillLines, BillTotals } from '../../components/BillPanel';
import { DraftLines, MenuPicker, draftTotal, toOrderLines } from '../../components/OrderComposer';
import { Shell } from '../../components/Shell';
import { Confirm, Dialog, Field, LoadError, Loading, Money, useAction, useLoad, useToast } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, ApiError, requestId } from '../../lib/api';
import { useLive } from '../../lib/live';
import { formatQty } from '../../lib/money';
import type { BillSummary, BillView, Channel, DraftLine, MenuCategory, TableStatus } from '../../lib/types';
import { ManagerApproval, PaymentPanel } from './PaymentPanel';
import { CloseRegister, MoveCash, OpenRegister, type RegisterSession } from './Register';

type Panel = 'pay' | 'payments' | 'actions';

export function Pos() {
  const { t } = useI18n();
  const { me, restaurant, has } = useAuth();
  const register = useLoad(() => api<RegisterSession | undefined>('GET', '/api/register'));
  const bills = useLoad(() => api<BillSummary[]>('GET', '/api/bills'));
  const [selected, setSelected] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [dialog, setDialog] = useState<'open' | 'in' | 'out' | 'close' | null>(null);
  useLive((n) => {
    if (['ready', 'bill', 'order', 'cancel'].includes(n.type)) void bills.reload();
  });

  const reg = register.data;
  const mine = reg && reg.cashierId === me?.userId;
  const done = () => { setDialog(null); void register.reload(); };

  return (
    <Shell full>
      <div className="card flat row wrap between" style={{ marginBottom: 16 }}>
        <div className="row wrap">
          <b>{t('register.title')}</b>
          {register.loading && !reg ? null : reg ? (
            <>
              <span className={`badge ${mine ? 'ok' : 'warn'}`}>{mine ? t('register.openByYou') : t('register.openByOther')}</span>
              {mine && <span>{t('register.drawer')} <Money value={reg.drawerTotal} currency /></span>}
            </>
          ) : <span className="badge bad">{t('register.closed')}</span>}
        </div>
        <div className="row wrap">
          {!reg && <button className="btn primary" onClick={() => setDialog('open')}>{t('register.open')}</button>}
          {mine && <>
            <button className="btn" onClick={() => setDialog('in')}>{t('register.cashIn')}</button>
            <button className="btn" onClick={() => setDialog('out')}>{t('register.cashOut')}</button>
            <button className="btn danger" onClick={() => setDialog('close')}>{t('register.close')}</button>
          </>}
        </div>
      </div>

      <div className="split till">
        <section className="stack">
          <div className="row between wrap">
            <h2>{composing ? t('pos.newOrder') : t('pos.openBills')}</h2>
            <button className="btn" onClick={() => setComposing(!composing)}>{composing ? t('pos.backToBills') : t('pos.newOrder')}</button>
          </div>
          {composing ? (
            <NewOrder platformAllowed={has('PARTNERS')} onCreated={(b) => { setComposing(false); setSelected(b.id); void bills.reload(); }} />
          ) : bills.error ? <LoadError error={bills.error} retry={bills.reload} /> : !bills.data ? <Loading /> : (
            <BillList bills={bills.data} selected={selected} onSelect={setSelected} />
          )}
        </section>
        <aside>
          {selected ? (
            <BillDetail key={selected} billId={selected} methods={restaurant?.settings.paymentMethods ?? []}
              onChanged={() => void bills.reload()} onGone={() => { setSelected(null); void bills.reload(); }} />
          ) : (
            <div className="card empty">{t('pos.pickBill')}</div>
          )}
        </aside>
      </div>

      {dialog === 'open' && <OpenRegister onClose={() => setDialog(null)} onDone={done} />}
      {(dialog === 'in' || dialog === 'out') && <MoveCash direction={dialog} onClose={() => setDialog(null)} onDone={done} />}
      {dialog === 'close' && <CloseRegister onClose={() => setDialog(null)} onDone={done} />}
    </Shell>
  );
}

function BillList({ bills, selected, onSelect }: { bills: BillSummary[]; selected: string | null; onSelect(id: string): void }) {
  const { t, lang } = useI18n();
  if (bills.length === 0) return <div className="card empty">{t('pos.noOpenBills')}</div>;
  return (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>{t('pos.bill')}</th><th>{t('pos.where')}</th><th>{t('pos.since')}</th><th className="n">{t('bill.total')}</th><th className="n">{t('bill.balance')}</th></tr></thead>
        <tbody>
          {bills.map((b) => (
            <tr key={b.id} className="clickable" aria-selected={b.id === selected} onClick={() => onSelect(b.id)}
              style={b.id === selected ? { outline: '2px solid var(--brand)', outlineOffset: -2 } : undefined}>
              <td className="num">#{b.number}</td>
              <td>{b.table ? t('floor.table', { n: b.table }) : t(`channel.${b.channel}`)}</td>
              <td className="muted">{new Date(b.openedAt).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang, { hour: '2-digit', minute: '2-digit' })}</td>
              <td className="n"><Money value={b.total} /></td>
              <td className="n">{b.balance > 0 ? <b><Money value={b.balance} /></b> : <span className="badge ok">{t('floor.paid')}</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** An order without table, taken at the till (takeaway, phone, social networks, platforms). */
function NewOrder({ platformAllowed, onCreated }: { platformAllowed: boolean; onCreated(b: BillView): void }) {
  const { t, lang, error } = useI18n();
  const toast = useToast();
  const menu = useLoad(() => api<MenuCategory[]>('GET', '/api/menu'));
  const channels: Channel[] = ['TAKEAWAY', 'PHONE', 'SOCIAL', ...(platformAllowed ? ['PLATFORM' as Channel] : [])];
  const [channel, setChannel] = useState<Channel>('TAKEAWAY');
  const [draft, setDraft] = useState<DraftLine[]>([]);
  const [draftId, setDraftId] = useState(requestId);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    try {
      const b = await api<BillView>('POST', '/api/orders', { requestId: draftId, channel, lines: toOrderLines(draft) });
      toast(t('order.sent'), 'ok');
      onCreated(b);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'STOCK_INSUFFICIENT') {
        const list = (e.details.shortages as { ingredient: string; available: number }[] | undefined) ?? [];
        toast(`${t('order.shortage')} ${list.map((s) => t('order.shortageItem', { ingredient: s.ingredient, available: formatQty(s.available, lang) })).join(' · ')}`, 'bad');
      } else toast(error(e), 'bad');
      if (e instanceof ApiError && e.code !== 'NETWORK') setDraftId(requestId());
    } finally {
      setBusy(false);
    }
  };

  if (menu.error) return <LoadError error={menu.error} retry={menu.reload} />;
  if (!menu.data) return <Loading />;
  return (
    <div className="stack">
      <div className="chips">
        {channels.map((c) => <button key={c} className={`chip${channel === c ? ' active' : ''}`} onClick={() => setChannel(c)}>{t(`channel.${c}`)}</button>)}
      </div>
      <div className="split narrow">
        <div className="card"><MenuPicker menu={menu.data} lines={draft} onChange={setDraft} /></div>
        <div className="card stack">
          <header><h3>{t('order.newOrder')}</h3><Money value={draftTotal(draft)} /></header>
          <DraftLines lines={draft} onChange={setDraft} />
          <button className="btn primary big block" disabled={busy || draft.length === 0} onClick={send}>{t('order.create')}</button>
        </div>
      </div>
    </div>
  );
}

interface PaymentView {
  id: string;
  number: number;
  method: string;
  status: string;
  amount: number;
  refundable: number;
  reference: string | null;
  createdAt: string;
}

function BillDetail({ billId, methods, onChanged, onGone }: { billId: string; methods: string[]; onChanged(): void; onGone(): void }) {
  const { t } = useI18n();
  const bill = useLoad(() => api<BillView>('GET', `/api/bills/${billId}`), [billId]);
  const [panel, setPanel] = useState<Panel>('pay');
  useLive((n) => (n.type === 'ready' || n.billId === billId) && void bill.reload());
  if (bill.error) return <LoadError error={bill.error} retry={bill.reload} />;
  if (!bill.data) return <Loading />;
  const b = bill.data;
  const changed = (nb?: BillView) => { if (nb) bill.setData(nb); else void bill.reload(); onChanged(); };

  return (
    <div className="card stack">
      <header>
        <h2>{b.table ? t('floor.table', { n: b.table }) : t(`channel.${b.channel}`)} · <span className="num">#{b.number}</span></h2>
        {b.status === 'CLOSED' ? <span className="badge">{t('bill.closed')}</span> : b.settled ? <span className="badge ok">{t('floor.paid')}</span> : null}
      </header>
      <BillLines bill={b} allowCancel={b.status === 'OPEN'} onChanged={changed} />
      <BillTotals bill={b} />
      <div className="chips">
        {(['pay', 'payments', 'actions'] as Panel[]).map((p) => (
          <button key={p} className={`chip${panel === p ? ' active' : ''}`} onClick={() => setPanel(p)}>{t(`pos.panel.${p}`)}</button>
        ))}
      </div>
      {panel === 'pay' && (b.status === 'OPEN'
        ? <PaymentPanel bill={b} methods={methods} onPaid={(r) => changed(r.bill)} />
        : <div className="muted">{t('bill.closedHint')}</div>)}
      {panel === 'payments' && <Payments billId={b.id} onChanged={() => changed()} />}
      {panel === 'actions' && <BillActions bill={b} onChanged={changed} onGone={onGone} />}
    </div>
  );
}

/** Payments already made on the bill: reprint a receipt, refund cash (REM-01). */
function Payments({ billId, onChanged }: { billId: string; onChanged(): void }) {
  const { t, lang } = useI18n();
  const list = useLoad(() => api<PaymentView[]>('GET', `/api/bills/${billId}/payments`), [billId]);
  const [refunding, setRefunding] = useState<PaymentView | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  if (!list.data) return <Loading />;
  if (list.data.length === 0) return <div className="muted">{t('pay.none')}</div>;
  return (
    <div className="lines">
      {list.data.map((p) => (
        <div key={p.id} className="line">
          <div className="grow">
            <b>{t(`method.${p.method}`)}</b> <span className={`badge ${p.status === 'CONFIRMED' ? 'ok' : p.status === 'FAILED' ? 'bad' : 'warn'}`}>{t(`pay.status.${p.status}`)}</span>
            <div className="muted small">#{p.number} · {new Date(p.createdAt).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang)}{p.reference ? ` · ${p.reference}` : ''}</div>
          </div>
          <div className="end stack tight">
            <Money value={p.amount} />
            {p.status === 'CONFIRMED' && (
              <div className="row">
                <button className="btn ghost small" onClick={() => setReceipt(p.id)}>{t('pay.receipt')}</button>
                {p.refundable > 0 && <button className="btn ghost small danger" onClick={() => setRefunding(p)}>{t('pay.refund')}</button>}
              </div>
            )}
          </div>
        </div>
      ))}
      {receipt && <ReceiptDialog paymentId={receipt} onClose={() => setReceipt(null)} />}
      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); void list.reload(); onChanged(); }} />}
    </div>
  );
}

function RefundDialog({ payment, onClose, onDone }: { payment: PaymentView; onClose(): void; onDone(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [amount, setAmount] = useState(String(payment.refundable));
  const [reason, setReason] = useState('');
  const [id] = useState(requestId);
  const value = Number(amount.replace(',', '.'));
  return (
    <Dialog title={t('pay.refundTitle')} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn danger solid" disabled={busy || !reason.trim() || !(value > 0) || value > payment.refundable} onClick={async () => {
          if (await run(() => api('POST', `/api/payments/${payment.id}/refunds`, { requestId: id, amount: value, reason: reason.trim() }), t('pay.refunded'))) onDone();
        }}>{t('pay.refund')}</button>
      </>
    }>
      <div className="stack">
        <div className="muted">{t('pay.refundable')} <Money value={payment.refundable} currency /></div>
        {payment.method !== 'CASH' && <div className="alert warn">{t('pay.refundCashOnly')}</div>}
        <Field label={t('pay.amount')}><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={t('common.reason')}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

/** Promo and platform codes, transfer, merge, bill print and freeing the table. */
function BillActions({ bill, onChanged, onGone }: { bill: BillView; onChanged(b?: BillView): void; onGone(): void }) {
  const { t } = useI18n();
  const { has } = useAuth();
  const { busy, run } = useAction();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [dialog, setDialog] = useState<'transfer' | 'merge' | 'free' | 'unpaid' | null>(null);
  const open = bill.status === 'OPEN';
  const untouched = bill.paid === 0 && bill.pending === 0;

  const applyCode = async (kind: 'promo' | 'partner') => {
    const b = await run(() => api<BillView>('POST', `/api/bills/${bill.id}/${kind}`, { code: code.trim() }), t('pos.codeApplied'));
    if (b) { setCode(''); onChanged(b); }
  };

  return (
    <div className="stack">
      {open && untouched && (
        <div className="stack tight">
          <Field label={t('pos.code')}><input className="input" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <div className="row">
            <button className="btn grow" disabled={busy || !code.trim()} onClick={() => applyCode('promo')}>{t('pos.applyPromo')}</button>
            {bill.channel === 'PLATFORM' && has('PARTNERS') && <button className="btn grow" disabled={busy || !code.trim()} onClick={() => applyCode('partner')}>{t('pos.applyPartner')}</button>}
          </div>
        </div>
      )}
      <button className="btn" disabled={busy} onClick={() => run(() => api('POST', `/api/bills/${bill.id}/print`), t('bill.printSent'))}>{t('bill.print')}</button>
      {open && bill.tableId && untouched && <button className="btn" onClick={() => setDialog('transfer')}>{t('pos.transfer')}</button>}
      {open && untouched && <button className="btn" onClick={() => setDialog('merge')}>{t('pos.merge')}</button>}
      {open && bill.tableId && (bill.balance <= 0
        ? <button className="btn primary" onClick={() => setDialog('free')}>{t('bill.free')}</button>
        : <button className="btn danger" onClick={() => setDialog('unpaid')}>{t('pos.freeUnpaid')}</button>)}

      {dialog === 'transfer' && <PickTable onClose={() => setDialog(null)} onPick={async (tableId) => {
        const b = await run(() => api<BillView>('POST', `/api/bills/${bill.id}/transfer`, { toTableId: tableId }), t('pos.transferred'));
        if (b) { setDialog(null); onChanged(b); }
      }} />}
      {dialog === 'merge' && <PickBill exclude={bill.id} onClose={() => setDialog(null)} onPick={async (sourceBillId) => {
        const b = await run(() => api<BillView>('POST', `/api/bills/${bill.id}/merge`, { sourceBillId }), t('pos.merged'));
        if (b) { setDialog(null); onChanged(b); }
      }} />}
      {dialog === 'free' && <Confirm title={t('bill.freeTitle')} message={t('bill.freeMessage', { n: bill.table ?? '' })} onClose={() => setDialog(null)}
        onConfirm={async () => { await api('POST', `/api/bills/${bill.id}/free`, {}); toast(t('bill.freed'), 'ok'); onGone(); }} />}
      {dialog === 'unpaid' && <ManagerApproval title={t('pos.freeUnpaid')} needReason
        message={t('pos.freeUnpaidMessage', { amount: String(bill.balance) })} onClose={() => setDialog(null)}
        onApprove={async (managerApproval, reason) => {
          try {
            await api('POST', `/api/bills/${bill.id}/free`, { reason, managerApproval });
            toast(t('bill.freed'), 'ok');
            onGone();
          } catch (e) {
            toast(e instanceof ApiError && e.code === 'ACCESS_DENIED' ? t('approval.refused') : t('error.generic'), 'bad');
          }
        }} />}
    </div>
  );
}

function PickTable({ onClose, onPick }: { onClose(): void; onPick(id: string): void }) {
  const { t } = useI18n();
  const floor = useLoad(() => api<TableStatus[]>('GET', '/api/floor'));
  return (
    <Dialog title={t('pos.transferTo')} onClose={onClose}>
      {!floor.data ? <Loading /> : (
        <div className="tables-grid">
          {floor.data.filter((x) => x.state === 'FREE').sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true })).map((x) => (
            <button key={x.tableId} className="table-tile FREE" onClick={() => onPick(x.tableId)}>
              <span className="tn num">{x.number}</span><span className="muted small">{x.room}</span>
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

function PickBill({ exclude, onClose, onPick }: { exclude: string; onClose(): void; onPick(id: string): void }) {
  const { t } = useI18n();
  const bills = useLoad(() => api<BillSummary[]>('GET', '/api/bills'));
  return (
    <Dialog title={t('pos.mergeFrom')} onClose={onClose}>
      {!bills.data ? <Loading /> : (
        <div className="stack tight">
          {bills.data.filter((b) => b.id !== exclude).map((b) => (
            <button key={b.id} className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onPick(b.id)}>
              <span>#{b.number} · {b.table ? t('floor.table', { n: b.table }) : t(`channel.${b.channel}`)}</span><Money value={b.total} />
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

interface Receipt {
  restaurant: string;
  address: string | null;
  phone: string | null;
  footer: string | null;
  number: number;
  at: string;
  billNumber: number;
  table: string | null;
  channel: Channel;
  method: string;
  reference: string | null;
  amount: number;
  received: number | null;
  change: number | null;
  balanceAfter: number;
}

/** A payment receipt on screen (PAY-05); the paper copy is printed by the till printer. */
function ReceiptDialog({ paymentId, onClose }: { paymentId: string; onClose(): void }) {
  const { t, lang } = useI18n();
  const r = useLoad(() => api<Receipt>('GET', `/api/payments/${paymentId}/receipt`), [paymentId]);
  return (
    <Dialog title={t('pay.receipt')} onClose={onClose}>
      {!r.data ? <Loading /> : (
        <div className="stack tight" style={{ fontFamily: 'ui-monospace, monospace' }}>
          <b style={{ textAlign: 'center' }}>{r.data.restaurant}</b>
          {r.data.address && <span className="muted small" style={{ textAlign: 'center' }}>{r.data.address}</span>}
          <span>{t('pay.receiptNo', { n: r.data.number })} · {new Date(r.data.at).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span>
          <span>{t('bill.number', { n: r.data.billNumber })} · {r.data.table ? t('floor.table', { n: r.data.table }) : t(`channel.${r.data.channel}`)}</span>
          <div className="totals">
            <span>{t(`method.${r.data.method}`)}</span><Money value={r.data.amount} currency />
            {r.data.received != null && (<><span>{t('pay.received')}</span><Money value={r.data.received} /></>)}
            {r.data.change != null && r.data.change > 0 && (<><span>{t('pay.change')}</span><Money value={r.data.change} /></>)}
            <span>{t('bill.balance')}</span><Money value={r.data.balanceAfter} />
          </div>
          {r.data.reference && <span className="muted small">{r.data.reference}</span>}
          {r.data.footer && <span className="muted small" style={{ textAlign: 'center' }}>{r.data.footer}</span>}
        </div>
      )}
    </Dialog>
  );
}
