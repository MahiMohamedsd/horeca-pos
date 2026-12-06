/**
 * Dashboard and reports (RAP-01 to RAP-03, FIN-02, FIN-03).
 *
 * Reports are rendered from the backend's report document: titled tables with typed
 * columns. The same document is what the PDF and Excel exports contain, so the screen, the
 * PDF and the spreadsheet always agree.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Field, LoadError, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, download } from '../../lib/api';
import { formatMoney, formatQty } from '../../lib/money';
import { useLive } from '../../lib/live';
import { methodKey } from '../../lib/adapters';
import { Kpi } from '../pos/Register';

type ColumnType = 'TEXT' | 'MONEY' | 'QUANTITY' | 'INTEGER' | 'PERCENT';
interface Column { key: string; label: string; type: ColumnType }
interface Table { title: string; columns: Column[]; rows: unknown[][]; total?: unknown[] }
interface ReportDocument { code: string; title: string; from: string; to: string; tables: Table[]; notes: string[] }
interface Dash {
  day: string; sales: number; bills: number; averageTicket: number; openTables: number;
  collected: { method: string; amount: number }[];
  register: { open: boolean; status?: string; since?: string };
  alerts: { lowStock: number; stockToFix: number; failedPrints: number };
}
type PeriodKind = 'DAY' | 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';

const today = () => new Date().toISOString().slice(0, 10);
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);

/** Business days covered by a period around a date (the server applies the day cutoff). */
function bounds(kind: PeriodKind, date: string, from: string, to: string): { from: string; to: string } {
  if (kind === 'CUSTOM') return { from, to };
  const [y, m] = date.split('-').map(Number);
  if (kind === 'DAY') return { from: date, to: date };
  if (kind === 'MONTH') return { from: iso(y, m - 1, 1), to: iso(y, m, 0) };
  if (kind === 'QUARTER') { const q = Math.floor((m - 1) / 3) * 3; return { from: iso(y, q, 1), to: iso(y, q + 3, 0) }; }
  return { from: iso(y, 0, 1), to: iso(y, 11, 31) };
}

/** Home of the back office: today's figures and what needs attention. */
export function Dashboard() {
  const { t } = useI18n();
  const dash = useLoad(() => api<Dash>('GET', '/dashboard'));
  useLive((n) => (n.type === 'payment' || n.type === 'bill') && void dash.reload());
  if (dash.error) return <LoadError error={dash.error} retry={dash.reload} />;
  if (!dash.data) return <Loading />;
  const d = dash.data;
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.dashboard')}</h1><span className="muted num">{d.day}</span></div>
      <div className="kpis">
        <Kpi label={t('dash.sales')} value={d.sales} />
        <Kpi label={t('dash.bills')} value={d.bills} plain />
        <Kpi label={t('dash.averageTicket')} value={d.averageTicket} />
        <Kpi label={t('dash.openTables')} value={d.openTables} plain />
      </div>
      <section className="stack tight">
        <h2>{t('dash.collected')}</h2>
        <div className="kpis">
          {d.collected.length === 0 ? <span className="muted">—</span> : d.collected.map((c) => <Kpi key={c.method} label={t(`method.${methodKey(c.method)}`)} value={c.amount} />)}
        </div>
      </section>
      <section className="stack tight">
        <h2>{t('dash.attention')}</h2>
        <div className="kpis">
          <Kpi label={t('dash.register')} value={d.register.open ? t('dash.registerOpen') : t('dash.registerClosed')} plain />
          <Kpi label={t('dash.lowStock')} value={d.alerts.lowStock} plain tone={d.alerts.lowStock ? 'bad' : undefined} />
          <Kpi label={t('stock.tab.tasks')} value={d.alerts.stockToFix} plain tone={d.alerts.stockToFix ? 'bad' : undefined} />
          <Kpi label={t('dash.failedPrints')} value={d.alerts.failedPrints} plain tone={d.alerts.failedPrints ? 'bad' : undefined} />
        </div>
      </section>
    </div>
  );
}

/** Any report, any period, on screen or exported. */
export function Reports() {
  const { t, lang } = useI18n();
  const { has, can } = useAuth();
  const kinds = useLoad(() => api<string[]>('GET', '/reports'));
  const [kind, setKind] = useState('sales');
  const [period, setPeriod] = useState<PeriodKind>('DAY');
  const [date, setDate] = useState(today());
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const { busy, run } = useAction();
  const b = bounds(period, date, from, to);
  const query = `from=${b.from}&to=${b.to}&lang=${lang}`;
  const available = (kinds.data ?? []).filter((k) => k !== 'finance' || has('REPORTS_PLUS'));
  const doc = useLoad(() => api<ReportDocument>('GET', `/reports/${kind}?${query}&format=json`), [kind, query]);
  const exports = has('REPORTS_PLUS') && can('reports.export');

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.reports')}</h1>
        {exports ? (
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => run(() => download(`/reports/${kind}?${query}&format=pdf`, `${kind}_${b.from}_${b.to}.pdf`))}>PDF</button>
            <button className="btn" disabled={busy} onClick={() => run(() => download(`/reports/${kind}?${query}&format=xlsx`, `${kind}_${b.from}_${b.to}.xlsx`))}>Excel</button>
          </div>
        ) : <span className="muted small">{t('reports.exportsNeedPlus')}</span>}
      </div>
      <div className="card flat row wrap" style={{ alignItems: 'flex-end' }}>
        <Field label={t('reports.kind')}>
          <select className="input" value={kind} onChange={(e) => setKind(e.target.value)}>
            {available.map((k) => <option key={k} value={k}>{t(`reports.kind.${k}`)}</option>)}
          </select>
        </Field>
        <Field label={t('reports.period')}>
          <select className="input" value={period} onChange={(e) => setPeriod(e.target.value as PeriodKind)}>
            {(['DAY', 'MONTH', 'QUARTER', 'YEAR', 'CUSTOM'] as PeriodKind[]).map((p) => <option key={p} value={p}>{t(`period.${p}`)}</option>)}
          </select>
        </Field>
        {period === 'CUSTOM' ? (
          <>
            <Field label={t('reports.from')}><input className="input" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label={t('reports.to')}><input className="input" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
          </>
        ) : (
          <Field label={t('reports.date')}><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        )}
      </div>
      {doc.error ? <LoadError error={doc.error} retry={doc.reload} /> : !doc.data ? <Loading /> : <ReportTables doc={doc.data} />}
    </div>
  );
}

function ReportTables({ doc }: { doc: ReportDocument }) {
  const { lang } = useI18n();
  const cell = (v: unknown, type: ColumnType) => {
    if (v === null || v === undefined) return '';
    if (typeof v !== 'number') return String(v);
    // Numbers are isolated left to right, so "1 922,50" is not reordered inside Arabic text.
    if (type === 'MONEY') return <span className="num">{formatMoney(v, lang)}</span>;
    if (type === 'PERCENT') return <span className="num">{formatQty(v, lang)} %</span>;
    return <span className="num">{formatQty(v, lang)}</span>;
  };
  return (
    <div className="stack">
      <div className="muted num">{doc.from === doc.to ? doc.from : `${doc.from} → ${doc.to}`}</div>
      {doc.tables.map((tb) => (
        <section key={tb.title} className="stack tight">
          <h2>{tb.title}</h2>
          <div className="table-wrap">
            <table className="data">
              <thead><tr>{tb.columns.map((c) => <th key={c.key} className={c.type === 'TEXT' ? '' : 'n'}>{c.label}</th>)}</tr></thead>
              <tbody>
                {tb.rows.length === 0 && <tr><td colSpan={tb.columns.length} className="muted">—</td></tr>}
                {tb.rows.map((r, i) => (
                  <tr key={i}>{tb.columns.map((c, j) => <td key={c.key} className={c.type === 'TEXT' ? '' : 'n'}>{cell(r[j], c.type)}</td>)}</tr>
                ))}
              </tbody>
              {tb.total && <tfoot><tr>{tb.columns.map((c, j) => <td key={c.key} className={c.type === 'TEXT' ? '' : 'n'}>{cell(tb.total![j], c.type)}</td>)}</tr></tfoot>}
            </table>
          </div>
        </section>
      ))}
      {doc.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
    </div>
  );
}
