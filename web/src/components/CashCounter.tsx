/**
 * Counting notes and coins by tapping them (CAI-01, CAI-03). Used to open and close the till
 * and to enter the cash a customer hands over. Each tap adds one piece; a long list of counts
 * is easier to check than one typed total, and the backend needs the pieces anyway to keep
 * the drawer content and compute the change.
 */
import { useI18n } from '../i18n';
import { countTotal } from '../lib/money';
import { Money } from './ui';

/** DZD notes and coins, largest first (mirrors Denominations.DZD on the backend). */
export const DZD = ['2000', '1000', '500', '200', '100', '50', '20', '10', '5', '2', '1'];

export function CashCounter({ counts, onChange, typed }: {
  counts: Record<string, number>;
  onChange(counts: Record<string, number>): void;
  /** Shows number inputs instead of tap buttons (closing recount of a full drawer). */
  typed?: boolean;
}) {
  const { t } = useI18n();
  const set = (v: string, n: number) => {
    const next = { ...counts };
    if (n > 0) next[v] = n;
    else delete next[v];
    onChange(next);
  };
  return (
    <div className="stack">
      {typed ? (
        <div className="grid" style={{ ['--min' as string]: '120px' }}>
          {DZD.map((v) => (
            <label key={v} className="field">
              <span className="num">{v}</span>
              <input className="input num" type="number" min={0} inputMode="numeric" value={counts[v] ?? ''}
                onChange={(e) => set(v, Math.max(0, Math.floor(Number(e.target.value) || 0)))} />
            </label>
          ))}
        </div>
      ) : (
        <div className="notes-grid">
          {DZD.map((v) => (
            <button key={v} type="button" className="note-btn num" onClick={() => set(v, (counts[v] ?? 0) + 1)}
              onContextMenu={(e) => { e.preventDefault(); set(v, (counts[v] ?? 0) - 1); }}>
              {v}
              {counts[v] ? <span className="count">{counts[v]}</span> : null}
            </button>
          ))}
        </div>
      )}
      <div className="row between">
        <b>{t('cash.counted')} <Money value={countTotal(counts)} currency /></b>
        <button type="button" className="btn ghost small" disabled={Object.keys(counts).length === 0} onClick={() => onChange({})}>{t('cash.reset')}</button>
      </div>
      {!typed && <span className="muted small">{t('cash.tapHint')}</span>}
    </div>
  );
}
