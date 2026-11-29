const api = require('../../api/index');

const REASON_TEXT = {
  NO_SHOW: '未签到自动释放',
  LATE_CANCEL: '临期取消（开始前 2 小时内）',
  COMPLETE: '正常完成预约',
  APPEAL_ROLLBACK: '申诉成立回滚',
  ADMIN_ADJUST: '管理员调整',
};

Page({
  data: {
    score: 0,
    level: '',
    levelTip: '',
    noshowCount: 0,
    suspendedEnd: '',
    records: [],
    loading: false,
  },

  onShow() {
    this.load();
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh());
  },

  async load() {
    this.setData({ loading: true });
    try {
      const res = await api.myCredit();
      // 后端 /stats/credit 的字段是 balance / noshowInWindow / suspendedUntil，
      // 不是 score / noshowCount —— 之前读错字段，页面一直显示 0 分
      const score = res.balance ?? res.score ?? 0;
      const noshow = res.noshowInWindow ?? res.noshowCount ?? 0;
      this.setData({
        score,
        level: score >= 100 ? '优秀' : score >= 80 ? '良好' : score >= 60 ? '一般' : '较差',
        levelTip: score >= 100 ? '保持满分的预约记录' : `再得 ${Math.max(0, 100 - score)} 分达到「优秀」`,
        noshowCount: noshow,
        suspendedEnd: res.suspendedUntil || '',
        records: (res.logs || res.records || []).map((r) => ({
          ...r,
          reasonText: REASON_TEXT[r.reason] || r.reason,
          positive: r.delta > 0,
        })),
      });
    } finally {
      this.setData({ loading: false });
    }
  },
});
