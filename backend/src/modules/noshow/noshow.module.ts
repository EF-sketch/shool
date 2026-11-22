import { Module } from '@nestjs/common';
import { NoShowController } from './noshow.controller';
import { NoShowService } from './noshow.service';
import { CheckinModule } from '../checkin/checkin.module';

@Module({
  imports: [CheckinModule],
  controllers: [NoShowController],
  providers: [NoShowService],
  exports: [NoShowService],
})
export class NoShowModule {}
