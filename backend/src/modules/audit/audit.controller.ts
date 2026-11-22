import { Controller, Get, Query } from '@nestjs/common';
import { AuditService } from '../../common/audit.service';
import { Roles } from '../../common/auth.decorators';

@Controller('audit-logs')
export class AuditController {
  constructor(private readonly audit: AuditService) {}

  /** 操作日志（B6）：只读列表；任何角色都没有删除入口（TC-23） */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get()
  list(
    @Query('from') from?: string,
    @Query('to') to?: string,
    @Query('action') action?: string,
    @Query('actorId') actorId?: string,
    @Query('targetId') targetId?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.audit.list({
      from,
      to,
      action,
      actorId: actorId ? Number(actorId) : undefined,
      targetId,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 20,
    });
  }
}
