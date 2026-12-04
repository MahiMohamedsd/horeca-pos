/**
 * Live updates from the backend (Server-Sent Events).
 *
 * The backend only sends short notices ("bill X changed"); screens then reload what they
 * show. A missed notice is therefore harmless: the next reload catches up. EventSource
 * reconnects by itself after a network cut; on every (re)connection the backend sends
 * "ready", which screens treat like a change so nothing stays stale after an outage.
 */
import { useEffect, useRef } from 'react';
import { session } from './session';

export interface Notice {
  type: string;
  billId?: string | null;
  tableId?: string | null;
  orderId?: string | null;
  jobId?: string | null;
}

const STAFF_EVENTS = ['ready', 'bill', 'order', 'cancel', 'print', 'payment', 'notification'];

/** Subscribes to the restaurant's staff stream while the component is mounted. */
export function useLive(onNotice: (n: Notice) => void): void {
  const handler = useRef(onNotice);
  handler.current = onNotice;
  useEffect(() => {
    const token = session.token();
    if (!token) return;
    const source = new EventSource(`/api/events?access_token=${encodeURIComponent(token)}`);
    const listener = (e: MessageEvent) => {
      let data: Partial<Notice> = {};
      try {
        data = JSON.parse(e.data);
      } catch {
        /* "ready" carries an empty object */
      }
      handler.current({ ...data, type: e.type });
    };
    STAFF_EVENTS.forEach((t) => source.addEventListener(t, listener));
    return () => source.close();
  }, []);
}

/** Subscribes to one bill's public stream (table QR page): no token, only that bill's notices. */
export function useBillLive(sessionToken: string | null, onChange: () => void): void {
  const handler = useRef(onChange);
  handler.current = onChange;
  useEffect(() => {
    if (!sessionToken) return;
    const source = new EventSource(`/api/public/sessions/${encodeURIComponent(sessionToken)}/events`);
    const listener = () => handler.current();
    ['ready', 'bill', 'payment'].forEach((t) => source.addEventListener(t, listener));
    return () => source.close();
  }, [sessionToken]);
}
