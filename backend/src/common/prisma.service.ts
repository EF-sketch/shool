import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { PrismaClient } from '@prisma/client';
import { syncRuleCard } from '../config/rulecard-db';

/**
 * Prisma 客户端封装。
 *
 * 为什么 DB_PROVIDER 要显式传进来：
 * - MySQL 下并发下单靠 `SELECT ... FOR UPDATE` 锁资源行（F-15），需要原生 SQL；
 * - SQLite 本地演示没有行锁语法（只有库级写锁），硬写 FOR UPDATE 会直接语法报错。
 * 所以这里把「是否需要行锁」收敛成一个开关，业务代码只调 lockVenueRow()，
 * 由它决定发不发 FOR UPDATE —— 这也是答辩时「换数据库要改哪几行」的答案：只有这一处。
 */
@Injectable()
export class PrismaService extends PrismaClient implements OnModuleInit, OnModuleDestroy {
  readonly provider = (process.env.DB_PROVIDER || 'sqlite').toLowerCase();

  async onModuleInit() {
    await this.$connect();
    try {
      await syncRuleCard(this);
    } catch (e: any) {
      console.warn(`[rule_card] 同步失败（请确认已执行 Prisma schema 迁移）：${e?.message ?? e}`);
    }
  }

  async onModuleDestroy() {
    await this.$disconnect();
  }

  /**
   * 在事务内锁定一行场地记录，保证同一场地的「判冲突 → 写占用」串行执行。
   * MySQL：SELECT ... FOR UPDATE（行锁）
   * SQLite：SELECT（SQLite 本身串行化写入，事务即可保证）
   */
  async lockVenueRow(tx: any, venueId: number): Promise<void> {
    if (this.provider === 'mysql') {
      await tx.$queryRawUnsafe('SELECT id FROM venues WHERE id = ? FOR UPDATE', venueId);
    } else {
      await tx.venue.findUnique({ where: { id: venueId }, select: { id: true } });
    }
  }
}
