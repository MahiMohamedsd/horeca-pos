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
import { api, ApiError, num, requestId } from '../../lib/api';
import { loadBill, loadFloor, loadMenu, loadOpenBills, loadRegister, methodKey, releaseTable, submitOrder, type RegisterNow } from '../../lib/adapters';
import { useLive } from '../../lib/live';
import { formatQty } from '../../lib/money';
import type { BillSummary, BillView, Channel, DraftLine, MenuCategory, TableStatus } from '../../lib/types';
import { ManagerApproval, PaymentPanel } from './PaymentPanel';
import { CloseRegister, MoveCash, OpenRegister } from './Register';

type Panel = 'pay' | 'payments' | 'actions';

export function Pos() {
  const { t } = useI18n();
  const { me, has } = useAuth();
  const methods = ['CASH', 'CARD'];
  const register = useLoad<RegisterNow | undefined>(loadRegister);
  const bills = useLoad<BillSummary[]>(loadOpenBills);
  const [selected, setSelected] = useState<string | null>(null);
  const [composing, setComposing] = useState(false);
  const [dialog, setDialog] = useState<'open' | 'in' | 'out' | 'close' | null>(null);
  useLive((n) => {
    if (['ready', 'bill', 'order', 'table', 'payment'].includes(n.type)) void bills.reload();
    if (['ready', 'register', 'payment'].includes(n.type)) void register.reload();
  });

  const reg = register.data;
  const mine = reg && reg.cashierId === me?.user.id;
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
            <BillDetail key={selected} billId={selected} methods={methods}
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
  const menu = useLoad<MenuCategory[]>(loadMenu);
  const partners = useLoad(() => (platformAllowed ? api<{ id: string; name: string; active: boolean }[]>('GET', '/partners') : Promise.resolve([])));
  const [partnerId, setPartnerId] = useState('');
  const channels: Channel[] = ['TAKEAWAY', 'PHONE', 'SOCIAL', ...(platformAllowed ? ['PLATFORM' as Channel] : [])];
  const [channel, setChannel] = useState<Channel>('TAKEAWAY');
  const [draft, setDraft] = useState<DraftLine[]>([]);
  const [draftId, setDraftId] = useState(requestId);
  const [busy, setBusy] = useState(false);

  const send = async () => {
    setBusy(true);
    try {
      const b = await submitOrder({ channel, partnerId: channel === 'PLATFORM' ? partnerId : undefined }, toOrderLines(draft), draftId);
      toast(t('order.sent'), 'ok');
      onCreated(b);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'STOCK_INSUFFICIENT') {
        const list = (e.details.missing as { ingredient: string; available: string; unit: string }[] | undefined) ?? [];
        toast(`${t('order.shortage')} ${list.map((s) => t('order.shortageItem', { ingredient: s.ingredient, available: `${formatQty(Number(s.available), lang)} ${s.unit}` })).join(' · ')}`, 'bad');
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
      {channel === 'PLATFORM' && (
        <Field label={t('pos.platform')}>
          <select className="input" value={partnerId} onChange={(e) => setPartnerId(e.target.value)}>
            <option value="">—</option>
            {(partners.data ?? []).filter((p) => p.active).map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      )}
      <div className="split narrow">
        <div className="card"><MenuPicker menu={menu.data} lines={draft} onChange={setDraft} /></div>
        <div className="card stack">
          <header><h3>{t('order.newOrder')}</h3><Money value={draftTotal(draft)} /></header>
          <DraftLines lines={draft} onChange={setDraft} />
          <button className="btn primary big block" disabled={busy || draft.length === 0 || (channel === 'PLATFORM' && !partnerId)} onClick={send}>{t('order.create')}</button>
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
  const bill = useLoad(() => loadBill(billId), [billId]);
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
        ? <PaymentPanel bill={b} methods={methods} onPaid={() => changed()} />
        : <div className="muted">{t('bill.closedHint')}</div>)}
      {panel === 'payments' && <Payments bill={b} onChanged={() => changed()} />}
      {panel === 'actions' && <BillActions bill={b} onChanged={changed} onGone={onGone} />}
    </div>
  );
}

/** Payments already made on the bill: receipt, cash refund with manager approval (REM-01). */
function Payments({ bill, onChanged }: { bill: BillView; onChanged(): void }) {
  const { t, lang } = useI18n();
  const [refunding, setRefunding] = useState<PaymentView | null>(null);
  const [receipt, setReceipt] = useState<string | null>(null);
  const list: PaymentView[] = bill.payments.map((p) => ({
    id: p.id, number: p.number, method: methodKey(p.method), status: p.status, amount: num(p.amount), refundable: num(p.amount), reference: null, createdAt: p.at,
  }));
  if (list.length === 0) return <div className="muted">{t('pay.none')}</div>;
  return (
    <div className="lines">
      {list.map((p) => (
        <div key={p.id} className="line">
          <div className="grow">
            <b>{t(`method.${p.method}`)}</b> <span className={`badge ${p.status === 'CONFIRMED' ? 'ok' : p.status === 'FAILED' ? 'bad' : 'warn'}`}>{t(`pay.status.${p.status}`)}</span>
            <div className="muted small">#{p.number} · {new Date(p.createdAt).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang)}</div>
          </div>
          <div className="end stack tight">
            <Money value={p.amount} />
            {p.status === 'CONFIRMED' && (
              <div className="row">
                <button className="btn ghost small" onClick={() => setReceipt(p.id)}>{t('pay.receipt')}</button>
                <button className="btn ghost small danger" onClick={() => setRefunding(p)}>{t('pay.refund')}</button>
              </div>
            )}
          </div>
        </div>
      ))}
      {receipt && <ReceiptDialog paymentId={receipt} bill={bill} onClose={() => setReceipt(null)} />}
      {refunding && <RefundDialog payment={refunding} onClose={() => setRefunding(null)} onDone={() => { setRefunding(null); onChanged(); }} />}
    </div>
  );
}

/** Refund in cash from the drawer (the API picks the exact pieces); a manager PIN unless this account may refund. */
function RefundDialog({ payment, onClose, onDone }: { payment: PaymentView; onClose(): void; onDone(): void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { busy, run } = useAction();
  const [amount, setAmount] = useState(String(payment.refundable));
  const [reason, setReason] = useState('');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [id] = useState(requestId);
  const self = can('payments.refund');
  const value = Number(amount.replace(',', '.'));
  return (
    <Dialog title={t('pay.refundTitle')} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn danger solid" disabled={busy || reason.trim().length < 3 || !(value > 0) || value > payment.refundable || (!self && (!username || pin.length < 4))} onClick={async () => {
          const body = { amount: value.toFixed(2), reason: reason.trim(), ...(self ? {} : { managerUsername: username.trim(), managerPin: pin }) };
          const r = await run(() => api<{ pieces: Record<string, number> }>('POST', `/payments/${payment.id}/refunds`, body, id), t('pay.refunded'));
          if (r) onDone();
        }}>{t('pay.refund')}</button>
      </>
    }>
      <div className="stack">
        <div className="muted">{t('pay.refundable')} <Money value={payment.refundable} currency /></div>
        <div className="alert warn">{t('pay.refundCashOnly')}</div>
        <Field label={t('pay.amount')}><input className="input num" inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} /></Field>
        <Field label={t('common.reason')}><input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {!self && <>
          <Field label={t('approval.manager')}><input className="input" autoComplete="off" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
          <Field label={t('approval.pin')}><input className="input num" type="password" inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} /></Field>
        </>}
      </div>
    </Dialog>
  );
}

/** Promo and platform codes, transfer, merge, bill print and freeing the table. */
function BillActions({ bill, onChanged, onGone }: { bill: BillView; onChanged(b?: BillView): void; onGone(): void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const { busy, run } = useAction();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [dialog, setDialog] = useState<'transfer' | 'merge' | 'free' | 'unpaid' | null>(null);
  const open = bill.status === 'OPEN';
  const untouched = bill.paid === 0 && bill.pending === 0;

  const applyCode = async () => {
    const b = await run(() => api('POST', `/bills/${bill.id}/promo`, { code: code.trim() }), t('pos.codeApplied'));
    if (b) { setCode(''); onChanged(); }
  };

  return (
    <div className="stack">
      {open && untouched && (
        <div className="stack tight">
          <Field label={t('pos.code')}><input className="input" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
          <div className="row">
            <button className="btn grow" disabled={busy || !code.trim()} onClick={applyCode}>{t('pos.applyPromo')}</button>
          </div>
        </div>
      )}
      <button className="btn" disabled={busy} onClick={() => run(() => api('POST', `/bills/${bill.id}/print`), t('bill.printSent'))}>{t('bill.print')}</button>
      {open && bill.tableId && untouched && <button className="btn" onClick={() => setDialog('transfer')}>{t('pos.transfer')}</button>}
      {open && bill.tableId && <button className="btn" onClick={() => setDialog('merge')}>{t('pos.merge')}</button>}
      {open && bill.tableId && (bill.balance <= 0
        ? <button className="btn primary" onClick={() => setDialog('free')}>{t('bill.free')}</button>
        : <button className="btn danger" onClick={() => setDialog('unpaid')}>{t('pos.freeUnpaid')}</button>)}

      {dialog === 'transfer' && <PickTable onClose={() => setDialog(null)} onPick={async (tableId) => {
        const b = await run(() => api('POST', `/tables/${bill.tableId}/transfer`, { toTableId: tableId }), t('pos.transferred'));
        if (b) { setDialog(null); onChanged(); }
      }} />}
      {dialog === 'merge' && <PickBill exclude={bill.id} onClose={() => setDialog(null)} onPick={async (fromTableId) => {
        const b = await run(() => api('POST', '/tables/merge', { fromTableId, intoTableId: bill.tableId }), t('pos.merged'));
        if (b) { setDialog(null); onChanged(); }
      }} />}
      {dialog === 'free' && <Confirm title={t('bill.freeTitle')} message={t('bill.freeMessage', { n: bill.table ?? '' })} onClose={() => setDialog(null)}
        onConfirm={async () => { await releaseTable(bill.tableId!); toast(t('bill.freed'), 'ok'); onGone(); }} />}
      {dialog === 'unpaid' && <ManagerApproval title={t('pos.freeUnpaid')} needReason optional={can('losses.decide')}
        message={t('pos.freeUnpaidMessage', { amount: String(bill.balance) })} onClose={() => setDialog(null)}
        onApprove={async (approval, reason) => {
          try {
            await api('POST', `/tables/${bill.tableId}/release`, { reason, ...approval });
            toast(t('bill.freed'), 'ok');
            onGone();
          } catch (e) {
            toast(e instanceof ApiError && e.code === 'PERMISSION_DENIED' ? t('approval.refused') : t('error.generic'), 'bad');
          }
        }} />}
    </div>
  );
}

function PickTable({ onClose, onPick }: { onClose(): void; onPick(id: string): void }) {
  const { t } = useI18n();
  const floor = useLoad<TableStatus[]>(loadFloor);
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
  const bills = useLoad<BillSummary[]>(loadOpenBills);
  return (
    <Dialog title={t('pos.mergeFrom')} onClose={onClose}>
      {!bills.data ? <Loading /> : (
        <div className="stack tight">
          {bills.data.filter((b) => b.id !== exclude && b.tableId).map((b) => (
            <button key={b.id} className="btn" style={{ justifyContent: 'space-between' }} onClick={() => onPick(b.tableId!)}>
              <span>#{b.number} · {b.table ? t('floor.table', { n: b.table }) : t(`channel.${b.channel}`)}</span><Money value={b.total} />
            </button>
          ))}
        </div>
      )}
    </Dialog>
  );
}

interface Receipt {
  id: string;
  number: number;
  billNumber: number;
  method: string;
  mode: string;
  status: string;
  amount: string;
  at: string;
  balance: string;
  allocations: { lineId: string; units: number; amount: string }[];
}

/** A payment receipt on screen; the paper copy is printed by the till printer. */
function ReceiptDialog({ paymentId, bill, onClose }: { paymentId: string; bill: BillView; onClose(): void }) {
  const { t, lang } = useI18n();
  const { restaurant } = useAuth();
  const r = useLoad(() => api<Receipt>('GET', `/payments/${paymentId}`), [paymentId]);
  const lines = bill.orders.flatMap((o) => o.lines);
  return (
    <Dialog title={t('pay.receipt')} onClose={onClose}>
      {!r.data ? <Loading /> : (
        <div className="stack tight" style={{ fontFamily: 'ui-monospace, monospace' }}>
          <b style={{ textAlign: 'center' }}>{restaurant?.name}</b>
          <span>{t('pay.receiptNo', { n: r.data.number })} · {new Date(r.data.at).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span>
          <span>{t('bill.number', { n: r.data.billNumber })} · {bill.table ? t('floor.table', { n: bill.table }) : t(`channel.${bill.channel}`)}</span>
          {r.data.allocations.map((a) => (
            <span key={a.lineId} className="small">{a.units} × {lines.find((l) => l.id === a.lineId)?.item ?? ''} · <Money value={num(a.amount)} /></span>
          ))}
          <div className="totals">
            <span>{t(`method.${methodKey(r.data.method)}`)}</span><Money value={num(r.data.amount)} currency />
            <span>{t('bill.balance')}</span><Money value={num(r.data.balance)} />
          </div>
        </div>
      )}
    </Dialog>
  );
}
