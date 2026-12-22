import 'reflect-metadata';
// 必须在引入 AppModule 之前加载 .env：PrismaService 在模块初始化时就要读 DATABASE_URL，
// 晚一步就会报 P1012「Environment variable not found: DATABASE_URL」
import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { AppModule } from './app.module';

//后端服务的启动函数，负责创建应用、统一接口前缀、开启参数校验、允许跨域、监听端口，最后打印启动成功信息。
async function bootstrap() {
  const app = await NestFactory.create(AppModule, { logger: ['error', 'warn', 'log'] });
  app.setGlobalPrefix('api');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      transform: true,
      forbidNonWhitelisted: false,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.enableCors({ origin: true, credentials: true });

  const port = Number(process.env.PORT) || 3000;
  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`「智约」API 已启动：http://127.0.0.1:${port}/api/health（DB=${process.env.DB_PROVIDER || 'sqlite'}）`);
}

bootstrap();
