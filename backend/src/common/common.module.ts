import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { PrismaService } from './prisma.service';
import { AuditService } from './audit.service';

/** 全局基础设施：Prisma、审计、JWT 签发/校验 */
@Global()
@Module({
  imports: [
    JwtModule.register({
      global: true,
      secret: process.env.JWT_SECRET || 'dev-secret-change-me',
      signOptions: { expiresIn: process.env.JWT_EXPIRES_IN || '2h' },
    }),
  ],
  providers: [PrismaService, AuditService],
  exports: [PrismaService, AuditService, JwtModule],
})
export class CommonModule {}
