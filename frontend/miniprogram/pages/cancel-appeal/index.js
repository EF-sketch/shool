const api = require('../../api/index');

const REASONS = ['时间冲突，来不了', '身体不适', '场地设备有问题', '其他（必填说明）'];
const APPEAL_TYPES = ['签到异常', '设备故障', '临时通知变更'];

Page({
  data: {
    bookingId: 0,
    code: '',
    mode: 'cancel',
    reasons: REASONS,
    reasonIndex: 0,
    appealTypes: APPEAL_TYPES,
    appealTypeIndex: 0,
    description: '',
    submitting: false,
    creditTip: '',
    evidence: [],
    uploading: false,
  },

  onLoad(query) {
    const mode = query.mode === 'appeal' ? 'appeal' : 'cancel';
    this.setData({
      bookingId: Number(query.bookingId) || 0,
      code: query.code || '',
      mode,
    });
  },

  onPickReason(e) {
    this.setData({ reasonIndex: Number(e.detail.value) });
  },

  onPickType(e) {
    this.setData({ appealTypeIndex: Number(e.detail.value) });
  },

  onInput(e) {
    this.setData({ description: e.detail.value });
  },

  /**
   * 凭证图片上传（作业三任务 6：对象存储）。
   * 小程序端只拿临时文件路径，真正落对象存储发生在 POST /api/uploads，
   * 返回的 URL 记进 evidence，提交申诉时一起带到 evidence 字段（逗号分隔）。
   */
  onPickEvidence() {
    if (this.data.uploading) return;
    const left = 3 - this.data.evidence.length;
    if (left <= 0) {
      wx.showToast({ title: '最多 3 张', icon: 'none' });
      return;
    }
    wx.chooseMedia({
      count: left,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async (res) => {
        this.setData({ uploading: true });
        try {
          const urls = [];
          for (const f of res.tempFiles) {
            const url = await api.uploadImage(f.tempFilePath);
            urls.push(url);
          }
          this.setData({ evidence: this.data.evidence.concat(urls) });
          wx.showToast({ title: '已上传 ' + urls.length + ' 张', icon: 'success' });
        } catch (e) {
          wx.showModal({ title: e.code || '上传失败', content: e.message, showCancel: false });
        } finally {
          this.setData({ uploading: false });
        }
      },
    });
  },

  previewEvidence(e) {
    wx.previewImage({ current: e.currentTarget.dataset.url, urls: this.data.evidence });
  },

  removeEvidence(e) {
    const i = Number(e.currentTarget.dataset.index);
    const next = this.data.evidence.slice();
    next.splice(i, 1);
    this.setData({ evidence: next });
  },

  onSwitchMode(e) {
    this.setData({ mode: e.currentTarget.dataset.mode });
  },

  async submitCancel() {
    if (this.data.submitting) return;
    const reason = this.data.reasons[this.data.reasonIndex];
    if (reason.indexOf('其他') === 0 && !this.data.description.trim()) {
      wx.showToast({ title: '选择「其他」时请填写说明', icon: 'none' });
      return;
    }
    const { confirm } = await wx
      .showModal({
        title: '确认取消',
        content: '取消后时段立即释放给其他同学；开始前 2 小时内取消会扣 2 分信用。',
        confirmText: '确认取消',
        confirmColor: '#dc2626',
      })
      .catch(() => ({ confirm: false }));
    if (!confirm) return;

    this.setData({ submitting: true });
    try {
      const res = await api.cancelBooking(this.data.bookingId, reason);
      wx.showModal({
        title: '已取消',
        content: res.creditDelta ? `本次扣分 ${res.creditDelta}，时段已释放。` : '本次不扣信用分，时段已释放。',
        showCancel: false,
        success: () => wx.switchTab({ url: '/pages/my-bookings/index' }),
      });
    } catch (e) {
      wx.showModal({ title: e.code || '取消失败', content: e.message, showCancel: false });
    } finally {
      this.setData({ submitting: false });
    }
  },

  async submitAppeal() {
    if (this.data.submitting) return;
    const description = this.data.description.trim();
    if (description.length < 10) {
      wx.showToast({ title: '请写清时间、地点与依据（至少 10 字）', icon: 'none' });
      return;
    }
    this.setData({ submitting: true });
    try {
      await api.createAppeal({
        bookingId: this.data.bookingId,
        type: this.data.appealTypes[this.data.appealTypeIndex],
        description,
        evidence: this.data.evidence.length ? this.data.evidence.join(',') : undefined,
      });
      wx.showModal({
        title: '申诉已提交',
        content: '场地管理员会在 3 个工作日内处理，结果通过订阅消息通知。申诉成立将撤销爽约、信用 +10、爽约次数 −1。',
        showCancel: false,
        success: () => wx.switchTab({ url: '/pages/my-bookings/index' }),
      });
    } catch (e) {
      // 同一单只能有 1 条在途申诉，后端会拦
      wx.showModal({ title: e.code || '提交失败', content: e.message, showCancel: false });
    } finally {
      this.setData({ submitting: false });
    }
  },
});
