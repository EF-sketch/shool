const KEY = 'zhijue_session';

function getToken() {
  try {
    return wx.getStorageSync(KEY) || null;
  } catch (e) {
    return null;
  }
}

function setSession(token, user) {
  wx.setStorageSync(KEY, { token, user });
}

function clearSession() {
  wx.removeStorageSync(KEY);
}

module.exports = { getToken, setSession, clearSession };
