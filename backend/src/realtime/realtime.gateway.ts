import { Logger } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { OnGatewayConnection, WebSocketGateway, WebSocketServer } from '@nestjs/websockets';
import { Namespace, Socket } from 'socket.io';
import { ACCESS_COOKIE, AccessTokenPayload } from '../common/auth.guards';
import { PrismaService } from '../common/prisma.service';

function cookieValue(header: string | undefined, name: string): string | undefined {
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) return decodeURIComponent(v.join('='));
  }
  return undefined;
}

/**
 * Admin-only realtime channel. Each socket joins the room of its organisation;
 * device agents never connect here.
 */
@WebSocketGateway({ path: '/api/socket.io', namespace: '/admin', cors: false })
export class RealtimeGateway implements OnGatewayConnection {
  private readonly logger = new Logger(RealtimeGateway.name);
  @WebSocketServer() server: Namespace;

  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async handleConnection(socket: Socket) {
    try {
      const token =
        (socket.handshake.auth as { token?: string } | undefined)?.token ?? cookieValue(socket.handshake.headers.cookie, ACCESS_COOKIE);
      if (!token) throw new Error('no token');
      const p = await this.jwt.verifyAsync<AccessTokenPayload>(token, { algorithms: ['HS256'] });
      if (p.typ !== 'access') throw new Error('bad type');
      const s = await this.prisma.session.findUnique({ where: { id: p.sid }, select: { revokedAt: true, expiresAt: true } });
      if (!s || s.revokedAt || s.expiresAt < new Date()) throw new Error('session revoked');
      await socket.join(`org:${p.org}`);
    } catch (e) {
      this.logger.debug(`Rejected socket: ${(e as Error).message}`);
      socket.emit('error', { message: 'unauthorized' });
      socket.disconnect(true);
    }
  }

  emit(organizationId: string, event: string, payload: unknown) {
    this.server?.to(`org:${organizationId}`).emit(event, payload);
  }
}
