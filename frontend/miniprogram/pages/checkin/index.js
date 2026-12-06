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
    // 签到照片（可选）：只存对象存储的 URL，二进制不进数据库
    photo: '',
    uploading: false,
  },

  onLoad() {
    this.loadDemo();
  },

  async loadDemo() {
    try {
      const res = await api.myBookings({ status: 'PENDING' });
      const list = (res && res.items) || [];
      const startOf = (b) => new Date(`${b.date}T${b.start || '00:00'}:00`).getTime();
      const now = Date.now();
      // 优先挑「此刻正处在签到窗口内」的那一单（窗口 = 开始前 15 分钟 ~ 开始后 20 分钟），
      // 这样打开页面点一下就能签成功；没有就退回最近的一单并注明「未到窗口」
      const inWindow = list.find((b) => {
        const t = startOf(b);
        return !Number.isNaN(t) && now >= t - 15 * 60 * 1000 && now <= t + 20 * 60 * 1000;
      });
      const sorted = list.slice().sort((a, b) => `${a.date} ${String(a.startMin).padStart(4, '0')}`.localeCompare(`${b.date} ${String(b.startMin).padStart(4, '0')}`));
      const target = inWindow || sorted[0];
      if (!target) {
        this.setData({ demoCode: '', demoLabel: '当前没有待签到的预约，先去「空档」下单' });
        return;
      }
      this.setData({
        demoCode: String(target.code).slice(-6),
        demoLabel: `${target.venueName || '场地'} ${target.start}-${target.end}${inWindow ? '（窗口已开，可直接签）' : '（还没到签到窗口）'}`,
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
        const raw = String(res.result || '').trim();
        if (!raw) return;
        // 门牌二维码：内容是场地编号（A301，或写成 ZHIYUE|A301）。
        // 这种码不认人，由服务端找出「我此刻在该场地可签到的那一单」。
        const door = raw.match(/^(?:ZHIYUE\s*\|\s*)?([A-Za-z]{1,3}\d{1,3})$/i);
        if (door) {
          this.setData({ code: '', loading: true });
          api.checkin({ venueCode: door[1].toUpperCase() })
            .then((r) => {
              this.setData({ result: r });
              wx.showToast({ title: '签到成功', icon: 'success' });
            })
            .catch((e) => this.showError(e))
            .then(() => this.setData({ loading: false }));
          return;
        }
        // 预约码二维码：完整单号（ZY…）直接用；纯数字按后 6 位处理
        const code = /^ZY/i.test(raw) ? raw.toUpperCase() : raw.replace(/\D/g, '');
        if (!code) {
          wx.showToast({ title: '二维码里没有可用的签到码', icon: 'none' });
          return;
        }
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

  /**
   * 拍一张或从相册选一张作为「到场证据」。
   * 先传到 POST /api/uploads（对象存储 / 本地驱动），拿到 URL 再随签到一起提交；
   * 传图失败不影响签到本身 —— 照片是可选的。
   */
  onPickPhoto() {
    if (this.data.uploading) return;
    wx.chooseMedia({
      count: 1,
      mediaType: ['image'],
      sizeType: ['compressed'],
      success: async (res) => {
        const file = (res.tempFiles || [])[0];
        if (!file) return;
        if (file.size > 5 * 1024 * 1024) {
          wx.showToast({ title: '照片不能超过 5MB', icon: 'none' });
          return;
        }
        this.setData({ uploading: true });
        try {
          const url = await api.uploadImage(file.tempFilePath);
          this.setData({ photo: url });
        } catch (e) {
          wx.showToast({ title: e.code === 'VALIDATION_FAILED' ? '只支持 jpg/png/webp/gif' : '上传失败，可先签到', icon: 'none' });
        } finally {
          this.setData({ uploading: false });
        }
      },
    });
  },

  onPreviewPhoto() {
    if (this.data.photo) wx.previewImage({ urls: [this.data.photo] });
  },

  removePhoto() {
    this.setData({ photo: '' });
  },

  async submit() {
    const code = this.data.code.trim();
    if (code.length < 6) {
      wx.showToast({ title: '请输入预约码后 6 位', icon: 'none' });
      return;
    }
    this.setData({ loading: true });
    try {
      const res = await api.checkin({ code, photoUrl: this.data.photo || undefined });
      this.setData({ result: res });
      wx.showToast({ title: '签到成功', icon: 'success' });
    } catch (e) {
      this.showError(e);
    } finally {
      this.setData({ loading: false });
    }
  },

  /** 错误码 → 一句能照着做的话（扫码和手输共用） */
  showError(e) {
    const map = {
      CHECKIN_WINDOW: '不在签到窗口内：只能在使用开始前 15 分钟至开始后 20 分钟内签到。',
      STATE_INVALID: '该预约当前状态不允许签到（已取消 / 已完成 / 已爽约）。',
      NOT_FOUND: '没有找到这个预约码，请核对门牌上的号码。',
      FORBIDDEN: '这不是你的预约，只能为自己的预约签到。',
    };
    wx.showModal({ title: e.code || '签到失败', content: map[e.code] || e.message, showCancel: false });
  },
});
