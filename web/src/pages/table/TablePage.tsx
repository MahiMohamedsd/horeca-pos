/**
 * The customer's page, opened by scanning the table's QR code (QRP-01 to QRP-05).
 *
 * It shows the current bill live and lets the customer pay online: everything left, or only
 * their own items (split bill). It never shows staff names, costs or other tables, and it
 * cannot order: ordering stays with the server in V1. When the table is free, the page simply
 * says so.
 *
 * Payment flow: the backend starts a payment and answers the provider's checkout URL; the
 * provider sends the customer back here with ?payment=<id>, and the page follows that
 * payment until the provider's confirmation reaches the backend.
 */
import { useEffect, useMemo, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { Field, Money, Stepper, useLoad } from '../../components/ui';
import { LANGS, useI18n, type Lang } from '../../i18n';
import { api, ApiError, requestId } from '../../lib/api';
import { useBillLive } from '../../lib/live';

interface Branding { name: string; logoUrl: string | null; primaryColor: string | null; language: string; currency: string }
interface Access { restaurant: Branding; table: string; session: string | null }
interface Line { id: string; item: string; variant: string; options: string[]; quantity: number; paid: number; payable: number; unitPrice: number; amount: number }
interface CustomerBill {
  restaurant: Branding;
  table: string;
  number: number;
  lines: Line[];
  total: number;
  discount: number;
  net: number;
  paid: number;
  pending: number;
  balance: number;
  settled: boolean;
  canPayOnline: boolean;
  canApplyCode: boolean;
  payments: { number: number; method: string; amount: number; at: string }[];
}
interface Receipt { number: number; at: string; restaurant: string; address: string | null; billNumber: number; table: string | null; method: string; reference: string | null; amount: number; balanceAfter: number; currency: string }
interface PaymentStatus { paymentId: string; status: 'PENDING' | 'CONFIRMED' | 'FAILED'; failedReason: string | null; receipt: Receipt | null }

export function TablePage() {
  const { qrToken = '' } = useParams();
  const [search, setSearch] = useSearchParams();
  const { t, lang, setLang, error } = useI18n();
  const access = useLoad(() => api<Access>('GET', `/api/public/tables/${encodeURIComponent(qrToken)}`), [qrToken]);
  const session = access.data?.session ?? null;
  const bill = useLoad(async () => (session ? api<CustomerBill>('GET', `/api/public/sessions/${session}/bill`) : null), [session]);
  useBillLive(session, () => void bill.reload());

  const [mode, setMode] = useState<'BALANCE' | 'ITEMS'>('BALANCE');
  const [units, setUnits] = useState<Record<string, number>>({});
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ kind: 'ok' | 'bad' | 'info'; text: string } | null>(null);
  const [receipt, setReceipt] = useState<Receipt | null>(null);
  const paymentId = search.get('payment');

  // The restaurant's colour on the customer's phone too.
  useEffect(() => {
    const c = access.data?.restaurant.primaryColor;
    if (c) document.documentElement.style.setProperty('--brand', c);
  }, [access.data]);

  // Back from the provider: follow the payment until it is confirmed or failed.
  useEffect(() => {
    if (!paymentId || !session) return;
    let stop = false;
    let tries = 0;
    const poll = async () => {
      try {
        const s = await api<PaymentStatus>('GET', `/api/public/sessions/${session}/payments/${paymentId}`);
        if (s.status === 'CONFIRMED') {
          setMessage({ kind: 'ok', text: t('table.paid') });
          setReceipt(s.receipt);
        } else if (s.status === 'FAILED') {
          setMessage({ kind: 'bad', text: t('table.payFailed') });
        } else if (!stop && tries++ < 40) {
          setMessage({ kind: 'info', text: t('table.payWaiting') });
          setTimeout(poll, 3000);
          return;
        }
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
  const amount = mode === 'BALANCE' ? b?.balance ?? 0 : itemsTotal;

  const pay = async () => {
    if (!b || !session) return;
    setBusy(true);
    setMessage(null);
    try {
      const body: Record<string, unknown> = { requestId: requestId(), mode };
      if (mode === 'ITEMS') body.items = Object.entries(units).filter(([, n]) => n > 0).map(([lineId, n]) => ({ lineId, units: n }));
      const started = await api<{ paymentId: string; redirectUrl: string }>('POST', `/api/public/sessions/${session}/payments`, body);
      location.href = started.redirectUrl;
    } catch (e) {
      setMessage({ kind: 'bad', text: error(e) });
      void bill.reload();
    } finally {
      setBusy(false);
    }
  };

  const applyCode = async () => {
    if (!session) return;
    try {
      await api('POST', `/api/public/sessions/${session}/promo`, { code: code.trim() });
      setCode('');
      setMessage({ kind: 'ok', text: t('table.codeApplied') });
      void bill.reload();
    } catch (e) {
      setMessage({ kind: 'bad', text: e instanceof ApiError && e.status === 404 ? t('table.codeUnknown') : error(e) });
    }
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
                    {l.item}{l.variant && l.variant !== 'Normal' ? ` · ${l.variant}` : ''}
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
                <button className={`chip${mode === 'ITEMS' ? ' active' : ''}`} onClick={() => setMode('ITEMS')}>{t('table.payMine')}</button>
              </div>
              {mode === 'ITEMS' && <div className="muted small">{t('table.payMineHint')}</div>}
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
            <button className="btn primary big block" disabled={busy || amount <= 0 || b.pending > 0} onClick={pay}>
              {b.pending > 0 ? t('table.payInProgress') : <>{t('table.payOnline')} · <Money value={amount} currency /></>}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
