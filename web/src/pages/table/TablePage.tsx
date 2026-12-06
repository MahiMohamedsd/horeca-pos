/**
 * The customer's page, opened by scanning the table's QR code (QRP-01 to QRP-05).
 *
 * It shows the current bill live and lets the customer pay online: everything left, or only
 * their own items (split bill). It never shows staff names, costs or other tables, and it
 * cannot order: ordering stays with the server in V1. When the table is free, the page simply
 * says so.
 *
 * Only the CURRENT sitting is shown: the permanent table QR finds the table, and the API
 * answers with the private session of the sitting, which is needed to pay.
 * Payment flow: the API starts a payment and answers the provider's checkout URL; the
 * provider sends the customer back here, and the page follows that payment until the
 * provider's signed confirmation reaches the API. Once a free amount was paid, the bill is in
 * amount mode and the customer pays an amount, not items.
 */
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Field, Money, Stepper, useLoad } from '../../components/ui';
import { LANGS, useI18n, type Lang } from '../../i18n';
import { api, num, requestId } from '../../lib/api';
import { useBillLive } from '../../lib/live';

interface Branding { name: string; logoUrl: string | null; primaryColor: string | null }
interface ApiQr {
  restaurant: string; table: string; open: boolean; session?: string; onlinePayment?: boolean;
  bill?: { id: string; number: number; mode: 'ITEMS' | 'AMOUNT'; subtotal: string; discount: string; total: string; paid: string; balance: string;
    lines: { id: string; item: string; variant: string; quantity: number; cancelled: number; paid: number; unpaid: number; unitPrice: string; options: { name: string; kind: string }[] | null }[] };
}
interface Line { id: string; item: string; variant: string; options: string[]; quantity: number; paid: number; payable: number; unitPrice: number; amount: number }
interface CustomerBill {
  number: number; mode: 'ITEMS' | 'AMOUNT'; lines: Line[]; total: number; discount: number; net: number; paid: number; pending: number; balance: number;
  settled: boolean; canPayOnline: boolean; canApplyCode: boolean;
}
interface Receipt { number: number; at: string; restaurant: string; address: string | null; billNumber: number; table: string | null; method: string; reference: string | null; amount: number; balanceAfter: number }
interface PaymentStatus { id: string; number: number; status: 'PENDING' | 'CONFIRMED' | 'FAILED'; amount: string; at: string; restaurant: string; billNumber: number; balance: string }

const PENDING_KEY = 'horeca.qr.payment';

function toCustomerBill(q: ApiQr): CustomerBill | null {
  const b = q.bill;
  if (!b) return null;
  const lines = b.lines.filter((l) => l.quantity - l.cancelled > 0).map((l) => ({
    id: l.id, item: l.item, variant: l.variant, options: (l.options ?? []).map((o) => (o.kind === 'REMOVE' ? `− ${o.name}` : `+ ${o.name}`)),
    quantity: l.quantity - l.cancelled, paid: l.paid, payable: l.unpaid, unitPrice: num(l.unitPrice), amount: num(l.unitPrice) * (l.quantity - l.cancelled),
  }));
  return {
    number: b.number, mode: b.mode, lines, total: num(b.subtotal), discount: num(b.discount), net: num(b.total), paid: num(b.paid), pending: 0,
    balance: num(b.balance), settled: num(b.balance) <= 0 && num(b.total) > 0, canPayOnline: !!q.onlinePayment, canApplyCode: false,
  };
}

export function TablePage() {
  const { qrToken = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const { t, lang, setLang, error } = useI18n();
  const qr = useLoad(() => api<ApiQr>('GET', `/qr/${encodeURIComponent(qrToken)}`), [qrToken]);
  const access = { data: qr.data ? { restaurant: { name: qr.data.restaurant, logoUrl: null, primaryColor: null } as Branding, table: qr.data.table, session: qr.data.open ? qr.data.session ?? null : null } : null, error: qr.error };
  const session = access.data?.session ?? null;
  const bill = { data: qr.data ? toCustomerBill(qr.data) : null, reload: qr.reload };
  useBillLive(session, () => void qr.reload());

  const [mode, setMode] = useState<'BALANCE' | 'ITEMS' | 'AMOUNT'>('BALANCE');
  const [units, setUnits] = useState<Record<string, number>>({});
  const [amountText, setAmountText] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'bad' | 'info'; text: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const paymentId = search.get('payment') ? sessionStorage.getItem(PENDING_KEY) : null;

  // Back from the provider: follow the payment until the signed confirmation reaches the API.
  useEffect(() => {
    if (!paymentId || !session) return;
    let stop = false;
    let tries = 0;
    const poll = async () => {
      try {
        const s = await api<PaymentStatus>('GET', `/qr/payments/${paymentId}?session=${encodeURIComponent(session)}`);
        if (s.status === 'CONFIRMED') {
          setMessage({ kind: 'ok', text: t('table.paid') });
          setReceipt({ number: s.number, at: s.at, restaurant: s.restaurant, address: null, billNumber: s.billNumber, table: access.data?.table ?? null, method: 'QR', reference: null, amount: num(s.amount), balanceAfter: num(s.balance) });
        } else if (s.status === 'FAILED') {
          setMessage({ kind: 'bad', text: t('table.payFailed') });
        } else if (!stop && tries++ < 40) {
          setMessage({ kind: 'info', text: t('table.payWaiting') });
          setTimeout(poll, 3000);
          return;
        }
        sessionStorage.removeItem(PENDING_KEY);
        setSearch({}, { replace: true });
        void bill.reload();
      } catch {
        if (!stop && tries++ < 40) setTimeout(poll, 3000);
      }
    };
    void poll();
    return () => { stop = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paymentId, session]);

  const b = bill.data;
  const itemsTotal = useMemo(() => (b?.lines ?? []).reduce((s, l) => s + (units[l.id] ?? 0) * l.unitPrice, 0), [b, units]);
  const amount = mode === 'BALANCE' ? b?.balance ?? 0 : mode === 'AMOUNT' ? Number(amountText.replace(',', '.')) || 0 : itemsTotal;

  const pay = async () => {
    if (!b || !session) return;
    setBusy(true);
    setMessage(null);
    try {
      // ITEMS mode: "everything left" is every unpaid unit; AMOUNT mode: a balance, never items (§7.1).
      const lines = mode === 'ITEMS'
        ? Object.entries(units).filter(([, n]) => n > 0).map(([lineId, n]) => ({ lineId, units: n }))
        : b.lines.filter((l) => l.payable > 0).map((l) => ({ lineId: l.id, units: l.payable }));
      const body = b.mode === 'AMOUNT' || mode === 'AMOUNT'
        ? { session, mode: 'AMOUNT', amount: amount.toFixed(2) }
        : { session, mode: 'ITEMS', lines };
      const started = await api<{ paymentId: string; checkoutUrl: string }>('POST', `/qr/${encodeURIComponent(qrToken)}/pay`, {
        ...body, returnUrl: `${location.origin}/t/${qrToken}?payment=1`,
      }, requestId());
      sessionStorage.setItem(PENDING_KEY, started.paymentId);
      location.href = started.checkoutUrl;
    } catch (e) {
      setMessage({ kind: 'bad', text: error(e) });
      void bill.reload();
    } finally {
      setBusy(false);
    }
  };

  const applyCode = async () => {
    // Promo codes are applied by the cashier before the first payment (PRO-02); not on this page.
    setCode('');
  };

  if (access.error) {
    return <div className="customer"><div className="alert bad">{t('table.unknown')}</div></div>;
  }
  const brand = access.data?.restaurant;
  return (
    <div className="customer">
      <div className="hero">
        {brand?.logoUrl ? <img src={brand.logoUrl} alt="" /> : <span className="logo-dot" style={{ width: 48, height: 48, borderRadius: 12, background: 'var(--brand)', color: 'var(--brand-ink)', display: 'grid', placeItems: 'center', fontWeight: 800 }}>{brand?.name?.slice(0, 1)}</span>}
        <div className="grow">
          <h1>{brand?.name ?? '…'}</h1>
          {access.data && <div className="muted">{t('floor.table', { n: access.data.table })}</div>}
        </div>
        <select className="input" style={{ width: 'auto', minHeight: 36 }} value={lang} aria-label={t('nav.language')} onChange={(e) => setLang(e.target.value as Lang)}>
          {LANGS.map((l) => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}
        </select>
      </div>

      {message && <div className={`alert ${message.kind === 'info' ? '' : message.kind}`} role="status" style={{ marginBottom: 12 }}>{message.text}</div>}
      {receipt && (
        // The customer's digital receipt for this transaction (QRP-03, PAY-05).
        <div className="card stack tight receipt" style={{ marginBottom: 12 }}>
          <header className="row between"><h2>{t('table.receipt')}</h2><span className="muted num">N° {receipt.number}</span></header>
          <div className="small">{receipt.restaurant}{receipt.address ? ` · ${receipt.address}` : ''}</div>
          <div className="row between small"><span>{t('common.date')}</span><span className="num">{new Date(receipt.at).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span></div>
          <div className="row between small"><span>{t('table.receiptBill')}</span><span className="num">#{receipt.billNumber}</span></div>
          {receipt.table && <div className="row between small"><span>{t('table.receiptTable')}</span><span className="num">{receipt.table}</span></div>}
          <div className="row between small"><span>{t('table.receiptMethod')}</span><span>{t(`method.${receipt.method}`)}</span></div>
          {receipt.reference && <div className="row between small" style={{ gap: 12 }}><span>{t('table.receiptReference')}</span><span className="num" style={{ wordBreak: 'break-all', textAlign: 'end' }}>{receipt.reference}</span></div>}
          <div className="row between"><b>{t('table.receiptAmount')}</b><b><Money value={receipt.amount} currency /></b></div>
          <div className="row between small"><span>{t('table.receiptBalance')}</span><span><Money value={receipt.balanceAfter} currency /></span></div>
          <button className="btn" onClick={() => window.print()}>{t('table.receiptSave')}</button>
        </div>
      )}

      {!access.data ? <div className="empty">{t('common.loading')}</div> : !session ? (
        <div className="card empty">{t('table.noBill')}</div>
      ) : !b ? <div className="empty">{t('common.loading')}</div> : (
        <div className="stack">
          <div className="card stack">
            <header><h2>{t('table.yourBill')}</h2><span className="muted num">#{b.number}</span></header>
            <div className="lines">
              {b.lines.map((l) => (
                <div key={l.id} className="line">
                  <span className="qty num">{l.quantity}×</span>
                  <div className="grow">
                    {l.item}{l.variant && l.variant !== 'Standard' ? ` · ${l.variant}` : ''}
                    {l.options.length > 0 && <div className="muted small">{l.options.join(', ')}</div>}
                    {l.paid > 0 && <span className="badge ok">{t('bill.paidN', { n: l.paid })}</span>}
                  </div>
                  {mode === 'ITEMS' && l.payable > 0 ? (
                    <Stepper value={units[l.id] ?? 0} max={l.payable} onChange={(n) => setUnits({ ...units, [l.id]: n })} />
                  ) : <Money value={l.amount} />}
                </div>
              ))}
            </div>
            <div className="totals">
              <span>{t('bill.total')}</span><Money value={b.total} />
              {b.discount > 0 && (<><span>{t('bill.discount')}</span><span>−<Money value={b.discount} /></span></>)}
              {b.paid > 0 && (<><span>{t('bill.paid')}</span><Money value={b.paid} /></>)}
              {b.pending > 0 && (<><span>{t('bill.pending')}</span><Money value={b.pending} /></>)}
              <span className="big">{t('bill.balance')}</span><span className="big"><Money value={b.balance} currency /></span>
            </div>
          </div>

          {b.settled ? <div className="alert ok">{t('table.allPaid')}</div> : b.canPayOnline ? (
            <>
              <div className="chips">
                <button className={`chip${mode === 'BALANCE' ? ' active' : ''}`} onClick={() => setMode('BALANCE')}>{t('table.payAll')}</button>
                {b.mode === 'ITEMS'
                  ? <button className={`chip${mode === 'ITEMS' ? ' active' : ''}`} onClick={() => setMode('ITEMS')}>{t('table.payMine')}</button>
                  : <button className={`chip${mode === 'AMOUNT' ? ' active' : ''}`} onClick={() => setMode('AMOUNT')}>{t('table.payAmount')}</button>}
              </div>
              {mode === 'ITEMS' && <div className="muted small">{t('table.payMineHint')}</div>}
              {mode === 'AMOUNT' && (
                <Field label={t('table.amountLabel')}><input className="input num" inputMode="decimal" value={amountText} onChange={(e) => setAmountText(e.target.value)} /></Field>
              )}
              {b.canApplyCode && (
                <div className="row">
                  <Field label={t('table.code')}><input className="input" maxLength={40} value={code} onChange={(e) => setCode(e.target.value)} /></Field>
                  <button className="btn" style={{ alignSelf: 'flex-end' }} disabled={!code.trim()} onClick={applyCode}>{t('table.apply')}</button>
                </div>
              )}
            </>
          ) : <div className="alert">{t('table.payAtTill')}</div>}
        </div>
      )}

      {b && !b.settled && b.canPayOnline && (
        <div className="paybar">
          <div>
            <button className="btn primary big block" disabled={busy || amount <= 0 || amount > b.balance + 0.001 || b.pending > 0} onClick={pay}>
              {b.pending > 0 ? t('table.payInProgress') : <>{t('table.payOnline')} · <Money value={amount} currency /></>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
