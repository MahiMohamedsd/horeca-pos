/**
 * The till's cash register (CAI-01 to CAI-07): open with a count, cash in/out with a reason,
 * close with a full recount. The closing report shows the expected and counted totals and
 * the gap, per note and coin.
 */
import { useState } from 'react';
import { CashCounter } from '../../components/CashCounter';
import { Dialog, Field, Money, useAction } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, num } from '../../lib/api';
import { methodKey, toPieces } from '../../lib/adapters';
import { countTotal } from '../../lib/money';

interface Report {
  cashier: string;
  openingTotal: number;
  payments: { method: string; amount: number; count: number }[];
  cashIn: number;
  cashOut: number;
  refunds: number;
  expectedTotal: number;
  countedTotal: number;
  difference: number;
  denominations: { value: string; expected: number; counted: number | null; difference: number | null }[];
}

/** Z report as the API returns it (CAI-08). */
interface ApiZReport {
  cashier?: string; opening: string; expected: string | null; counted: string | null; difference: string | null;
  byMethod: { method: string; count: number; amount: string }[]; refunds: { count: number; amount: string };
  movements: { kind: string; count: number; amount: string }[];
  drawer: { value: number; quantity: number }[]; closingCount: Record<string, number> | null;
}

function toReport(z: ApiZReport): Report {
  const moved = (k: string) => num(z.movements.find((m) => m.kind === k)?.amount);
  const counted = z.closingCount ?? {};
  const values = [...new Set([...z.drawer.map((d) => String(d.value)), ...Object.keys(counted)])].sort((a, b) => Number(b) - Number(a));
  return {
    cashier: z.cashier ?? '', openingTotal: num(z.opening),
    payments: z.byMethod.map((p) => ({ method: methodKey(p.method), count: p.count, amount: num(p.amount) })),
    cashIn: moved('CASH_IN'), cashOut: -moved('CASH_OUT'), refunds: num(z.refunds.amount),
    expectedTotal: num(z.expected), countedTotal: num(z.counted), difference: num(z.difference),
    denominations: values.map((v) => {
      const expected = z.drawer.find((d) => String(d.value) === v)?.quantity ?? 0;
      const c = counted[v] ?? 0;
      return { value: v, expected, counted: c, difference: c - expected };
    }),
  };
}

export function OpenRegister({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [counts, setCounts] = useState<Record<string, number>>({});
  return (
    <Dialog title={t('register.open')} onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy} onClick={async () => {
          if (await run(() => api('POST', '/register/open', { pieces: toPieces(counts) }), t('register.opened'))) onDone();
        }}>{t('register.openWith', { amount: countTotal(counts).toString() })}</button>
      </>
    }>
      <p className="muted" style={{ marginTop: 0 }}>{t('register.openHint')}</p>
      <CashCounter counts={counts} onChange={setCounts} typed />
    </Dialog>
  );
}

export function MoveCash({ direction, onClose, onDone }: { direction: 'in' | 'out'; onClose(): void; onDone(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [reason, setReason] = useState('');
  return (
    <Dialog title={t(direction === 'in' ? 'register.cashIn' : 'register.cashOut')} onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy || reason.trim().length < 3 || countTotal(counts) === 0} onClick={async () => {
          if (await run(() => api('POST', '/register/movements', { kind: direction === 'in' ? 'CASH_IN' : 'CASH_OUT', pieces: toPieces(counts), reason: reason.trim() }), t('common.saved'))) onDone();
        }}>{t('common.confirm')}</button>
      </>
    }>
      <div className="stack">
        <CashCounter counts={counts} onChange={setCounts} typed />
        <Field label={t('common.reason')}><input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

export function CloseRegister({ onClose, onDone }: { onClose(): void; onDone(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [note, setNote] = useState('');
  const [report, setReport] = useState<Report | null>(null);

  if (report) {
    return (
      <Dialog title={t('register.report')} onClose={onDone} wide footer={
        <><button className="btn" onClick={() => window.print()}>{t('common.print')}</button><button className="btn primary" onClick={onDone}>{t('common.done')}</button></>
      }>
        <div className="stack">
          <div className="kpis">
            <Kpi label={t('register.expected')} value={report.expectedTotal} />
            <Kpi label={t('register.countedTotal')} value={report.countedTotal} />
            <Kpi label={t('register.gap')} value={report.difference} tone={report.difference === 0 ? 'ok' : 'bad'} />
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('register.method')}</th><th className="n">{t('register.count')}</th><th className="n">{t('register.amount')}</th></tr></thead>
              <tbody>
                {report.payments.map((p) => (
                  <tr key={p.method}><td>{t(`method.${p.method}`)}</td><td className="n">{p.count}</td><td className="n"><Money value={p.amount} /></td></tr>
                ))}
                <tr><td>{t('register.cashInTotal')}</td><td /><td className="n"><Money value={report.cashIn} /></td></tr>
                <tr><td>{t('register.cashOutTotal')}</td><td /><td className="n"><Money value={report.cashOut} /></td></tr>
                <tr><td>{t('register.refunds')}</td><td /><td className="n"><Money value={report.refunds} /></td></tr>
              </tbody>
            </table>
          </div>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('register.denomination')}</th><th className="n">{t('register.expected')}</th><th className="n">{t('register.countedTotal')}</th><th className="n">{t('register.gap')}</th></tr></thead>
              <tbody>
                {report.denominations.map((d) => (
                  <tr key={d.value}><td className="num">{d.value}</td><td className="n">{d.expected}</td><td className="n">{d.counted ?? ''}</td>
                    <td className={`n${d.difference ? ' ' : ''}`} style={{ color: d.difference ? 'var(--bad)' : undefined }}>{d.difference ?? ''}</td></tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      </Dialog>
    );
  }

  return (
    <Dialog title={t('register.close')} onClose={onClose} wide footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.cancel')}</button>
        <button className="btn primary" disabled={busy} onClick={async () => {
          const r = await run(async () => {
            await api('POST', '/register/close/start', {}).catch(() => undefined);
            return toReport(await api<ApiZReport>('POST', '/register/close', { pieces: toPieces(counts), ...(note.trim() ? { note: note.trim() } : {}) }));
          });
          if (r) setReport(r);
        }}>{t('register.closeConfirm')}</button>
      </>
    }>
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>{t('register.closeHint')}</p>
        <CashCounter counts={counts} onChange={setCounts} typed />
        <Field label={t('register.note')}><input className="input" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></Field>
      </div>
    </Dialog>
  );
}

export function Kpi({ label, value, tone, plain }: { label: string; value: number | string | null; tone?: 'ok' | 'bad'; plain?: boolean }) {
  return (
    <div className="kpi">
      <div className="label">{label}</div>
      <div className="value" style={{ color: tone === 'bad' ? 'var(--bad)' : tone === 'ok' ? 'var(--ok)' : undefined }}>
        {plain ? <span className="num">{value}</span> : <Money value={value} />}
      </div>
    </div>
  );
}
