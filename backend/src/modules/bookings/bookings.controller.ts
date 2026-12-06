import { Body, Controller, Get, Param, ParseIntPipe, Post, Query, Req } from '@nestjs/common';
import { IsInt, IsISO8601, IsOptional, IsString, Matches, Max, Min } from 'class-validator';
import { BookingsService } from './bookings.service';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';

class CreateBookingDto {
  @IsInt() venueId: number;
  @Matches(/^\d{4}-\d{2}-\d{2}$/, { message: 'date 必须为 YYYY-MM-DD' }) date: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'start 必须为 HH:MM' }) start: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/, { message: 'end 必须为 HH:MM' }) end: string;
  @IsOptional() @IsInt() @Min(1) @Max(50) people?: number;
  @IsOptional() @IsString() purpose?: string;
}

class RejectDto {
  @IsString() reason: string;
}

class CancelDto {
  @IsOptional() @IsString() reason?: string;
}

@Controller('bookings')
export class BookingsController {
  constructor(private readonly bookings: BookingsService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateBookingDto, @Req() req: any) {
    return this.bookings.create(
      { id: user.id, role: user.role, suspendedEnd: (user as any).suspendedEnd },
      dto,
      clientIp(req),
    );
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser, @Query('status') status?: string, @Query('page') page?: string, @Query('pageSize') pageSize?: string) {
    return this.bookings.listMine(user.id, { status, page: Number(page) || 1, pageSize: Number(pageSize) || 20 });
  }

  /**
   * 后台列表（审批队列 / 场地占用）：场地管理员按绑定场地过滤，学院管理员看全院。
   * 单独一个路由而不是复用 mine，是为了让「数据范围」这件事在代码里显式可见（C-02）。
   */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get()
  list(
    @CurrentUser() user: AuthUser,
    @Query('status') status?: string,
    @Query('venueId') venueId?: string,
    @Query('date') date?: string,
    @Query('page') page?: string,
    @Query('pageSize') pageSize?: string,
  ) {
    return this.bookings.listForAdmin(user, {
      status,
      venueId: venueId ? Number(venueId) : undefined,
      date,
      page: Number(page) || 1,
      pageSize: Number(pageSize) || 20,
    });
  }

  @Get(':id')
  detail(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number) {
    return this.bookings.detail(id, { id: user.id, role: user.role });
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Post(':id/approve')
  approve(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.bookings.approve(id, user, clientIp(req));
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Post(':id/reject')
  reject(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: RejectDto, @Req() req: any) {
    return this.bookings.reject(id, user, dto.reason, clientIp(req));
  }

  @Post(':id/cancel')
  cancel(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: CancelDto, @Req() req: any) {
    return this.bookings.cancel(id, user, dto.reason || '用户取消', clientIp(req));
  }

  /** 学生主动结束使用（签退）：CHECKED_IN → COMPLETED，不回收时段（F-17） */
  @Post(':id/finish')
  finish(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: any) {
    return this.bookings.finish(id, user, clientIp(req));
  }
}

export function clientIp(req: any): string {
  const xf = req?.headers?.['x-forwarded-for'];
  if (typeof xf === 'string' && xf.length) return xf.split(',')[0].trim();
  return (req?.ip || req?.socket?.remoteAddress || '').replace('::ffff:', '') || '0.0.0.0';
}
