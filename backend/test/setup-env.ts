/** jest setupFiles：在加载任何模块之前固定测试环境 */
const path = require('node:path');

process.env.DATABASE_URL = 'file:' + path.join(__dirname, '..', 'prisma', 'test.db').replace(/\\/g, '/');
process.env.DB_PROVIDER = 'sqlite';
process.env.JWT_SECRET = 'test-secret';
process.env.TZ = 'Asia/Shanghai';
process.env.DISABLE_CRON = '1';
