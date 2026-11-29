import { Injectable } from '@nestjs/common';
import { NotificationType, Prisma, Severity } from '@prisma/client';
import { PrismaService } from '../common/prisma.service';
import { RealtimeGateway } from '../realtime/realtime.gateway';

export interface NewNotification {
  organizationId: string;
  deviceId?: string | null;
  type: NotificationType;
  severity?: Severity;
  title: string;
  body: string;
  data?: Record<string, unknown>;
}

@Injectable()
export class NotificationsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly realtime: RealtimeGateway,
  ) {}

  async create(n: NewNotification) {
    const row = await this.prisma.notification.create({
      data: {
        deviceId: n.deviceId ?? null,
        type: n.type,
        severity: n.severity ?? 'INFO',
        title: n.title.slice(0, 200),
        body: n.body.slice(0, 1000),
        data: (n.data ?? undefined) as Prisma.InputJsonValue | undefined,
      },
    });
    this.realtime.emit(n.organizationId, 'notification.created', row);
    return row;
  }

  orgFilter(organizationId: string): Prisma.NotificationWhereInput {
    return { OR: [{ device: { organizationId } }, { user: { organizationId } }] };
  }

  async list(organizationId: string, opts: { unread?: boolean; limit: number; cursor?: string }) {
    const items = await this.prisma.notification.findMany({
      where: { AND: [this.orgFilter(organizationId), opts.unread ? { readAt: null } : {}] },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: opts.limit + 1,
      ...(opts.cursor ? { cursor: { id: opts.cursor }, skip: 1 } : {}),
      include: { device: { select: { id: true, name: true, platform: true } } },
    });
    const hasMore = items.length > opts.limit;
    if (hasMore) items.pop();
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  async markRead(organizationId: string, id: string) {
    const res = await this.prisma.notification.updateMany({ where: { AND: [{ id }, this.orgFilter(organizationId)] }, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  async markAllRead(organizationId: string) {
    const res = await this.prisma.notification.updateMany({ where: { AND: [{ readAt: null }, this.orgFilter(organizationId)] }, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  unreadCount(organizationId: string) {
    return this.prisma.notification.count({ where: { AND: [{ readAt: null }, this.orgFilter(organizationId)] } });
  }
}
