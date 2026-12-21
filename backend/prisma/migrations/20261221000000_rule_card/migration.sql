-- 规则卡参数只读镜像（6 行）
CREATE TABLE IF NOT EXISTS `rule_card` (
  `id` INTEGER NOT NULL AUTO_INCREMENT,
  `param_key` VARCHAR(64) NOT NULL,
  `param_name` VARCHAR(64) NOT NULL,
  `param_value` VARCHAR(64) NOT NULL,
  `unit` VARCHAR(32) NOT NULL,
  `description` VARCHAR(255) NOT NULL,
  `updated_at` DATETIME(3) NOT NULL,
  PRIMARY KEY (`id`),
  UNIQUE INDEX `rule_card_param_key_key` (`param_key`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- 初始值（与当前规则卡一致）；后端启动时会按 .env 的最新值再 upsert 一次
INSERT INTO `rule_card` (`param_key`, `param_name`, `param_value`, `unit`, `description`, `updated_at`) VALUES
  ('SLOT_MINUTES', '最小预约粒度', '30', '分钟', '所有预约起止必须落在该网格上，08:00—22:00 共 28 格', NOW(3)),
  ('MAX_DURATION_MINUTES', '单次最长时长', '120', '分钟', 'end - start ≤ 该值；超过返回 400 DURATION_EXCEEDED', NOW(3)),
  ('ADJACENT_GAP_MINUTES', '相邻时段间隔', '30', '分钟', '前后两单需留出的间隔；小于返回 409 SLOT_CONFLICT', NOW(3)),
  ('BOOKING_WINDOW_DAYS', '提前预约窗口', '7', '自然日（含当日）', '第 8 天起拒绝，返回 400 WINDOW_EXCEEDED', NOW(3)),
  ('CHECKIN_GRACE_MINUTES', '未签到自动释放', '20', '分钟', '开始后超过该分钟仍未签到，置 NO_SHOW、释放时隙并计 1 次爽约', NOW(3)),
  ('NOSHOW_SUSPEND', '爽约停权', '累计 3 次 / 停权 14 天', '次 / 天', '滚动 30 自然日统计；停权时把触发本次的 3 次标记为已消费', NOW(3))
ON DUPLICATE KEY UPDATE
  `param_name` = VALUES(`param_name`),
  `param_value` = VALUES(`param_value`),
  `unit` = VALUES(`unit`),
  `description` = VALUES(`description`),
  `updated_at` = VALUES(`updated_at`);
