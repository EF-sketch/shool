const api = require('../../api/index');
const { hhmm, slotText, nextDays } = require('../../utils/format');

const TYPES = [
  { key: '', label: '全部' },
  { key: '研讨室', label: '研讨室' },
  { key: '自习位', label: '自习位' },
  { key: '球场', label: '球场' },
  { key: '琴房', label: '琴房' },
];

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
            statusText: slotText(s.status),
            disabled: s.status !== 'AVAILABLE',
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
      this.setData({
        aiTip: `AI 理解为：${parsed.date || '未指定日期'} ${parsed.start ? hhmm(parsed.startMin) : '未指定时间'}，`
          + `时长 ${parsed.durationMinutes || 30} 分钟，${parsed.people || 1} 人`
          + `${parsed.keywords && parsed.keywords.length ? '，关键词 ' + parsed.keywords.join('/') : ''}`
          + '。能否预约仍以后端校验为准。',
        date: parsed.date || this.data.date,
      });
      if (parsed.date && this.data.days.some((d) => d.date === parsed.date)) {
        await this.loadVenues();
      }
    } catch (e) {
      this.setData({ aiTip: `AI 解析失败：${e.message}` });
    }
  },

  // 点某个起约格 → 进下单页，把场地/日期/起点带过去
  onPickSlot(e) {
    const { venueId, date, start, disabled } = e.currentTarget.dataset;
    if (disabled) {
      wx.showToast({ title: '该时段不可约', icon: 'none' });
      return;
    }
    wx.navigateTo({ url: `/pages/booking/index?venueId=${venueId}&date=${date}&start=${start}` });
  },
});
