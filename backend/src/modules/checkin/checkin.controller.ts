import { Body, Controller, Post, Req } from '@nestjs/common';
import { IsOptional, IsString } from 'class-validator';
import { CheckinService } from './checkin.service';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { clientIp } from '../bookings/bookings.controller';

class CheckinDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() bookingCode?: string;
}

@Controller('checkin')
export class CheckinController {
  constructor(private readonly checkin: CheckinService) {}

  /** 扫码签到 / 输入 6 位签到码 */
  @Post()
  submit(@CurrentUser() user: AuthUser, @Body() dto: CheckinDto, @Req() req: any) {
    return this.checkin.checkin(user, dto, clientIp(req));
  }
}
