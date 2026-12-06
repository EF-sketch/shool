import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsString, Matches } from 'class-validator';
import { VenuesService } from './venues.service';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { clientIp } from '../bookings/bookings.controller';
import { RULE, formatHHMM } from '../../config/rulecard';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';

class MaintenanceDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) start: string;
  @Matches(/^([01]\d|2[0-3]):[0-5]\d$/) end: string;
  @IsString() reason: string;
}

class SlotStatusDto {
  @Matches(/^\d{4}-\d{2}-\d{2}$/) date: string;
  @IsInt() startMin: number;
  @IsIn(['OPEN', 'CLOSED']) status: 'OPEN' | 'CLOSED';
}

class PhotoDto {
  // 只接受 http(s) URL：既挡住 javascript: 这类伪协议，也明确「这里不传二进制」
  @Matches(/^https?:\/\/.+/i, { message: 'photoUrl 必须是 http(s) 地址' })
  photoUrl: string;
}

class CreateVenueDto {  @IsString() code: string;
  @IsString() name: string;
  @IsString() type: string;
  @IsString() campus: string;
  @IsString() building: string;
  @IsString() floor: string;
  @IsInt() capacity: number;
  @IsOptional() @IsString() equipment?: string;
  @IsOptional() @IsInt() openStart?: number;
  @IsOptional() @IsInt() openEnd?: number;
}

@Controller('venues')
export class VenuesController {
  constructor(
    private readonly venues: VenuesService,
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  @Get()
  list(@Query('campus') campus?: string, @Query('type') type?: string, @Query('keyword') keyword?: string, @Query('date') date?: string) {
    return this.venues.list({ campus, type, keyword, date });
  }

  /** 规则卡参数（前端不用硬编码，页面顶部的「规则卡锁定」标签就来自这里） */
  @Get('rulecard')
  rulecard() {
    return {
      slotMinutes: RULE.SLOT_MINUTES,
      maxDurationMinutes: RULE.MAX_DURATION_MINUTES,
      adjacentGapMinutes: RULE.ADJACENT_GAP_MINUTES,
      bookingWindowDays: RULE.BOOKING_WINDOW_DAYS,
      checkinGraceMinutes: RULE.CHECKIN_GRACE_MINUTES,
      checkinEarlyMinutes: RULE.CHECKIN_EARLY_MINUTES,
      noshowThreshold: RULE.NOSHOW_THRESHOLD,
      suspendDays: RULE.SUSPEND_DAYS,
      openTime: `${formatHHMM(RULE.OPEN_START_MIN)}-${formatHHMM(RULE.OPEN_END_MIN)}`,
    };
  }

  @Get(':id')
  detail(@Param('id', ParseIntPipe) id: number) {
    return this.venues.detail(id);
  }

  @Get(':id/availability')
  availability(@Param('id', ParseIntPipe) id: number, @Query('date') date: string) {
    return this.venues.availability(id, date);
  }

  @Get(':id/maintenance')
  maintenance(@Param('id', ParseIntPipe) id: number, @Query('date') date?: string) {
    return this.venues.maintenanceList(id, date);
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Post(':id/maintenance')
  createMaintenance(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: MaintenanceDto, @Req() req: any) {
    return this.venues.createMaintenance(user, id, dto, clientIp(req));
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Patch(':id/slots')
  setSlot(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: SlotStatusDto, @Req() req: any) {
    return this.venues.setSlotStatus(user, id, dto, clientIp(req));
  }

  @Roles('COLLEGE_ADMIN')
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateVenueDto, @Req() req: any) {
    const venue = await this.prisma.venue.create({
      data: {
        code: dto.code,
        name: dto.name,
        type: dto.type,
        campus: dto.campus,
        building: dto.building,
        floor: dto.floor,
        capacity: dto.capacity,
        equipment: dto.equipment || '',
        openStart: dto.openStart ?? RULE.OPEN_START_MIN,
        openEnd: dto.openEnd ?? RULE.OPEN_END_MIN,
      },
    });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '新增场地',
      targetType: 'venue',
      targetId: venue.id,
      summary: `${venue.code} ${venue.name}（${venue.type}）`,
      ip: clientIp(req),
    });
    return venue;
  }

  /**
   * 场地图片（作业三任务 6）。只收 URL，不收二进制：
   * 二进制先由 `POST /api/uploads` 落到对象存储，这里只把返回的 URL 记到 `venues.photo_url`。
   */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Patch(':id/photo')
  async setPhoto(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: PhotoDto, @Req() req: any) {
    const venue = await this.venues.setPhoto(user, id, dto.photoUrl, clientIp(req));
    return venue;
  }
}
