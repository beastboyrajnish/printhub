import {
  ConnectedSocket,
  MessageBody,
  SubscribeMessage,
  WebSocketGateway,
  WebSocketServer,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { CryptoService } from '../security/crypto.service';
import { DatabaseService } from '../database/database.service';

@WebSocketGateway({
  cors: {
    origin: '*',
  },
  namespace: '/realtime',
})
export class NotificationsGateway {
  @WebSocketServer()
  server!: Server;

  constructor(
    private readonly crypto: CryptoService,
    private readonly db: DatabaseService,
  ) {}

  @SubscribeMessage('join_shop')
  async handleJoinShop(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { token?: string },
  ) {
    if (!data?.token) {
      return { ok: false, error: 'Missing token' };
    }
    try {
      const payload = this.crypto.verifyJwt(data.token);
      if (payload.role === 'admin') {
        await client.join('admin');
        return { ok: true, room: 'admin' };
      }
      if (!payload.shopId) {
        return { ok: false, error: 'No shop associated with user' };
      }
      const room = `shop:${payload.shopId}`;
      await client.join(room);
      return { ok: true, room };
    } catch {
      return { ok: false, error: 'Invalid token' };
    }
  }

  @SubscribeMessage('join_order')
  async handleJoinOrder(
    @ConnectedSocket() client: Socket,
    @MessageBody() data: { trackingToken?: string },
  ) {
    if (!data?.trackingToken) {
      return { ok: false, error: 'Missing tracking token' };
    }
    const tokenHash = this.crypto.hashToken(data.trackingToken);
    const res = await this.db.query<{ order_code: string }>(
      'SELECT order_code FROM orders WHERE tracking_token_hash = $1',
      [tokenHash],
    );
    if (res.rowCount === 0) {
      return { ok: false, error: 'Order not found' };
    }
    const room = `order:${res.rows[0].order_code}`;
    await client.join(room);
    return { ok: true, room };
  }

  emitToShop(shopId: string, event: string, payload: unknown): void {
    this.server?.to(`shop:${shopId}`).emit(event, payload);
  }

  emitToOrder(orderCode: string, event: string, payload: unknown): void {
    this.server?.to(`order:${orderCode}`).emit(event, payload);
  }

  emitToAdmin(event: string, payload: unknown): void {
    this.server?.to('admin').emit(event, payload);
  }
}
