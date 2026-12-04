/**
 * Server app, floor plan (ESP-07): every table with its live state, grouped by room.
 * Free tables are plain, occupied ones amber with the amount still due, paid ones green
 * until someone frees them. The plan reloads when the backend reports a change.
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LoadError, Loading, Money, useLoad } from '../../components/ui';
import { Shell } from '../../components/Shell';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { useLive } from '../../lib/live';
import type { TableStatus } from '../../lib/types';

export function Floor() {
  const { t } = useI18n();
  const navigate = useNavigate();
  const floor = useLoad(() => api<TableStatus[]>('GET', '/api/floor'));
  useLive((n) => ['ready', 'bill', 'order', 'cancel'].includes(n.type) && void floor.reload());
  const [room, setRoom] = useState<string | null>(null);

  const rooms = useMemo(() => {
    const seen = new Map<string, string>();
    floor.data?.forEach((x) => seen.set(x.roomId, x.room ?? '—'));
    return [...seen.entries()];
  }, [floor.data]);
  // "2" before "10": table numbers are compared as people read them.
  const shown = (floor.data ?? []).filter((x) => !room || x.roomId === room)
    .sort((a, b) => a.number.localeCompare(b.number, undefined, { numeric: true }));
  const count = (s: string) => floor.data?.filter((x) => x.state === s).length ?? 0;

  return (
    <Shell>
      <div className="page-head">
        <h1>{t('floor.title')}</h1>
        <div className="row wrap small">
          <span className="badge">{t('floor.free')} {count('FREE')}</span>
          <span className="badge warn">{t('floor.occupied')} {count('OCCUPIED')}</span>
          <span className="badge ok">{t('floor.paid')} {count('PAID')}</span>
        </div>
      </div>
      {floor.error ? <LoadError error={floor.error} retry={floor.reload} /> : null}
      {!floor.data ? <Loading /> : (
        <div className="stack">
          {rooms.length > 1 && (
            <div className="chips">
              <button className={`chip${room === null ? ' active' : ''}`} onClick={() => setRoom(null)}>{t('floor.allRooms')}</button>
              {rooms.map(([id, name]) => (
                <button key={id} className={`chip${room === id ? ' active' : ''}`} onClick={() => setRoom(id)}>{name}</button>
              ))}
            </div>
          )}
          <div className="tables-grid">
            {shown.map((x) => (
              <button key={x.tableId} className={`table-tile ${x.state}`} onClick={() => navigate(`/server/tables/${x.tableId}`)}>
                <span className="tn num">{x.number}</span>
                <span className="small muted">{t('floor.seats', { n: x.capacity })}</span>
                {x.state === 'OCCUPIED' && <span className="small"><Money value={x.balance} /></span>}
                {x.state === 'PAID' && <span className="small">{t('floor.paidToFree')}</span>}
                {x.server && <span className="small muted">{x.server}</span>}
              </button>
            ))}
          </div>
          {shown.length === 0 && <div className="empty">{t('floor.noTables')}</div>}
        </div>
      )}
    </Shell>
  );
}
