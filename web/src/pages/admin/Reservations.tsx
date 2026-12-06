/**
 * Reservations (RES-01 to RES-03): a day view, booking with one or more tables, and the
 * status of each booking (seated, cancelled, no-show). The backend refuses double bookings
 * and parties larger than the chosen tables.
 */
import { useState } from 'react';
import { Dialog, Empty, Field, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, type Method } from '../../lib/api';

interface Reservation { id: string; customerName: string; phone: string | null; partySize: number; startsAt: string; endsAt: string; status: string; note: string | null; tables: { tableId: string }[] }
interface TableRow { tableId: string; number: string; capacity: number }

/** Every active table, for the booking picker and to show table numbers. */
async function loadTables(): Promise<TableRow[]> {
  const floors = await api<{ rooms: { tables: { id: string; number: string; capacity: number; active: boolean }[] }[] }[]>('GET', '/layout');
  return floors.flatMap((f) => f.rooms.flatMap((r) => r.tables)).filter((x) => x.active).map((x) => ({ tableId: x.id, number: x.number, capacity: x.capacity }));
}
const ACTION_PATH: Record<string, (id: string) => [string, string]> = {
  SEATED: (id) => ['POST', `/reservations/${id}/seat`],
  NO_SHOW: (id) => ['POST', `/reservations/${id}/no-show`],
  CANCELLED: (id) => ['DELETE', `/reservations/${id}`],
};

export function Reservations() {
  const { t, lang } = useI18n();
  const [day, setDay] = useState(new Date().toISOString().slice(0, 10));
  const from = new Date(`${day}T00:00:00`).toISOString();
  const to = new Date(new Date(`${day}T00:00:00`).getTime() + 86_400_000).toISOString();
  const list = useLoad(() => api<Reservation[]>('GET', `/reservations?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`), [day]);
  const tables = useLoad(loadTables);
  const [adding, setAdding] = useState(false);
  const { run } = useAction();
  const numberOf = (id: string) => tables.data?.find((x) => x.tableId === id)?.number ?? '?';
  const time = (iso: string) => new Date(iso).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang, { hour: '2-digit', minute: '2-digit' });
  const setStatus = (r: Reservation, status: string) => {
    const [method, path] = ACTION_PATH[status](r.id);
    return run(() => api(method as Method, path), t('common.saved')).then(list.reload);
  };
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.reservations')}</h1>
        <div className="row"><input className="input" type="date" value={day} onChange={(e) => setDay(e.target.value)} /><button className="btn primary" onClick={() => setAdding(true)}>{t('reservations.new')}</button></div>
      </div>
      {!list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('reservations.none')}</Empty> : (
        <div className="stack">
          {list.data.map((r) => (
            <div key={r.id} className="card flat row wrap between">
              <div>
                <b className="num">{time(r.startsAt)}–{time(r.endsAt)}</b> · {r.customerName} · {t('reservations.people', { n: r.partySize })}
                <div className="muted small">{r.tables.map((x) => t('floor.table', { n: numberOf(x.tableId) })).join(', ')}{r.phone ? ` · ${r.phone}` : ''}{r.note ? ` · ${r.note}` : ''}</div>
              </div>
              <div className="row">
                <span className={`badge ${r.status === 'BOOKED' ? 'info' : r.status === 'SEATED' ? 'ok' : 'bad'}`}>{t(`reservation.${r.status}`)}</span>
                {r.status === 'BOOKED' && <>
                  <button className="btn small" onClick={() => setStatus(r, 'SEATED')}>{t('reservation.SEATED')}</button>
                  <button className="btn small" onClick={() => setStatus(r, 'NO_SHOW')}>{t('reservation.NO_SHOW')}</button>
                  <button className="btn small danger" onClick={() => setStatus(r, 'CANCELLED')}>{t('reservation.CANCELLED')}</button>
                </>}
              </div>
            </div>
          ))}
        </div>
      )}
      {adding && <BookDialog day={day} onClose={() => { setAdding(false); void list.reload(); }} />}
    </div>
  );
}

function BookDialog({ day, onClose }: { day: string; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  // The layout lists every table to the manager, whether or not they also hold the till.
  const floor = useLoad(loadTables);
  const [f, setF] = useState({ customerName: '', phone: '', partySize: '2', time: '20:00', hours: '2', note: '' });
  const [tables, setTables] = useState<string[]>([]);
  const save = async () => {
    const startsAt = new Date(`${day}T${f.time}:00`);
    const endsAt = new Date(startsAt.getTime() + Number(f.hours) * 3_600_000);
    const body = {
      customerName: f.customerName.trim(), partySize: Number(f.partySize), startsAt: startsAt.toISOString(), endsAt: endsAt.toISOString(), tableIds: tables,
      ...(f.phone.trim() ? { phone: f.phone.trim() } : {}), ...(f.note.trim() ? { note: f.note.trim() } : {}),
    };
    if (await run(() => api('POST', '/reservations', body), t('reservations.booked')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('reservations.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || f.customerName.trim().length < 2 || tables.length === 0} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <div className="grid">
          <Field label={t('reservations.customer')}><input className="input" maxLength={80} value={f.customerName} onChange={(e) => setF({ ...f, customerName: e.target.value })} /></Field>
          <Field label={t('common.phone')}><input className="input" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
          <Field label={t('reservations.partySize')}><input className="input num" type="number" min={1} value={f.partySize} onChange={(e) => setF({ ...f, partySize: e.target.value })} /></Field>
          <Field label={t('reservations.time')}><input className="input" type="time" value={f.time} onChange={(e) => setF({ ...f, time: e.target.value })} /></Field>
          <Field label={t('reservations.duration')}><select className="input" value={f.hours} onChange={(e) => setF({ ...f, hours: e.target.value })}>{['1', '1.5', '2', '3', '4'].map((h) => <option key={h} value={h}>{h} h</option>)}</select></Field>
        </div>
        <div className="stack tight">
          <span className="small"><b>{t('reservations.tables')}</b></span>
          {!floor.data ? <Loading /> : floor.data.length === 0 ? <span className="muted small">{t('tables.empty')}</span> : (
            <div className="row wrap">
              {floor.data.map((x) => (
                <button key={x.tableId} className={`btn small${tables.includes(x.tableId) ? ' selected' : ''}`} onClick={() => setTables(tables.includes(x.tableId) ? tables.filter((y) => y !== x.tableId) : [...tables, x.tableId])}>
                  {x.number} <span className="muted">({x.capacity})</span>
                </button>
              ))}
            </div>
          )}
        </div>
        <Field label={t('stock.note')}><input className="input" maxLength={300} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
