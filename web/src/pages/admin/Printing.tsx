/**
 * Printers and the print bridge (FR-IMP-01 to 06).
 *
 * Kitchen and bar printers are reached through a small program on a PC of the restaurant
 * (the print bridge). This screen creates its access token, shows whether it is online, and
 * lists tickets that failed or may not have printed, with a retry. A retried ticket whose
 * first copy may have printed is marked as a reprint, so the kitchen does not cook twice.
 */
import { useState } from 'react';
import { Dialog, Empty, Field, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { useLive } from '../../lib/live';

interface Printer { id: string; name: string; station: string; address: string; active: boolean }
interface Job { id: string; kind: string; status: string; printerId: string | null; copyNumber: number; attempts: number; error: string | null; createdAt: string; claimedAt: string | null; content: string }
interface Bridge { configured: boolean; online: boolean; lastSeenAt: string | null }

export function Printing() {
  const { t, lang } = useI18n();
  const printers = useLoad(() => api<Printer[]>('GET', '/printers'));
  const bridge = useLoad(() => api<Bridge>('GET', '/printers/bridge'));
  // Tickets needing a look: failed ones, and ones the bridge took but never confirmed (2 min).
  const jobs = useLoad(async () => {
    const [failed, claimed] = await Promise.all([api<Job[]>('GET', '/print-jobs?status=FAILED'), api<Job[]>('GET', '/print-jobs?status=CLAIMED')]);
    return [...failed, ...claimed.filter((j) => Date.now() - new Date(j.claimedAt ?? j.createdAt).getTime() > 120_000)];
  });
  useLive((n) => n.type === 'print' && void jobs.reload());
  const [editing, setEditing] = useState<Printer | 'new' | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const { busy, run } = useAction();
  const name = (id: string | null) => printers.data?.find((p) => p.id === id)?.name ?? '—';

  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.printing')}</h1><button className="btn primary" onClick={() => setEditing('new')}>{t('printing.newPrinter')}</button></div>
      <section className="card stack">
        <header>
          <h2>{t('printing.bridge')}</h2>
          {bridge.data && <span className={`badge ${bridge.data.online ? 'ok' : 'bad'}`}>{bridge.data.online ? t('printing.online') : bridge.data.configured ? t('printing.offline') : t('printing.notConfigured')}</span>}
        </header>
        {bridge.data?.lastSeenAt && <span className="muted small">{t('printing.lastSeen')} {new Date(bridge.data.lastSeenAt).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span>}
        <p className="muted small" style={{ margin: 0 }}>{t('printing.bridgeHint')}</p>
        <div><button className="btn" disabled={busy} onClick={async () => {
          const r = await run(() => api<{ bridgeToken: string }>('POST', '/printers/bridge-token'));
          if (r) { setToken(r.bridgeToken); void bridge.reload(); }
        }}>{bridge.data?.configured ? t('printing.newToken') : t('printing.createToken')}</button></div>
        {token && <div className="alert warn stack tight"><b>{t('printing.tokenOnce')}</b><code className="num" style={{ wordBreak: 'break-all' }}>{token}</code></div>}
      </section>
      <section className="stack tight">
        <h2>{t('printing.printers')}</h2>
        {!printers.data ? <Loading /> : printers.data.length === 0 ? <Empty>{t('printing.noPrinters')}</Empty> : (
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('common.name')}</th><th>{t('printing.station')}</th><th>{t('printing.address')}</th><th /></tr></thead>
              <tbody>{printers.data.map((p) => (
                <tr key={p.id} style={p.active ? undefined : { opacity: 0.5 }}><td>{p.name}</td><td>{t(`station.${p.station}`)}</td><td className="num">{p.address}</td>
                  <td className="end"><button className="btn ghost small" onClick={() => setEditing(p)}>{t('common.edit')}</button></td></tr>
              ))}</tbody>
            </table>
          </div>
        )}
      </section>
      <section className="stack tight">
        <h2>{t('printing.attention')}</h2>
        {!jobs.data ? <Loading /> : jobs.data.length === 0 ? <Empty>{t('printing.allGood')}</Empty> : jobs.data.map((j) => (
          <div key={j.id} className="card flat row wrap between">
            <div>
              <span className={`badge ${j.status === 'FAILED' ? 'bad' : 'warn'}`}>{t(`print.status.${j.status}`)}</span> <b>{t(`print.kind.${j.kind}`)}</b> · {name(j.printerId)}
              <div className="muted small">{new Date(j.createdAt).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang)} · {j.error ?? ''}</div>
            </div>
            <button className="btn small primary" onClick={() => run(() => api('POST', `/print-jobs/${j.id}/reprint`, {}), t('printing.retried')).then(jobs.reload)}>{t('printing.retry')}</button>
          </div>
        ))}
      </section>
      {editing && <PrinterDialog value={editing === 'new' ? undefined : editing} onClose={() => { setEditing(null); void printers.reload(); }} />}
    </div>
  );
}

function PrinterDialog({ value, onClose }: { value?: Printer; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: value?.name ?? '', station: value?.station ?? 'KITCHEN', address: value?.address ?? '', active: value?.active ?? true });
  const save = async () => {
    const { active, ...rest } = f;
    const body = { ...rest, name: f.name.trim(), address: f.address.trim(), ...(value ? { active } : {}) };
    if (await run(() => value ? api('PATCH', `/printers/${value.id}`, body) : api('POST', '/printers', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={value ? value.name : t('printing.newPrinter')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !f.name.trim() || !/^[A-Za-z0-9.-]+(:\d{2,5})?$/.test(f.address.trim())} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={60} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <Field label={t('printing.station')}><select className="input" value={f.station} onChange={(e) => setF({ ...f, station: e.target.value })}>{['KITCHEN', 'BAR', 'CASH'].map((s) => <option key={s} value={s}>{t(`station.${s}`)}</option>)}</select></Field>
        <Field label={t('printing.address')} hint={t('printing.addressHint')}><input className="input" maxLength={60} value={f.address} placeholder="192.168.1.50:9100" onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        {value && <label className="check"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}
