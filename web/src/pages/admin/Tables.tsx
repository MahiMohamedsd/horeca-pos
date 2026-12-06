/**
 * Floors, rooms and tables (ESP-01 to ESP-06), and the printable QR code of each table.
 * A table's QR code never changes, even when the table is renumbered or moved: the printed
 * sticker stays valid.
 */
import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { Dialog, Empty, Field, LoadError, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface TableView { id: string; roomId: string; number: string; capacity: number; active: boolean }
interface RoomView { id: string; name: string; active: boolean; capacity: number; tables: TableView[] }
interface FloorView { id: string; name: string; active: boolean; capacity: number; rooms: RoomView[] }
interface Layout { capacity: number; floors: FloorView[] }
type ApiFloor = Omit<FloorView, 'capacity' | 'rooms'> & { rooms: (Omit<RoomView, 'capacity'>)[] };

/** GET /layout gives floors → rooms → tables; seat counts are added up here (active tables only). */
async function loadLayout(): Promise<Layout> {
  const floors = await api<ApiFloor[]>('GET', '/layout');
  const seats = (ts: TableView[]) => ts.filter((x) => x.active).reduce((n, x) => n + x.capacity, 0);
  const out = floors.map((f) => {
    const rooms = f.rooms.map((r) => ({ ...r, capacity: r.active ? seats(r.tables) : 0 }));
    return { ...f, rooms, capacity: f.active ? rooms.reduce((n, r) => n + r.capacity, 0) : 0 };
  });
  return { floors: out, capacity: out.reduce((n, f) => n + f.capacity, 0) };
}

type Edit =
  | { kind: 'floor'; value?: FloorView }
  | { kind: 'room'; floorId: string; value?: RoomView }
  | { kind: 'table'; roomId: string; value?: TableView };

export function Tables() {
  const { t } = useI18n();
  const layout = useLoad(loadLayout);
  const [edit, setEdit] = useState<Edit | null>(null);
  const [qr, setQr] = useState<TableView[] | null>(null);
  if (layout.error) return <LoadError error={layout.error} retry={layout.reload} />;
  if (!layout.data) return <Loading />;
  const all = layout.data.floors.flatMap((f) => f.rooms.flatMap((r) => r.tables)).filter((x) => x.active);
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.tables')} <span className="muted small">· {t('tables.seats', { n: layout.data.capacity })}</span></h1>
        <div className="row">
          <button className="btn" disabled={all.length === 0} onClick={() => setQr(all)}>{t('tables.printQr')}</button>
          <button className="btn primary" onClick={() => setEdit({ kind: 'floor' })}>{t('tables.newFloor')}</button>
        </div>
      </div>
      {layout.data.floors.length === 0 && <Empty>{t('tables.empty')}</Empty>}
      {layout.data.floors.map((f) => (
        <section key={f.id} className="card stack">
          <header>
            <h2>{f.name} <span className="muted small">· {t('tables.seats', { n: f.capacity })}</span>{!f.active && <span className="badge">{t('common.inactive')}</span>}</h2>
            <div className="row">
              <button className="btn small" onClick={() => setEdit({ kind: 'room', floorId: f.id })}>{t('tables.newRoom')}</button>
              <button className="btn ghost small" onClick={() => setEdit({ kind: 'floor', value: f })}>{t('common.edit')}</button>
            </div>
          </header>
          {f.rooms.map((r) => (
            <div key={r.id} className="stack tight">
              <div className="row between">
                <h3>{r.name} <span className="muted small">· {t('tables.seats', { n: r.capacity })}</span>{!r.active && <span className="badge">{t('common.inactive')}</span>}</h3>
                <div className="row">
                  <button className="btn small" onClick={() => setEdit({ kind: 'table', roomId: r.id })}>{t('tables.newTable')}</button>
                  <button className="btn ghost small" onClick={() => setEdit({ kind: 'room', floorId: f.id, value: r })}>{t('common.edit')}</button>
                </div>
              </div>
              <div className="tables-grid">
                {r.tables.map((x) => (
                  <div key={x.id} className="table-tile" style={{ opacity: x.active ? 1 : 0.5, cursor: 'default' }}>
                    <span className="tn num">{x.number}</span>
                    <span className="muted small">{t('floor.seats', { n: x.capacity })}</span>
                    <div className="row">
                      <button className="btn ghost small" onClick={() => setEdit({ kind: 'table', roomId: r.id, value: x })}>{t('common.edit')}</button>
                      <button className="btn ghost small" onClick={() => setQr([x])}>QR</button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </section>
      ))}
      {edit && <EditDialog edit={edit} rooms={layout.data.floors.flatMap((f) => f.rooms)} onClose={() => { setEdit(null); void layout.reload(); }} />}
      {qr && <QrSheet tables={qr} onClose={() => setQr(null)} />}
    </div>
  );
}

function EditDialog({ edit, rooms, onClose }: { edit: Edit; rooms: RoomView[]; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const v = edit.value;
  const [name, setName] = useState(edit.kind === 'table' ? (edit.value?.number ?? '') : (v as FloorView | RoomView | undefined)?.name ?? '');
  const [capacity, setCapacity] = useState(edit.kind === 'table' ? String(edit.value?.capacity ?? 4) : '');
  const [roomId, setRoomId] = useState(edit.kind === 'table' ? edit.roomId : '');
  const [active, setActive] = useState(v?.active ?? true);
  const save = async () => {
    const call = () => {
      switch (edit.kind) {
        case 'floor': return v ? api('PATCH', `/floors/${v.id}`, { name: name.trim(), active }) : api('POST', '/floors', { name: name.trim() });
        case 'room': return v ? api('PATCH', `/rooms/${v.id}`, { name: name.trim(), active }) : api('POST', '/rooms', { floorId: edit.floorId, name: name.trim() });
        case 'table': return v
          ? api('PATCH', `/tables/${v.id}`, { number: name.trim(), capacity: Number(capacity), roomId, active })
          : api('POST', '/tables', { roomId: edit.roomId, number: name.trim(), capacity: Number(capacity) });
      }
    };
    if (await run(call, t('common.saved')) !== undefined) onClose();
  };
  const title = t(`tables.${v ? 'edit' : 'new'}.${edit.kind}`);
  return (
    <Dialog title={title} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !name.trim() || (edit.kind === 'table' && !(Number(capacity) >= 1))} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={edit.kind === 'table' ? t('tables.number') : t('common.name')}><input className="input" maxLength={edit.kind === 'table' ? 10 : 60} value={name} onChange={(e) => setName(e.target.value)} /></Field>
        {edit.kind === 'table' && (
          <>
            <Field label={t('tables.capacity')}><input className="input num" type="number" min={1} max={50} value={capacity} onChange={(e) => setCapacity(e.target.value)} /></Field>
            {v && <Field label={t('tables.room')}><select className="input" value={roomId} onChange={(e) => setRoomId(e.target.value)}>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></Field>}
          </>
        )}
        {v && <label className="check"><input type="checkbox" checked={active} onChange={(e) => setActive(e.target.checked)} />{t('common.active')}</label>}
      </div>
    </Dialog>
  );
}

/** One printable card per table: the QR code, the table number and a short instruction. */
function QrSheet({ tables, onClose }: { tables: TableView[]; onClose(): void }) {
  const { t } = useI18n();
  const [codes, setCodes] = useState<{ number: string; image: string; url: string }[] | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const out = [];
      for (const x of tables) {
        const q = await api<{ number: string; url: string }>('GET', `/tables/${x.id}/qr`);
        out.push({ number: q.number, url: q.url, image: await QRCode.toDataURL(q.url, { margin: 1, width: 360, errorCorrectionLevel: 'M' }) });
      }
      if (live) setCodes(out);
    })();
    return () => { live = false; };
  }, [tables]);
  return (
    <Dialog wide title={t('tables.printQr')} onClose={onClose} footer={<button className="btn primary" disabled={!codes} onClick={() => window.print()}>{t('common.print')}</button>}>
      {!codes ? <Loading /> : (
        <div className="grid qr-sheet" style={{ ['--min' as string]: '200px' }}>
          {codes.map((c) => (
            <div key={c.url} className="card flat stack tight" style={{ alignItems: 'center', textAlign: 'center', breakInside: 'avoid' }}>
              <img src={c.image} alt={c.url} style={{ width: 180, height: 180 }} />
              <b style={{ fontSize: '1.4rem' }}>{t('floor.table', { n: c.number })}</b>
              <span className="small">{t('tables.qrInstruction')}</span>
            </div>
          ))}
        </div>
      )}
    </Dialog>
  );
}
