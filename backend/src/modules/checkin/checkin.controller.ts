import { Body, Controller, Post, Req } from '@nestjs/common';
import { IsOptional, IsString, Matches } from 'class-validator';
import { CheckinService } from './checkin.service';
import { AuthUser, CurrentUser } from '../../common/auth.decorators';
import { clientIp } from '../bookings/bookings.controller';

class CheckinDto {
  @IsOptional() @IsString() code?: string;
  @IsOptional() @IsString() bookingCode?: string;
  /** 门牌二维码里的场地编号（如 A301），扫码时用这一种 */
  @IsOptional() @IsString() venueCode?: string;

  /** 可选：签到照片的 URL（先 POST /api/uploads 拿到，再带上来；库里只存 URL） */
  @IsOptional() @IsString() @Matches(/^https?:\/\/.+/i, { message: 'photoUrl 必须是 http(s) 地址' }) photoUrl?: string;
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
