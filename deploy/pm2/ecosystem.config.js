// 「智约」后端进程守护（作业三任务 3：进程常驻、异常退出自动拉起、日志可按日期查）
//
// 用法：
//   cd /srv/zhijue/backend
//   pm2 start ../../deploy/pm2/ecosystem.config.js --env production
//   pm2 save && pm2 startup      # 开机自启（按提示复制执行它给出的那行命令）
//
// 为什么不用 pm2 的 cluster 模式：单机 2C2G 上跑 2 个 Node 实例会让 RSS 直接挤满，
// 而且本项目的并发瓶颈在数据库唯一索引与行锁（见 docs/database.md 第 4 节），
// 多进程不会让「10 并发只成功 1 个」这件事更正确，只会让内存翻倍。
module.exports = {
  apps: [
    {
      name: 'zhijue-api',
      cwd: '/srv/zhijue/backend',
      script: 'dist/main.js',
      exec_mode: 'fork',
      instances: 1,
      // 超时重启：内存超过 512M 说明有泄漏，先重启再排查，避免整机 OOM 把数据库一起拖
      max_memory_restart: '512M',
      autorestart: true,
      max_restarts: 10,
      min_uptime: '10s',
      restart_delay: 3000,
      // 日志按日期分文件，记录单第 03 段「日志可按日期查询」靠这个
      log_date_format: 'YYYY-MM-DD HH:mm:ss.SSS',
      out_file: '/var/log/zhijue/api-out.log',
      error_file: '/var/log/zhijue/api-err.log',
      merge_logs: true,
      env: {
        NODE_ENV: 'production',
        TZ: 'Asia/Shanghai',
        PORT: 3000,
      },
    },
  ],
};
