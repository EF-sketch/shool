// AppModule 是整个后端应用的"总装配车间"——它把各个业务模块（认证、场馆、预约、签到、爽约、申诉、统计、AI、存储等）组装进来，
//注册几个控制器，并把"登录校验""角色校验""全局异常处理"设成全局生效，这样整个应用就具备统一的安全和错误处理能力了。
import { Module } from '@nestjs/common';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD } from '@nestjs/core';
import { CommonModule } from './common/common.module';
import { JwtAuthGuard } from './common/jwt-auth.guard';
import { RolesGuard } from './common/roles.guard';
import { AllExceptionsFilter } from './common/exception.filter';
import { AuthModule } from './modules/auth/auth.module';
import { VenuesModule } from './modules/venues/venues.module';
import { BookingsModule } from './modules/bookings/bookings.module';
import { CheckinModule } from './modules/checkin/checkin.module';
import { NoShowModule } from './modules/noshow/noshow.module';
import { AppealsModule } from './modules/appeals/appeals.module';
import { StatsModule } from './modules/stats/stats.module';
import { UsersController } from './modules/users/users.controller';
import { AuditController } from './modules/audit/audit.controller';
import { AiModule } from './modules/ai/ai.module';
import { StorageModule } from './modules/storage/storage.module';
import { HealthController } from './health.controller';


@Module({
  imports: [
    ScheduleModule.forRoot(),
    CommonModule,
    AuthModule,
    VenuesModule,
    BookingsModule,
    CheckinModule,
    NoShowModule,
    AppealsModule,
    StatsModule,
    AiModule,
    StorageModule,
  ],
  controllers: [HealthController, UsersController, AuditController],
  providers: [
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
  ],
})
export class AppModule {}
