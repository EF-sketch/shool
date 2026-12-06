const api = require('../../api/index');
const { statusText } = require('../../utils/format');

const TABS = [
  { key: '', label: '全部' },
  { key: 'PENDING', label: '待签到' },
  { key: 'CHECKED_IN', label: '使用中' },
  { key: 'COMPLETED', label: '已完成' },
  { key: 'CANCELLED', label: '已取消' },
];

/** 后端回的是 ISO 时间（UTC），这里只做展示转换；签到窗口本身由后端判定 */
function hhmmOf(iso) {
  if (!iso) return '';
  const d = new Date(iso);
  const p = (n) => String(n).padStart(2, '0');
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
}

/**
 * 闭环五步：① 查空档 ② 提交预约 ③ 到店签到 ④ 结束释放 ⑤ 信用结算
 * 返回 { step, steps }：step 是「这张单走到第几步」，steps 给 wxml 渲染用。
 * 取消的单停在 ②（预约已作废，后面三步不会发生）。
 */
const FLOW = [
  { n: 1, label: '查空档' },
  { n: 2, label: '提交预约' },
  { n: 3, label: '到店签到' },
  { n: 4, label: '结束释放' },
  { n: 5, label: '信用结算' },
];

function flowOf(status) {
  const step =
    status === 'PENDING' ? 3
      : status === 'CHECKED_IN' ? 4
        : status === 'COMPLETED' ? 5
          : status === 'NO_SHOW' ? 5
            : 2; // CANCELLED
  return {
    step,
    stepLabel: (FLOW.find((f) => f.n === step) || FLOW[FLOW.length - 1]).label,
    steps: FLOW.map((f) => ({
      ...f,
      done: f.n < step,
      now: f.n === step,
    })),
  };
}

Page({
  data: {
    tabs: TABS,
    status: '',
    items: [],
    loading: false,
  },

  onShow() {
    this.load();
  },

  onPullDownRefresh() {
    this.load().then(() => wx.stopPullDownRefresh());
  },

  onPickTab(e) {
    this.setData({ status: e.currentTarget.dataset.key }, () => this.load());
  },

  async load() {
    this.setData({ loading: true });
    try {
      // 不传 undefined：wx.request 会把它序列化成字符串 "undefined" 拼进查询串，
    // 后端按 status="undefined" 过滤就变成 0 条（实测踩过）
    const params = { pageSize: 30 };
    if (this.data.status) params.status = this.data.status;
    const res = await api.myBookings(params);
      this.setData({
        items: (res.items || []).map((b) => ({
          ...b,
          statusText: statusText(b.status),
          checkinDeadlineText: hhmmOf(b.checkinDeadline),
          statusClass:
            b.status === 'PENDING' ? 'tag-blue'
              : b.status === 'CHECKED_IN' ? 'tag-green'
                : b.status === 'NO_SHOW' ? 'tag-red'
                  : b.status === 'CANCELLED' ? 'tag' : 'tag-green',
          canCheckin: b.status === 'PENDING',
          canCancel: b.status === 'PENDING',
          canAppeal: b.status === 'NO_SHOW',
          canFinish: b.status === 'CHECKED_IN',
          ...flowOf(b.status),
        })),
      });
    } finally {
      this.setData({ loading: false });
    }
  },

  async onCancel(e) {
    const { id, code } = e.currentTarget.dataset;
    const { confirm } = await wx.showModal({
      title: '取消预约',
      content: `确定取消 ${code}？进入「取消与申诉」页可填写原因，开始前 2 小时内取消会扣 2 分。`,
      confirmText: '去取消',
    }).catch(() => ({ confirm: false }));
    if (!confirm) return;
    wx.navigateTo({ url: `/pages/cancel-appeal/index?bookingId=${id}&code=${code}` });
  },

  onCheckin() {
    wx.navigateTo({ url: '/pages/checkin/index' });
  },

  /**
   * 第 ④ 步：学生主动「结束使用」（签退）。
   * 提前走会把剩余时段释放回可约池（F-17 v2）：释放点是「下一个 30 分钟边界」，
   * 已经开始的这半格不回收，之后的时隙立刻能被别人约走（相邻仍留 30 分钟间隔）。
   */
  async onFinish(e) {
    const { id, code } = e.currentTarget.dataset;
    const { confirm } = await wx.showModal({
      title: '结束使用',
      content: `确认 ${code} 已用完并结束？\n\n结束后信用分 +1；从下一个整点/半点起，剩余时段会立刻释放给其他同学预约（规则卡 F-17）。`,
      confirmText: '确认结束',
    }).catch(() => ({ confirm: false }));
    if (!confirm) return;
    wx.showLoading({ title: '提交中', mask: true });
    try {
      const res = await api.finishBooking(id);
      wx.hideLoading();
      const released = res && res.released ? `已释放 ${res.releasedSlots} 个时隙（${res.releasedFrom} 起可约）` : '已结束，信用 +1';
      wx.showToast({ title: released, icon: 'success', duration: 2200 });
      this.load();
    } catch (err) {
      wx.hideLoading();
      wx.showModal({ title: '结束失败', content: err.message || '请稍后再试', showCancel: false });
    }
  },

  onAppeal(e) {
    const { id, code } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/cancel-appeal/index?bookingId=${id}&code=${code}&mode=appeal` });
  },

  onAgain(e) {
    const { venueId } = e.currentTarget.dataset;
    wx.switchTab({ url: '/pages/slot-search/index' });
  },
});
