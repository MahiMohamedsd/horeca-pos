/**
 * A bill as staff see it: orders and lines with their paid/cancelled state, and the totals.
 * Lines can be cancelled from here when the person may do it (FR-ANN): the dialog asks how
 * many units, whether the kitchen already prepared them (a prepared unit becomes a loss to
 * confirm) and why.
 */
import { useState } from 'react';
import { useI18n } from '../i18n';
import { api } from '../lib/api';
import type { BillView, LineView, OrderView } from '../lib/types';
import { Dialog, Field, Money, Stepper, useAction } from './ui';

export function BillLines({ bill, onChanged, allowCancel }: { bill: BillView; onChanged(b: BillView): void; allowCancel: boolean }) {
  const { t, lang } = useI18n();
  const [cancelling, setCancelling] = useState<{ order: OrderView; line: LineView } | null>(null);
  if (bill.orders.length === 0) return <div className="muted">{t('bill.noOrders')}</div>;
  return (
    <div className="stack">
      {bill.orders.map((o) => (
        <div key={o.id}>
          <div className="row between muted small">
            <span>{t('bill.order', { n: o.number })} · {o.server}</span>
            <span>{new Date(o.submittedAt).toLocaleTimeString(lang === 'ar' ? 'ar-DZ' : lang, { hour: '2-digit', minute: '2-digit' })}</span>
          </div>
          <div className="lines">
            {o.lines.map((l) => {
              const active = l.quantity - l.cancelled;
              return (
                <div key={l.id} className={`line${active === 0 ? ' cancelled' : ''}`}>
                  <span className="qty num">{active}×</span>
                  <div className="grow">
                    <div>{l.item}{l.variant && l.variant !== 'Normal' ? ` · ${l.variant}` : ''}</div>
                    {l.options.length > 0 && <div className="muted small">{l.options.map((x) => `${x.kind === 'REMOVE' ? '−' : '+'} ${x.name}`).join(', ')}</div>}
                    {l.note && <div className="small">“{l.note}”</div>}
                    <div className="row wrap small">
                      {l.cancelled > 0 && <span className="badge bad">{t('bill.cancelledN', { n: l.cancelled })}</span>}
                      {l.paid > 0 && <span className="badge ok">{t('bill.paidN', { n: l.paid })}</span>}
                    </div>
                  </div>
                  <div className="end">
                    <Money value={l.amount} />
                    {allowCancel && o.canModify && active - l.paid > 0 && (
                      <div><button className="btn ghost small danger" onClick={() => setCancelling({ order: o, line: l })}>{t('bill.cancelLine')}</button></div>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      {cancelling && (
        <CancelDialog
          order={cancelling.order}
          line={cancelling.line}
          onClose={() => setCancelling(null)}
          onDone={(b) => {
            setCancelling(null);
            onChanged(b);
          }}
        />
      )}
    </div>
  );
}

function CancelDialog({ order, line, onClose, onDone }: { order: OrderView; line: LineView; onClose(): void; onDone(b: BillView): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const max = line.quantity - line.cancelled - line.paid;
  const [quantity, setQuantity] = useState(1);
  const [prepared, setPrepared] = useState<boolean | null>(null);
  const [reason, setReason] = useState('');
  const submit = async () => {
    const b = await run(() => api<BillView>('POST', `/api/orders/${order.id}/lines/${line.id}/cancel`, {
      quantity, prepared, reason: reason.trim() || null, expectedVersion: order.version,
    }), t('bill.cancelDone'));
    if (b) onDone(b);
  };
  return (
    <Dialog title={t('bill.cancelTitle', { item: line.item })} onClose={onClose} footer={
      <>
        <button className="btn" onClick={onClose}>{t('common.back')}</button>
        <button className="btn danger solid" disabled={busy || prepared === null || (prepared && !reason.trim())} onClick={submit}>{t('bill.cancelConfirm')}</button>
      </>
    }>
      <div className="stack">
        <div className="row between">
          <span>{t('bill.unitsToCancel')}</span>
          <Stepper value={quantity} min={1} max={max} onChange={setQuantity} />
        </div>
        <div className="stack tight">
          <span>{t('bill.wasPrepared')}</span>
          <div className="row">
            <button className={`btn grow${prepared === false ? ' selected' : ''}`} onClick={() => setPrepared(false)}>{t('bill.notPrepared')}</button>
            <button className={`btn grow${prepared === true ? ' selected' : ''}`} onClick={() => setPrepared(true)}>{t('bill.prepared')}</button>
          </div>
          <span className="muted small">{prepared === true ? t('bill.preparedHint') : prepared === false ? t('bill.notPreparedHint') : ''}</span>
        </div>
        <Field label={t('common.reason')}>
          <input className="input" maxLength={300} value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

/** Gross, discount, paid and balance of a bill (all computed by the backend). */
export function BillTotals({ bill }: { bill: BillView }) {
  const { t } = useI18n();
  return (
    <div className="totals">
      <span>{t('bill.total')}</span><Money value={bill.total} />
      {bill.discount > 0 && (<><span>{t('bill.discount')}</span><span>−<Money value={bill.discount} /></span></>)}
      {bill.paid > 0 && (<><span>{t('bill.paid')}</span><Money value={bill.paid} /></>)}
      {bill.pending > 0 && (<><span>{t('bill.pending')}</span><Money value={bill.pending} /></>)}
      {bill.refunded > 0 && (<><span className="muted">{t('bill.refunded')}</span><span className="muted"><Money value={bill.refunded} /></span></>)}
      <span className="big">{t('bill.balance')}</span><span className="big"><Money value={bill.balance} currency /></span>
    </div>
  );
}
