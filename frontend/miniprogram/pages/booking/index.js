const api = require('../../api/index');
const { hhmm } = require('../../utils/format');

Page({
  data: {
    venueId: 0,
    venue: null,
    date: '',
    start: '',
    end: '',
    endFromAi: '',
    endOptions: [],
    startOptions: [],
    people: 2,
    purpose: '',
    agree: false,
    checkMsg: '',
    checkOk: false,
    submitting: false,
    rulecard: null,
  },

  async onLoad(query) {
    const venueId = Number(query.venueId);
    const date = query.date;
    const start = query.start;
    // AI 候选卡会带上 end：带上就按 AI 建议的时长预选，不带就按规则卡默认 1 小时
    const endFromAi = query.end || '';
    const card = getApp().globalData.rulecard || (await api.rulecard().catch(() => null));
    this.setData({ venueId, date, start, endFromAi, rulecard: card, purpose: '小组讨论' });

    const venues = await api.venues();
    const venue = venues.find((v) => v.id === venueId) || null;
    this.setData({ venue });
    this.buildOptions();
  },

  // 结束时间：30 分钟一步，且不超过规则卡「单次最长 2 小时」
  buildOptions() {
    const max = (this.data.rulecard && this.data.rulecard.maxDurationMinutes) || 120;
    const step = (this.data.rulecard && this.data.rulecard.slotMinutes) || 30;
    const startMin = this.toMin(this.data.start);
    const options = [];
    for (let m = startMin + step; m <= startMin + max; m += step) {
      options.push({ value: hhmm(m), label: `${hhmm(m)}（${(m - startMin) / 60} 小时）` });
    }
    // AI 给了结束时间且落在选项里就用它，否则退回第二个（默认 1 小时）
    const aiIndex = options.findIndex((o) => o.value === this.data.endFromAi);
    const picked = aiIndex >= 0 ? options[aiIndex].value : (options[1] ? options[1].value : options[0].value);
    this.setData({ endOptions: options, end: picked });
    this.verify();
  },

  toMin(hhmmText) {
    const [h, m] = String(hhmmText || '0:0').split(':').map(Number);
    return h * 60 + m;
  },

  onPickEnd(e) {
    this.setData({ end: this.data.endOptions[Number(e.detail.value)].value }, () => this.verify());
  },

  onPurpose(e) {
    this.setData({ purpose: e.detail.value });
  },

  onPeople(e) {
    const next = Math.max(1, this.data.people + Number(e.currentTarget.dataset.delta));
    this.setData({ people: next });
  },

  onAgree() {
    this.setData({ agree: !this.data.agree });
  },

  /**
   * 前端只做「提示性」校验，真正的判定在后端（POST /bookings 会再验一次）。
   * 这里存在的意义是让用户少点一次提交就看见原因 —— 但绝不能用它来决定能不能约。
   */
  verify() {
    const startMin = this.toMin(this.data.start);
    const endMin = this.toMin(this.data.end);
    const duration = endMin - startMin;
    const max = (this.data.rulecard && this.data.rulecard.maxDurationMinutes) || 120;
    const msgs = [];
    if (duration <= 0) msgs.push('结束时间必须晚于开始时间');
    if (duration > max) msgs.push(`单次最长 ${max / 60} 小时，当前 ${duration / 60} 小时`);
    this.setData({
      checkMsg: msgs.length ? msgs.join('；') : `时长 ${duration / 60} 小时，起止均在 30 分钟网格上，提交后由后端复核间隔与窗口`,
      checkOk: msgs.length === 0,
    });
  },

  async submit() {
    const { venueId, date, start, end, people, purpose, agree, checkOk, submitting } = this.data;
    if (submitting) return;
    if (!checkOk) {
      wx.showToast({ title: this.data.checkMsg, icon: 'none' });
      return;
    }
    if (!agree) {
      wx.showToast({ title: '请先阅读并同意预约规则', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      const res = await api.createBooking({ venueId, date, start, end, people, purpose });
      wx.showModal({
        title: '预约提交成功',
        content: `预约号 ${res.code}\n${date} ${res.start}–${res.end}\n请在使用开始前 15 分钟至开始后 20 分钟内签到，超时未签到将自动释放并计 1 次爽约。`,
        showCancel: false,
        success: () => wx.switchTab({ url: '/pages/my-bookings/index' }),
      });
    } catch (e) {
      // 按错误码给出可操作的建议，而不是一句「操作失败」（C-06）
      const map = {
        SLOT_CONFLICT: '该时段已被他人预约，或与已有预约间隔不足 30 分钟。请换个起点或时段。',
        MAINTENANCE: '该时段在维护窗口内，暂不可约。',
        DURATION_EXCEEDED: '超过单次最长 2 小时，请缩短时长。',
        WINDOW_EXCEEDED: '超出 7 个自然日的可预约窗口。',
        TIME_INVALID: '时间格式不合法，或不在 30 分钟网格上。',
        USER_SUSPENDED: '账号处于停权状态，暂不能新建预约（仍可查看与取消）。',
      };
      wx.showModal({ title: e.code || '提交失败', content: map[e.code] || e.message, showCancel: false });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
