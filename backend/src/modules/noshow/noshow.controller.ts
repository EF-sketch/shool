import { Controller, Post, Query, Req } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { NoShowService } from './noshow.service';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { clientIp } from '../bookings/bookings.controller';
import { AuditService } from '../../common/audit.service';

@Controller()
export class NoShowController {
  constructor(
    private readonly noshow: NoShowService,
    private readonly audit: AuditService,
  ) {}

  /** 每 5 分钟扫一次（与需求说明书「定时任务 5 分钟扫描」一致） */
  @Cron(CronExpression.EVERY_5_MINUTES, { name: 'noshow-sweep' })
  async scheduledSweep() {
    // e2e 里用 DISABLE_CRON 关掉定时任务，避免它与用例造的数据互相干扰
    if (process.env.DISABLE_CRON === '1') return;
    const r = await this.noshow.sweep();
    if (r.noShow || r.completed || r.suspensionsLifted) {
      // 只在有变化时打日志，避免每 5 分钟刷屏
      console.log(`[cron] sweep → 爽约 ${r.noShow}、结束 ${r.completed}、解除停权 ${r.suspensionsLifted}`);
    }
  }

  /**
   * 手动触发一次扫描（后台 B4 的「立即扫描」与 e2e 用例都用它）。
   * 生产环境建议只允许学院管理员调用。
   */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Post('system/sweep')
  async manual(@CurrentUser() user: AuthUser, @Req() req: any, @Query('at') at?: string) {
    const now = at ? new Date(at) : new Date();
    const result = await this.noshow.sweep(now);
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '手动扫描',
      targetType: 'system',
      targetId: 'noshow-sweep',
      summary: `爽约 ${result.noShow}、结束 ${result.completed}、解除停权 ${result.suspensionsLifted}`,
      ip: clientIp(req),
    });
    return result;
  }
}
