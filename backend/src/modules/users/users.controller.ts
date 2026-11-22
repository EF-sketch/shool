import { Body, Controller, Get, Param, ParseIntPipe, Patch, Post, Query, Req } from '@nestjs/common';
import { IsIn, IsOptional, IsString, MinLength } from 'class-validator';
import * as bcrypt from 'bcryptjs';
import { PrismaService } from '../../common/prisma.service';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { AuthUser, CurrentUser, Roles } from '../../common/auth.decorators';
import { maskPhone } from '../auth/auth.controller';
import { clientIp } from '../bookings/bookings.controller';

class CreateUserDto {
  @IsString() studentNo: string;
  @IsString() name: string;
  @IsString() phone: string;
  @IsOptional() @IsString() @MinLength(6) password?: string;
  @IsIn(['STUDENT', 'VENUE_ADMIN', 'COLLEGE_ADMIN']) role: string;
  @IsOptional() venueIds?: number[];
}

class UpdateRoleDto {
  @IsIn(['STUDENT', 'VENUE_ADMIN', 'COLLEGE_ADMIN']) role: string;
  @IsOptional() venueIds?: number[];
}

@Controller('users')
export class UsersController {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  /** 用户列表（B3）：手机号一律服务端脱敏，角色筛选 + 关键字 */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Get()
  async list(@Query('role') role?: string, @Query('keyword') keyword?: string, @Query('page') page = '1', @Query('pageSize') pageSize = '20') {
    const where: any = {};
    if (role) where.role = role;
    if (keyword) where.OR = [{ name: { contains: keyword } }, { studentNo: { contains: keyword } }];
    const p = Math.max(1, Number(page) || 1);
    const size = Math.min(100, Number(pageSize) || 20);
    const [total, users] = await Promise.all([
      this.prisma.user.count({ where }),
      this.prisma.user.findMany({ where, orderBy: { id: 'asc' }, skip: (p - 1) * size, take: size }),
    ]);
    const bindings = await this.prisma.venueAdmin.findMany({ include: { venue: { select: { code: true } } } });
    return {
      total,
      page: p,
      pageSize: size,
      items: users.map((u) => ({
        id: u.id,
        studentNo: u.studentNo,
        name: u.name,
        role: u.role,
        phoneMasked: maskPhone(u.phone),
        creditScore: u.creditScore,
        suspendedUntil: u.suspendedEnd,
        managedVenues: bindings.filter((b) => b.userId === u.id).map((b) => b.venue.code),
      })),
    };
  }

  @Roles('COLLEGE_ADMIN')
  @Post()
  async create(@CurrentUser() user: AuthUser, @Body() dto: CreateUserDto, @Req() req: any) {
    const exists = await this.prisma.user.findUnique({ where: { studentNo: dto.studentNo } });
    if (exists) throw Errors.stateInvalid('学号已存在');
    const created = await this.prisma.user.create({
      data: {
        studentNo: dto.studentNo,
        name: dto.name,
        phone: dto.phone,
        role: dto.role,
        passwordHash: await bcrypt.hash(dto.password || 'zhijue@123', 10),
      },
    });
    if (dto.role === 'VENUE_ADMIN' && dto.venueIds?.length) {
      await this.prisma.venueAdmin.createMany({
        data: dto.venueIds.map((venueId) => ({ userId: created.id, venueId })),
      });
    }
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '新增用户',
      targetType: 'user',
      targetId: created.id,
      summary: `${created.name}（${created.studentNo}）角色 ${created.role}`,
      ip: clientIp(req),
    });
    return { id: created.id, studentNo: created.studentNo, role: created.role };
  }

  /** 改角色必须二次确认（前端弹窗）+ 写日志（C-02） */
  @Roles('COLLEGE_ADMIN')
  @Patch(':id/role')
  async updateRole(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Body() dto: UpdateRoleDto, @Req() req: any) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw Errors.notFound('用户不存在');
    const updated = await this.prisma.user.update({ where: { id }, data: { role: dto.role } });
    await this.prisma.venueAdmin.deleteMany({ where: { userId: id } });
    if (dto.role === 'VENUE_ADMIN' && dto.venueIds?.length) {
      await this.prisma.venueAdmin.createMany({ data: dto.venueIds.map((venueId) => ({ userId: id, venueId })) });
    }
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '调整角色',
      targetType: 'user',
      targetId: id,
      summary: `${target.name}：${target.role} → ${dto.role}${dto.venueIds?.length ? `，绑定场地 ${dto.venueIds.join('/')}` : ''}`,
      ip: clientIp(req),
    });
    return { id: updated.id, role: updated.role };
  }

  /** 手动解除停权（B4） */
  @Roles('VENUE_ADMIN', 'COLLEGE_ADMIN')
  @Post(':id/lift-suspension')
  async lift(@CurrentUser() user: AuthUser, @Param('id', ParseIntPipe) id: number, @Req() req: any) {
    const target = await this.prisma.user.findUnique({ where: { id } });
    if (!target) throw Errors.notFound('用户不存在');
    await this.prisma.user.update({ where: { id }, data: { suspendedEnd: null } });
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '解除停权',
      targetType: 'user',
      targetId: id,
      summary: `${target.name} 由 ${user.name} 手动解除停权（原截止 ${target.suspendedEnd?.toISOString() || '—'}）`,
      ip: clientIp(req),
    });
    return { id, suspendedUntil: null };
  }
}
