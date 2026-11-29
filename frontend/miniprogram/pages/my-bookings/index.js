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

  onAppeal(e) {
    const { id, code } = e.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/cancel-appeal/index?bookingId=${id}&code=${code}&mode=appeal` });
  },

  onAgain(e) {
    const { venueId } = e.currentTarget.dataset;
    wx.switchTab({ url: '/pages/slot-search/index' });
  },
});
