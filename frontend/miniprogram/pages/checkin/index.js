const api = require('../../api/index');

Page({
  data: {
    code: '',
    loading: false,
    result: null,
    // 演示数据：真实环境应扫门牌二维码，二维码内容即预约码后 6 位
    demoCode: '000731',
  },

  onInput(e) {
    this.setData({ code: e.detail.value.replace(/\D/g, '').slice(0, 12) });
  },

  onScan() {
    wx.scanCode({
      onlyFromCamera: false,
      success: (res) => {
        const code = String(res.result || '').replace(/\D/g, '');
        this.setData({ code }, () => this.submit());
      },
      fail: () => {
        wx.showToast({ title: '未识别到二维码，请手动输入签到码', icon: 'none' });
      },
    });
  },

  onDemo() {
    this.setData({ code: this.data.demoCode }, () => this.submit());
  },

  async submit() {
    const code = this.data.code.trim();
    if (code.length < 6) {
      wx.showToast({ title: '请输入预约码后 6 位', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      const res = await api.checkin(code);
      this.setData({ result: res });
      wx.showToast({ title: '签到成功', icon: 'success' });
    } catch (e) {
      const map = {
        CHECKIN_WINDOW: '不在签到窗口内：只能在使用开始前 15 分钟至开始后 20 分钟内签到。',
        STATE_INVALID: '该预约当前状态不允许签到（已取消 / 已完成 / 已爽约）。',
        NOT_FOUND: '没有找到这个预约码，请核对门牌上的号码。',
      };
      wx.showModal({ title: e.code || '签到失败', content: map[e.code] || e.message, showCancel: false });
    } finally {
      this.setData({ loading: false });
    }
  },
});
