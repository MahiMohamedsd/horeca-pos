/**
 * Taking a payment on a bill (PAY, CAI-02/03/04; design pack §7.1 and §7.2).
 *
 * What is paid: the whole balance, chosen units of chosen lines (ITEMS), or a free amount.
 * The first free amount switches the bill to AMOUNT mode for good: after that only amounts
 * up to the balance are accepted (the API answers BILL_IN_AMOUNT_MODE otherwise).
 *
 * Cash, as written in the SRS: the cashier taps the notes and coins received; the API
 * computes the exact change from what is physically in the drawer and says which pieces to
 * give back (preview). If exact change is impossible, the payment stays blocked until a
 * manager confirms with their PIN and picks a resolution (CAI-04). Then the cashier confirms.
 *
 * Every confirmation carries an Idempotency-Key kept until the API answers, so a double tap
 * or a retry after a network cut records the payment once.
 */
import { useMemo, useState } from 'react';
import { useAuth } from '../../app/auth';
import { CashCounter } from '../../components/CashCounter';
import { Dialog, Field, Money, Stepper, useToast } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, ApiError, num, requestId } from '../../lib/api';
import { toPieces } from '../../lib/adapters';
import { countTotal, parseAmount } from '../../lib/money';
import type { BillView } from '../../lib/types';

type Method = 'CASH' | 'CARD' | 'PLATFORM';
type Mode = 'BALANCE' | 'AMOUNT' | 'ITEMS';

interface Preview {
  previewId: string; amount: string; change: string; changePieces: Record<string, number> | null;
  status: 'OK' | 'CHANGE_IMPOSSIBLE' | 'OUTSIDE_CHANGE' | 'CANCELLED';
}
export interface PaymentResult {
  payment: { id: string; amount: number };
  cash: { change: number; giveBack: Record<string, number>; outside: boolean } | null;
}

export function PaymentPanel({ bill, methods, onPaid }: { bill: BillView; methods: string[]; onPaid(r: PaymentResult): void }) {
  const { t, error } = useI18n();
  const { can } = useAuth();
  const toast = useToast();
  const platform = bill.channel === 'PLATFORM';
  const available: Method[] = platform ? ['PLATFORM'] : (['CASH', 'CARD'] as Method[]).filter((m) => methods.includes(m));
  const amountMode = bill.mode === 'AMOUNT';
  const modes: Mode[] = amountMode ? ['BALANCE', 'AMOUNT'] : ['BALANCE', 'AMOUNT', 'ITEMS'];
  const [method, setMethod] = useState<Method>(available[0] ?? 'CASH');
  const [mode, setMode] = useState<Mode>('BALANCE');
  const [amountText, setAmountText] = useState('');
  const [units, setUnits] = useState<Record<string, number>>({});
  const [received, setReceived] = useState<Record<string, number>>({});
  const [attempt, setAttempt] = useState(requestId);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [result, setResult] = useState<PaymentResult | null>(null);

  const payableLines = useMemo(() => bill.orders.flatMap((o) => o.lines).filter((l) => l.due > 0), [bill]);
  const itemsTotal = payableLines.reduce((s, l) => s + (units[l.id] ?? 0) * l.unitPrice, 0);
  const amount = mode === 'BALANCE' ? bill.balance : mode === 'AMOUNT' ? parseAmount(amountText) ?? 0 : itemsTotal;
  const receivedTotal = countTotal(received);
  const ready = amount > 0 && amount <= bill.balance + 0.001 && (method !== 'CASH' || receivedTotal >= amount - 0.001);

  /** What is paid, in the API's words. "The whole balance" is all unpaid units in ITEMS mode. */
  const selection = () => {
    if (mode === 'AMOUNT' || (mode === 'BALANCE' && amountMode)) return { mode: 'AMOUNT', amount: amount.toFixed(2) };
    const lines = mode === 'BALANCE'
      ? payableLines.map((l) => ({ lineId: l.id, units: l.due }))
      : Object.entries(units).filter(([, n]) => n > 0).map(([lineId, n]) => ({ lineId, units: n }));
    return { mode: 'ITEMS', lines };
  };

  const done = (r: PaymentResult) => {
    setResult(r);
    setPreview(null);
    setReceived({});
    setUnits({});
    setAmountText('');
    setAttempt(requestId());
    onPaid(r);
  };
  const failed = (e: unknown) => {
    toast(e instanceof ApiError && e.code === 'PERMISSION_DENIED' ? t('approval.refused') : error(e), 'bad');
    if (e instanceof ApiError && e.code !== 'NETWORK') setAttempt(requestId());
  };

  const confirmCash = async (p: Preview) => {
    const r = await api<{ id: string; amount: string; changePieces: Record<string, number> }>('POST', `/bills/${bill.id}/payments/cash/confirm`, { previewId: p.previewId }, attempt);
    done({ payment: { id: r.id, amount: num(r.amount) }, cash: { change: num(p.change), giveBack: r.changePieces, outside: p.status === 'OUTSIDE_CHANGE' } });
  };

  const submit = async () => {
    setBusy(true);
    try {
      if (method === 'CASH') {
        const p = await api<Preview>('POST', `/bills/${bill.id}/payments/cash/preview`, { ...selection(), received: toPieces(received) });
        if (p.status === 'OK') await confirmCash(p);
        else setPreview(p);
      } else {
        const r = await api<{ id: string; amount: string }>('POST', `/bills/${bill.id}/payments`, { ...selection(), method: method === 'CARD' ? 'CARD_TPE' : 'PARTNER' }, attempt);
        done({ payment: { id: r.id, amount: num(r.amount) }, cash: null });
      }
    } catch (e) {
      failed(e);
    } finally {
      setBusy(false);
    }
  };

  if (bill.balance <= 0) {
    return (
      <div className="stack">
        {result && <ChangeToGive result={result} />}
        <div className="alert ok">{t('pay.settled')}</div>
      </div>
    );
  }

  return (
    <div className="stack">
      {result && <ChangeToGive result={result} />}
      {amountMode && <div className="alert">{t('pay.amountModeHint')}</div>}
      <div className="row">
        {available.map((m) => (
          <button key={m} className={`btn grow${method === m ? ' selected' : ''}`} onClick={() => setMethod(m)}>{t(`method.${m}`)}</button>
        ))}
      </div>
      {!platform && (
        <div className="chips">
          {modes.filter((m) => m !== 'ITEMS' || can('payments.items')).filter((m) => m !== 'AMOUNT' || can('payments.amount')).map((m) => (
            <button key={m} className={`chip${mode === m ? ' active' : ''}`} onClick={() => setMode(m)}>{t(`pay.mode.${m}`)}</button>
          ))}
        </div>
      )}
      {mode === 'AMOUNT' && (
        <Field label={t('pay.amount')} hint={amountMode ? undefined : t('pay.amountSwitchHint')}>
          <input className="input num" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </Field>
      )}
      {mode === 'ITEMS' && (
        <div className="lines">
          {payableLines.map((l) => (
            <div key={l.id} className="line">
              <div className="grow">{l.item}{l.variant && l.variant !== 'Standard' ? ` · ${l.variant}` : ''}<div className="muted small">{t('pay.unitsLeft', { n: l.due })} · <Money value={l.unitPrice} /></div></div>
              <Stepper value={units[l.id] ?? 0} max={l.due} onChange={(n) => setUnits({ ...units, [l.id]: n })} />
            </div>
          ))}
        </div>
      )}
      <div className="row between"><b>{t('pay.toPay')}</b><b className="big"><Money value={amount} currency /></b></div>
      {method === 'CASH' && (
        <>
          <CashCounter counts={received} onChange={setReceived} />
          {receivedTotal > amount && <div className="alert">{t('pay.changeExpected')} <Money value={receivedTotal - amount} currency /></div>}
        </>
      )}
      <button className="btn primary big block" disabled={busy || !ready} onClick={submit}>
        {t('pay.confirm', { method: t(`method.${method}`) })}
      </button>
      {preview && (
        <ChangeImpossible billId={bill.id} preview={preview} onClose={() => setPreview(null)}
          onResolved={async (p) => {
            if (p.status === 'OUTSIDE_CHANGE') {
              try { await confirmCash(p); } catch (e) { failed(e); }
            } else {
              setPreview(null);
              toast(t('pay.askOtherPieces'), 'ok');
            }
          }} />
      )}
    </div>
  );
}

/** What to give back after a cash payment: the exact notes and coins from the drawer. */
function ChangeToGive({ result }: { result: PaymentResult }) {
  const { t } = useI18n();
  if (!result.cash || result.cash.change <= 0) return <div className="alert ok">{t('pay.recorded')} <Money value={result.payment.amount} currency /></div>;
  const pieces = Object.entries(result.cash.giveBack).sort((a, b) => Number(b[0]) - Number(a[0]));
  return (
    <div className="alert ok stack tight">
      <b>{t('pay.giveBack')} <Money value={result.cash.change} currency /></b>
      {result.cash.outside ? <span>{t('pay.changeFromOutside')}</span> : <span className="num">{pieces.map(([v, n]) => `${n} × ${v}`).join('   ')}</span>}
    </div>
  );
}

/** CAI-04: no exact change in the drawer. A manager confirms with their PIN and chooses what to do. */
function ChangeImpossible({ billId, preview, onClose, onResolved }: { billId: string; preview: Preview; onClose(): void; onResolved(p: Preview): void }) {
  const { t } = useI18n();
  const { can } = useAuth();
  const [resolution, setResolution] = useState<'CUSTOMER_EXACT' | 'OUTSIDE_CHANGE' | 'CANCEL'>('CUSTOMER_EXACT');
  const [reason, setReason] = useState('');
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [busy, setBusy] = useState(false);
  const self = can('cash.intervene');
  const toast = useToast();
  return (
    <Dialog title={t('pay.noChangeTitle')} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy || reason.trim().length < 3 || (!self && (!username || pin.length < 4))} onClick={async () => {
          setBusy(true);
          try {
            const p = await api<Preview>('POST', `/bills/${billId}/payments/cash/intervention`, {
              previewId: preview.previewId, resolution, reason: reason.trim(), ...(self ? {} : { managerUsername: username.trim(), managerPin: pin }),
            });
            onResolved(p);
          } catch (e) {
            toast(e instanceof ApiError && e.code === 'PERMISSION_DENIED' ? t('approval.refused') : t('error.generic'), 'bad');
          } finally { setBusy(false); setPin(''); }
        }}>{t('approval.approve')}</button>
      </>
    }>
      <div className="stack">
        <div className="alert warn">{t('pay.noChangeMessage', { change: preview.change })}</div>
        <div className="stack tight">
          {(['CUSTOMER_EXACT', 'OUTSIDE_CHANGE', 'CANCEL'] as const).map((r) => (
            <label key={r} className="check"><input type="radio" checked={resolution === r} onChange={() => setResolution(r)} />{t(`pay.resolution.${r}`)}</label>
          ))}
        </div>
        <Field label={t('common.reason')}><input className="input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
        {!self && <ManagerFields username={username} pin={pin} onUsername={setUsername} onPin={setPin} />}
      </div>
    </Dialog>
  );
}

function ManagerFields({ username, pin, onUsername, onPin }: { username: string; pin: string; onUsername(v: string): void; onPin(v: string): void }) {
  const { t } = useI18n();
  return (
    <>
      <Field label={t('approval.manager')}><input className="input" autoComplete="off" autoCapitalize="none" value={username} onChange={(e) => onUsername(e.target.value)} /></Field>
      <Field label={t('approval.pin')}><input className="input num" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={pin} onChange={(e) => onPin(e.target.value.replace(/\D/g, ''))} /></Field>
    </>
  );
}

/** A manager types their username and PIN on this screen to approve an exception (release with a balance, refund…). */
export function ManagerApproval({ title, message, onClose, onApprove, needReason, optional }: {
  title: string;
  message: string;
  needReason?: boolean;
  /** The signed-in account already has the right: no PIN needed. */
  optional?: boolean;
  onClose(): void;
  onApprove(approval: { managerUsername?: string; managerPin?: string }, reason: string): Promise<void> | void;
}) {
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [pin, setPin] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy || (!optional && (!username || pin.length < 4)) || (needReason && reason.trim().length < 3)} onClick={async () => {
          setBusy(true);
          try { await onApprove(optional ? {} : { managerUsername: username.trim(), managerPin: pin }, reason.trim()); } finally { setBusy(false); setPin(''); }
        }}>{t('approval.approve')}</button>
      </>
    }>
      <div className="stack">
        <div className="alert warn">{message}</div>
        {needReason && <Field label={t('common.reason')}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        {!optional && <ManagerFields username={username} pin={pin} onUsername={setUsername} onPin={setPin} />}
      </div>
    </Dialog>
  );
}
