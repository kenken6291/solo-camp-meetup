/**
 * ソロキャン集合（solo-camp-meetup） GAS バックエンド
 * GitHub Pages フロント + GAS + スプレッドシート + Google ドライブ + Gemini / Gemini TTS
 *
 * 【スクリプトプロパティ】（プロジェクトの設定 → スクリプト プロパティ）
 *   GEMINI_API_KEY_1   … 第1優先 APIキー（必須）
 *   GEMINI_API_KEY_2   … 第2優先 APIキー（任意）
 *   GEMINI_API_KEY_3   … 第3優先 APIキー（任意）
 *   SPREADSHEET_ID     … 任意（未設定なら初回に自動作成して保存）
 *   DRIVE_FOLDER_ID    … 任意（未設定なら初回に自動作成して保存）
 *   SITE_URL           … 任意（既定: https://kenken6291.github.io/solo-camp-meetup/）
 *   PEPPER             … 任意（未設定なら自動生成して保存。※後から変えると全員ログイン不可）
 *   MODEL_HELIUM       … 任意（既定: gemini-3.8-flash）     日々の暮らしをサポート
 *   MODEL_NEON         … 任意（既定: gemini-4-argon）       詳細な分析
 *   MODEL_CARBON       … 任意（既定: gemini-4-argon）       コードと複雑な作業
 *   CARBON_ENABLED     … 任意（"true" で Carbon の鍵を解除。既定は鍵付き＝利用不可）
 *   MODEL_FALLBACKS    … 任意（カンマ区切り。既定: gemini-3.8-flash,gemini-3.7-flash,gemini-2.5-flash）
 *   TTS_MODEL          … 任意（既定: gemini-3.8-flash-tts）
 *   TTS_FALLBACKS      … 任意（既定: gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts）
 *
 * ※ コードを変更したら「デプロイ → デプロイを管理 → 編集 → バージョン：新バージョン」で再デプロイしてください。
 */

const APP_VERSION = '2.5.0';
const APP_NAME = 'ソロキャン集合';
const SESSION_SEC = 21600; // 6時間
const MAX_FAIL = 5;
const LOCK_MIN = 15;
const MAX_UPLOAD_BYTES = { photo: 8 * 1024 * 1024, video: 20 * 1024 * 1024 };
const MAX_MEDIA_PER_EVENT = 60; // 1つの集合に登録できる写真・動画・YouTubeの合計

const HEADERS = {
  Users: ['memberId', 'code', 'nickname', 'email', 'salt', 'hash', 'mustChange', 'failCount', 'lockUntil',
    'contacts', 'agreedAt', 'createdAt', 'lastLogin', 'status'],
  Events: ['id', 'ownerId', 'title', 'siteName', 'address', 'lat', 'lng', 'startDate', 'endDate', 'meetTime',
    'capacity', 'fee', 'style', 'description', 'rules', 'visibility', 'sharedWith',
    'photoFileId', 'videoFileId', 'audioFileId', 'createdAt', 'updatedAt', 'startTime', 'endTime'],
  Joins: ['eventId', 'memberId', 'status', 'note', 'updatedAt'],
  Comments: ['id', 'eventId', 'memberId', 'text', 'createdAt'],
  Media: ['id', 'eventId', 'memberId', 'type', 'fileId', 'youtubeId', 'mimeType', 'caption', 'createdAt']
};

/* ========================= エントリポイント ========================= */

function doGet() {
  return out_({ ok: true, app: APP_NAME, version: APP_VERSION });
}

function doPost(e) {
  let req = {};
  try {
    req = JSON.parse((e && e.postData && e.postData.contents) || '{}');
  } catch (err) {
    return out_({ ok: false, error: 'リクエストの形式が正しくありません' });
  }
  try {
    const action = String(req.action || '');
    const open = {
      ping: actPing_, register: actRegister_, login: actLogin_, forgot: actForgot_,
      // 一般公開（ログイン不要・閲覧のみ）
      publicListEvents: actPublicListEvents_, publicGetEvent: actPublicGetEvent_, publicGetFile: actPublicGetFile_
    };
    if (open[action]) return out_(open[action](req));

    const authed = {
      me: actMe_, logout: actLogout_, changePassword: actChangePassword_,
      listContacts: actListContacts_, addContact: actAddContact_, removeContact: actRemoveContact_,
      updateContactLabel: actUpdateContactLabel_,
      listEvents: actListEvents_, getEvent: actGetEvent_, saveEvent: actSaveEvent_, deleteEvent: actDeleteEvent_,
      setVisibility: actSetVisibility_, setShares: actSetShares_, myShares: actMyShares_,
      join: actJoin_, comment: actComment_, deleteComment: actDeleteComment_,
      uploadFile: actUploadFile_, getFile: actGetFile_, removeFile: actRemoveFile_,
      addMedia: actAddMedia_, removeMedia: actRemoveMedia_,
      ai: actAi_, tts: actTts_, aiInfo: actAiInfo_, readEventPhoto: actReadEventPhoto_,
      resolveMapLink: actResolveMapLink_
    };
    if (!authed[action]) return out_({ ok: false, error: '不明な操作です: ' + action });
    const user = auth_(req.token);
    if (!user) return out_({ ok: false, code: 'AUTH', error: 'ログインの有効期限が切れました。もう一度ログインしてください。' });
    if (truthy_(user.mustChange) && action !== 'changePassword' && action !== 'me' && action !== 'logout') {
      return out_({ ok: false, code: 'MUST_CHANGE', error: '初回ログインのため、パスワードを変更してください。' });
    }
    return out_(authed[action](req, user));
  } catch (err) {
    console.error(err && err.stack || err);
    return out_({ ok: false, error: String(err && err.message || err) });
  }
}

function out_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ========================= 共通 ========================= */

function props_() { return PropertiesService.getScriptProperties(); }
function prop_(k, d) { const v = props_().getProperty(k); return (v === null || v === '') ? d : v; }
function truthy_(v) { return v === true || v === 'TRUE' || v === 'true' || v === '1' || v === 1; }
function nowIso_() { return new Date().toISOString(); }
function siteUrl_() { return prop_('SITE_URL', 'https://kenken6291.github.io/solo-camp-meetup/'); }

function uid_(prefix) {
  return (prefix || '') + Utilities.getUuid().replace(/-/g, '').slice(0, 16);
}

function randStr_(len, chars) {
  chars = chars || 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789';
  let s = '';
  for (let i = 0; i < len; i++) s += chars.charAt(Math.floor(Math.random() * chars.length));
  return s;
}

function pepper_() {
  let p = props_().getProperty('PEPPER');
  if (!p) { p = randStr_(40); props_().setProperty('PEPPER', p); }
  return p;
}

function hash_(pw, salt) {
  let h = salt + ':' + pw + ':' + pepper_();
  for (let i = 0; i < 200; i++) {
    const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, h, Utilities.Charset.UTF_8);
    h = d.map(b => ('0' + (b & 0xff).toString(16)).slice(-2)).join('');
  }
  return h;
}

function tempPassword_() {
  // 英大文字・小文字・数字を必ず含む10文字
  let p;
  do { p = randStr_(10); } while (!(/[A-Z]/.test(p) && /[a-z]/.test(p) && /[0-9]/.test(p)));
  return p;
}

function validPassword_(pw) {
  return typeof pw === 'string' && pw.length >= 8 && pw.length <= 64 && /[A-Za-z]/.test(pw) && /[0-9]/.test(pw);
}

function cleanText_(v, max) {
  let s = (v === null || v === undefined) ? '' : String(v);
  s = s.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').trim();
  if (max && s.length > max) s = s.slice(0, max);
  return s;
}

function safeCell_(v) {
  // 数式インジェクション対策（シート上は文字列として保存）
  if (typeof v === 'string' && /^[=+\-@]/.test(v)) return "'" + v;
  return v;
}

/* ========================= スプレッドシート ========================= */

function ss_() {
  let id = props_().getProperty('SPREADSHEET_ID');
  let ss = null;
  if (id) { try { ss = SpreadsheetApp.openById(id); } catch (e) { ss = null; } }
  if (!ss) {
    ss = SpreadsheetApp.create('solo-camp-meetup データ');
    props_().setProperty('SPREADSHEET_ID', ss.getId());
  }
  return ss;
}

function sh_(name) {
  const ss = ss_();
  let s = ss.getSheetByName(name);
  if (!s) {
    s = ss.insertSheet(name);
    s.getRange(1, 1, 1000, HEADERS[name].length).setNumberFormat('@');
    s.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
    s.setFrozenRows(1);
    const def = ss.getSheetByName('シート1') || ss.getSheetByName('Sheet1');
    if (def && ss.getSheets().length > 1) { try { ss.deleteSheet(def); } catch (e) {} }
  } else if (s.getLastColumn() < HEADERS[name].length) {
    // 列を追加した版へ更新したとき、見出し行を最新にする（既存データはそのまま）
    s.getRange(1, 1, 1, HEADERS[name].length).setValues([HEADERS[name]]).setFontWeight('bold');
    s.getRange(2, 1, Math.max(1, s.getMaxRows() - 1), HEADERS[name].length).setNumberFormat('@');
  }
  return s;
}

function cellStr_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, 'Asia/Tokyo', "yyyy-MM-dd'T'HH:mm:ss");
  return v === null || v === undefined ? '' : String(v);
}

function readAll_(name) {
  const s = sh_(name);
  const last = s.getLastRow();
  if (last < 2) return [];
  const h = HEADERS[name];
  const vals = s.getRange(2, 1, last - 1, h.length).getValues();
  const rows = [];
  vals.forEach((r, i) => {
    if (r.every(c => c === '' || c === null)) return;
    const o = { _row: i + 2 };
    h.forEach((k, j) => { o[k] = cellStr_(r[j]); });
    rows.push(o);
  });
  return rows;
}

function append_(name, obj) {
  const s = sh_(name);
  const h = HEADERS[name];
  const row = s.getLastRow() + 1;
  s.getRange(row, 1, 1, h.length).setNumberFormat('@')
    .setValues([h.map(k => safeCell_(obj[k] === undefined ? '' : String(obj[k])))]);
}

function update_(name, rowNum, obj) {
  const h = HEADERS[name];
  sh_(name).getRange(rowNum, 1, 1, h.length)
    .setValues([h.map(k => safeCell_(obj[k] === undefined ? '' : String(obj[k])))]);
}

function deleteRows_(name, rowNums) {
  const s = sh_(name);
  rowNums.sort((a, b) => b - a).forEach(r => s.deleteRow(r));
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { return fn(); } finally { lock.releaseLock(); }
}

/* ========================= ドライブ ========================= */

function folder_() {
  let id = props_().getProperty('DRIVE_FOLDER_ID');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) {} }
  const f = DriveApp.createFolder('solo-camp-meetup データ');
  props_().setProperty('DRIVE_FOLDER_ID', f.getId());
  return f;
}

function subFolder_(name) {
  const parent = folder_();
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function trashFile_(fileId) {
  if (!fileId) return;
  try { DriveApp.getFileById(fileId).setTrashed(true); } catch (e) {}
}

/* ========================= 認証 ========================= */

function findUserBy_(key, val) {
  val = String(val || '').toLowerCase();
  return readAll_('Users').find(u => String(u[key] || '').toLowerCase() === val) || null;
}

function publicUser_(u) {
  return { memberId: u.memberId, code: u.code, nickname: u.nickname, email: u.email, mustChange: truthy_(u.mustChange) };
}

function auth_(token) {
  if (!token) return null;
  const cache = CacheService.getScriptCache();
  const mid = cache.get('sess_' + token);
  if (!mid) return null;
  const u = findUserBy_('memberId', mid);
  if (!u || u.status === 'disabled') return null;
  cache.put('sess_' + token, mid, SESSION_SEC); // 延長
  return u;
}

function sendMail_(to, subject, body) {
  MailApp.sendEmail({ to: to, subject: '【' + APP_NAME + '】' + subject, body: body, name: APP_NAME });
}

function mailErrorHint_(err) {
  const m = String(err && err.message || err);
  if (/authoriz|permission|権限|承認/i.test(m)) return 'GAS のメール送信の権限が未承認です。エディタで testMail を実行して承認し、新バージョンで再デプロイしてください';
  if (/quota|limit|too many|上限/i.test(m)) return '1日のメール送信上限に達しました。明日もう一度お試しください';
  if (/invalid|無効/i.test(m)) return 'メールアドレスが正しくない可能性があります';
  return m.slice(0, 120);
}

function actPing_() {
  return { ok: true, app: APP_NAME, version: APP_VERSION };
}

function actRegister_(req) {
  const nickname = cleanText_(req.nickname, 20);
  const email = cleanText_(req.email, 120).toLowerCase();
  const ag = req.agree || {};
  if (!nickname) return { ok: false, error: 'ニックネームを入力してください' };
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { ok: false, error: 'メールアドレスの形式が正しくありません' };
  if (!(ag.caution && ag.disclaimer && ag.selfResp && ag.parties)) {
    return { ok: false, error: '注意書き・免責事項・自己責任・当事者間での解決のすべてに同意してください' };
  }
  const cache = CacheService.getScriptCache();
  if (cache.get('reg_' + email)) return { ok: false, error: '短時間に繰り返し登録できません。1分ほど待ってからお試しください。' };
  cache.put('reg_' + email, '1', 60);

  return withLock_(() => {
    const users = readAll_('Users');
    if (users.some(u => u.email.toLowerCase() === email)) {
      return { ok: false, error: 'このメールアドレスは登録済みです。「パスワードを忘れた」から仮パスワードを再発行できます。' };
    }
    if (users.some(u => u.nickname === nickname)) return { ok: false, error: 'このニックネームは使われています。別の名前にしてください。' };
    let code;
    do { code = 'SC-' + randStr_(6, 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'); } while (users.some(u => u.code === code));
    const temp = tempPassword_();
    const salt = randStr_(16);
    // 先にメールを送り、送れたときだけ会員登録する（送信失敗で「登録済み」にならないように）
    try {
      sendMail_(email, '仮パスワードのお知らせ',
      nickname + ' さん\n\n' + APP_NAME + ' へのご登録ありがとうございます。\n\n' +
      '仮パスワード： ' + temp + '\n' +
      'あなたの会員コード： ' + code + '\n\n' +
      '下記からログインし、最初にパスワードを変更してください。\n' + siteUrl_() + '\n\n' +
      '※会員コードは、家族や友人に「共有相手」として登録してもらうときに使います。\n' +
      '※このメールに心当たりがない場合は破棄してください。');
    } catch (err) {
      console.error('メール送信失敗: ' + err);
      return { ok: false, error: 'メールを送信できませんでした（' + mailErrorHint_(err) + '）。登録は行っていません。' };
    }
    append_('Users', {
      memberId: uid_('M'), code: code, nickname: nickname, email: email, salt: salt, hash: hash_(temp, salt),
      mustChange: '1', failCount: '0', lockUntil: '', contacts: '[]', agreedAt: nowIso_(),
      createdAt: nowIso_(), lastLogin: '', status: 'active'
    });
    return { ok: true, message: '仮パスワードをメールで送りました。届かない場合は迷惑メールフォルダもご確認ください。' };
  });
}

function actLogin_(req) {
  const email = cleanText_(req.email, 120).toLowerCase();
  const pw = String(req.password || '');
  return withLock_(() => {
    const u = findUserBy_('email', email);
    if (!u) return { ok: false, error: 'メールアドレスまたはパスワードが違います' };
    if (u.status === 'disabled') return { ok: false, error: 'このアカウントは利用停止中です' };
    if (u.lockUntil && new Date(u.lockUntil) > new Date()) {
      return { ok: false, error: 'ログインに' + MAX_FAIL + '回失敗したため、' + LOCK_MIN + '分間ロック中です。しばらくしてからお試しください。' };
    }
    if (hash_(pw, u.salt) !== u.hash) {
      const fc = (parseInt(u.failCount, 10) || 0) + 1;
      u.failCount = String(fc);
      if (fc >= MAX_FAIL) { u.lockUntil = new Date(Date.now() + LOCK_MIN * 60000).toISOString(); u.failCount = '0'; }
      update_('Users', u._row, u);
      return { ok: false, error: fc >= MAX_FAIL ? ('ログインに' + MAX_FAIL + '回失敗したため、' + LOCK_MIN + '分間ロックしました') :
        ('メールアドレスまたはパスワードが違います（あと' + (MAX_FAIL - fc) + '回でロック）') };
    }
    u.failCount = '0'; u.lockUntil = ''; u.lastLogin = nowIso_();
    update_('Users', u._row, u);
    const token = Utilities.getUuid() + randStr_(12);
    CacheService.getScriptCache().put('sess_' + token, u.memberId, SESSION_SEC);
    return { ok: true, token: token, user: publicUser_(u), version: APP_VERSION };
  });
}

function actForgot_(req) {
  const email = cleanText_(req.email, 120).toLowerCase();
  const generic = { ok: true, message: '登録済みのメールアドレスであれば、仮パスワードを送信しました。メールをご確認ください。' };
  if (!email) return { ok: false, error: 'メールアドレスを入力してください' };
  const cache = CacheService.getScriptCache();
  if (cache.get('fgt_' + email)) return generic;
  cache.put('fgt_' + email, '1', 60);
  return withLock_(() => {
    const u = findUserBy_('email', email);
    if (!u || u.status === 'disabled') return generic;
    const temp = tempPassword_();
    try {
      sendMail_(u.email, '仮パスワード再発行のお知らせ',
      u.nickname + ' さん\n\n仮パスワードを再発行しました。\n\n仮パスワード： ' + temp + '\n\n' +
      'ログイン後、新しいパスワードに変更してください。\n' + siteUrl_() + '\n\n' +
      '※お心当たりがない場合は、このメールを破棄してください（以前のパスワードは使えなくなっています。仮パスワードでログインして変更してください）。');
    } catch (err) {
      console.error('メール送信失敗: ' + err);
      return { ok: false, error: 'メールを送信できませんでした（' + mailErrorHint_(err) + '）。パスワードは変更していません。' };
    }
    u.salt = randStr_(16); u.hash = hash_(temp, u.salt); u.mustChange = '1'; u.failCount = '0'; u.lockUntil = '';
    update_('Users', u._row, u);
    return generic;
  });
}

function actMe_(req, user) {
  return { ok: true, user: publicUser_(user), version: APP_VERSION };
}

function actLogout_(req) {
  CacheService.getScriptCache().remove('sess_' + req.token);
  return { ok: true };
}

function actChangePassword_(req, user) {
  const oldPw = String(req.oldPassword || '');
  const newPw = String(req.newPassword || '');
  if (!validPassword_(newPw)) return { ok: false, error: '新しいパスワードは8〜64文字で、英字と数字を両方含めてください' };
  if (oldPw === newPw) return { ok: false, error: '現在と同じパスワードは使えません' };
  return withLock_(() => {
    const u = findUserBy_('memberId', user.memberId);
    if (hash_(oldPw, u.salt) !== u.hash) return { ok: false, error: '現在のパスワード（仮パスワード）が違います' };
    u.salt = randStr_(16); u.hash = hash_(newPw, u.salt); u.mustChange = '0';
    update_('Users', u._row, u);
    return { ok: true, user: publicUser_(u), message: 'パスワードを変更しました' };
  });
}

/* ========================= 共有相手（家族・友人） ========================= */

function contactsOf_(u) {
  try { const a = JSON.parse(u.contacts || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function userMap_() {
  const m = {};
  readAll_('Users').forEach(u => { m[u.memberId] = u; });
  return m;
}

function actListContacts_(req, user) {
  const map = userMap_();
  const list = contactsOf_(user).filter(c => map[c.memberId]).map(c => ({
    memberId: c.memberId, label: c.label || '友人', nickname: map[c.memberId].nickname, code: map[c.memberId].code
  }));
  return { ok: true, contacts: list, myCode: user.code };
}

function actAddContact_(req, user) {
  const code = cleanText_(req.code, 20).toUpperCase();
  const label = cleanText_(req.label, 10) || '友人';
  return withLock_(() => {
    const target = findUserBy_('code', code);
    if (!target) return { ok: false, error: 'その会員コードは見つかりません' };
    if (target.memberId === user.memberId) return { ok: false, error: '自分自身は追加できません' };
    const u = findUserBy_('memberId', user.memberId);
    const list = contactsOf_(u);
    if (list.some(c => c.memberId === target.memberId)) return { ok: false, error: 'すでに共有相手に登録されています' };
    if (list.length >= 100) return { ok: false, error: '共有相手は100人までです' };
    list.push({ memberId: target.memberId, label: label });
    u.contacts = JSON.stringify(list);
    update_('Users', u._row, u);
    return { ok: true, message: target.nickname + ' さんを「' + label + '」として追加しました' };
  });
}

function actUpdateContactLabel_(req, user) {
  return withLock_(() => {
    const u = findUserBy_('memberId', user.memberId);
    const list = contactsOf_(u);
    const c = list.find(x => x.memberId === req.memberId);
    if (!c) return { ok: false, error: '共有相手が見つかりません' };
    c.label = cleanText_(req.label, 10) || '友人';
    u.contacts = JSON.stringify(list);
    update_('Users', u._row, u);
    return { ok: true };
  });
}

function actRemoveContact_(req, user) {
  return withLock_(() => {
    const u = findUserBy_('memberId', user.memberId);
    u.contacts = JSON.stringify(contactsOf_(u).filter(c => c.memberId !== req.memberId));
    update_('Users', u._row, u);
    return { ok: true, message: '共有相手から外しました（すでに共有中の集合の公開先は、共有管理で見直してください）' };
  });
}

/* ========================= 集合（イベント） ========================= */

// 公開設定：private（自分だけ）／shared（選んだ相手）／all（登録者全員）
// public（一般公開：ログインしていない人も閲覧可。書き込みは会員のみ）
function normVis_(v) { return v === 'shared' || v === 'all' || v === 'public' ? v : 'private'; }

function sharedList_(ev) {
  try { const a = JSON.parse(ev.sharedWith || '[]'); return Array.isArray(a) ? a : []; } catch (e) { return []; }
}

function canView_(ev, user) {
  if (ev.ownerId === user.memberId) return true;
  if (ev.visibility === 'all' || ev.visibility === 'public') return true; // 登録者全員／一般公開
  return ev.visibility === 'shared' && sharedList_(ev).indexOf(user.memberId) >= 0;
}

function eventView_(ev, user, map, joins) {
  const mine = ev.ownerId === user.memberId;
  const js = joins.filter(j => j.eventId === ev.id && j.status !== 'cancel');
  const going = js.filter(j => j.status === 'going').length;
  const my = joins.find(j => j.eventId === ev.id && j.memberId === user.memberId);
  const o = {
    id: ev.id, ownerId: ev.ownerId, ownerName: (map[ev.ownerId] || {}).nickname || '(退会者)',
    title: ev.title, siteName: ev.siteName, address: ev.address,
    lat: ev.lat === '' ? null : Number(ev.lat), lng: ev.lng === '' ? null : Number(ev.lng),
    startDate: ev.startDate, endDate: ev.endDate, startTime: ev.startTime || '', endTime: ev.endTime || '', meetTime: ev.meetTime, capacity: ev.capacity, fee: ev.fee,
    style: ev.style, description: ev.description, rules: ev.rules,
    hasPhoto: !!ev.photoFileId, hasVideo: !!ev.videoFileId, hasAudio: !!ev.audioFileId,
    photoFileId: ev.photoFileId, videoFileId: ev.videoFileId, audioFileId: ev.audioFileId,
    isPublicAll: ev.visibility === 'all',
    isPublic: ev.visibility === 'public',
    goingCount: going, maybeCount: js.length - going, myStatus: my ? my.status : '',
    mine: mine, createdAt: ev.createdAt, updatedAt: ev.updatedAt
  };
  if (mine) {
    o.visibility = ev.visibility || 'private';
    o.sharedWith = sharedList_(ev).filter(id => map[id]).map(id => ({ memberId: id, nickname: map[id].nickname }));
  }
  return o;
}

function findEvent_(id) {
  return readAll_('Events').find(e => e.id === id) || null;
}

function actListEvents_(req, user) {
  const map = userMap_();
  const joins = readAll_('Joins');
  const list = readAll_('Events').filter(ev => canView_(ev, user))
    .map(ev => eventView_(ev, user, map, joins))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  return { ok: true, events: list };
}

function actGetEvent_(req, user) {
  const ev = findEvent_(req.id);
  if (!ev) return { ok: false, error: 'この集合は見つかりません（削除された可能性があります）' };
  if (!canView_(ev, user)) return { ok: false, code: 'FORBIDDEN', error: 'この集合は非公開、またはあなたに共有されていません。主催者に共有をお願いしてください。' };
  return { ok: true, event: eventDetail_(ev, user) };
}

// 詳細表示用（会員・ゲスト共通。ゲストは user = { memberId: '' }）
function eventDetail_(ev, user) {
  const map = userMap_();
  const joins = readAll_('Joins');
  const view = eventView_(ev, user, map, joins);
  view.participants = joins.filter(j => j.eventId === ev.id && j.status !== 'cancel')
    .map(j => ({ memberId: j.memberId, nickname: (map[j.memberId] || {}).nickname || '(退会者)', status: j.status, note: j.note }));
  view.comments = readAll_('Comments').filter(c => c.eventId === ev.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(c => ({ id: c.id, memberId: c.memberId, nickname: (map[c.memberId] || {}).nickname || '(退会者)', text: c.text, createdAt: c.createdAt, mine: c.memberId === user.memberId }));
  view.media = readAll_('Media').filter(m => m.eventId === ev.id)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .map(m => ({
      id: m.id, type: m.type, fileId: m.fileId, youtubeId: m.youtubeId, mimeType: m.mimeType, caption: m.caption,
      nickname: (map[m.memberId] || {}).nickname || '(退会者)', createdAt: m.createdAt,
      canDelete: !!user.memberId && (m.memberId === user.memberId || ev.ownerId === user.memberId)
    }));
  view.mediaMax = MAX_MEDIA_PER_EVENT;
  return view;
}

// 「HH:MM」形式だけ受け付ける（それ以外は空）
function hhmm_(v) {
  const m = String(v || '').match(/^(\d{1,2}):(\d{2})/);
  if (!m || Number(m[1]) > 23 || Number(m[2]) > 59) return '';
  return ('0' + m[1]).slice(-2) + ':' + m[2];
}

function actSaveEvent_(req, user) {
  const e = req.event || {};
  const title = cleanText_(e.title, 60);
  if (!title) return { ok: false, error: 'タイトルを入力してください' };
  if (!e.startDate) return { ok: false, error: '開始日を入力してください' };
  const sd = String(e.startDate), ed = String(e.endDate || e.startDate);
  if (ed < sd) return { ok: false, error: '終了日は開始日以降にしてください' };
  if (ed === sd && hhmm_(e.startTime) && hhmm_(e.endTime) && hhmm_(e.endTime) < hhmm_(e.startTime)) {
    return { ok: false, error: '同じ日の場合、終了時間は開始時間より後にしてください' };
  }
  const lat = e.lat === '' || e.lat === null || e.lat === undefined ? '' : Number(e.lat);
  const lng = e.lng === '' || e.lng === null || e.lng === undefined ? '' : Number(e.lng);
  const fields = {
    title: title, siteName: cleanText_(e.siteName, 80), address: cleanText_(e.address, 150),
    lat: (lat === '' || isNaN(lat)) ? '' : String(lat), lng: (lng === '' || isNaN(lng)) ? '' : String(lng),
    startDate: cleanText_(e.startDate, 10), endDate: cleanText_(e.endDate || e.startDate, 10),
    startTime: hhmm_(e.startTime), endTime: hhmm_(e.endTime),
    meetTime: cleanText_(e.meetTime, 20), capacity: cleanText_(e.capacity, 4), fee: cleanText_(e.fee, 40),
    style: cleanText_(e.style, 30), description: cleanText_(e.description, 3000), rules: cleanText_(e.rules, 1500)
  };
  return withLock_(() => {
    if (e.id) {
      const ev = findEvent_(e.id);
      if (!ev) return { ok: false, error: '集合が見つかりません' };
      if (ev.ownerId !== user.memberId) return { ok: false, error: '編集できるのは主催者だけです' };
      Object.assign(ev, fields, { updatedAt: nowIso_() });
      update_('Events', ev._row, ev);
      return { ok: true, id: ev.id, message: '保存しました' };
    }
    const id = uid_('E');
    append_('Events', Object.assign({
      id: id, ownerId: user.memberId, visibility: 'private', sharedWith: '[]',
      photoFileId: '', videoFileId: '', audioFileId: '', createdAt: nowIso_(), updatedAt: nowIso_()
    }, fields));
    return { ok: true, id: id, message: '作成しました（公開設定は「非公開」です。共有管理から公開相手を選べます）' };
  });
}

function actDeleteEvent_(req, user) {
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev) return { ok: false, error: '集合が見つかりません' };
    if (ev.ownerId !== user.memberId) return { ok: false, error: '削除できるのは主催者だけです' };
    [ev.photoFileId, ev.videoFileId, ev.audioFileId].forEach(trashFile_);
    deleteRows_('Joins', readAll_('Joins').filter(j => j.eventId === ev.id).map(j => j._row));
    deleteRows_('Comments', readAll_('Comments').filter(c => c.eventId === ev.id).map(c => c._row));
    const media = readAll_('Media').filter(m => m.eventId === ev.id);
    media.forEach(m => trashFile_(m.fileId));
    deleteRows_('Media', media.map(m => m._row));
    const fresh = findEvent_(req.id);
    deleteRows_('Events', [fresh._row]);
    return { ok: true, message: '削除しました' };
  });
}

function actSetVisibility_(req, user) {
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || ev.ownerId !== user.memberId) return { ok: false, error: '変更できるのは主催者だけです' };
    ev.visibility = normVis_(req.visibility);
    ev.updatedAt = nowIso_();
    update_('Events', ev._row, ev);
    return { ok: true, visibility: ev.visibility };
  });
}

function actSetShares_(req, user) {
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || ev.ownerId !== user.memberId) return { ok: false, error: '変更できるのは主催者だけです' };
    const allowed = {};
    contactsOf_(findUserBy_('memberId', user.memberId)).forEach(c => { allowed[c.memberId] = true; });
    const current = sharedList_(ev);
    const ids = (Array.isArray(req.memberIds) ? req.memberIds : [])
      .filter(id => allowed[id] || current.indexOf(id) >= 0) // 共有相手に登録済みの人のみ
      .filter((id, i, a) => a.indexOf(id) === i && id !== user.memberId);
    ev.sharedWith = JSON.stringify(ids);
    if (typeof req.visibility === 'string') ev.visibility = normVis_(req.visibility);
    ev.updatedAt = nowIso_();
    update_('Events', ev._row, ev);
    return { ok: true, count: ids.length, visibility: ev.visibility };
  });
}

function actMyShares_(req, user) {
  const map = userMap_();
  const joins = readAll_('Joins');
  const list = readAll_('Events').filter(ev => ev.ownerId === user.memberId)
    .map(ev => eventView_(ev, user, map, joins))
    .sort((a, b) => String(b.startDate).localeCompare(String(a.startDate)));
  return { ok: true, events: list };
}

/* ========================= 参加・コメント ========================= */

function actJoin_(req, user) {
  const status = ['going', 'maybe', 'cancel'].indexOf(req.status) >= 0 ? req.status : 'going';
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || !canView_(ev, user)) return { ok: false, error: 'この集合には参加できません' };
    if (status === 'going' && ev.capacity) {
      const cap = parseInt(ev.capacity, 10);
      const going = readAll_('Joins').filter(j => j.eventId === ev.id && j.status === 'going' && j.memberId !== user.memberId).length;
      if (cap > 0 && going >= cap) return { ok: false, error: '定員に達しています（「たぶん参加」は登録できます）' };
    }
    const j = readAll_('Joins').find(x => x.eventId === ev.id && x.memberId === user.memberId);
    const note = cleanText_(req.note, 200);
    if (j) { j.status = status; j.note = note; j.updatedAt = nowIso_(); update_('Joins', j._row, j); }
    else append_('Joins', { eventId: ev.id, memberId: user.memberId, status: status, note: note, updatedAt: nowIso_() });
    return { ok: true, status: status };
  });
}

function actComment_(req, user) {
  const text = cleanText_(req.text, 500);
  if (!text) return { ok: false, error: 'コメントを入力してください' };
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || !canView_(ev, user)) return { ok: false, error: 'この集合にはコメントできません' };
    append_('Comments', { id: uid_('C'), eventId: ev.id, memberId: user.memberId, text: text, createdAt: nowIso_() });
    return { ok: true };
  });
}

function actDeleteComment_(req, user) {
  return withLock_(() => {
    const c = readAll_('Comments').find(x => x.id === req.commentId);
    if (!c) return { ok: false, error: 'コメントが見つかりません' };
    const ev = findEvent_(c.eventId);
    if (c.memberId !== user.memberId && !(ev && ev.ownerId === user.memberId)) return { ok: false, error: '削除できません' };
    deleteRows_('Comments', [c._row]);
    return { ok: true };
  });
}

/* ========================= ファイル（Drive） ========================= */

const FILE_COL = { photo: 'photoFileId', video: 'videoFileId', audio: 'audioFileId' };

function actUploadFile_(req, user) {
  const kind = req.kind;
  if (!FILE_COL[kind] || kind === 'audio') return { ok: false, error: '不明なファイル種別です' };
  const mime = String(req.mimeType || '');
  if (kind === 'photo' && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) return { ok: false, error: '写真は JPEG / PNG / WebP / GIF に対応しています' };
  if (kind === 'video' && !/^video\/(mp4|webm|quicktime)$/.test(mime)) return { ok: false, error: '動画は MP4 / WebM / MOV に対応しています' };
  const bytes = Utilities.base64Decode(String(req.data || ''));
  if (bytes.length > MAX_UPLOAD_BYTES[kind]) return { ok: false, error: 'ファイルが大きすぎます（上限 ' + Math.round(MAX_UPLOAD_BYTES[kind] / 1048576) + 'MB）' };
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || ev.ownerId !== user.memberId) return { ok: false, error: 'アップロードできるのは主催者だけです' };
    const name = cleanText_(req.name, 80) || (kind + '_' + Date.now());
    const file = subFolder_(kind === 'photo' ? 'photos' : 'earth-studio-videos')
      .createFile(Utilities.newBlob(bytes, mime, ev.id + '_' + name));
    trashFile_(ev[FILE_COL[kind]]);
    ev[FILE_COL[kind]] = file.getId();
    ev.updatedAt = nowIso_();
    update_('Events', ev._row, ev);
    return { ok: true, fileId: file.getId(), message: 'ドライブに保存しました' };
  });
}

function actRemoveFile_(req, user) {
  if (!FILE_COL[req.kind]) return { ok: false, error: '不明なファイル種別です' };
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev || ev.ownerId !== user.memberId) return { ok: false, error: '削除できるのは主催者だけです' };
    trashFile_(ev[FILE_COL[req.kind]]);
    ev[FILE_COL[req.kind]] = '';
    update_('Events', ev._row, ev);
    return { ok: true };
  });
}

function actGetFile_(req, user) {
  const fileId = String(req.fileId || '');
  if (!fileId) return { ok: false, error: 'ファイルIDがありません' };
  let ev = readAll_('Events').find(e => e.photoFileId === fileId || e.videoFileId === fileId || e.audioFileId === fileId);
  if (!ev) {
    const m = readAll_('Media').find(x => x.fileId === fileId);
    if (m) ev = findEvent_(m.eventId);
  }
  if (!ev || !canView_(ev, user)) return { ok: false, error: 'このファイルを表示する権限がありません' };
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { ok: true, mimeType: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

/* ========================= 一般公開（ログイン不要の閲覧） ========================= */

const GUEST_ = { memberId: '' };

function actPublicListEvents_() {
  const map = userMap_();
  const joins = readAll_('Joins');
  const list = readAll_('Events').filter(ev => ev.visibility === 'public')
    .map(ev => eventView_(ev, GUEST_, map, joins))
    .sort((a, b) => String(a.startDate).localeCompare(String(b.startDate)));
  return { ok: true, events: list };
}

function actPublicGetEvent_(req) {
  const ev = findEvent_(req.id);
  if (!ev) return { ok: false, error: 'この集合は見つかりません（削除された可能性があります）' };
  if (ev.visibility !== 'public') return { ok: false, code: 'NEED_LOGIN', error: 'この集合は会員限定です。ログインしてご覧ください。' };
  return { ok: true, event: eventDetail_(ev, GUEST_) };
}

function actPublicGetFile_(req) {
  const fileId = String(req.fileId || '');
  if (!fileId) return { ok: false, error: 'ファイルIDがありません' };
  let ev = readAll_('Events').find(e => e.photoFileId === fileId || e.videoFileId === fileId || e.audioFileId === fileId);
  if (!ev) {
    const m = readAll_('Media').find(x => x.fileId === fileId);
    if (m) ev = findEvent_(m.eventId);
  }
  if (!ev || ev.visibility !== 'public') return { ok: false, error: 'このファイルは公開されていません' };
  const blob = DriveApp.getFileById(fileId).getBlob();
  return { ok: true, mimeType: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

/* ========================= アルバム（写真・動画・YouTube） ========================= */

function youtubeId_(u) {
  const s = String(u || '').trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
  const m = s.match(/^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/|v\/)?([A-Za-z0-9_-]{11})(?:[?&#\/].*)?$/i);
  return m ? m[1] : '';
}

// 誰でも追加できるのは「その集合を見られる人」（主催者と公開相手）だけ
function actAddMedia_(req, user) {
  const type = String(req.type || '');
  if (['photo', 'video', 'youtube'].indexOf(type) < 0) return { ok: false, error: '不明な種類です' };
  const ev0 = findEvent_(req.id);
  if (!ev0 || !canView_(ev0, user)) return { ok: false, error: 'この集合には登録できません' };
  if (readAll_('Media').filter(m => m.eventId === ev0.id).length >= MAX_MEDIA_PER_EVENT) {
    return { ok: false, error: '1つの集合に登録できるのは ' + MAX_MEDIA_PER_EVENT + ' 件までです' };
  }
  const caption = cleanText_(req.caption, 100);
  const item = { id: uid_('M'), eventId: ev0.id, memberId: user.memberId, type: type,
    fileId: '', youtubeId: '', mimeType: '', caption: caption, createdAt: nowIso_() };

  if (type === 'youtube') {
    const yid = youtubeId_(req.url);
    if (!yid) return { ok: false, error: 'YouTube の動画リンクを貼り付けてください（youtube.com / youtu.be）' };
    item.youtubeId = yid;
  } else {
    const mime = String(req.mimeType || '');
    if (type === 'photo' && !/^image\/(jpeg|png|webp|gif)$/.test(mime)) return { ok: false, error: '写真は JPEG / PNG / WebP / GIF に対応しています' };
    if (type === 'video' && !/^video\/(mp4|webm|quicktime)$/.test(mime)) return { ok: false, error: '動画は MP4 / WebM / MOV に対応しています' };
    const bytes = Utilities.base64Decode(String(req.data || ''));
    if (!bytes.length) return { ok: false, error: 'ファイルが空です' };
    if (bytes.length > MAX_UPLOAD_BYTES[type]) return { ok: false, error: 'ファイルが大きすぎます（上限 ' + Math.round(MAX_UPLOAD_BYTES[type] / 1048576) + 'MB）。長い動画は YouTube に上げてリンクを登録してください' };
    const name = cleanText_(req.name, 80) || (type + '_' + Date.now());
    const file = subFolder_('album').createFile(Utilities.newBlob(bytes, mime, ev0.id + '_' + item.id + '_' + name));
    item.fileId = file.getId();
    item.mimeType = mime;
  }
  return withLock_(() => {
    const ev = findEvent_(req.id);
    if (!ev) { trashFile_(item.fileId); return { ok: false, error: '集合が見つかりません' }; }
    append_('Media', item);
    return { ok: true, id: item.id, message: '登録しました' };
  });
}

function actRemoveMedia_(req, user) {
  return withLock_(() => {
    const m = readAll_('Media').find(x => x.id === req.mediaId);
    if (!m) return { ok: false, error: '見つかりません（すでに削除されています）' };
    const ev = findEvent_(m.eventId);
    if (m.memberId !== user.memberId && !(ev && ev.ownerId === user.memberId)) return { ok: false, error: '削除できるのは登録した人か主催者だけです' };
    trashFile_(m.fileId);
    deleteRows_('Media', [m._row]);
    return { ok: true };
  });
}

/* ========================= Gemini ========================= */

function apiKeys_() {
  const keys = [];
  ['GEMINI_API_KEY_1', 'GEMINI_API_KEY_2', 'GEMINI_API_KEY_3', 'GEMINI_API_KEY'].forEach(k => {
    const v = props_().getProperty(k);
    if (v && keys.indexOf(v) < 0) keys.push(v);
  });
  return keys;
}

const MODES = {
  auto: { label: '自動モード', desc: 'ユーザーのニーズに適応' },
  helium: { label: '日々の暮らしをサポート', code: 'ヘリウム' },
  neon: { label: '詳細な分析', code: 'Neon' },
  carbon: { label: 'コードと複雑な作業', code: 'Carbon', locked: true }
};
const THINKING = { low: 'low', standard: 'medium', high: 'high' };

function modelFor_(mode, task) {
  const helium = prop_('MODEL_HELIUM', 'gemini-3.8-flash');
  const neon = prop_('MODEL_NEON', 'gemini-4-argon');
  const carbon = prop_('MODEL_CARBON', 'gemini-4-argon');
  if (mode === 'helium') return helium;
  if (mode === 'neon') return neon;
  if (mode === 'carbon') {
    if (!truthy_(prop_('CARBON_ENABLED', 'false'))) throw new Error('「コードと複雑な作業（Carbon）」は鍵付きのため利用できません。別のモードを選んでください。');
    return carbon;
  }
  // 自動：分析・相談系は Neon、文章作成系は ヘリウム
  return (['plan', 'safety', 'free'].indexOf(task) >= 0) ? neon : helium;
}

function modelChain_(first) {
  const fb = prop_('MODEL_FALLBACKS', 'gemini-3.8-flash,gemini-3.7-flash,gemini-2.5-flash').split(',').map(s => s.trim()).filter(Boolean);
  return [first].concat(fb).filter((m, i, a) => a.indexOf(m) === i);
}

/**
 * APIキー（第1→第2→第3）× モデル（指定→フォールバック）で順に試す。
 */
function geminiCall_(models, payload, opts) {
  opts = opts || {};
  const keys = apiKeys_();
  if (!keys.length) throw new Error('Gemini APIキーが未設定です（スクリプトプロパティ GEMINI_API_KEY_1）');
  const errors = [];
  for (let mi = 0; mi < models.length; mi++) {
    const model = models[mi];
    let modelMissing = false;
    for (let ki = 0; ki < keys.length && !modelMissing; ki++) {
      let body = JSON.parse(JSON.stringify(payload));
      for (let attempt = 0; attempt < 2; attempt++) {
        const res = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + encodeURIComponent(model) + ':generateContent', {
          method: 'post', contentType: 'application/json', muteHttpExceptions: true,
          headers: { 'x-goog-api-key': keys[ki] }, payload: JSON.stringify(body)
        });
        const code = res.getResponseCode();
        const text = res.getContentText();
        if (code === 200) {
          const j = JSON.parse(text);
          return { json: j, model: model, keyIndex: ki + 1 };
        }
        errors.push(model + ' / キー' + (ki + 1) + ': HTTP ' + code);
        // 思考レベル非対応モデル → 思考設定を外して再試行
        if (code === 400 && body.generationConfig && body.generationConfig.thinkingConfig && attempt === 0) {
          delete body.generationConfig.thinkingConfig;
          continue;
        }
        if (code === 404) { modelMissing = true; break; }        // モデルが無い → 次のモデル
        if (code === 400 && !/API key/i.test(text)) { modelMissing = true; break; } // リクエスト非対応 → 次のモデル
        break; // 401/403/429/5xx 等 → 次のキー
      }
    }
  }
  throw new Error('Gemini を利用できませんでした（' + errors.slice(-4).join(' / ') + '）。しばらくしてからお試しください。');
}

function textOf_(j) {
  const c = j && j.candidates && j.candidates[0];
  if (!c || !c.content || !c.content.parts) return '';
  return c.content.parts.filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
}

const SYSTEM_PROMPT =
  'あなたは「' + APP_NAME + '」のアシスタントです。ソロキャンパーが同じキャンプ場に集まり、' +
  '各自ソロで設営しつつゆるく交流する「ソロキャン集合」を手伝います。日本語で、やさしく具体的に答えてください。' +
  'キャンプ場の営業状況・料金・予約可否・規則は変わるため、必ず公式情報で確認するよう一言添えてください。' +
  '危険な行為（禁止区域での直火、無理な天候下の行動など）は勧めないでください。';

function evText_(ev) {
  ev = ev || {};
  return [
    'タイトル: ' + (ev.title || ''), 'キャンプ場: ' + (ev.siteName || ''), '住所: ' + (ev.address || ''),
    '日程: ' + (ev.startDate || '') + (ev.startTime ? ' ' + ev.startTime : '') + ' 〜 ' + (ev.endDate || ev.startDate || '') + (ev.endTime ? ' ' + ev.endTime : ''),
    '集合時刻: ' + (ev.meetTime || ''), '定員: ' + (ev.capacity || '指定なし'), '費用: ' + (ev.fee || ''),
    'スタイル: ' + (ev.style || ''), '説明: ' + (ev.description || ''), 'ルール: ' + (ev.rules || '')
  ].join('\n');
}

function buildPrompt_(task, input) {
  input = input || {};
  const free = cleanText_(input.text, 4000);
  switch (task) {
    case 'plan':
      return '次の条件で「ソロキャン集合」のプランを提案してください。\n' +
        'エリア: ' + cleanText_(input.area, 100) + '\n時期: ' + cleanText_(input.season, 100) + '\nスタイル: ' + cleanText_(input.style, 100) +
        '\n要望: ' + free + '\n\n出力: ①候補になりそうなキャンプ場のタイプと選び方（実名を挙げる場合は要確認と明記）②1泊2日のタイムテーブル ③ソロ同士がほどよく交流するコツ ④注意点。見出しと箇条書きで簡潔に。';
    case 'announce':
      return '次の集合情報から、家族や友人のソロキャンパーに送る告知文を200〜300字で書いてください。前置きや説明は不要で本文だけを出力してください。\n\n' + evText_(input.event) + (free ? '\n\n補足: ' + free : '');
    case 'narration':
      return '次の集合情報を紹介する、耳で聞いて分かりやすいナレーション原稿を150〜250字で書いてください。' +
        '原稿の本文だけを出力し、「〜で読み上げてください」「ナレーション：」などの指示文・見出し・記号・絵文字は一切書かないでください。\n\n' + evText_(input.event);
    case 'packing':
      return 'ソロキャンプの持ち物チェックリストを作ってください。\n時期: ' + cleanText_(input.season, 100) + '\n泊数: ' + cleanText_(input.nights, 20) +
        '\nスタイル: ' + cleanText_(input.style, 100) + '\n補足: ' + free + '\n\nカテゴリ別に「- [ ] 品名（ひとこと）」形式で。集合ならではの持ち物（共有できる物、あいさつ用の小さなおすそ分け等）も含めて。';
    case 'safety':
      return '次のソロキャン集合について、安全面・マナー面の注意点を、参加者に配れる形で箇条書きにしてください（天候、火の扱い、夜間、騒音、ゴミ、野生動物、トラブル時の連絡、当事者間での解決の心構え）。\n\n' + evText_(input.event) + (free ? '\n\n補足: ' + free : '');
    default:
      if (!free) throw new Error('相談内容を入力してください');
      return free;
  }
}

function actAi_(req, user) {
  const task = String(req.task || 'free');
  const mode = MODES[req.mode] ? req.mode : 'auto';
  const thinking = THINKING[req.thinking] || 'low';
  const prompt = buildPrompt_(task, req.input);
  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: { temperature: 0.8, maxOutputTokens: 4096, thinkingConfig: { thinkingLevel: thinking } }
  };
  const r = geminiCall_(modelChain_(modelFor_(mode, task)), payload);
  let text = textOf_(r.json);
  if (!text) throw new Error('AIから回答を取得できませんでした。言い回しを変えてお試しください。');
  if (task === 'narration') text = stripReadInstruction_(text);
  return { ok: true, text: text, model: r.model, keyIndex: r.keyIndex, mode: mode, thinking: req.thinking || 'low' };
}

function actAiInfo_() {
  return {
    ok: true,
    modes: Object.keys(MODES).map(k => ({ id: k, label: MODES[k].label, code: MODES[k].code || '', locked: k === 'carbon' && !truthy_(prop_('CARBON_ENABLED', 'false')) })),
    keyCount: apiKeys_().length,
    models: { helium: prop_('MODEL_HELIUM', 'gemini-3.8-flash'), neon: prop_('MODEL_NEON', 'gemini-4-argon'), carbon: prop_('MODEL_CARBON', 'gemini-4-argon'), tts: prop_('TTS_MODEL', 'gemini-3.8-flash-tts') }
  };
}

/* ========================= 写真・チラシから集合を読み取り ========================= */

const STYLE_OPTIONS = ['各自ソロ設営・ゆる交流', '焚き火だけ一緒に', '夕食を持ち寄り', 'デイキャンプ（宿泊なし）', '車中泊ミックス'];
const PHOTO_READ_MAX = 4;                    // 一度に読み取れる枚数
const PHOTO_READ_MAX_BYTES = 6 * 1024 * 1024; // 合計サイズの上限（base64 デコード後）

function jsonFromText_(text) {
  let t = String(text || '').trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(t); } catch (e) { /* 次へ */ }
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a >= 0 && b > a) { try { return JSON.parse(t.slice(a, b + 1)); } catch (e) { /* 次へ */ } }
  return null;
}

function ymd_(v) {
  const m = String(v || '').trim().match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/);
  if (!m) return '';
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return '';
  return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
}

function actReadEventPhoto_(req, user) {
  const imgs = Array.isArray(req.images) ? req.images.slice(0, PHOTO_READ_MAX) : [];
  if (!imgs.length) return { ok: false, error: '写真を選んでください' };
  let total = 0;
  const parts = [];
  imgs.forEach(im => {
    const mime = String(im && im.mimeType || '');
    const data = String(im && im.data || '');
    if (!/^(image\/(jpeg|png|webp|heic|heif)|application\/pdf)$/.test(mime) || !data) throw new Error('対応していないファイルです（写真またはPDF）');
    total += Math.floor(data.length * 3 / 4);
    parts.push({ inlineData: { mimeType: mime, data: data } });
  });
  if (total > PHOTO_READ_MAX_BYTES) return { ok: false, error: '写真の合計サイズが大きすぎます（6MBまで）。枚数を減らしてください' };

  const todayJst = Utilities.formatDate(new Date(), 'Asia/Tokyo', 'yyyy-MM-dd');
  const hint = cleanText_(req.hint, 300);
  const prompt =
    'この写真（イベントのチラシ・ポスター・告知画面・案内板・SNSのスクリーンショットなど）から、キャンプやアウトドアの集合・イベントの情報を読み取ってください。\n' +
    '今日の日付は ' + todayJst + '（日本時間）です。年が書かれていない日付は、今日以降で最も近い日付として年を補ってください。\n' +
    '写真に書かれていないことは推測で埋めず、空文字 "" にしてください。複数枚ある場合は同じイベントの資料としてまとめて読み取ってください。\n' +
    (hint ? '利用者からの補足: ' + hint + '\n' : '') +
    '\n次のキーを持つ JSON オブジェクトだけを出力してください（前置き・説明・コードブロック記号は不要）。\n' +
    '{\n' +
    '  "title": "イベント名（60字以内）",\n' +
    '  "siteName": "キャンプ場・会場名（80字以内）",\n' +
    '  "address": "住所・場所（150字以内）",\n' +
    '  "startDate": "YYYY-MM-DD",\n' +
    '  "startTime": "HH:MM（24時間制）",\n' +
    '  "endDate": "YYYY-MM-DD",\n' +
    '  "endTime": "HH:MM（24時間制）",\n' +
    '  "meetTime": "集合・受付の目安（20字以内。例：受付13時〜）",\n' +
    '  "capacity": "定員の数字のみ（例：30）",\n' +
    '  "fee": "費用・参加費（40字以内）",\n' +
    '  "style": "次のうち最も近いもの。当てはまらなければ空文字：' + STYLE_OPTIONS.join(' / ') + '",\n' +
    '  "description": "内容・プログラム・持ち物・申込方法・連絡先・主催者などを、読みやすく整理した説明文（800字以内）",\n' +
    '  "rules": "注意事項・ルール・禁止事項（400字以内）",\n' +
    '  "unclear": "読み取れなかった・自信がない項目のメモ（短く）"\n' +
    '}';

  const mode = MODES[req.mode] ? req.mode : 'auto';
  const thinking = THINKING[req.thinking] || 'low';
  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT + '写真から文字を正確に読み取り、指定された JSON 形式だけで答えてください。' }] },
    contents: [{ role: 'user', parts: parts.concat([{ text: prompt }]) }],
    generationConfig: { temperature: 0.2, maxOutputTokens: 4096, responseMimeType: 'application/json', thinkingConfig: { thinkingLevel: thinking } }
  };
  const r = geminiCall_(modelChain_(modelFor_(mode, 'photo')), payload);
  const j = jsonFromText_(textOf_(r.json));
  if (!j || typeof j !== 'object') throw new Error('写真から内容を読み取れませんでした。文字がはっきり写った写真でお試しください。');

  const style = STYLE_OPTIONS.indexOf(String(j.style || '').trim()) >= 0 ? String(j.style).trim() : '';
  const cap = String(j.capacity || '').replace(/[^\d]/g, '').slice(0, 3);
  const ev = {
    title: cleanText_(j.title, 60), siteName: cleanText_(j.siteName, 80), address: cleanText_(j.address, 150),
    startDate: ymd_(j.startDate), startTime: hhmm_(j.startTime), endDate: ymd_(j.endDate), endTime: hhmm_(j.endTime),
    meetTime: cleanText_(j.meetTime, 20), capacity: cap && Number(cap) > 0 ? cap : '', fee: cleanText_(j.fee, 40),
    style: style, description: cleanText_(j.description, 3000), rules: cleanText_(j.rules, 1500)
  };
  if (ev.endDate && ev.startDate && ev.endDate < ev.startDate) ev.endDate = '';
  const filled = Object.keys(ev).filter(k => ev[k]).length;
  if (!filled) return { ok: false, error: 'イベントの情報が見つかりませんでした。チラシや告知の文字が写った写真を選んでください。' };
  return { ok: true, event: ev, unclear: cleanText_(j.unclear, 300), filled: filled, model: r.model, keyIndex: r.keyIndex };
}

/* ========================= Gemini TTS ========================= */

/** 冒頭の「〜で読み上げてください」等の指示文を取り除く */
function stripReadInstruction_(text) {
  let t = String(text || '').trim();
  const patterns = [
    /^[「『"]?(以下|次)(の|を)?[^\n。]*?(読み上げ|朗読|ナレーション|話して|読んで)[^\n。]*?(ください|下さい|して)[。：:\s]*/,
    /^[^\n。]{0,40}?(の声|の口調|の調子|風に|トーンで|声で|口調で)[^\n。]{0,20}?(読み上げ|読んで|話して|朗読)[^\n。]*?(ください|下さい)[。：:\s]*/,
    /^[^\n]{0,30}?(で|に)読み上げてください[。：:\s]*/,
    /^(ナレーション|原稿|読み上げ文|本文)\s*[：:]\s*/
  ];
  for (let i = 0; i < 3; i++) patterns.forEach(p => { t = t.replace(p, '').trim(); });
  return t.replace(/^[」』"]+/, '').replace(/[*#＃_`]/g, '').trim();
}

function pcmToWav_(pcmBytes, sampleRate) {
  const numCh = 1, bits = 16;
  const byteRate = sampleRate * numCh * bits / 8;
  const dataLen = pcmBytes.length;
  const h = [];
  const str = s => { for (let i = 0; i < s.length; i++) h.push(s.charCodeAt(i)); };
  const u32 = v => { h.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >> 24) & 255); };
  const u16 = v => { h.push(v & 255, (v >> 8) & 255); };
  str('RIFF'); u32(36 + dataLen); str('WAVE'); str('fmt '); u32(16); u16(1); u16(numCh);
  u32(sampleRate); u32(byteRate); u16(numCh * bits / 8); u16(bits); str('data'); u32(dataLen);
  const header = h.map(b => (b > 127 ? b - 256 : b));
  return Utilities.newBlob(header.concat(pcmBytes), 'audio/wav', 'narration.wav');
}

function actTts_(req, user) {
  let text = stripReadInstruction_(cleanText_(req.text, 1500));
  if (!text) return { ok: false, error: '読み上げる文章がありません' };
  const voice = /^[A-Za-z]{2,20}$/.test(String(req.voice || '')) ? req.voice : 'Kore';
  // 指示文は一切入れず、本文のみを渡す（声は speechConfig で指定）
  const payload = {
    contents: [{ role: 'user', parts: [{ text: text }] }],
    generationConfig: { responseModalities: ['AUDIO'], speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: voice } } } }
  };
  const models = [prop_('TTS_MODEL', 'gemini-3.8-flash-tts')]
    .concat(prop_('TTS_FALLBACKS', 'gemini-3.8-flash-lite-tts,gemini-3.1-flash-tts-preview,gemini-2.5-flash-preview-tts').split(','))
    .map(s => s.trim()).filter((m, i, a) => m && a.indexOf(m) === i);
  const r = geminiCall_(models, payload);
  const parts = (((r.json.candidates || [])[0] || {}).content || {}).parts || [];
  const audio = parts.find(p => p.inlineData && p.inlineData.data);
  if (!audio) throw new Error('音声を生成できませんでした');
  const mime = audio.inlineData.mimeType || '';
  const rate = parseInt((mime.match(/rate=(\d+)/) || [])[1] || '24000', 10);
  const pcm = Utilities.base64Decode(audio.inlineData.data);
  const wav = /wav/.test(mime) ? Utilities.newBlob(pcm, 'audio/wav', 'narration.wav') : pcmToWav_(pcm, rate);

  let savedFileId = '';
  if (req.eventId && req.save) {
    withLock_(() => {
      const ev = findEvent_(req.eventId);
      if (ev && ev.ownerId === user.memberId) {
        wav.setName(ev.id + '_narration.wav');
        const f = subFolder_('narrations').createFile(wav);
        trashFile_(ev.audioFileId);
        ev.audioFileId = f.getId(); ev.updatedAt = nowIso_();
        update_('Events', ev._row, ev);
        savedFileId = f.getId();
      }
    });
  }
  return { ok: true, mimeType: 'audio/wav', data: Utilities.base64Encode(wav.getBytes()), model: r.model, keyIndex: r.keyIndex, savedFileId: savedFileId };
}

/* ========================= 初期設定用（手動実行） ========================= */

/**
 * メール送信テスト（エディタで ▶ 実行）
 * 初回はメール送信の権限承認画面が出ます → 許可してください。
 * 自分の Gmail にテストメールが届けば OK。残り送信可能数もログに出ます。
 */
function testMail() {
  const me = Session.getEffectiveUser().getEmail();
  Logger.log('本日の残り送信可能数: ' + MailApp.getRemainingDailyQuota());
  sendMail_(me, '送信テスト', 'このメールが届けば、' + APP_NAME + ' のメール送信は正常です。\n' + siteUrl_());
  Logger.log('送信しました → ' + me);
}

/** エディタから一度実行すると、シート・フォルダ作成と権限承認が済みます */
function setup() {
  Object.keys(HEADERS).forEach(sh_);
  folder_();
  pepper_();
  Logger.log('スプレッドシート: ' + ss_().getUrl());
  Logger.log('ドライブフォルダ: ' + folder_().getUrl());
  Logger.log('APIキー数: ' + apiKeys_().length);
}


/* ========================= Googleマップ共有リンクの展開 ========================= */

// 許可するホスト（Google のマップ関連のみ。任意の URL へはアクセスしない）
function isGoogleMapsHost_(host) {
  host = String(host || '').toLowerCase();
  return /^(maps\.app\.goo\.gl|goo\.gl|g\.co|maps\.google\.[a-z.]+|(www\.)?google\.[a-z.]+|consent\.google\.[a-z.]+)$/.test(host);
}

function hostOf_(u) {
  const m = String(u || '').match(/^https?:\/\/([^\/?#:]+)/i);
  return m ? m[1] : '';
}

function coordsFromMapText_(t) {
  if (!t) return null;
  let s = String(t);
  try { s = decodeURIComponent(s); } catch (e) { /* そのまま */ }
  const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
  const pats = [
    new RegExp('!3d' + num + '!4d' + num),
    new RegExp('[?&](?:q|query|ll|sll|daddr|destination|center)=(?:loc:)?' + num + '\\s*,\\s*' + num),
    new RegExp('/search/' + num + ',\\+?\\s*' + num),
    new RegExp('/place/' + num + ',\\+?\\s*' + num),
    new RegExp('@' + num + ',' + num)
  ];
  for (let i = 0; i < pats.length; i++) {
    const m = s.match(pats[i]);
    if (m) {
      const la = Number(m[1]), ln = Number(m[2]);
      if (isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0)) return [la, ln];
    }
  }
  return null;
}

function placeNameFromMapUrl_(u) {
  const m = String(u || '').match(/\/maps\/place\/([^\/@?]+)/);
  if (!m) return '';
  let n = m[1].replace(/\+/g, ' ');
  try { n = decodeURIComponent(n); } catch (e) { /* そのまま */ }
  return /^-?\d/.test(n) ? '' : n.trim();
}

function actResolveMapLink_(req) {
  let url = cleanText_(req.url, 2000);
  if (!/^https?:\/\//i.test(url)) return { ok: false, error: 'URL の形式が正しくありません' };
  if (!isGoogleMapsHost_(hostOf_(url))) return { ok: false, error: 'Googleマップの共有リンクを貼り付けてください' };

  const opt = { followRedirects: false, muteHttpExceptions: true, headers: { 'Accept-Language': 'ja' } };
  let ll = coordsFromMapText_(url);
  let html = '';
  // リダイレクトを 1 段ずつたどる（各段で Google のホストか確認）
  for (let i = 0; i < 6 && !ll; i++) {
    const res = UrlFetchApp.fetch(url, opt);
    const code = res.getResponseCode();
    const h = res.getAllHeaders();
    const loc = h['Location'] || h['location'];
    if (code >= 300 && code < 400 && loc) {
      let next = Array.isArray(loc) ? loc[0] : String(loc);
      if (next.charAt(0) === '/') next = url.match(/^https?:\/\/[^\/]+/i)[0] + next;
      // 同意画面を経由する場合は continue 先を使う
      const cm = next.match(/[?&]continue=([^&]+)/);
      if (/consent\./i.test(hostOf_(next)) && cm) { try { next = decodeURIComponent(cm[1]); } catch (e) { /* そのまま */ } }
      if (!isGoogleMapsHost_(hostOf_(next))) return { ok: false, error: 'Googleマップ以外のリンクには対応していません' };
      url = next;
      ll = coordsFromMapText_(url);
      continue;
    }
    if (code === 200) html = res.getContentText().slice(0, 600000);
    break;
  }

  if (!ll && html) {
    // ページ本文から座標を探す
    ll = coordsFromMapText_(html);
    if (!ll) {
      const m = html.match(/center=(-?\d{1,3}\.\d+)%2C(-?\d{1,3}\.\d+)/) ||
                html.match(/\[\[\[[\d.]+,(-?\d{1,3}\.\d+),(-?\d{1,3}\.\d+)\]/);
      if (m) {
        // 2 つめのパターンは [経度, 緯度] の順
        ll = /^center=/.test(m[0]) ? [Number(m[1]), Number(m[2])] : [Number(m[2]), Number(m[1])];
      }
    }
  }

  let name = placeNameFromMapUrl_(url);
  if (!name && html) {
    const t = html.match(/<meta[^>]+property="og:title"[^>]+content="([^"]+)"/i);
    if (t) name = t[1].split(' · ')[0].replace(/\s*-\s*Google\s*マップ.*$/i, '').trim();
  }
  return {
    ok: true,
    url: url,
    name: cleanText_(name, 80),
    lat: ll ? ll[0] : null,
    lng: ll ? ll[1] : null
  };
}
