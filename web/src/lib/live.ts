/**
 * Live updates from the API (Socket.IO on /ws, design pack §10).
 *
 * The API only sends short notices ("bill X changed"); screens then reload what they show.
 * A missed notice is harmless: the next reload catches up. Socket.IO reconnects by itself; on
 * every (re)connection a "ready" notice is raised so nothing stays stale after an outage.
 */
import { useEffect, useRef } from 'react';
import { io, type Socket } from 'socket.io-client';
import { session } from './session';

export interface Notice {
  type: 'ready' | 'bill' | 'order' | 'table' | 'payment' | 'print' | 'stock' | 'register' | 'notification' | 'permissions' | 'session';
  billId?: string | null;
  tableId?: string | null;
  orderId?: string | null;
  paymentId?: string | null;
}

/** API event name → kind of notice the screens react to. */
const EVENTS: Record<string, Notice['type']> = {
  'bill.updated': 'bill', 'order.submitted': 'order', 'table.status': 'table',
  'payment.confirmed': 'payment', 'payment.failed': 'payment', 'print.failed': 'print',
  'stock.alert': 'stock', 'stock.override': 'stock', 'register.opened': 'register', 'register.updated': 'register',
  'register.closing': 'register', 'register.closed': 'register', 'notification.new': 'notification',
  'permissions.changed': 'permissions', 'session.revoked': 'session', 'session.closed': 'table',
};

function connect(auth: Record<string, string>, onNotice: (n: Notice) => void): Socket {
  const socket = io({ path: '/ws', auth, transports: ['websocket', 'polling'] });
  socket.on('connect', () => onNotice({ type: 'ready' }));
  for (const [event, type] of Object.entries(EVENTS)) {
    socket.on(event, (payload: Omit<Notice, 'type'> = {}) => onNotice({ ...payload, type }));
  }
  return socket;
}

/** Subscribes to the restaurant's staff events while the component is mounted. */
export function useLive(onNotice: (n: Notice) => void): void {
  const handler = useRef(onNotice);
  handler.current = onNotice;
  useEffect(() => {
    const token = session.token();
    if (!token) return;
    const socket = connect({ token }, (n) => {
      if (n.type === 'session') session.clear();
      handler.current(n);
    });
    return () => void socket.disconnect();
  }, []);
}

/** Customer QR page: only the events of the current sitting (no account). */
export function useBillLive(qrSession: string | null, onChange: () => void): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    if (!qrSession) return;
    const socket = connect({ qrSession }, () => handler.current());
    return () => void socket.disconnect();
  }, [qrSession]);
}
