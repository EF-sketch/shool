import { Controller, Get, Query } from '@nestjs/common';
import { StatsService } from './stats.service';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';

@Controller('stats')
export class StatsController {
  constructor(private readonly stats: StatsService) {}

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get('utilization')
  utilization(@Query('from') from?: string, @Query('to') to?: string, @Query('venueId') venueId?: string) {
    return this.stats.utilization({ from, to, venueId: venueId ? Number(venueId) : undefined });
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get('noshow')
  noshow(@Query('days') days?: string) {
    return this.stats.noshowList({ days: days ? Number(days) : undefined });
  }

  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get('overview')
  overview() {
    return this.stats.overview();
  }

  @Get('credit')
  credit(@CurrentUser() user: AuthUser) {
    return this.stats.myCredit(user.id);
  }
}
