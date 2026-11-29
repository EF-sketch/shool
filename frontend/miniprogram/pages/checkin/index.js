const api = require('../../api/index');

Page({
  data: {
    code: '',
    loading: false,
    result: null,
    // 演示码不再写死：进页面时从「我的预约」里取最近一条待签到单，
    // 用它预约码的后 6 位（真实环境扫门牌二维码，内容就是这 6 位）
    demoCode: '',
    demoLabel: '',
  },

  onLoad() {
    this.loadDemo();
  },

  async loadDemo() {
    try {
      const res = await api.myBookings({ status: 'PENDING' });
      const list = (res && res.items) || [];
      // 取「最早的一条待签到」：列表默认按时间倒序，这里自己排一次，
      // 保证演示码指向马上要开始的那一单（签到窗口正好开着）
      const sorted = list.slice().sort((a, b) => `${a.date} ${String(a.startMin).padStart(4, '0')}`.localeCompare(`${b.date} ${String(b.startMin).padStart(4, '0')}`));
      const target = sorted[0];
      if (!target) {
        this.setData({ demoCode: '', demoLabel: '当前没有待签到的预约，先去「空档」下单' });
        return;
      }
      this.setData({
        demoCode: String(target.code).slice(-6),
        demoLabel: `${target.venueName || '场地'} ${target.start}-${target.end}`,
      });
    } catch (e) {
      // 拉不到就不显示演示按钮，不影响手输
      this.setData({ demoCode: '', demoLabel: '' });
    }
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
