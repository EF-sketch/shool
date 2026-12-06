const api = require('../../api/index');
const { hhmm, slotText, nextDays } = require('../../utils/format');

const TYPES = [
  { key: '', label: '全部' },
  { key: '研讨室', label: '研讨室' },
  { key: '自习位', label: '自习位' },
  { key: '球场', label: '球场' },
  { key: '琴房', label: '琴房' },
];

// 六种状态用**不同的视觉**：以前只有「可约/忙」两色，学生分不清
// 「被占了」「已过时」「间隔不足」——尤其间隔不足最容易被误读成「被这一单覆盖了」。
const CLS = {
  AVAILABLE: 'free',
  BOOKED: 'booked',
  ADJACENT: 'adjacent',
  MAINTENANCE: 'maintain',
  CLOSED: 'closed',
  PAST: 'past',
};

function clsOf(status) {
  return CLS[status] || 'past';
}

// 后端每个格都带 reason（如「与 19:30-20:00 的预约间隔不足 30 分钟」），直接拿来用
function tipOf(slot) {
  if (slot.status === 'AVAILABLE') return '';
  if (slot.status === 'ADJACENT') {
    return slot.reason || `与相邻预约需间隔 ${getApp().globalData.rulecard?.adjacentGapMinutes || 30} 分钟`;
  }
  return slot.reason || slotText(slot.status);
}

Page({
  data: {
    days: [],
    date: '',
    types: TYPES,
    typeIndex: 0,
    keyword: '',
    venues: [],
    loading: false,
    aiTip: '',
    aiResult: null,
    aiClarify: null,
    rulecard: null,
    // 只展示前 8 个可约起点，避免卡片过高；「全部时段」进详情看
    limit: 8,
  },

  onLoad() {
    const days = nextDays(7);
    this.setData({ days, date: days[0].date });
    this.loadRulecard();
    this.loadVenues();
  },

  onShow() {
    if (getApp().globalData.user) this.loadVenues();
  },

  async loadRulecard() {
    const card = await api.rulecard().catch(() => null);
    if (card) {
      this.setData({ rulecard: card });
      getApp().globalData.rulecard = card;
    }
  },

  async loadVenues() {
    this.setData({ loading: true });
    try {
      // 只在选了具体类型时才传 type：传 undefined 会被 wx.request 序列化成
      // 字符串 "undefined"，后端按 type="undefined" 过滤会返回 0 个场地（实测踩过）
      const typeKey = TYPES[this.data.typeIndex].key;
      const list = await api.venues(typeKey ? { type: typeKey } : {});
      // 逐个场地取当天空档（演示项目 5 个场地，串行请求足够；生产应改成批量接口）
      const venues = [];
      for (const v of list) {
        const slots = await api.availability(v.id, this.data.date).catch(() => []);
        const free = slots.filter((s) => s.status === 'AVAILABLE');
        venues.push({
          ...v,
          openText: `${hhmm(v.openStart)}–${hhmm(v.openEnd)}`,
          freeCount: free.length,
          freeText: free.length ? `${free[0].start} 起可选` : '当日无可约时段',
          slots: slots.slice(0, 28).map((s) => ({
            ...s,
            label: s.start,
            cls: clsOf(s.status),
            statusText: slotText(s.status),
            disabled: s.status !== 'AVAILABLE',
            // 点灰格时要能说清「为什么不能点」：BOOKED 显示被谁占了，ADJACENT 显示间隔规则
            tip: tipOf(s),
          })),
        });
      }
      this.setData({ venues });
    } finally {
      this.setData({ loading: false });
    }
  },

  onPickDay(e) {
    this.setData({ date: e.currentTarget.dataset.date }, () => this.loadVenues());
  },

  onPickType(e) {
    this.setData({ typeIndex: Number(e.currentTarget.dataset.index) }, () => this.loadVenues());
  },

  onKeyword(e) {
    this.setData({ keyword: e.detail.value });
  },

  async onAiSearch() {
    const text = this.data.keyword.trim();
    if (!text) return;
    try {
      const res = await api.aiSearch(text);
      const parsed = res.parsed || {};
      const clarify = res.clarify && res.clarify.needed ? res.clarify : null;
      this.setData({
        aiTip: `AI 理解为：${parsed.date || '未指定日期'} ${parsed.start || '未指定时间'}–${parsed.end || ''}，`
          + `${parsed.people || 1} 人`
          + `${parsed.keywords && parsed.keywords.length ? '，关键词 ' + parsed.keywords.join('/') : ''}`
          + '。能不能约仍以后端校验为准。',
        aiResult: res,
        aiClarify: clarify,
        date: parsed.date || this.data.date,
      });
      if (parsed.date && this.data.days.some((d) => d.date === parsed.date)) {
        await this.loadVenues();
      }
    } catch (e) {
      this.setData({ aiTip: `AI 解析失败：${e.message}`, aiResult: null, aiClarify: null });
    }
  },

  // 02 缺就追问：点选项 = 把「半小时」这类词补进原句再问一次，不自己猜
  async onAiOption(e) {
    const append = e.currentTarget.dataset.append;
    const next = `${this.data.keyword} ${append}`.trim();
    this.setData({ keyword: next, aiClarify: null });
    await this.onAiSearch();
  },

  // 05 确认下单：AI 只给建议，真正下单仍走 POST /bookings 的同一套校验
  onAiPick(e) {
    const { venueId, date, start, end, available, reason } = e.currentTarget.dataset;
    if (available !== 'true' && available !== true) {
      wx.showModal({
        title: '这个时段约不了',
        content: reason || 'AI 给出的候选不可用',
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
    wx.navigateTo({
      url: `/pages/booking/index?venueId=${venueId}&date=${date}&start=${start}&end=${end || ''}`,
    });
  },

  clearAi() {
    this.setData({ aiTip: '', aiResult: null, aiClarify: null });
  },

  // 点某个起约格 → 进下单页，把场地/日期/起点带过去
  onPickSlot(e) {
    const { venueId, date, start, disabled, tip, status } = e.currentTarget.dataset;
    if (disabled) {
      // 说清楚是「被谁占了 / 已过时 / 间隔不足」，而不是笼统的「不可约」
      wx.showModal({
        title: slotText(status),
        content: tip || '该时段不可预约',
        showCancel: false,
        confirmText: '知道了',
      });
      return;
    }
    wx.navigateTo({ url: `/pages/booking/index?venueId=${venueId}&date=${date}&start=${start}` });
  },
});
