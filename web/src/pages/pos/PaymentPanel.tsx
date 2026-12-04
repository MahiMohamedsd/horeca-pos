/**
 * Taking a payment on a bill (PAY-01 to PAY-07, CAI-03, CAI-04).
 *
 * The cashier picks a method and what is paid: the whole balance, a free amount (applied to
 * the oldest lines first, DEC-06) or chosen units of chosen lines. For cash, the notes handed
 * over are tapped in; the backend computes the change from what the drawer really holds and
 * says which notes to give back. When exact change is impossible it answers
 * CHANGE_UNAVAILABLE and a manager must approve the shortfall with their own password.
 *
 * Every attempt carries a request id kept until the backend answers, so a double tap or a
 * retry after a network cut records the payment once (AT-07).
 */
import { useMemo, useState } from 'react';
import { CashCounter } from '../../components/CashCounter';
import { Dialog, Field, Money, Stepper, useToast } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, ApiError, requestId } from '../../lib/api';
import { countTotal, parseAmount } from '../../lib/money';
import type { BillView } from '../../lib/types';

type Method = 'CASH' | 'CARD' | 'PLATFORM';
type Mode = 'BALANCE' | 'AMOUNT' | 'ITEMS';

interface PaymentResult {
  payment: { id: string; amount: number };
  cash: { received: number; change: number; giveBack: Record<string, number>; changeShortfall: number | null } | null;
  bill: BillView;
}

export function PaymentPanel({ bill, methods, onPaid }: { bill: BillView; methods: string[]; onPaid(r: PaymentResult): void }) {
  const { t, error } = useI18n();
  const toast = useToast();
  const platform = bill.channel === 'PLATFORM';
  const available: Method[] = platform ? ['PLATFORM'] : (['CASH', 'CARD'] as Method[]).filter((m) => methods.length === 0 || methods.includes(m));
  const [method, setMethod] = useState<Method>(available[0] ?? 'CASH');
  const [mode, setMode] = useState<Mode>('BALANCE');
  const [amountText, setAmountText] = useState('');
  const [units, setUnits] = useState<Record<string, number>>({});
  const [received, setReceived] = useState<Record<string, number>>({});
  const [reference, setReference] = useState('');
  const [attempt, setAttempt] = useState(requestId);
  const [busy, setBusy] = useState(false);
  const [needApproval, setNeedApproval] = useState(false);
  const [result, setResult] = useState<PaymentResult | null>(null);

  const payableLines = useMemo(() => bill.orders.flatMap((o) => o.lines).filter((l) => l.due > 0), [bill]);
  const itemsTotal = payableLines.reduce((s, l) => s + (units[l.id] ?? 0) * l.unitPrice, 0);
  const amount = mode === 'BALANCE' ? bill.balance : mode === 'AMOUNT' ? parseAmount(amountText) ?? 0 : itemsTotal;
  const receivedTotal = countTotal(received);
  const ready = amount > 0 && amount <= bill.balance + 0.001 && (method !== 'CASH' || receivedTotal >= amount - 0.001);

  const submit = async (managerApproval?: { username: string; password: string }) => {
    setBusy(true);
    const body: Record<string, unknown> = { requestId: attempt, method, mode };
    if (mode === 'AMOUNT') body.amount = amount;
    if (mode === 'ITEMS') body.items = Object.entries(units).filter(([, n]) => n > 0).map(([lineId, n]) => ({ lineId, units: n }));
    if (method === 'CASH') body.received = received;
    if (method === 'CARD' && reference.trim()) body.reference = reference.trim();
    if (managerApproval) body.managerApproval = managerApproval;
    try {
      const r = await api<PaymentResult>('POST', `/api/bills/${bill.id}/payments`, body);
      setResult(r);
      setNeedApproval(false);
      setReceived({});
      setUnits({});
      setAmountText('');
      setReference('');
      setAttempt(requestId());
      onPaid(r);
    } catch (e) {
      if (e instanceof ApiError && e.code === 'CHANGE_UNAVAILABLE') {
        setNeedApproval(true);
      } else {
        toast(error(e), 'bad');
      }
      // A refused payment was not recorded: the next attempt is a new request.
      if (e instanceof ApiError && e.code !== 'NETWORK') setAttempt(requestId());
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
      <div className="row">
        {available.map((m) => (
          <button key={m} className={`btn grow${method === m ? ' selected' : ''}`} onClick={() => setMethod(m)}>{t(`method.${m}`)}</button>
        ))}
      </div>
      {!platform && (
        <div className="chips">
          {(['BALANCE', 'AMOUNT', 'ITEMS'] as Mode[]).map((m) => (
            <button key={m} className={`chip${mode === m ? ' active' : ''}`} onClick={() => setMode(m)}>{t(`pay.mode.${m}`)}</button>
          ))}
        </div>
      )}
      {mode === 'AMOUNT' && (
        <Field label={t('pay.amount')} hint={t('pay.amountHint')}>
          <input className="input num" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} />
        </Field>
      )}
      {mode === 'ITEMS' && (
        <div className="lines">
          {payableLines.map((l) => (
            <div key={l.id} className="line">
              <div className="grow">{l.item}{l.variant && l.variant !== 'Normal' ? ` · ${l.variant}` : ''}<div className="muted small">{t('pay.unitsLeft', { n: l.due })} · <Money value={l.unitPrice} /></div></div>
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
      {method === 'CARD' && (
        <Field label={t('pay.reference')} hint={t('pay.referenceHint')}>
          <input className="input" maxLength={80} value={reference} onChange={(e) => setReference(e.target.value)} />
        </Field>
      )}
      <button className="btn primary big block" disabled={busy || !ready} onClick={() => submit()}>
        {t('pay.confirm', { method: t(`method.${method}`) })}
      </button>
      {needApproval && <ManagerApproval title={t('pay.noChangeTitle')} message={t('pay.noChangeMessage')} onClose={() => setNeedApproval(false)} onApprove={submit} />}
    </div>
  );
}

/** What to give back after a cash payment: the exact notes and coins, or the shortfall. */
function ChangeToGive({ result }: { result: PaymentResult }) {
  const { t } = useI18n();
  if (!result.cash || result.cash.change <= 0) return <div className="alert ok">{t('pay.recorded')} <Money value={result.payment.amount} currency /></div>;
  const pieces = Object.entries(result.cash.giveBack).sort((a, b) => Number(b[0]) - Number(a[0]));
  return (
    <div className="alert ok stack tight">
      <b>{t('pay.giveBack')} <Money value={result.cash.change} currency /></b>
      <span className="num">{pieces.map(([v, n]) => `${n} × ${v}`).join('   ')}</span>
      {result.cash.changeShortfall ? <span>{t('pay.shortfall')} <Money value={result.cash.changeShortfall} currency /></span> : null}
    </div>
  );
}

/** A manager types their own credentials on the cashier's screen to approve an exception. */
export function ManagerApproval({ title, message, onClose, onApprove, needReason, }: {
  title: string;
  message: string;
  needReason?: boolean;
  onClose(): void;
  onApprove(credentials: { username: string; password: string }, reason: string): Promise<void> | void;
}) {
  const { t } = useI18n();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Dialog title={title} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy || !username || !password || (needReason && !reason.trim())} onClick={async () => {
          setBusy(true);
          try { await onApprove({ username: username.trim(), password }, reason.trim()); } finally { setBusy(false); setPassword(''); }
        }}>{t('approval.approve')}</button>
      </>
    }>
      <div className="stack">
        <div className="alert warn">{message}</div>
        {needReason && <Field label={t('common.reason')}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>}
        <Field label={t('approval.manager')}><input className="input" autoComplete="off" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} /></Field>
        <Field label={t('login.password')}><input className="input" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}
