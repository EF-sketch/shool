import {
  Controller,
  Get,
  Param,
  Post,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import type { Response } from 'express';
import { CurrentUser, AuthUser, Public, Roles } from '../../common/auth.decorators';
import { AuditService } from '../../common/audit.service';
import { Errors } from '../../common/errors';
import { StorageService } from './storage.service';

/**
 * 上传与读取（作业三任务 6：对象存储）。
 *
 * 路由设计的一个刻意选择：上传接口是 `POST /api/uploads`（复数、无子资源），
 * 读取是 `GET /api/files/<key>`，两者都挂在 `/api` 下，因此
 * **小程序与管理后台都走同一个域**，不需要为对象存储再配一个域名或开 CORS。
 */
@Controller()
export class StorageController {
  constructor(private readonly storage: StorageService, private readonly audit: AuditService) {}

  @Post('uploads')
  @Roles('STUDENT', 'VENUE_ADMIN', 'COLLEGE_ADMIN')
  @UseInterceptors(
    // Nest 的 FileInterceptor 默认就是内存存储（不落临时文件），5 MB 上限在 multer 层先挡一次
    FileInterceptor('file', {
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
      fileFilter: (_req, file, cb) => {
        // 用 BizError 而不是 BadRequestException：错误码表里图片类型不符归 VALIDATION_FAILED，
        // 与表单校验保持同一个 code，前端只需处理一套错误分支
        const ok = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'].includes(file.mimetype);
        cb(ok ? null : Errors.validation('只支持 jpg / png / webp / gif 四种图片'), ok);
      },
    }),
  )
  async upload(@UploadedFile() file: any, @CurrentUser() user: AuthUser) {
    const scene = 'misc';
    const res = await this.storage.put(file, scene);
    await this.audit.write({
      actorId: user.id,
      actorRole: user.role,
      action: '上传图片',
      targetType: 'file',
      targetId: res.url,
      summary: `${res.driver} 存储 ${Math.round(res.size / 1024)} KB，指纹 ${this.storage.fingerprint(file.buffer)}`,
      resultCode: 201,
    });
    return res;
  }

  /**
   * 本地驱动下的读取；生产用 OSS 时 URL 指向对象存储，这个接口不会被访问。
   * 标 @Public()：图片是要被 `<image>` / `<img>` 直接加载的，浏览器不会带 Authorization 头；
   * key 里含 8 位随机串，猜不出来，且只返回图片类型。
   */
  @Public()
  @Get('files/:scene/:y/:m/:name')
  async read(
    @Param('scene') scene: string,
    @Param('y') y: string,
    @Param('m') m: string,
    @Param('name') name: string,
    @Res() res: Response,
  ) {
    const key = `${scene}/${y}/${m}/${name}`;
    const file = await this.storage.openLocal(key);
    res.setHeader('Content-Type', file.mime);
    res.setHeader('Content-Length', String(file.size));
    // 图片内容按 key 寻址、不会变，可以放心让浏览器缓存一天
    res.setHeader('Cache-Control', 'public, max-age=86400');
    file.stream.pipe(res);
  }
}
