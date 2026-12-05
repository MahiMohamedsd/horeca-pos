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
import { Kpi } from '../pos/Register';

type ColumnType = 'TEXT' | 'MONEY' | 'QUANTITY' | 'INTEGER' | 'PERCENT';
interface Column { key: string; label: string; type: ColumnType }
interface Table { title: string; columns: Column[]; rows: unknown[][]; totals: unknown[] | null }
interface ReportDocument { kind: string; title: string; period: string; tables: Table[]; notes: string[] }
type PeriodKind = 'DAY' | 'MONTH' | 'QUARTER' | 'YEAR' | 'CUSTOM';

const today = () => new Date().toISOString().slice(0, 10);

/** Home of the back office: today's figures at a glance. */
export function Dashboard() {
  const { t } = useI18n();
  const { has } = useAuth();
  const [period, setPeriod] = useState<PeriodKind>('DAY');
  const kind = has('REPORTS_PLUS') ? 'finance' : 'sales';
  const { lang } = useI18n();
  const doc = useLoad(() => api<ReportDocument>('GET', `/api/reports/${kind}?period=${period}&lang=${lang}`), [period, kind, lang]);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.dashboard')}</h1>
        <div className="chips">
          {(['DAY', 'MONTH', 'YEAR'] as PeriodKind[]).map((p) => (
            <button key={p} className={`chip${period === p ? ' active' : ''}`} onClick={() => setPeriod(p)}>{t(`period.${p}`)}</button>
          ))}
        </div>
      </div>
      {doc.error ? <LoadError error={doc.error} retry={doc.reload} /> : !doc.data ? <Loading /> : kind === 'finance' ? (
        <>
          {doc.data.tables.map((tb) => (
            <section key={tb.title} className="stack">
              <h2>{tb.title}</h2>
              <div className="kpis">
                {tb.rows.map((r) => (
                  <Kpi key={String(r[0])} label={String(r[0])} value={r[1] as number} plain={tb.columns[1].type !== 'MONEY'} />
                ))}
              </div>
            </section>
          ))}
          {doc.data.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
        </>
      ) : <ReportTables doc={doc.data} />}
    </div>
  );
}

/** Any report, any period, on screen or exported. */
export function Reports() {
  const { t, lang } = useI18n();
  const { has } = useAuth();
  const kinds = useLoad(() => api<{ kinds: string[] }>('GET', '/api/reports'));
  const [kind, setKind] = useState('sales');
  const [period, setPeriod] = useState<PeriodKind>('DAY');
  const [date, setDate] = useState(today());
  const [from, setFrom] = useState(today());
  const [to, setTo] = useState(today());
  const { busy, run } = useAction();
  const query = `period=${period}&lang=${lang}` + (period === 'CUSTOM' ? `&from=${from}&to=${to}` : `&date=${date}`);
  const available = (kinds.data?.kinds ?? []).filter((k) => k !== 'finance' || has('REPORTS_PLUS'));
  const doc = useLoad(() => api<ReportDocument>('GET', `/api/reports/${kind}?${query}`), [kind, query]);

  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.reports')}</h1>
        {has('REPORTS_PLUS') ? (
          <div className="row">
            <button className="btn" disabled={busy} onClick={() => run(() => download(`/api/reports/${kind}?${query}&format=pdf`, `${kind}.pdf`))}>PDF</button>
            <button className="btn" disabled={busy} onClick={() => run(() => download(`/api/reports/${kind}?${query}&format=xlsx`, `${kind}.xlsx`))}>Excel</button>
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
      <div className="muted">{doc.period}</div>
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
              {tb.totals && <tfoot><tr>{tb.columns.map((c, j) => <td key={c.key} className={c.type === 'TEXT' ? '' : 'n'}>{cell(tb.totals![j], c.type)}</td>)}</tr></tfoot>}
            </table>
          </div>
        </section>
      ))}
      {doc.notes.map((n) => <p key={n} className="muted small">{n}</p>)}
    </div>
  );
}
