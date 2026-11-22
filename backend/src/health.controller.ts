import { Controller, Get } from '@nestjs/common';
import { Public } from './common/auth.decorators';
import { RULE } from './config/rulecard';

@Controller()
export class HealthController {
  @Public()
  @Get('health')
  health() {
    return {
      ok: true,
      service: 'zhijue-api',
      time: new Date().toISOString(),
      dbProvider: (process.env.DB_PROVIDER || 'sqlite').toLowerCase(),
      rulecard: {
        slotMinutes: RULE.SLOT_MINUTES,
        maxDurationMinutes: RULE.MAX_DURATION_MINUTES,
        adjacentGapMinutes: RULE.ADJACENT_GAP_MINUTES,
        bookingWindowDays: RULE.BOOKING_WINDOW_DAYS,
        checkinGraceMinutes: RULE.CHECKIN_GRACE_MINUTES,
        noshowThreshold: RULE.NOSHOW_THRESHOLD,
        suspendDays: RULE.SUSPEND_DAYS,
      },
    };
  }
}
