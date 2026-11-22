import { CanActivate, ExecutionContext, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ROLES_KEY } from './auth.decorators';
import { Errors } from './errors';

@Injectable()
export class RolesGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(ctx: ExecutionContext): boolean {
    const roles = this.reflector.getAllAndOverride<string[]>(ROLES_KEY, [ctx.getHandler(), ctx.getClass()]);
    if (!roles || roles.length === 0) return true;
    const user = ctx.switchToHttp().getRequest().user;
    if (!user) throw Errors.unauthorized();
    if (!roles.includes(user.role)) {
      // 越权统一 403，不返回空列表——空列表会让前端和验收都无法区分「没有」与「不给看」（C-02）
      throw Errors.forbidden(`当前角色（${user.role}）无此操作权限`);
    }
    return true;
  }
}
