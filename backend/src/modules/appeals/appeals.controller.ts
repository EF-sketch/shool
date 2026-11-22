import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { IsIn, IsInt, IsOptional, IsString } from 'class-validator';
import { AppealsService } from './appeals.service';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { clientIp } from '../bookings/bookings.controller';

class CreateAppealDto {
  @IsInt() bookingId: number;
  @IsString() type: string;
  @IsString() description: string;
  @IsOptional() @IsString() evidence?: string;
}

class HandleAppealDto {
  @IsIn(['APPROVE', 'REJECT']) action: 'APPROVE' | 'REJECT';
  @IsOptional() @IsString() note?: string;
}

@Controller('appeals')
export class AppealsController {
  constructor(private readonly appeals: AppealsService) {}

  @Post()
  create(@CurrentUser() user: AuthUser, @Body() dto: CreateAppealDto) {
    return this.appeals.create(user, dto);
  }

  @Get('mine')
  mine(@CurrentUser() user: AuthUser) {
    return this.appeals.listMine(user.id);
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get()
  list(@CurrentUser() user: AuthUser, @Query('status') status?: string) {
    return this.appeals.listForAdmin(user, status || 'PENDING');
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Patch(':id')
  handle(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: HandleAppealDto, @Req() req: any) {
    return this.appeals.handle(user, id, dto.action, dto.note, clientIp(req));
  }
}
