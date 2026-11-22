import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from './auth.decorators';
import { Errors } from './errors';
import { PrismaService } from './prisma.service';

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly reflector: Reflector,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (isPublic) return true;

    const req = ctx.switchToHttp().getRequest();
    const header: string = req.headers?.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : '';
    if (!token) throw Errors.unauthorized();

    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token);
    } catch {
      throw Errors.unauthorized('token 无效或已过期');
    }

    // 每次请求都回库取角色：改角色/停权后立刻生效，不依赖 token 里的旧快照
    const user = await this.prisma.user.findUnique({ where: { id: Number(payload.sub) } });
    if (!user) throw Errors.unauthorized('用户不存在');
    req.user = { id: user.id, studentNo: user.studentNo, name: user.name, role: user.role, suspendedEnd: user.suspendedEnd };
    return true;
  }
}
