import { Logger } from '@nestjs/common';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import type { Server, Socket } from 'socket.io';
import { verifyAccess } from '../common/tokens.js';

/**
 * Real-time events (design pack §10, ADR-06). Socket.IO on /ws, authenticated with the
 * same access token. Rooms: restaurant:{id}, user:{id}, qr:{sessionId}.
 * Events carry ids only; screens refetch through permission-checked routes.
 */
@WebSocketGateway({ path: '/ws', cors: { origin: true, credentials: true } })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly log = new Logger('Realtime');
  @WebSocketServer() server?: Server;

  handleConnection(socket: Socket) {
    const auth = socket.handshake.auth as { token?: string; qrSession?: string };
    if (auth?.qrSession && /^[A-Za-z0-9_-]{16,64}$/.test(auth.qrSession)) {
      void socket.join(`qr:${auth.qrSession}`);
      return;
    }
    const user = auth?.token ? verifyAccess(auth.token) : null;
    if (!user) {
      socket.disconnect(true);
      return;
    }
    void socket.join(`user:${user.id}`);
    if (user.restaurantId) void socket.join(`restaurant:${user.restaurantId}`);
  }

  toRestaurant(restaurantId: string, event: string, payload: Record<string, unknown>) {
    this.server?.to(`restaurant:${restaurantId}`).emit(event, payload);
  }

  toUser(userId: string, event: string, payload: Record<string, unknown>) {
    this.server?.to(`user:${userId}`).emit(event, payload);
  }

  toQr(qrSession: string, event: string, payload: Record<string, unknown>) {
    this.server?.to(`qr:${qrSession}`).emit(event, payload);
  }
}
