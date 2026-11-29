import { Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from './prisma.service';

export interface AuditEntry {
  organizationId?: string | null;
  actorType: 'USER' | 'DEVICE' | 'SYSTEM';
  actorId?: string | null;
  action: string;
  targetType?: string;
  targetId?: string;
  ip?: string | null;
  metadata?: Record<string, unknown>;
}

/** Append-only audit trail (the DB rejects UPDATEs on AuditLog). */
@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly prisma: PrismaService) {}

  async record(e: AuditEntry): Promise<void> {
    try {
      await this.prisma.auditLog.create({
        data: {
          organizationId: e.organizationId ?? null,
          actorType: e.actorType,
          actorId: e.actorId ?? null,
          action: e.action,
          targetType: e.targetType,
          targetId: e.targetId,
          ip: e.ip ?? null,
          metadata: (e.metadata ?? undefined) as Prisma.InputJsonValue | undefined,
        },
      });
    } catch (err) {
      // Auditing must never break the request, but failures are logged loudly.
      this.logger.error(`Audit write failed for ${e.action}: ${(err as Error).message}`);
    }
  }
}
