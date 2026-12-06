/**
 * Server app, one table: its current bill and a composer to send a new order.
 *
 * Sending an order is idempotent: the draft keeps one request id until the backend accepts
 * it, so tapping "Send" again after a network error never sends the order twice (AT-01).
 * When stock runs out, the backend refuses the whole order and lists what is missing
 * (STK-04); the draft stays on screen so the server can change it.
 */
import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { BillLines, BillTotals } from '../../components/BillPanel';
import { DraftLines, MenuPicker, draftTotal, toOrderLines } from '../../components/OrderComposer';
import { Shell } from '../../components/Shell';
import { Confirm, LoadError, Loading, Money, useAction, useLoad, useToast } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api, ApiError, requestId } from '../../lib/api';
import { loadBill, loadFloor, loadMenu, releaseTable, submitOrder } from '../../lib/adapters';
import { useLive } from '../../lib/live';
import type { BillView, DraftLine, MenuCategory, TableStatus } from '../../lib/types';
import { formatQty } from '../../lib/money';

export function TableScreen() {
  const { tableId = '' } = useParams();
  const { t, lang, error } = useI18n();
  const toast = useToast();
  const navigate = useNavigate();
  const { busy, run } = useAction();

  const menu = useLoad<MenuCategory[]>(loadMenu);
  const state = useLoad(async () => {
    const floor: TableStatus[] = await loadFloor();
    const table = floor.find((x) => x.tableId === tableId) ?? null;
    const bill: BillView | null = table?.billId ? await loadBill(table.billId) : null;
    return { table, bill };
  }, [tableId]);
  useLive((n) => (n.type === 'ready' || n.tableId === tableId || (state.data?.bill && n.billId === state.data.bill.id)) && void state.reload());

  const [draft, setDraft] = useState<DraftLine[]>([]);
  const [draftId, setDraftId] = useState(requestId);
  const [shortage, setShortage] = useState<string | null>(null);
  const [freeing, setFreeing] = useState(false);

  const send = async () => {
    setShortage(null);
    try {
      await submitOrder({ tableId, billId: state.data?.bill?.id }, toOrderLines(draft), draftId);
      toast(t('order.sent'), 'ok');
      setDraft([]);
      setDraftId(requestId());
      void state.reload();
    } catch (e) {
      if (e instanceof ApiError && e.code === 'STOCK_INSUFFICIENT') {
        const list = (e.details.missing as { ingredient: string; available: string; unit: string }[] | undefined) ?? [];
        setShortage(list.map((s) => t('order.shortageItem', { ingredient: s.ingredient, available: `${formatQty(Number(s.available), lang)} ${s.unit}` })).join(' · '));
        // The order was refused as a whole: a corrected draft is a new request.
        setDraftId(requestId());
      } else if (e instanceof ApiError && e.code !== 'NETWORK') {
        toast(error(e), 'bad');
        setDraftId(requestId());
      } else {
        // Network problem: keep the same request id, so sending again is safe.
        toast(error(e), 'bad');
      }
    }
  };

  const table = state.data?.table;
  const bill = state.data?.bill;

  return (
    <Shell>
      <div className="page-head">
        <div className="row">
          <button className="btn ghost" onClick={() => navigate('/server')}>← {t('common.back')}</button>
          <h1>{t('floor.table', { n: table?.number ?? '' })}</h1>
          {bill && <span className="badge">{t('bill.number', { n: bill.number })}</span>}
        </div>
        {bill && (
          <div className="row wrap">
            <button className="btn" disabled={busy} onClick={() => run(() => api('POST', `/bills/${bill.id}/print`), t('bill.printSent'))}>
              {t('bill.print')}
            </button>
            {bill.settled && <button className="btn primary" onClick={() => setFreeing(true)}>{t('bill.free')}</button>}
          </div>
        )}
      </div>
      {state.error ? <LoadError error={state.error} retry={state.reload} /> : null}
      {menu.error ? <LoadError error={menu.error} retry={menu.reload} /> : null}
      {!state.data || !menu.data ? <Loading /> : !table ? <div className="alert bad">{t('floor.unknownTable')}</div> : (
        <div className="split">
          <section className="card">
            {bill?.settled ? <div className="alert ok">{t('bill.settledNoOrders')}</div> : <MenuPicker menu={menu.data} lines={draft} onChange={setDraft} />}
          </section>
          <aside className="stack">
            <section className="card stack">
              <header><h2>{t('order.newOrder')}</h2><Money value={draftTotal(draft)} /></header>
              <DraftLines lines={draft} onChange={setDraft} />
              {shortage && <div className="alert bad" role="alert">{t('order.shortage')} {shortage}</div>}
              <button className="btn primary big block" disabled={draft.length === 0 || !!bill?.settled} onClick={send}>{t('order.send')}</button>
            </section>
            {bill && (
              <section className="card stack">
                <header><h2>{t('bill.title')}</h2></header>
                <BillLines bill={bill} allowCancel onChanged={() => void state.reload()} />
                <BillTotals bill={bill} />
              </section>
            )}
          </aside>
        </div>
      )}
      {freeing && bill && (
        <Confirm title={t('bill.freeTitle')} message={t('bill.freeMessage', { n: table?.number ?? '' })}
          onClose={() => setFreeing(false)}
          onConfirm={async () => {
            await releaseTable(tableId);
            toast(t('bill.freed'), 'ok');
            navigate('/server');
          }} />
      )}
    </Shell>
  );
}
