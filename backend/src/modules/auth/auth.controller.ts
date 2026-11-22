import { Body, Controller, Get, Post } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { IsNotEmpty, IsString } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma.service';
import { Errors } from '../../common/errors';
import { AuditService } from '../../common/audit.service';
import { AuthUser, CurrentUser, Public } from '../../common/auth.decorators';

class LoginDto {
  @IsString() @IsNotEmpty() studentNo: string;
  @IsString() @IsNotEmpty() password: string;
}

@Controller('auth')
export class AuthController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwt: JwtService,
    private readonly audit: AuditService,
  ) {}

  @Public()
  @Post('login')
  async login(@Body() dto: LoginDto) {
    const user = await this.prisma.user.findUnique({ where: { studentNo: dto.studentNo } });
    // 统一提示，避免「学号是否存在」被枚举（N-04）
    if (!user || !(await bcrypt.compare(dto.password, user.passwordHash))) {
      await this.audit.write({
        actorRole: 'ANONYMOUS',
        action: '登录失败',
        targetType: 'user',
        targetId: dto.studentNo,
        summary: `学号 ${dto.studentNo} 登录失败（账号或口令错误）`,
        resultCode: 401,
      });
      throw Errors.unauthorized('学号或密码错误');
    }

    const token = await this.jwt.signAsync({ sub: user.id, role: user.role });
    const venues = await this.prisma.venueAdmin.findMany({ where: { userId: user.id }, select: { venueId: true } });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '登录',
      targetType: 'user',
      targetId: user.id,
      summary: `${user.name}（${user.role}）登录成功`,
    });
    return {
      token,
      user: {
        id: user.id,
        studentNo: user.studentNo,
        name: user.name,
        role: user.role,
        creditScore: user.creditScore,
        suspendedUntil: user.suspendedEnd,
        managedVenueIds: venues.map((v) => v.venueId),
      },
    };
  }

  @Get('me')
  async me(@CurrentUser() current: AuthUser) {
    const user = await this.prisma.user.findUnique({ where: { id: current.id } });
    if (!user) throw Errors.unauthorized();
    const venues = await this.prisma.venueAdmin.findMany({ where: { userId: user.id }, select: { venueId: true } });
    return {
      id: user.id,
      studentNo: user.studentNo,
      name: user.name,
      phoneMasked: maskPhone(user.phone),
      role: user.role,
      creditScore: user.creditScore,
      suspendedUntil: user.suspendedEnd,
      managedVenueIds: venues.map((v) => v.venueId),
    };
  }
}

/** 手机号脱敏在服务端完成：学生看自己明文，其他场景一律 138****6612（C-02 / TC-24） */
export function maskPhone(phone: string): string {
  if (!phone || phone.length < 7) return '***';
  return `${phone.slice(0, 3)}****${phone.slice(-4)}`;
}
