import { Injectable, Logger } from '@nestjs/common';
import { PrismaService } from './prisma.service';

export interface AuditInput {
  actorId?: number | null;
  actorRole: string;
  action: string;
  targetType: string;
  targetId?: string | number | null;
  summary: string;
  resultCode?: number;
  ip?: string | null;
}

/**
 * 操作日志：只增不改不删。
 * 为什么「不可删除」不是靠界面藏按钮：应用连接使用的数据库账号只有 INSERT/SELECT，
 * 没有 UPDATE/DELETE 权限（见 docs/database.md），删日志请求在数据层就失败（TC-23）。
 */
@Injectable()
export class AuditService {
  private readonly logger = new Logger('Audit');

  constructor(private readonly prisma: PrismaService) {}

  async write(input: AuditInput): Promise<void> {
    const data = {
      actorId: input.actorId ?? null,
      actorRole: input.actorRole,
      action: input.action,
      targetType: input.targetType,
      targetId: input.targetId === undefined || input.targetId === null ? null : String(input.targetId),
      summary: input.summary.slice(0, 500),
      resultCode: input.resultCode ?? 200,
      ip: input.ip ?? null,
    };
    try {
      await this.prisma.auditLog.create({ data });
    } catch (e: any) {
      // 日志失败不能拖垮主流程，但必须留痕到进程日志
      this.logger.error(`写操作日志失败：${e?.message}；原始内容 ${JSON.stringify(data)}`);
    }
  }

  async list(query: { from?: string; to?: string; action?: string; actorId?: number; targetId?: string; page?: number; pageSize?: number }) {
    const page = Math.max(1, Number(query.page) || 1);
    const pageSize = Math.min(100, Math.max(1, Number(query.pageSize) || 20));
    const where: any = {};
    if (query.action) where.action = query.action;
    if (query.actorId) where.actorId = Number(query.actorId);
    if (query.targetId) where.targetId = String(query.targetId);
    if (query.from || query.to) {
      where.createdAt = {};
      if (query.from) where.createdAt.gte = new Date(query.from);
      if (query.to) where.createdAt.lte = new Date(query.to);
    }
    const [total, items] = await Promise.all([
      this.prisma.auditLog.count({ where }),
      this.prisma.auditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip: (page - 1) * pageSize, take: pageSize }),
    ]);
    return { total, page, pageSize, items };
  }
}
