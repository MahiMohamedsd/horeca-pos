/**
 * The notification bell (NOT-01, NOT-02): unread count, latest alerts, mark as read.
 * Refreshed when the backend pushes a "notification" notice, and every two minutes as a
 * safety net.
 */
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useLive } from '../lib/live';
import { useI18n } from '../i18n';
import { formatMoney, formatQty } from '../lib/money';
import { unitKey } from '../lib/units';

interface Item {
  id: string;
  type: string;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  params: Record<string, string | number> | null;
  at: string;
  read: boolean;
}

export function Notifications({ open, onToggle }: { open: boolean; onToggle(): void }) {
  const { t, lang } = useI18n();
  const [unread, setUnread] = useState(0);
  const [items, setItems] = useState<Item[]>([]);

  const load = useCallback(async () => {
    try {
      const list = await api<Item[]>('GET', '/notifications');
      setUnread(list.filter((n) => !n.read).length);
      setItems(list.slice(0, 30));
    } catch {
      /* the bell is secondary: never block a screen because of it */
    }
  }, []);

  useEffect(() => {
    void load();
    const timer = setInterval(load, 120_000);
    return () => clearInterval(timer);
  }, [load]);
  useLive((n) => (n.type === 'notification' || n.type === 'ready') && void load());

  /** Words a notification in the reader's language from its type and parameters. */
  const text = (n: Item) => {
    const p = n.params ?? {};
    return t(`notif.${n.type}`, {
      ingredient: String(p.ingredient ?? ''),
      quantity: p.quantity != null ? `${formatQty(Number(p.quantity), lang)} ${p.unit ? t(unitKey(String(p.unit))) : ''}`.trim() : '',
      difference: p.difference != null ? formatMoney(Number(p.difference), lang) : '',
      error: String(p.error ?? ''),
    });
  };

  return (
    <div className="bell" style={{ position: 'relative' }}>
      <button className="btn ghost" onClick={onToggle} aria-label={t('notif.title')} aria-expanded={open}>
        🔔{unread > 0 && <span className="dot num">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="card" style={{ position: 'absolute', insetInlineEnd: 0, top: 48, width: 340, maxHeight: 420, overflow: 'auto', zIndex: 30 }}>
          <header>
            <h3>{t('notif.title')}</h3>
            <button
              className="btn ghost small"
              disabled={unread === 0}
              onClick={async () => {
                // No bulk route: mark each unread one (there are at most a few dozen).
                await Promise.all(items.filter((n) => !n.read).map((n) => api('POST', `/notifications/${n.id}/read`)));
                void load();
              }}
            >
              {t('notif.readAll')}
            </button>
          </header>
          {items.length === 0 && <div className="muted small">{t('notif.none')}</div>}
          <div className="stack tight">
            {items.map((n) => (
              <button
                key={n.id}
                className="btn ghost"
                style={{ justifyContent: 'flex-start', textAlign: 'start', whiteSpace: 'normal', height: 'auto', padding: 8, fontWeight: n.read ? 400 : 700 }}
                onClick={async () => {
                  if (!n.read) {
                    await api('POST', `/notifications/${n.id}/read`);
                    void load();
                  }
                }}
              >
                <span className={`badge ${n.severity === 'CRITICAL' ? 'bad' : n.severity === 'WARNING' ? 'warn' : 'info'}`}>
                  {t(`notif.severity.${n.severity}`)}
                </span>
                <span className="grow">
                  {text(n)}
                  <br />
                  <span className="muted small">{new Date(n.at).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span>
                </span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
