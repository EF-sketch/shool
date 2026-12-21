import { RULE } from './rulecard';

/**
 * 规则卡参数在数据库里的只读镜像（6 行，与规则卡六项一一对应）。
 * 真源仍然是 .env → RULE；每次启动/重启后端时按当前配置 upsert，
 * 保证老师在数据库里看到的数值与实际运行参数一致。
 */
export function buildRuleCardRows() {
  return [
    {
      paramKey: 'SLOT_MINUTES',
      paramName: '最小预约粒度',
      paramValue: String(RULE.SLOT_MINUTES),
      unit: '分钟',
      description: '所有预约起止必须落在该网格上，08:00—22:00 共 28 格',
    },
    {
      paramKey: 'MAX_DURATION_MINUTES',
      paramName: '单次最长时长',
      paramValue: String(RULE.MAX_DURATION_MINUTES),
      unit: '分钟',
      description: 'end - start ≤ 该值；超过返回 400 DURATION_EXCEEDED',
    },
    {
      paramKey: 'ADJACENT_GAP_MINUTES',
      paramName: '相邻时段间隔',
      paramValue: String(RULE.ADJACENT_GAP_MINUTES),
      unit: '分钟',
      description: '前后两单需留出的间隔；小于返回 409 SLOT_CONFLICT',
    },
    {
      paramKey: 'BOOKING_WINDOW_DAYS',
      paramName: '提前预约窗口',
      paramValue: String(RULE.BOOKING_WINDOW_DAYS),
      unit: '自然日（含当日）',
      description: '第 8 天起拒绝，返回 400 WINDOW_EXCEEDED',
    },
    {
      paramKey: 'CHECKIN_GRACE_MINUTES',
      paramName: '未签到自动释放',
      paramValue: String(RULE.CHECKIN_GRACE_MINUTES),
      unit: '分钟',
      description: '开始后超过该分钟仍未签到，置 NO_SHOW、释放时隙并计 1 次爽约',
    },
    {
      paramKey: 'NOSHOW_SUSPEND',
      paramName: '爽约停权',
      paramValue: `累计 ${RULE.NOSHOW_THRESHOLD} 次 / 停权 ${RULE.SUSPEND_DAYS} 天`,
      unit: '次 / 天',
      description: `滚动 ${RULE.SUSPEND_WINDOW_DAYS} 自然日统计；停权时把触发本次的 ${RULE.NOSHOW_THRESHOLD} 次标记为已消费`,
    },
  ];
}

export async function syncRuleCard(prisma: any): Promise<void> {
  for (const row of buildRuleCardRows()) {
    await prisma.ruleCard.upsert({
      where: { paramKey: row.paramKey },
      update: {
        paramName: row.paramName,
        paramValue: row.paramValue,
        unit: row.unit,
        description: row.description,
      },
      create: row,
    });
  }
}
