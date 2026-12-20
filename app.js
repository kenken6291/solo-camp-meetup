/* ソロキャン集合 フロントエンド */
(() => {
  'use strict';

  const C = window.APP_CONFIG || {};
  const LS = {
    session: 'scm_session', gas: 'scm_gas_override', ai: 'scm_ai_settings', pending: 'scm_pending_event'
  };
  const state = {
    token: '', user: null, events: [], myEvents: [], contacts: [], myCode: '',
    aiTask: 'plan', ai: { mode: 'auto', thinking: 'low', voice: 'Kore' },
    currentEvent: null, shareTarget: null, aiInfo: null
  };
  const fileCache = new Map();

  /* ================= ユーティリティ ================= */
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => Array.from(r.querySelectorAll(s));
  const esc = s => String(s === null || s === undefined ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  const today = () => { const d = new Date(); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 10); };

  function gasUrl() { return localStorage.getItem(LS.gas) || C.GAS_URL || ''; }

  function toast(msg, isError) {
    const t = $('#toast');
    t.textContent = msg;
    t.classList.toggle('error', !!isError);
    t.hidden = false;
    clearTimeout(toast._t);
    toast._t = setTimeout(() => { t.hidden = true; }, isError ? 5000 : 3000);
  }

  let loadingCount = 0;
  function loading(on, text) {
    loadingCount = Math.max(0, loadingCount + (on ? 1 : -1));
    $('#loading').hidden = loadingCount === 0;
    if (on && text) $('#loadingText').textContent = text;
  }

  async function api(action, data = {}, opt = {}) {
    const url = gasUrl();
    if (!url || /XXXX/.test(url)) throw new Error('GAS の URL が未設定です（config.js の GAS_URL）');
    if (opt.loading !== false) loading(true, opt.text || '通信中…');
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'Content-Type': 'text/plain;charset=utf-8' },
        body: JSON.stringify(Object.assign({ action, token: state.token }, data))
      });
      const j = await res.json();
      if (!j.ok) {
        if (j.code === 'AUTH') { clearSession(); showAuth(); }
        if (j.code === 'MUST_CHANGE') showForceChange();
        const err = new Error(j.error || 'エラーが発生しました');
        err.code = j.code;
        throw err;
      }
      return j;
    } catch (e) {
      if (e instanceof TypeError) throw new Error('サーバーに接続できませんでした。通信環境や GAS の URL をご確認ください。');
      if (e instanceof SyntaxError) throw new Error('サーバーの応答が正しくありません。GAS のデプロイ（アクセス：全員）と URL をご確認ください。');
      throw e;
    } finally {
      if (opt.loading !== false) loading(false);
    }
  }

  async function run(fn) {
    try { return await fn(); } catch (e) { toast(e.message || String(e), true); return null; }
  }

  function fmtDate(s) {
    if (!s) return '';
    const d = new Date(s + 'T00:00:00');
    if (isNaN(d)) return s;
    return `${d.getMonth() + 1}/${d.getDate()}(${'日月火水木金土'[d.getDay()]})`;
  }
  // 日程（開始・終了の日時）例：2026年 12/24(木) 15:00 〜 12/25(金) 10:00
  function fmtRange(ev) {
    const a = fmtDate(ev.startDate), b = fmtDate(ev.endDate || ev.startDate);
    const st = ev.startTime || '', et = ev.endTime || '';
    let s = (ev.startDate ? ev.startDate.slice(0, 4) + '年 ' : '') + a + (st ? ' ' + st : '');
    if (b && b !== a) s += ' 〜 ' + b + (et ? ' ' + et : '');
    else if (et) s += ' 〜 ' + et;
    return s;
  }
  function fmtDateTime(iso) {
    const d = new Date(iso);
    if (isNaN(d)) return '';
    return `${d.getMonth() + 1}/${d.getDate()} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  }

  function fileToBase64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result).split(',')[1]);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
  }

  function resizeImage(file, max = 1600) {
    return new Promise((resolve, reject) => {
      const img = new Image();
      const url = URL.createObjectURL(file);
      img.onload = () => {
        const s = Math.min(1, max / Math.max(img.width, img.height));
        const c = document.createElement('canvas');
        c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
        c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
        URL.revokeObjectURL(url);
        resolve(c.toDataURL('image/jpeg', 0.85).split(',')[1]);
      };
      img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('画像を読み込めませんでした')); };
      img.src = url;
    });
  }

  function b64ToBlobUrl(b64, mime) {
    const bin = atob(b64);
    const arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return URL.createObjectURL(new Blob([arr], { type: mime }));
  }

  async function fileUrl(fileId) {
    if (!fileId) return '';
    if (fileCache.has(fileId)) return fileCache.get(fileId);
    const r = await api(state.guest ? 'publicGetFile' : 'getFile', { fileId }, { loading: false });
    const u = b64ToBlobUrl(r.data, r.mimeType);
    fileCache.set(fileId, u);
    return u;
  }

  function download(name, text, mime) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type: mime }));
    a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  }

  async function copyText(text) {
    try { await navigator.clipboard.writeText(text); toast('コピーしました'); }
    catch (e) {
      const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove(); toast('コピーしました');
    }
  }

  /* ================= LINE 共有 ================= */
  function eventLink(id) { return (C.SITE_URL || location.href.split('?')[0]) + '?e=' + encodeURIComponent(id); }

  function shareToLine(text) {
    window.open('https://line.me/R/msg/text/?' + encodeURIComponent(text), '_blank', 'noopener');
  }

  function eventShareText(ev) {
    return `【ソロキャン集合】${ev.title}\n📅 ${fmtRange(ev)}${ev.meetTime ? '（' + ev.meetTime + '）' : ''}\n` +
      (ev.siteName ? `📍 ${ev.siteName}\n` : '') + `${eventLink(ev.id)}\n${ev.visibility === 'public' || ev.isPublic ? '※ログインなしで誰でも見られます（参加・書き込みは会員登録）' : '※見るにはログインが必要です（' + (ev.visibility === 'all' || ev.isPublicAll ? '会員登録すれば誰でも見られます' : '共有された方のみ表示') + '）'}`;
  }

  async function lineShareEvent(ev) {
    if (ev.mine && (ev.visibility === 'all' || ev.visibility === 'public')) { /* 全員に公開中：確認不要 */ }
    else if (ev.mine && ev.visibility !== 'shared') {
      if (confirm('この集合は「非公開」のため、リンクを送っても相手は見られません。\n公開相手を選びますか？')) { openShareModal(ev); return; }
    } else if (ev.mine && (!ev.sharedWith || !ev.sharedWith.length)) {
      if (confirm('公開相手がまだ選ばれていません。\n相手を選びますか？')) { openShareModal(ev); return; }
    }
    shareToLine(eventShareText(ev));
  }

  /* ================= 音声入力（間が空いても聞き取り続ける） ================= */
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  let mic = null;

  function stopMic() {
    if (!mic) return;
    const m = mic; mic = null;
    m.btn.classList.remove('recording');
    m.btn.textContent = '🎤';
    clearTimeout(m.limit);
    try { m.rec.stop(); } catch (e) {}
  }

  function toggleMic(btn) {
    const target = document.getElementById(btn.dataset.mic) || $(`[name="${btn.dataset.mic}"]`, btn.closest('form'));
    if (mic) { const same = mic.btn === btn; stopMic(); if (same) return; }
    if (!SR) { toast('このブラウザは音声入力に対応していません（Chrome / Safari をお使いください）', true); return; }
    const rec = new SR();
    rec.lang = 'ja-JP';
    rec.continuous = true;
    rec.interimResults = true;
    const m = { rec, btn, target, base: target.value, finals: '' };
    mic = m;
    const joiner = () => (m.base && !/[\s。、\n]$/.test(m.base) ? '。' : '');
    rec.onresult = e => {
      let interim = '';
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const t = e.results[i][0].transcript;
        if (e.results[i].isFinal) m.finals += t; else interim += t;
      }
      target.value = m.base + joiner() + m.finals + interim;
    };
    rec.onerror = e => {
      if (e.error === 'no-speech' || e.error === 'aborted' || e.error === 'network') return; // 無音などは継続
      toast('音声入力エラー：' + (e.error === 'not-allowed' ? 'マイクの使用が許可されていません' : e.error), true);
      stopMic();
    };
    rec.onend = () => {
      // 間が空いてブラウザが自動停止しても、ユーザーが止めるまで再開する
      if (mic === m) {
        m.base = target.value; m.finals = '';
        setTimeout(() => { if (mic === m) { try { rec.start(); } catch (err) {} } }, 250);
      }
    };
    try { rec.start(); } catch (e) { toast('音声入力を開始できませんでした', true); mic = null; return; }
    btn.classList.add('recording');
    btn.textContent = '⏹';
    m.limit = setTimeout(() => { if (mic === m) { stopMic(); toast('音声入力を10分で自動停止しました'); } }, 10 * 60 * 1000);
    toast('聞き取り中…話し終えたら ⏹ を押してください');
  }

  /* ================= 画面切替 ================= */
  function showScreen(id) {
    ['authScreen', 'forceChangeScreen', 'appScreen'].forEach(s => { $('#' + s).hidden = s !== id; });
    window.scrollTo(0, 0);
  }
  function showAuth() { showScreen('authScreen'); setBg(true); }
  function showForceChange() { showScreen('forceChangeScreen'); setBg(true); $('#forceChangeForm').reset(); }

  function setBg(on) {
    const v = $('#bgVideo');
    if (C.BG_VIDEO_URL && on) {
      if (!v.src) v.src = C.BG_VIDEO_URL;
      v.hidden = false; v.play().catch(() => {});
    } else { v.hidden = true; try { v.pause(); } catch (e) {} }
  }

  function saveSession() { localStorage.setItem(LS.session, JSON.stringify({ token: state.token, user: state.user })); }
  function clearSession() { state.token = ''; state.user = null; localStorage.removeItem(LS.session); }

  function openModal(id) { $('#' + id).hidden = false; }
  function closeModal(el) { const m = el.closest('.modal'); if (m) m.hidden = true; if (m && m.id === 'eventModal') { stopMic(); } }

  /* ================= 認証 ================= */
  function setupAuth() {
    $$('[data-auth-tab]').forEach(b => b.addEventListener('click', () => {
      $$('[data-auth-tab]').forEach(x => x.classList.toggle('active', x === b));
      $$('[data-auth-panel]').forEach(p => { p.hidden = p.dataset.authPanel !== b.dataset.authTab; });
    }));

    const regForm = $('#registerForm');
    const updateRegBtn = () => {
      $('#registerBtn').disabled = !['caution', 'disclaimer', 'selfResp', 'parties'].every(n => regForm.elements[n].checked);
    };
    regForm.addEventListener('change', updateRegBtn);

    $('#loginForm').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      run(async () => {
        const r = await api('login', { email: f.email.value.trim(), password: f.password.value }, { text: 'ログイン中…' });
        state.token = r.token; state.user = r.user; saveSession();
        f.password.value = '';
        if (r.user.mustChange) { showForceChange(); toast('仮パスワードでログインしました。新しいパスワードを設定してください。'); }
        else enterApp();
      });
    });

    regForm.addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      run(async () => {
        const r = await api('register', {
          nickname: f.nickname.value.trim(), email: f.email.value.trim(),
          agree: { caution: f.caution.checked, disclaimer: f.disclaimer.checked, selfResp: f.selfResp.checked, parties: f.parties.checked }
        }, { text: '登録中…' });
        alert(r.message);
        const em = f.email.value.trim();
        f.reset(); updateRegBtn();
        $('[data-auth-tab="login"]').click();
        $('#loginForm').email.value = em;
      });
    });

    $('#forgotForm').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      run(async () => {
        const r = await api('forgot', { email: f.email.value.trim() }, { text: '送信中…' });
        alert(r.message);
        const em = f.email.value.trim();
        f.reset();
        $('[data-auth-tab="login"]').click();
        $('#loginForm').email.value = em;
      });
    });

    $('#forceChangeForm').addEventListener('submit', e => {
      e.preventDefault();
      changePassword(e.target, () => enterApp());
    });

    $('#pwForm').addEventListener('submit', e => {
      e.preventDefault();
      changePassword(e.target, () => closeModal(e.target));
    });

    // GAS URL 上書き
    $('#gasOverride').value = localStorage.getItem(LS.gas) || '';
    $('#saveGasOverride').addEventListener('click', () => {
      const v = $('#gasOverride').value.trim();
      if (v && !/^https:\/\/script\.google\.com\//.test(v)) { toast('GAS の URL（https://script.google.com/…）を入力してください', true); return; }
      if (v) localStorage.setItem(LS.gas, v); else localStorage.removeItem(LS.gas);
      toast('接続先を保存しました'); pingServer();
    });
    $('#clearGasOverride').addEventListener('click', () => {
      localStorage.removeItem(LS.gas); $('#gasOverride').value = ''; toast('config.js の設定に戻しました'); pingServer();
    });
  }

  function changePassword(f, done) {
    const np = f.newPassword.value, np2 = f.newPassword2.value;
    if (np !== np2) { toast('新しいパスワード（確認）が一致しません', true); return; }
    if (!(np.length >= 8 && /[A-Za-z]/.test(np) && /\d/.test(np))) { toast('8文字以上で、英字と数字を両方含めてください', true); return; }
    run(async () => {
      const r = await api('changePassword', { oldPassword: f.oldPassword.value, newPassword: np }, { text: '変更中…' });
      state.user = r.user; saveSession(); f.reset();
      toast(r.message || 'パスワードを変更しました');
      done && done();
    });
  }

  function setVersionLabels(text) {
    ['#versionLabel', '#versionLabel2'].forEach(id => { const el = $(id); if (el) el.textContent = text; });
    $$('[data-version-label]').forEach(el => { el.textContent = text; });
  }

  async function pingServer() {
    const label = `${C.APP_NAME || 'ソロキャン集合'} v${C.VERSION || '-'}`;
    setVersionLabels(label);
    try {
      const r = await api('ping', {}, { loading: false });
      setVersionLabels(`${label}（サーバー v${r.version}）`);
    } catch (e) {
      setVersionLabels(label + '（サーバー未接続）');
    }
  }

  function logout() {
    stopMic();
    api('logout', {}, { loading: false }).catch(() => {});
    clearSession();
    fileCache.forEach(u => URL.revokeObjectURL(u)); fileCache.clear();
    $('#menu').hidden = true;
    showAuth();
    toast('ログアウトしました');
  }

  /* ================= アプリ本体 ================= */
  let appReady = false;
  // ゲスト（ログインなし）：一般公開の集合を閲覧のみ
  function enterGuest() {
    state.guest = true; state.token = ''; state.user = null;
    document.body.classList.add('guest');
    showScreen('appScreen');
    setBg(false);
    $('#whoLabel').textContent = 'ゲスト（閲覧のみ）';
    $('#listNote').textContent = 'ログインせずに見られる「一般公開」の集合です。参加・コメント・写真の登録は会員登録（無料）のうえログインしてください。';
    if (!appReady) { setupApp(); appReady = true; }
    $('#listFilter').value = 'all';
    switchTab('list');
    loadEvents().then(() => {
      const pending = sessionStorage.getItem(LS.pending);
      if (pending) { sessionStorage.removeItem(LS.pending); openEvent(pending); }
    });
  }

  // ゲストからログイン画面へ（見ていた集合はログイン後に開く）
  function guestToLogin() {
    if (state.currentEvent && !$('#eventModal').hidden) sessionStorage.setItem(LS.pending, state.currentEvent.id);
    closeAllModals();
    $('#menu').hidden = true;
    state.guest = false;
    document.body.classList.remove('guest');
    fileCache.forEach(u => URL.revokeObjectURL(u)); fileCache.clear();
    showAuth();
  }

  function enterApp() {
    state.guest = false;
    document.body.classList.remove('guest');
    $('#listNote').textContent = '表示されるのは「自分が作った集合」「あなたに共有された集合」「全員・一般公開の集合」です。';
    showScreen('appScreen');
    setBg(false);
    $('#whoLabel').textContent = state.user ? state.user.nickname + ' さん' : '';
    if (!appReady) { setupApp(); appReady = true; }
    switchTab('list');
    loadEvents().then(() => {
      const pending = sessionStorage.getItem(LS.pending);
      if (pending) { sessionStorage.removeItem(LS.pending); openEvent(pending); }
    });
    loadContacts(false);
    api('aiInfo', {}, { loading: false }).then(r => { state.aiInfo = r; applyAiInfo(); }).catch(() => {});
  }

  function switchTab(name) {
    $$('.mtab').forEach(b => b.classList.toggle('active', b.dataset.tab === name));
    $$('[data-panel]').forEach(p => { p.hidden = p.dataset.panel !== name; });
    if (name === 'map') initBigMap();
    if (name === 'edit') initEditMap();
    if (name === 'shares') loadShares();
    if (name === 'contacts') loadContacts(true);
    if (name === 'ai') fillAiEventSelect();
  }

  function setupApp() {
    $$('.mtab').forEach(b => b.addEventListener('click', () => switchTab(b.dataset.tab)));
    $('#menuBtn').addEventListener('click', e => { e.stopPropagation(); $('#menu').hidden = !$('#menu').hidden; });
    document.addEventListener('click', e => { if (!e.target.closest('#menu')) $('#menu').hidden = true; });

    $('#listFilter').addEventListener('change', renderEventList);
    $('#reloadList').addEventListener('click', () => loadEvents());
    $('#reloadShares').addEventListener('click', () => loadShares());

    // 集合フォーム
    $('#eventForm').addEventListener('submit', e => { e.preventDefault(); saveEvent(e.target); });
    $('#cancelEdit').addEventListener('click', () => resetEventForm());
    $('#closeEdit').addEventListener('click', closeEventForm);
    $('#geocodeBtn').addEventListener('click', () => geocode());
    $('#eventForm').style.addEventListener('change', e => { e.target.dataset.touched = '1'; });
    $('#clearPin').addEventListener('click', () => setEditPin(null));
    $('#mapLinkBtn').addEventListener('click', () => registerFromMapLink($('#mapLinkInput').value));
    $('#mapLinkInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); registerFromMapLink(e.target.value); } });
    $('#mapLinkInput').addEventListener('paste', () => setTimeout(() => registerFromMapLink($('#mapLinkInput').value), 50));
    $('#mapLinkPaste').addEventListener('click', async () => {
      try {
        const t = await navigator.clipboard.readText();
        if (!t) { toast('クリップボードが空です', true); return; }
        $('#mapLinkInput').value = t; registerFromMapLink(t);
      } catch (e) { toast('貼り付けできませんでした。入力欄に長押し（右クリック）で貼り付けてください', true); }
    });
    $('#aiAnnounceBtn').addEventListener('click', aiAnnounceFromForm);
    $('#formMediaInput').addEventListener('change', e => { addPendingFiles(e.target.files); e.target.value = ''; });
    $('#formYtAdd').addEventListener('click', addPendingYoutube);
    $('#photoReadInput').addEventListener('change', e => { const files = Array.from(e.target.files || []); e.target.value = ''; readEventFromPhotos(files); });
    $('#formYtInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addPendingYoutube(); } });

    // 共有相手
    $('#addContactForm').addEventListener('submit', e => {
      e.preventDefault();
      const f = e.target;
      run(async () => {
        const r = await api('addContact', { code: f.code.value.trim().toUpperCase(), label: f.label.value });
        toast(r.message); f.code.value = '';
        loadContacts(true);
      });
    });
    $('#copyMyCode').addEventListener('click', () => copyText(state.myCode));
    $('#lineMyCode').addEventListener('click', () => shareToLine(
      `ソロキャン集合の会員コードです：${state.myCode}\n「共有相手」に登録してくれたら、キャンプの集合を共有できます。\n${C.SITE_URL || location.href.split('?')[0]}`));

    // 共有モーダル
    $('#shareSave').addEventListener('click', saveShareModal);

    // AI
    $$('[data-ai-task]').forEach(b => b.addEventListener('click', () => {
      state.aiTask = b.dataset.aiTask;
      $$('[data-ai-task]').forEach(x => x.classList.toggle('active', x === b));
      updateAiFields();
    }));
    updateAiFields();
    $('#aiForm').addEventListener('submit', e => { e.preventDefault(); runAiPanel(e.target); });
    $('#aiCopy').addEventListener('click', () => copyText($('#aiResultText').textContent));
    $('#aiSpeak').addEventListener('click', () => speak($('#aiResultText').textContent, $('#aiAudio')));
    $('#aiLine').addEventListener('click', () => shareToLine($('#aiResultText').textContent.slice(0, 900)));
  }

  /* ================= 集合一覧 ================= */
  async function loadEvents() {
    const r = await run(() => api(state.guest ? 'publicListEvents' : 'listEvents', {}, { text: '読み込み中…' }));
    if (!r) return;
    state.events = r.events;
    renderEventList();
    renderBigMapMarkers();
  }

  function filteredEvents() {
    const f = $('#listFilter').value, t = today();
    return state.events.filter(ev => {
      const end = ev.endDate || ev.startDate;
      if (f === 'upcoming') return !end || end >= t;
      if (f === 'mine') return ev.mine;
      if (f === 'shared') return !ev.mine;
      if (f === 'joined') return ev.myStatus === 'going' || ev.myStatus === 'maybe';
      return true;
    });
  }

  function eventCardHtml(ev) {
    const vis = ev.mine
      ? (ev.visibility === 'public' ? '<span class="badge public">一般公開</span>'
        : ev.visibility === 'all' ? '<span class="badge all">全員に公開</span>'
        : ev.visibility === 'shared' ? `<span class="badge shared">公開 ${ev.sharedWith.length}人</span>` : '<span class="badge private">非公開</span>')
      : `<span class="badge">by ${esc(ev.ownerName)}</span>${ev.isPublic ? '<span class="badge public">一般公開</span>' : ev.isPublicAll ? '<span class="badge all">全員に公開</span>' : ''}`;
    const st = ev.myStatus === 'going' ? '<span class="badge going">参加</span>' : ev.myStatus === 'maybe' ? '<span class="badge going">たぶん</span>' : '';
    return `<article class="ev-card" data-id="${esc(ev.id)}">
      <div>${vis}${st}</div>
      <h3>${esc(ev.title)}</h3>
      <div class="meta">📅 ${esc(fmtRange(ev))}${ev.meetTime ? '（' + esc(ev.meetTime) + '）' : ''}</div>
      ${ev.siteName ? `<div class="meta">📍 ${esc(ev.siteName)}</div>` : ''}
      <div class="meta">🙋 参加 ${ev.goingCount}${ev.capacity ? '/' + esc(ev.capacity) : ''}${ev.maybeCount ? '・たぶん ' + ev.maybeCount : ''}　${esc(ev.style || '')}</div>
    </article>`;
  }

  function renderEventList() {
    const list = filteredEvents();
    const box = $('#eventList');
    if (!list.length) {
      box.innerHTML = `<div class="empty">まだ表示できる集合がありません。<br>「➕ 作成」から集合を作るか、家族・友人に共有してもらいましょう。</div>`;
      return;
    }
    box.innerHTML = list.map(eventCardHtml).join('');
    $$('.ev-card', box).forEach(c => c.addEventListener('click', () => openEvent(c.dataset.id)));
  }

  /* ================= 地図 ================= */
  let bigMap = null, bigLayer = null, editMap = null, editMarker = null;
  const tileUrl = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
  const tileOpt = { maxZoom: 18, attribution: '&copy; OpenStreetMap contributors' };

  function initBigMap() {
    if (!window.L) { toast('地図を読み込めませんでした', true); return; }
    if (!bigMap) {
      bigMap = L.map('bigMap').setView(C.MAP_CENTER || [35.68, 139.76], C.MAP_ZOOM || 6);
      L.tileLayer(tileUrl, tileOpt).addTo(bigMap);
      bigLayer = L.layerGroup().addTo(bigMap);
      renderBigMapMarkers();
    }
    setTimeout(() => bigMap.invalidateSize(), 80);
  }

  function renderBigMapMarkers() {
    if (!bigMap) return;
    bigLayer.clearLayers();
    const pts = [];
    state.events.filter(ev => ev.lat !== null && ev.lng !== null && !isNaN(ev.lat)).forEach(ev => {
      const m = L.marker([ev.lat, ev.lng]).addTo(bigLayer);
      m.bindPopup(`<b>${esc(ev.title)}</b><br>${esc(fmtRange(ev))}<br><a href="#" data-open-ev="${esc(ev.id)}">詳しく見る</a>`);
      m.on('popupopen', e => {
        const a = e.popup.getElement().querySelector('[data-open-ev]');
        if (a) a.addEventListener('click', ev2 => { ev2.preventDefault(); openEvent(ev.id); });
      });
      pts.push([ev.lat, ev.lng]);
    });
    if (pts.length) bigMap.fitBounds(pts, { padding: [40, 40], maxZoom: 11 });
  }

  function initEditMap() {
    if (!window.L) return;
    if (!editMap) {
      editMap = L.map('editMap').setView(C.MAP_CENTER || [35.68, 139.76], C.MAP_ZOOM || 6);
      L.tileLayer(tileUrl, tileOpt).addTo(editMap);
      editMap.on('click', e => setEditPin([e.latlng.lat, e.latlng.lng]));
    }
    setTimeout(() => {
      editMap.invalidateSize();
      const f = $('#eventForm');
      if (f.lat.value && f.lng.value) setEditPin([Number(f.lat.value), Number(f.lng.value)], true);
    }, 80);
  }

  function setEditPin(ll, center) {
    const f = $('#eventForm');
    if (!ll) {
      if (editMarker) { editMarker.remove(); editMarker = null; }
      f.lat.value = ''; f.lng.value = ''; return;
    }
    f.lat.value = ll[0].toFixed(6); f.lng.value = ll[1].toFixed(6);
    if (!editMap) return;
    if (!editMarker) {
      editMarker = L.marker(ll, { draggable: true }).addTo(editMap);
      editMarker.on('dragend', () => { const p = editMarker.getLatLng(); f.lat.value = p.lat.toFixed(6); f.lng.value = p.lng.toFixed(6); });
    } else editMarker.setLatLng(ll);
    if (center) editMap.setView(ll, Math.max(editMap.getZoom(), 12));
  }

  async function geocode(quiet) {
    quiet = quiet === true;
    const f = $('#eventForm');
    const tries = [f.address.value, f.siteName.value].map(x => (x || '').trim()).filter(Boolean);
    if (!tries.length) { if (!quiet) toast('住所かキャンプ場名を入力してください', true); return; }
    loading(true, '場所を検索中…');
    try {
      for (const q of tries) {
        const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ja&q=' + encodeURIComponent(q));
        const j = await res.json();
        if (j.length) {
          setEditPin([Number(j[0].lat), Number(j[0].lon)], true);
          if (!quiet) toast('ピンを置きました（ドラッグで微調整できます）');
          return;
        }
      }
      toast(quiet ? '地図の場所は自動で見つかりませんでした。地図をタップしてピンを置いてください' : '見つかりませんでした。地図をタップしてピンを置いてください', true);
    } catch (e) { if (!quiet) toast('場所の検索に失敗しました', true); }
    finally { loading(false); }
  }

  /* ---------- Googleマップ共有リンクから場所を登録 ---------- */
  // URL・テキストから座標を取り出す（場所そのものの座標 !3d!4d を最優先）
  function coordsFromText(t) {
    if (!t) return null;
    let s = String(t);
    try { s = decodeURIComponent(s); } catch (e) { /* そのまま */ }
    const ok = (a, b) => {
      const la = Number(a), ln = Number(b);
      return (isFinite(la) && isFinite(ln) && Math.abs(la) <= 90 && Math.abs(ln) <= 180 && !(la === 0 && ln === 0)) ? [la, ln] : null;
    };
    const num = '(-?\\d{1,3}(?:\\.\\d+)?)';
    const pats = [
      new RegExp('!3d' + num + '!4d' + num),
      new RegExp('[?&](?:q|query|ll|sll|daddr|destination|center)=(?:loc:)?' + num + '\\s*,\\s*' + num),
      new RegExp('/search/' + num + ',\\+?\\s*' + num),
      new RegExp('/place/' + num + ',\\+?\\s*' + num),
      new RegExp('@' + num + ',' + num),
      new RegExp('^\\s*' + num + '\\s*[,，、\\s]\\s*' + num + '\\s*$')
    ];
    for (const re of pats) { const m = s.match(re); if (m) { const r = ok(m[1], m[2]); if (r) return r; } }
    return null;
  }
  // URL から場所名を取り出す（/place/名前/）
  function placeNameFromUrl(u) {
    const m = String(u || '').match(/\/maps\/place\/([^/@?]+)/);
    if (!m) return '';
    let n = m[1].replace(/\+/g, ' ');
    try { n = decodeURIComponent(n); } catch (e) { /* そのまま */ }
    return /^-?\d/.test(n) ? '' : n.trim();
  }

  async function registerFromMapLink(raw) {
    const text = String(raw || '').trim();
    if (!text) { toast('Googleマップの共有リンクを貼り付けてください', true); return; }
    const f = $('#eventForm');
    const urlM = text.match(/https?:\/\/[^\s<>"']+/);
    const url = urlM ? urlM[0] : '';
    // 共有テキストに含まれる場所名（URL 以外の 1 行目）
    let nameHint = text.replace(/https?:\/\/[^\s<>"']+/g, '').split(/\r?\n/).map(x => x.trim()).filter(Boolean)[0] || '';
    if (coordsFromText(nameHint)) nameHint = '';

    let ll = coordsFromText(url || text);
    let finalUrl = url;
    if (!ll && url) {
      // 短縮リンク（maps.app.goo.gl など）は GAS で展開して座標を取得
      const r = await run(() => api('resolveMapLink', { url }, { text: 'リンクを読み取り中…' }));
      if (!r) return;
      finalUrl = r.url || url;
      if (r.lat !== null && r.lat !== undefined && r.lng !== null && r.lng !== undefined) ll = [Number(r.lat), Number(r.lng)];
      if (!nameHint && r.name) nameHint = r.name;
    }
    if (!nameHint) nameHint = placeNameFromUrl(finalUrl);

    if (!ll && nameHint) {
      // 最後の手段：場所名で検索
      try {
        loading(true, '場所名で検索中…');
        const res = await fetch('https://nominatim.openstreetmap.org/search?format=json&limit=1&accept-language=ja&q=' + encodeURIComponent(nameHint));
        const j = await res.json();
        if (j.length) ll = [Number(j[0].lat), Number(j[0].lon)];
      } catch (e) { /* 無視 */ } finally { loading(false); }
    }
    if (!ll) { toast('このリンクから場所を読み取れませんでした。Googleマップの「共有」→「リンクをコピー」のリンクか確認してください', true); return; }

    if (!editMap) initEditMap();
    setEditPin(ll, true);
    if (nameHint && !f.siteName.value.trim()) f.siteName.value = nameHint.slice(0, 80);
    $('#mapLinkInput').value = '';
    toast('場所を登録しました' + (nameHint ? '：' + nameHint : '') + '（ピンはドラッグで微調整できます）');
  }

  /* ---------- イベントの写真から Gemini で読み取り ---------- */
  const PHOTO_READ_FIELDS = { title: 'タイトル', siteName: 'キャンプ場名', address: '住所・場所', startDate: '開始日', startTime: '開始時間',
    endDate: '終了日', endTime: '終了時間', meetTime: '集合の目安', capacity: '定員', fee: '費用', style: 'スタイル', description: '説明', rules: 'ルール' };

  async function readEventFromPhotos(files) {
    if (!files.length) return;
    const valid = files.filter(f => /^image\//.test(f.type) || f.type === 'application/pdf');
    if (valid.length < files.length) toast('写真・PDF以外のファイルは除きました', true);
    if (!valid.length) return;
    if (valid.length > 4) toast('一度に読み取れるのは4枚までです（最初の4枚を使います）', true);
    const use = valid.slice(0, 4);
    const res = await run(async () => {
      loading(true, '写真を準備中…');
      const images = [];
      try {
        for (const f of use) {
          if (f.type === 'application/pdf') {
            if (f.size > 5 * 1024 * 1024) throw new Error(`${f.name}：PDFは5MBまでです`);
            images.push({ mimeType: 'application/pdf', data: await fileToBase64(f) });
          } else {
            // 小さな文字も読めるよう少し大きめに縮小
            images.push({ mimeType: 'image/jpeg', data: await resizeImage(f, 2000) });
          }
        }
      } finally { loading(false); }
      return api('readEventPhoto', { images, hint: $('#photoReadHint').value.trim(), mode: state.ai.mode, thinking: state.ai.thinking },
        { text: 'Gemini が写真を読み取っています…' });
    });
    if (!res) return;
    applyPhotoReadResult(res);
    if ($('#photoReadAttach').checked) {
      const imgs = use.filter(f => /^image\//.test(f.type));
      if (imgs.length) { pendingMedia = pendingMedia.concat(imgs.map(file => ({ type: 'photo', file, label: file.name }))); renderPendingMedia(); }
    }
  }

  function applyPhotoReadResult(res) {
    const f = $('#eventForm');
    const ev = res.event || {};
    const keys = Object.keys(PHOTO_READ_FIELDS).filter(k => ev[k]);
    const conflicts = keys.filter(k => f[k] && f[k].value.trim() && f[k].value.trim() !== String(ev[k]) && !(k === 'style' && !f.style.dataset.touched));
    let overwrite = true;
    if (conflicts.length) {
      overwrite = confirm(`すでに入力されている項目があります（${conflicts.map(k => PHOTO_READ_FIELDS[k]).join('・')}）。\n写真の内容で上書きしますか？\n\nOK＝上書き／キャンセル＝空欄だけ埋める`);
    }
    const applied = [];
    keys.forEach(k => {
      const el = f[k];
      if (!el) return;
      const cur = el.value.trim();
      const isDefaultStyle = k === 'style' && !f.style.dataset.touched;
      if (cur && !overwrite && !isDefaultStyle) return;
      el.value = ev[k];
      applied.push(k);
    });
    // 終了日が空なら開始日と同じに
    if (f.startDate.value && !f.endDate.value) f.endDate.value = f.startDate.value;

    const box = $('#photoReadResult');
    box.innerHTML = `<b>✅ ${applied.length} 項目を入力しました</b>（${esc(res.model || 'Gemini')}）` +
      (applied.length ? `<ul>${applied.map(k => `<li>${esc(PHOTO_READ_FIELDS[k])}：${esc(String(ev[k]).length > 40 ? String(ev[k]).slice(0, 40) + '…' : ev[k])}</li>`).join('')}</ul>` : '') +
      (res.unclear ? `<div class="warn">⚠ 要確認：${esc(res.unclear)}</div>` : '') +
      `<div class="small-text">AIの読み取りは間違うことがあります。日付・時間・費用は写真と見比べてください。</div>`;
    box.hidden = false;

    // 場所が読み取れて、まだピンが無ければ地図で検索
    if (!f.lat.value && (ev.address || ev.siteName)) {
      if (!editMap) initEditMap();
      setTimeout(() => geocode(true), 200);
    }
    toast(`写真から ${applied.length} 項目を入力しました。内容を確認して保存してください`);
  }

  /* ================= アルバム（写真・動画・YouTube） ================= */
  const VIDEO_MAX = 20 * 1024 * 1024;
  let pendingMedia = [];

  function youtubeIdOf(u) {
    const s = String(u || '').trim();
    if (/^[A-Za-z0-9_-]{11}$/.test(s)) return s;
    const m = s.match(/^https?:\/\/(?:www\.|m\.|music\.)?(?:youtube\.com|youtube-nocookie\.com|youtu\.be)\/(?:watch\?(?:.*&)?v=|shorts\/|live\/|embed\/|v\/)?([A-Za-z0-9_-]{11})(?:[?&#\/].*)?$/i);
    return m ? m[1] : '';
  }

  function videoMime(file) {
    if (/^video\/(mp4|webm|quicktime)$/.test(file.type)) return file.type;
    const ext = (file.name.split('.').pop() || '').toLowerCase();
    return { mp4: 'video/mp4', m4v: 'video/mp4', webm: 'video/webm', mov: 'video/quicktime' }[ext] || '';
  }

  // ファイルを登録用の項目に振り分け（不適切なものは除外して理由を返す）
  function classifyFiles(fileList) {
    const items = [], errors = [];
    Array.from(fileList || []).forEach(file => {
      if (/^image\//.test(file.type)) items.push({ type: 'photo', file, label: file.name });
      else if (/^video\//.test(file.type) || /\.(mp4|m4v|webm|mov)$/i.test(file.name)) {
        if (!videoMime(file)) errors.push(`${file.name}：この動画形式は未対応です（MP4 / WebM / MOV）`);
        else if (file.size > VIDEO_MAX) errors.push(`${file.name}：20MBを超えています（YouTube にアップしてリンク登録がおすすめ）`);
        else items.push({ type: 'video', file, label: file.name });
      } else errors.push(`${file.name}：写真・動画ではありません`);
    });
    if (errors.length) toast(errors.join(' ／ '), true);
    return items;
  }

  function addPendingFiles(files) {
    pendingMedia = pendingMedia.concat(classifyFiles(files));
    renderPendingMedia();
  }

  function addPendingYoutube() {
    const inp = $('#formYtInput');
    const yid = youtubeIdOf(inp.value);
    if (!yid) { toast('YouTube の動画リンクを貼り付けてください（youtube.com / youtu.be）', true); return; }
    pendingMedia.push({ type: 'youtube', url: 'https://youtu.be/' + yid, label: 'YouTube ' + yid });
    inp.value = '';
    renderPendingMedia();
  }

  function renderPendingMedia() {
    const box = $('#formMediaList');
    if (!box) return;
    const icon = { photo: '📷', video: '🎬', youtube: '▶' };
    box.innerHTML = pendingMedia.map((p, i) =>
      `<span class="pending-item">${icon[p.type]} <span>${esc(p.label)}</span><button type="button" data-rm-pending="${i}" title="外す">×</button></span>`).join('');
    $$('[data-rm-pending]', box).forEach(b => b.addEventListener('click', () => {
      pendingMedia.splice(Number(b.dataset.rmPending), 1); renderPendingMedia();
    }));
  }

  // 1件ずつ順番にアップロード（失敗しても残りは続ける）
  async function uploadMediaItems(eventId, items) {
    let ok = 0, ng = 0, lastError = '';
    loading(true, '登録の準備中…');
    try {
      for (let i = 0; i < items.length; i++) {
        const it = items[i];
        const text = `登録中… ${i + 1} / ${items.length}` + (it.type === 'video' ? '（動画は少し時間がかかります）' : '');
        $('#loadingText').textContent = text;
        try {
          const payload = { id: eventId, type: it.type, caption: it.caption || '' };
          if (it.type === 'youtube') payload.url = it.url;
          else if (it.type === 'photo') {
            payload.data = await resizeImage(it.file);
            payload.mimeType = 'image/jpeg';
            payload.name = it.file.name.replace(/\.[^.]+$/, '') + '.jpg';
          } else {
            payload.data = await fileToBase64(it.file);
            payload.mimeType = videoMime(it.file);
            payload.name = it.file.name;
          }
          await api('addMedia', payload, { text });
          ok++;
        } catch (e) { ng++; lastError = e.message || String(e); }
      }
    } finally { loading(false); }
    return { ok, ng, lastError };
  }

  function renderAlbum(ev) {
    const box = $('#albumBox');
    if (!box) return;
    const media = ev.media || [];
    box.innerHTML = media.length ? `<div class="album-grid">${media.map(m => `
      <div class="album-item" data-media="${esc(m.id)}">
        ${m.type === 'youtube'
          ? `<img loading="lazy" src="https://i.ytimg.com/vi/${esc(m.youtubeId)}/hqdefault.jpg" alt="YouTube"><div class="play">▶</div><span class="kind">YouTube</span>`
          : m.type === 'video' ? `<div class="ph">🎬<br>タップで再生</div><span class="kind">動画</span>`
          : `<div class="ph">読み込み中…</div>`}
        ${m.caption || m.nickname ? `<div class="cap">${esc(m.caption ? m.caption + '／' : '')}${esc(m.nickname)}</div>` : ''}
        ${m.canDelete ? `<button class="del" data-del-media="${esc(m.id)}" title="削除">×</button>` : ''}
      </div>`).join('')}</div>` : '<p class="note">まだ写真・動画はありません</p>';

    const photos = media.filter(m => m.type === 'photo');
    media.forEach(m => {
      const el = box.querySelector(`[data-media="${m.id}"]`);
      if (!el) return;
      if (m.type === 'photo') {
        fileUrl(m.fileId).then(u => { el.querySelector('.ph') && el.querySelector('.ph').remove(); el.insertAdjacentHTML('afterbegin', `<img src="${u}" alt="写真">`); })
          .catch(() => { const ph = el.querySelector('.ph'); if (ph) ph.textContent = '読み込めませんでした'; });
        el.addEventListener('click', e => { if (!e.target.closest('.del')) openLightbox(photos, photos.indexOf(m)); });
      } else if (m.type === 'video') {
        el.addEventListener('click', e => {
          if (e.target.closest('.del') || el.classList.contains('wide')) return;
          el.classList.add('wide');
          el.querySelector('.ph').textContent = '動画を読み込み中…';
          fileUrl(m.fileId).then(u => { el.querySelector('.ph') && el.querySelector('.ph').remove(); el.insertAdjacentHTML('afterbegin', `<video controls playsinline autoplay src="${u}"></video>`); })
            .catch(() => { const ph = el.querySelector('.ph'); if (ph) ph.textContent = '動画を読み込めませんでした'; });
        });
      } else {
        el.addEventListener('click', e => {
          if (e.target.closest('.del') || el.classList.contains('wide')) return;
          el.classList.add('wide');
          el.querySelector('img').remove(); el.querySelector('.play').remove();
          el.insertAdjacentHTML('afterbegin', `<iframe src="https://www.youtube-nocookie.com/embed/${esc(m.youtubeId)}?autoplay=1&rel=0" title="YouTube" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen></iframe>`);
        });
      }
    });
    $$('[data-del-media]', box).forEach(b => b.addEventListener('click', e => {
      e.stopPropagation();
      if (!confirm('この写真・動画を削除しますか？（元に戻せません）')) return;
      run(async () => { await api('removeMedia', { mediaId: b.dataset.delMedia }); toast('削除しました'); refreshDetail(ev.id); });
    }));
  }

  function openLightbox(list, idx) {
    if (!list.length) return;
    const lb = document.createElement('div');
    lb.className = 'lightbox';
    lb.innerHTML = `<button class="lb-close" title="閉じる">×</button>
      ${list.length > 1 ? '<button class="lb-nav lb-prev">‹</button><button class="lb-nav lb-next">›</button>' : ''}
      <img alt="写真"><p></p>`;
    document.body.appendChild(lb);
    const show = () => {
      const m = list[idx];
      lb.querySelector('p').textContent = `${m.caption ? m.caption + '　' : ''}（${m.nickname}）　${idx + 1} / ${list.length}`;
      fileUrl(m.fileId).then(u => { lb.querySelector('img').src = u; }).catch(() => {});
    };
    const close = () => { lb.remove(); document.removeEventListener('keydown', onKey); };
    const move = d => { idx = (idx + d + list.length) % list.length; show(); };
    const onKey = e => { if (e.key === 'Escape') close(); else if (e.key === 'ArrowLeft') move(-1); else if (e.key === 'ArrowRight') move(1); };
    lb.addEventListener('click', e => {
      if (e.target.closest('.lb-prev')) move(-1);
      else if (e.target.closest('.lb-next')) move(1);
      else if (e.target.closest('.lb-close') || e.target === lb) close();
    });
    document.addEventListener('keydown', onKey);
    show();
  }

  /* ================= 作成・編集 ================= */
  function resetEventForm() {
    const f = $('#eventForm');
    f.reset(); f.id.value = '';
    setEditPin(null);
    pendingMedia = []; renderPendingMedia();
    $('#formYtInput').value = ''; $('#formMediaCaption').value = '';
    $('#editTitle').textContent = '集合を作成';
    delete f.style.dataset.touched;
    $('#photoReadResult').hidden = true; $('#photoReadResult').innerHTML = ''; $('#photoReadHint').value = '';
  }

  // 入力途中の内容があるか
  function eventFormDirty() {
    const f = $('#eventForm');
    const keys = ['title', 'siteName', 'address', 'startDate', 'startTime', 'endDate', 'endTime', 'meetTime', 'capacity', 'fee', 'description', 'rules', 'lat'];
    return keys.some(k => f[k] && f[k].value.trim()) || pendingMedia.length > 0;
  }

  function closeEventForm() {
    if (eventFormDirty() && !confirm('入力中の内容は保存されません。閉じてもよろしいですか？')) return;
    stopMic();
    resetEventForm();
    switchTab('list');
  }

  function editEvent(ev) {
    closeAllModals();
    switchTab('edit');
    const f = $('#eventForm');
    ['id', 'title', 'siteName', 'address', 'startDate', 'startTime', 'endDate', 'endTime', 'meetTime', 'capacity', 'fee', 'style', 'description', 'rules']
      .forEach(k => { if (f[k]) f[k].value = ev[k] === null || ev[k] === undefined ? '' : ev[k]; });
    f.lat.value = ev.lat === null ? '' : ev.lat;
    f.lng.value = ev.lng === null ? '' : ev.lng;
    f.style.dataset.touched = '1';
    $('#editTitle').textContent = '集合を編集';
    setTimeout(() => { if (ev.lat !== null) setEditPin([ev.lat, ev.lng], true); else setEditPin(null); }, 150);
  }

  function saveEvent(f) {
    if (f.endDate.value && f.endDate.value < f.startDate.value) { toast('終了日は開始日以降にしてください', true); return; }
    if ((!f.endDate.value || f.endDate.value === f.startDate.value) && f.startTime.value && f.endTime.value && f.endTime.value < f.startTime.value) { toast('同じ日の場合、終了時間は開始時間より後にしてください（翌日までなら終了日を選んでください）', true); return; }
    const event = {};
    ['id', 'title', 'siteName', 'address', 'startDate', 'startTime', 'endDate', 'endTime', 'meetTime', 'capacity', 'fee', 'style', 'description', 'rules', 'lat', 'lng']
      .forEach(k => { event[k] = f[k].value.trim(); });
    stopMic();
    run(async () => {
      const r = await api('saveEvent', { event }, { text: '保存中…' });
      toast(r.message);
      if (pendingMedia.length) {
        const caption = $('#formMediaCaption').value.trim();
        const items = pendingMedia.map(p => Object.assign({ caption: p.caption || caption }, p));
        const res = await uploadMediaItems(r.id, items);
        toast(`写真・動画・YouTube を ${res.ok} 件登録しました` + (res.ng ? `（${res.ng} 件は失敗：${res.lastError}）` : ''), !!res.ng);
      }
      resetEventForm();
      await loadEvents();
      switchTab('list');
      openEvent(r.id);
    });
  }

  function formEventData() {
    const f = $('#eventForm'), o = {};
    ['title', 'siteName', 'address', 'startDate', 'startTime', 'endDate', 'endTime', 'meetTime', 'capacity', 'fee', 'style', 'description', 'rules'].forEach(k => { o[k] = f[k].value; });
    return o;
  }

  function aiAnnounceFromForm() {
    const ev = formEventData();
    if (!ev.title) { toast('先にタイトルを入力してください', true); return; }
    run(async () => {
      const r = await aiCall('announce', { event: ev });
      const f = $('#eventForm');
      if (f.description.value.trim() && !confirm('説明欄をAIの文章で置き換えますか？\n（キャンセルで末尾に追加）')) f.description.value += '\n\n' + r.text;
      else f.description.value = r.text;
      toast('説明文を作成しました（' + r.model + '）');
    });
  }

  /* ================= 詳細 ================= */
  function closeAllModals() { $$('.modal').forEach(m => { m.hidden = true; }); stopMic(); }

  async function openEvent(id) {
    const r = await run(() => api(state.guest ? 'publicGetEvent' : 'getEvent', { id }, { text: '読み込み中…' }));
    if (!r) return;
    state.currentEvent = r.event;
    renderEventDetail(r.event);
    openModal('eventModal');
  }

  function guestPrompt(what) {
    return `<div class="guest-prompt"><span>✍ ${what}は会員（無料）だけができます</span><button type="button" class="btn small primary" data-guest-login>ログイン／新規登録</button></div>`;
  }

  function renderEventDetail(ev) {
    const box = $('#eventDetail');
    const g = !!state.guest;
    const vis = ev.mine
      ? (ev.visibility === 'public' ? '<span class="badge public">🌍 一般公開中（ログインなしでも閲覧可）</span>'
        : ev.visibility === 'all' ? '<span class="badge all">🌐 登録者全員に公開中</span>'
        : ev.visibility === 'shared' ? `<span class="badge shared">公開中：${ev.sharedWith.map(p => esc(p.nickname)).join('、') || '相手未選択'}</span>` : '<span class="badge private">非公開（自分だけ）</span>')
      : `<span class="badge">主催：${esc(ev.ownerName)}</span>${ev.isPublic ? '<span class="badge public">🌍 一般公開</span>' : ev.isPublicAll ? '<span class="badge all">全員に公開</span>' : ''}`;
    const hasLoc = ev.lat !== null && ev.lng !== null && !isNaN(ev.lat);
    box.innerHTML = `<div class="ev-detail">
      <div>${vis}</div>
      <h2>${esc(ev.title)}</h2>
      <dl class="meta-grid">
        <dt>日程</dt><dd>${esc(fmtRange(ev))}</dd>
        ${ev.meetTime ? `<dt>集合の目安</dt><dd>${esc(ev.meetTime)}</dd>` : ''}
        ${ev.siteName ? `<dt>キャンプ場</dt><dd>${esc(ev.siteName)}</dd>` : ''}
        ${ev.address ? `<dt>場所</dt><dd>${esc(ev.address)}</dd>` : ''}
        <dt>スタイル</dt><dd>${esc(ev.style || '')}</dd>
        <dt>参加</dt><dd>${ev.goingCount}人${ev.capacity ? '（定員 ' + esc(ev.capacity) + '）' : ''}${ev.maybeCount ? '・たぶん ' + ev.maybeCount + '人' : ''}</dd>
        ${ev.fee ? `<dt>費用</dt><dd>${esc(ev.fee)}</dd>` : ''}
      </dl>
      <div id="detailPhoto"></div>
      ${ev.description ? `<div class="desc">${esc(ev.description)}</div>` : ''}
      ${ev.rules ? `<div class="section"><h4>📋 ルール・お願い</h4><div class="desc">${esc(ev.rules)}</div></div>` : ''}
      <div class="section"><h4>📸 アルバム（写真・動画・YouTube）<span class="small-text"> ${(ev.media || []).length} / ${ev.mediaMax || 60}</span></h4>
        <div id="albumBox"></div>
        ${g ? guestPrompt('写真・動画の登録') : `<div class="album-add">
          <label class="btn small">📷🎬 写真・動画を追加<input type="file" id="albumFileInput" accept="image/*,video/mp4,video/webm,video/quicktime" multiple hidden></label>
          <div class="row gap">
            <input id="albumYtInput" class="maplink-input" placeholder="YouTube のリンク（https://youtu.be/…）" autocomplete="off">
            <button type="button" class="btn small" id="albumYtAdd">▶ 登録</button>
          </div>
          <input id="albumCaption" maxlength="100" placeholder="ひとこと（任意）">
          <p class="small-text note">動画は1本20MBまで。長い動画は YouTube のリンクで登録できます。</p>
        </div>`}
      </div>
      ${hasLoc ? `<div class="section"><h4>🗺️ 場所</h4><div id="detailMap" class="detail-map"></div>
        <div class="row gap wrap" style="margin-top:6px">
          <a class="btn small" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${ev.lat},${ev.lng}">Googleマップで開く</a>
        </div></div>` : ''}

      <div class="section"><h4>🔊 ナレーション（Gemini TTS）</h4>
        <div id="detailAudio"></div>
        ${g ? '<p class="note">読み上げは会員向けの機能です。</p>' : `<div class="row gap wrap">
          <select id="detailVoice" style="width:auto"></select>
          <button class="btn small" id="narrateBtn">紹介文を作って読み上げ</button>
        </div>`}
      </div>

      <div class="section"><h4>🌍 Google Earth Studio</h4>
        <div id="detailVideo"></div>
        ${hasLoc ? `<div class="earth-box">
          <ol>
            <li>下の「KMLをダウンロード」で場所のデータを保存</li>
            <li><a href="https://earth.google.com/studio/" target="_blank" rel="noopener">Google Earth Studio</a> で新規プロジェクト（クイックスタートの「Orbit（周回）」など）を作り、場所に座標 <code>${ev.lat.toFixed(5)}, ${ev.lng.toFixed(5)}</code> を指定（KMLの読み込みも可）</li>
            <li>レンダリングして MP4 動画にし（画像連番の場合は動画編集アプリで MP4 に変換）、${ev.mine ? '下からアップロード（20MBまで・Googleドライブに保存）' : '主催者に送ってください'}</li>
          </ol>
          <div class="row gap wrap">
            <button class="btn small" id="kmlBtn">KMLをダウンロード</button>
            <button class="btn small" id="copyCoord">座標をコピー</button>
            ${ev.mine ? `<label class="btn small">🎬 動画をアップロード<input type="file" id="videoInput" accept="video/mp4,video/webm,video/quicktime" hidden></label>
              ${ev.hasVideo ? '<button class="btn small danger" id="removeVideo">動画を削除</button>' : ''}` : ''}
          </div></div>` : '<p class="note">場所のピンを設定すると、Earth Studio 用の KML を作れます。</p>'}
      </div>

      <div class="section"><h4>🙋 参加</h4>
        <div class="participants">${ev.participants.length ? ev.participants.map(p =>
          `<span class="person-chip">${esc(p.nickname)}${p.status === 'maybe' ? '（たぶん）' : ''}</span>`).join('') : '<span class="note">まだいません</span>'}</div>
        ${g ? guestPrompt('参加の登録') : `<div class="row gap wrap" style="margin-top:8px">
          <button class="btn small ${ev.myStatus === 'going' ? 'primary' : ''}" data-join="going">参加する</button>
          <button class="btn small ${ev.myStatus === 'maybe' ? 'primary' : ''}" data-join="maybe">たぶん参加</button>
          ${ev.myStatus && ev.myStatus !== 'cancel' ? '<button class="btn small ghost" data-join="cancel">取り消す</button>' : ''}
        </div>`}
      </div>

      <div class="section"><h4>💬 ひとことボード</h4>
        <div class="comments">${ev.comments.map(c => `<div class="comment">
          ${(c.mine || ev.mine) ? `<button class="del" data-del-comment="${esc(c.id)}" title="削除">×</button>` : ''}
          <span class="by">${esc(c.nickname)}</span><span class="when">${esc(fmtDateTime(c.createdAt))}</span>
          <div>${esc(c.text)}</div></div>`).join('') || '<span class="note">まだ書き込みはありません</span>'}</div>
        ${g ? guestPrompt('書き込み') : `<form id="commentForm" class="row gap">
          <input name="text" id="commentText" maxlength="500" placeholder="連絡や感想をどうぞ">
          <button type="button" class="mic" data-mic="commentText" title="音声入力">🎤</button>
          <button class="btn small primary" type="submit">送信</button>
        </form>`}
      </div>

      <div class="section row gap wrap">
        <button class="btn line" id="lineShareBtn">LINEで送る</button>
        <button class="btn" id="copyLinkBtn">リンクをコピー</button>
        ${navigator.share ? '<button class="btn" id="osShareBtn">その他で共有</button>' : ''}
        ${ev.mine ? `<button class="btn" id="shareEditBtn">🔐 公開相手を選ぶ</button>
          <label class="btn">📷 写真${ev.hasPhoto ? 'を変更' : 'を追加'}<input type="file" id="photoInput" accept="image/*" hidden></label>
          <button class="btn" id="editBtn">✏ 編集</button>
          <button class="btn danger" id="deleteBtn">削除</button>` : ''}
      </div>
    </div>`;

    // 地図
    if (hasLoc && window.L) {
      setTimeout(() => {
        const m = L.map('detailMap', { scrollWheelZoom: false }).setView([ev.lat, ev.lng], 12);
        L.tileLayer(tileUrl, tileOpt).addTo(m);
        L.marker([ev.lat, ev.lng]).addTo(m);
        setTimeout(() => m.invalidateSize(), 100);
      }, 50);
    }

    // メディア
    if (ev.photoFileId) fileUrl(ev.photoFileId).then(u => { const p = $('#detailPhoto'); if (p) p.innerHTML = `<img class="photo" src="${u}" alt="写真">`; }).catch(() => {});
    if (ev.audioFileId) fileUrl(ev.audioFileId).then(u => { const a = $('#detailAudio'); if (a) a.innerHTML = `<audio controls src="${u}"></audio>`; }).catch(() => {});
    if (ev.videoFileId) {
      const vbox = $('#detailVideo');
      vbox.innerHTML = '<p class="note">動画を読み込み中…</p>';
      fileUrl(ev.videoFileId).then(u => { if ($('#detailVideo')) $('#detailVideo').innerHTML = `<video controls playsinline src="${u}"></video>`; })
        .catch(() => { if ($('#detailVideo')) $('#detailVideo').innerHTML = '<p class="note">動画を読み込めませんでした</p>'; });
    }

    // 声の選択
    const vs = $('#detailVoice');
    if (vs) vs.innerHTML = (C.TTS_VOICES || [{ id: 'Kore', label: 'Kore' }]).map(v => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('');
    if (vs) vs.value = state.ai.voice;

    // アルバム
    renderAlbum(ev);
    if (!g) $('#albumFileInput').addEventListener('change', e => {
      const items = classifyFiles(e.target.files);
      e.target.value = '';
      if (!items.length) return;
      const caption = $('#albumCaption').value.trim();
      run(async () => {
        const res = await uploadMediaItems(ev.id, items.map(it => Object.assign({ caption }, it)));
        toast(`${res.ok} 件登録しました` + (res.ng ? `（${res.ng} 件は失敗：${res.lastError}）` : ''), !!res.ng);
        refreshDetail(ev.id);
      });
    });
    const addYt = () => {
      const yid = youtubeIdOf($('#albumYtInput').value);
      if (!yid) { toast('YouTube の動画リンクを貼り付けてください（youtube.com / youtu.be）', true); return; }
      run(async () => {
        await api('addMedia', { id: ev.id, type: 'youtube', url: 'https://youtu.be/' + yid, caption: $('#albumCaption').value.trim() }, { text: '登録中…' });
        toast('YouTube を登録しました');
        refreshDetail(ev.id);
      });
    };
    if (!g) $('#albumYtAdd').addEventListener('click', addYt);
    if (!g) $('#albumYtInput').addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); addYt(); } });

    // イベント
    $$('[data-join]', box).forEach(b => b.addEventListener('click', () => run(async () => {
      await api('join', { id: ev.id, status: b.dataset.join });
      toast(b.dataset.join === 'cancel' ? '参加を取り消しました' : '参加を登録しました');
      refreshDetail(ev.id);
    })));
    $$('[data-del-comment]', box).forEach(b => b.addEventListener('click', () => {
      if (!confirm('このコメントを削除しますか？')) return;
      run(async () => { await api('deleteComment', { commentId: b.dataset.delComment }); refreshDetail(ev.id); });
    }));
    $$('.mic', box).forEach(b => b.addEventListener('click', () => toggleMic(b)));
    if (!g) $('#commentForm').addEventListener('submit', e => {
      e.preventDefault();
      const t = e.target.text.value.trim();
      if (!t) return;
      stopMic();
      run(async () => { await api('comment', { id: ev.id, text: t }, { text: '送信中…' }); refreshDetail(ev.id); });
    });
    $('#lineShareBtn').addEventListener('click', () => lineShareEvent(ev));
    $('#copyLinkBtn').addEventListener('click', () => copyText(eventLink(ev.id)));
    if ($('#osShareBtn')) $('#osShareBtn').addEventListener('click', () => navigator.share({ title: ev.title, text: eventShareText(ev) }).catch(() => {}));
    if (!g) $('#narrateBtn').addEventListener('click', () => narrateEvent(ev));
    if ($('#kmlBtn')) $('#kmlBtn').addEventListener('click', () => download(`${ev.title}.kml`, buildKml(ev), 'application/vnd.google-earth.kml+xml'));
    if ($('#copyCoord')) $('#copyCoord').addEventListener('click', () => copyText(`${ev.lat}, ${ev.lng}`));

    if (ev.mine) {
      $('#shareEditBtn').addEventListener('click', () => openShareModal(ev));
      $('#editBtn').addEventListener('click', () => editEvent(ev));
      $('#deleteBtn').addEventListener('click', () => {
        if (!confirm(`「${ev.title}」を削除しますか？\n参加情報・コメント・ドライブ上の写真や動画も削除され、元に戻せません。`)) return;
        run(async () => { await api('deleteEvent', { id: ev.id }, { text: '削除中…' }); toast('削除しました'); closeAllModals(); loadEvents(); });
      });
      $('#photoInput').addEventListener('change', e => uploadPhoto(ev, e.target.files[0]));
      if ($('#videoInput')) $('#videoInput').addEventListener('change', e => uploadVideo(ev, e.target.files[0]));
      if ($('#removeVideo')) $('#removeVideo').addEventListener('click', () => {
        if (!confirm('Earth Studio の動画を削除しますか？')) return;
        run(async () => { await api('removeFile', { id: ev.id, kind: 'video' }); refreshDetail(ev.id); });
      });
    }
  }

  async function refreshDetail(id) {
    const r = await run(() => api(state.guest ? 'publicGetEvent' : 'getEvent', { id }, { loading: false }));
    if (!r) return;
    state.currentEvent = r.event;
    renderEventDetail(r.event);
    loadEvents();
  }

  function uploadPhoto(ev, file) {
    if (!file) return;
    run(async () => {
      const data = await resizeImage(file);
      await api('uploadFile', { id: ev.id, kind: 'photo', name: 'photo.jpg', mimeType: 'image/jpeg', data }, { text: '写真をドライブに保存中…' });
      toast('写真を保存しました');
      refreshDetail(ev.id);
    });
  }

  function uploadVideo(ev, file) {
    if (!file) return;
    if (file.size > 20 * 1024 * 1024) { toast('動画は20MBまでです。短くするか解像度を下げてください', true); return; }
    const mime = file.type || 'video/mp4';
    run(async () => {
      const data = await fileToBase64(file);
      await api('uploadFile', { id: ev.id, kind: 'video', name: file.name, mimeType: mime, data }, { text: '動画をドライブに保存中…（少し時間がかかります）' });
      toast('動画を保存しました');
      refreshDetail(ev.id);
    });
  }

  function buildKml(ev) {
    const x = s => esc(s);
    return `<?xml version="1.0" encoding="UTF-8"?>
<kml xmlns="http://www.opengis.net/kml/2.2">
<Document>
  <name>${x(ev.title)}</name>
  <Placemark>
    <name>${x(ev.siteName || ev.title)}</name>
    <description>${x(fmtRange(ev))} ${x(ev.address || '')}</description>
    <LookAt><longitude>${ev.lng}</longitude><latitude>${ev.lat}</latitude><altitude>0</altitude><heading>0</heading><tilt>60</tilt><range>1500</range><altitudeMode>relativeToGround</altitudeMode></LookAt>
    <Point><coordinates>${ev.lng},${ev.lat},0</coordinates></Point>
  </Placemark>
</Document>
</kml>`;
  }

  async function narrateEvent(ev) {
    const voice = $('#detailVoice').value;
    state.ai.voice = voice; saveAiSettings();
    run(async () => {
      const t = await aiCall('narration', { event: ev }, '紹介文を作成中…');
      const r = await api('tts', { text: t.text, voice, eventId: ev.id, save: !!ev.mine }, { text: '音声を生成中…' });
      const url = b64ToBlobUrl(r.data, r.mimeType);
      if (r.savedFileId) fileCache.set(r.savedFileId, url);
      $('#detailAudio').innerHTML = `<audio controls autoplay src="${url}"></audio><p class="note">${esc(t.text)}</p>` +
        (r.savedFileId ? '<p class="note">Googleドライブに保存しました（共有相手も再生できます）</p>' : '');
    });
  }

  /* ================= 共有管理 ================= */
  async function loadShares() {
    const r = await run(() => api('myShares', {}, { text: '読み込み中…' }));
    if (!r) return;
    state.myEvents = r.events;
    renderShares();
  }

  function renderShares() {
    const box = $('#shareList');
    if (!state.myEvents.length) { box.innerHTML = '<div class="empty">自分が作った集合はまだありません。</div>'; return; }
    box.innerHTML = state.myEvents.map(ev => `<div class="share-row" data-id="${esc(ev.id)}">
      <div><div class="title" data-open-detail>${esc(ev.title)}</div><div class="small-text">📅 ${esc(fmtRange(ev))}</div></div>
      <label class="switch"><input type="checkbox" data-vis ${ev.visibility !== 'private' ? 'checked' : ''}><span class="slider"></span><span data-vis-label>${ev.visibility === 'public' ? '一般公開' : ev.visibility === 'all' ? '全員に公開' : ev.visibility === 'shared' ? '公開' : '非公開'}</span></label>
      <div class="people">${ev.visibility === 'public' ? '<span class="badge public">🌍 一般公開（ログインなしでも閲覧可）</span>' : ev.visibility === 'all' ? '<span class="badge all">🌐 登録者全員</span>' : ev.sharedWith.length ? ev.sharedWith.map(p => `<span class="person-chip">${esc(p.nickname)}</span>`).join('') : '<span class="small-text">公開相手：未選択</span>'}</div>
      <div class="acts">
        <button class="btn small" data-pick>${ev.visibility === 'all' || ev.visibility === 'public' ? '公開範囲を変える' : `相手を選ぶ（${ev.sharedWith.length}人）`}</button>
        <button class="btn small line" data-line>LINEで送る</button>
      </div>
    </div>`).join('');
    $$('.share-row', box).forEach(row => {
      const ev = state.myEvents.find(x => x.id === row.dataset.id);
      $('[data-open-detail]', row).addEventListener('click', () => openEvent(ev.id));
      $('[data-pick]', row).addEventListener('click', () => openShareModal(ev));
      $('[data-line]', row).addEventListener('click', () => lineShareEvent(ev));
      $('[data-vis]', row).addEventListener('change', e => {
        const on = e.target.checked;
        if (on && !ev.sharedWith.length) {
          e.target.checked = false;
          toast('公開範囲（選んだ相手／登録者全員）を選んでください');
          openShareModal(ev, true);
          return;
        }
        run(async () => {
          const r = await api('setVisibility', { id: ev.id, visibility: on ? 'shared' : 'private' }, { loading: false });
          ev.visibility = r.visibility;
          $('[data-vis-label]', row).textContent = on ? '公開' : '非公開';
          toast(on ? `公開しました（${ev.sharedWith.length}人に表示）` : '非公開にしました');
          loadEvents();
        }).then(r => { if (r === null) e.target.checked = !on; });
      });
    });
  }

  function openShareModal(ev, turnOn) {
    state.shareTarget = ev;
    $('#shareModalEvent').textContent = `「${ev.title}」（${fmtRange(ev)}）`;
    const selected = new Set((ev.sharedWith || []).map(p => p.memberId));
    const contacts = state.contacts.slice();
    // 共有相手から外れた人も、現在の公開先なら表示
    (ev.sharedWith || []).forEach(p => { if (!contacts.find(c => c.memberId === p.memberId)) contacts.push({ memberId: p.memberId, nickname: p.nickname, label: '（共有相手から削除済み）' }); });
    const groups = {};
    contacts.forEach(c => { (groups[c.label || '友人'] = groups[c.label || '友人'] || []).push(c); });
    const list = $('#shareChecklist');
    if (!contacts.length) {
      list.innerHTML = '<p class="note">共有相手がまだいません。「共有相手」タブで家族・友人の会員コードを登録してください。</p>';
    } else {
      list.innerHTML = Object.keys(groups).map(g => `<div class="grp">${esc(g)}</div>` + groups[g].map(c =>
        `<label class="check"><input type="checkbox" value="${esc(c.memberId)}" data-grp="${esc(g)}" ${selected.has(c.memberId) ? 'checked' : ''}> ${esc(c.nickname)}${c.code ? ` <span class="small-text">${esc(c.code)}</span>` : ''}</label>`).join('')).join('');
    }
    $('#shareGroupBtns').innerHTML = Object.keys(groups).map(g => `<button class="btn small" data-grp-all="${esc(g)}">${esc(g)}を全員選択</button>`).join('') +
      (contacts.length ? '<button class="btn small ghost" data-grp-none>すべて外す</button>' : '');
    $$('[data-grp-all]').forEach(b => b.addEventListener('click', () => $$(`#shareChecklist input[data-grp="${CSS.escape(b.dataset.grpAll)}"]`).forEach(i => { i.checked = true; })));
    const none = $('[data-grp-none]'); if (none) none.addEventListener('click', () => $$('#shareChecklist input').forEach(i => { i.checked = false; }));
    const vis0 = ev.visibility === 'public' ? 'public' : ev.visibility === 'all' ? 'all' : (turnOn || ev.visibility === 'shared') ? 'shared' : 'private';
    $$('input[name="shareVis"]').forEach(r => { r.checked = r.value === vis0; });
    // 「登録者全員」なら相手のチェックは不要なので薄く表示
    const syncList = () => { const v = ($('input[name="shareVis"]:checked') || {}).value; $('#shareChecklist').style.opacity = (v === 'all' || v === 'public') ? .45 : 1; };
    $$('input[name="shareVis"]').forEach(r => { r.onchange = syncList; });
    syncList();
    openModal('shareModal');
  }

  function saveShareModal() {
    const ev = state.shareTarget;
    const ids = $$('#shareChecklist input:checked').map(i => i.value);
    const vis = ($('input[name="shareVis"]:checked') || {}).value || 'private';
    if (vis === 'shared' && !ids.length) { toast('「選んだ相手だけに公開」の場合は、相手を1人以上選んでください（全員に見せるなら「登録者全員に公開」）', true); return; }
    if (vis === 'public' && ev.visibility !== 'public' && !confirm('この集合を「一般公開」にしますか？\n登録していない人も含め、リンクを知っている人やゲストの誰でも、内容・参加者のニックネーム・コメント・アルバムを見られます。\n（参加・書き込みは会員だけです）')) return;
    if (vis === 'all' && ev.visibility !== 'all' && !confirm('この集合を、ソロキャン集合の登録者全員が見られるようにしますか？\n（参加・コメント・アルバムへの追加も全員ができます）')) return;
    run(async () => {
      const r = await api('setShares', { id: ev.id, memberIds: ids, visibility: vis }, { text: '保存中…' });
      $('#shareModal').hidden = true;
      toast(r.visibility === 'public' ? '一般公開にしました（ログインなしでも見られます）' : r.visibility === 'all' ? '登録者全員に公開しました' : r.visibility === 'shared' ? `${r.count}人に公開しました` : `非公開で保存しました（相手 ${r.count}人を登録済み）`);
      if (!$('#eventModal').hidden && state.currentEvent && state.currentEvent.id === ev.id) refreshDetail(ev.id);
      loadShares(); loadEvents();
    });
  }

  /* ================= 共有相手 ================= */
  async function loadContacts(render) {
    const r = await run(() => api('listContacts', {}, { loading: !!render }));
    if (!r) return;
    state.contacts = r.contacts;
    state.myCode = r.myCode;
    $('#myCode').textContent = r.myCode || '-';
    if (render) renderContacts();
  }

  function renderContacts() {
    const box = $('#contactList');
    if (!state.contacts.length) { box.innerHTML = '<div class="empty">まだ共有相手がいません。相手の会員コードを追加しましょう。</div>'; return; }
    const labels = ['家族', '友人', 'キャンプ仲間', 'その他'];
    box.innerHTML = state.contacts.map(c => `<div class="contact-item" data-id="${esc(c.memberId)}">
      <span class="name">${esc(c.nickname)} <span class="code">${esc(c.code)}</span></span>
      <select data-label>${labels.concat(labels.includes(c.label) ? [] : [c.label]).map(l => `<option ${l === c.label ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
      <button class="btn small danger" data-remove>外す</button>
    </div>`).join('');
    $$('.contact-item', box).forEach(row => {
      const id = row.dataset.id;
      $('[data-label]', row).addEventListener('change', e => run(async () => {
        await api('updateContactLabel', { memberId: id, label: e.target.value }, { loading: false });
        const c = state.contacts.find(x => x.memberId === id); if (c) c.label = e.target.value;
        toast('グループを変更しました');
      }));
      $('[data-remove]', row).addEventListener('click', () => {
        if (!confirm('この人を共有相手から外しますか？')) return;
        run(async () => { const r = await api('removeContact', { memberId: id }); toast(r.message); loadContacts(true); });
      });
    });
  }

  /* ================= AI ================= */
  function loadAiSettings() {
    try { Object.assign(state.ai, JSON.parse(localStorage.getItem(LS.ai) || '{}')); } catch (e) {}
    if (state.ai.mode === 'carbon') state.ai.mode = 'auto';
  }
  function saveAiSettings() { localStorage.setItem(LS.ai, JSON.stringify(state.ai)); updateAiSummary(); }

  const MODE_LABEL = { auto: '自動', helium: '暮らし', neon: '詳細分析', carbon: 'Carbon' };
  const THINK_LABEL = { low: '低', standard: '標準', high: '高' };
  function updateAiSummary() { const s = $('#aiSettingSummary'); if (s) s.textContent = `${MODE_LABEL[state.ai.mode]}・思考${THINK_LABEL[state.ai.thinking]}`; }

  function setupAiSettings() {
    loadAiSettings();
    $$('input[name="aiMode"]').forEach(i => {
      i.checked = i.value === state.ai.mode;
      i.addEventListener('change', () => {
        if (i.value === 'carbon' && isCarbonLocked()) {
          toast('「コードと複雑な作業（Carbon）」は鍵付きのため利用できません', true);
          $(`input[name="aiMode"][value="${state.ai.mode}"]`).checked = true;
          return;
        }
        state.ai.mode = i.value; saveAiSettings();
      });
    });
    $$('input[name="aiThinking"]').forEach(i => {
      i.checked = i.value === state.ai.thinking;
      i.addEventListener('change', () => { state.ai.thinking = i.value; saveAiSettings(); });
    });
    const vs = $('#ttsVoice');
    vs.innerHTML = (C.TTS_VOICES || [{ id: 'Kore', label: 'Kore' }]).map(v => `<option value="${esc(v.id)}">${esc(v.label)}</option>`).join('');
    vs.value = state.ai.voice;
    vs.addEventListener('change', () => { state.ai.voice = vs.value; saveAiSettings(); });
    updateAiSummary();
  }

  function isCarbonLocked() {
    const m = state.aiInfo && state.aiInfo.modes && state.aiInfo.modes.find(x => x.id === 'carbon');
    return m ? !!m.locked : true;
  }

  function applyAiInfo() {
    const item = $('input[name="aiMode"][value="carbon"]').closest('.mode-item');
    const locked = isCarbonLocked();
    item.classList.toggle('locked', locked);
    item.querySelector('b').textContent = 'コードと複雑な作業' + (locked ? ' 🔒' : '');
    const info = state.aiInfo;
    if (info) $('#aiInfoNote').textContent = `APIキーは第1→第2→第3優先の順に自動で切り替わります（登録済み ${info.keyCount} 本）。`;
  }

  function aiCall(task, input, text) {
    return api('ai', { task, input, mode: state.ai.mode, thinking: state.ai.thinking }, { text: text || 'AIが考えています…' });
  }

  function updateAiFields() {
    $$('[data-ai-field]').forEach(el => { el.hidden = !el.dataset.aiField.split(' ').includes(state.aiTask); });
    const ph = {
      plan: '例：初心者もいるので、トイレがきれいで直火OKじゃなくてもいい。焚き火台は使いたい',
      packing: '例：冬の高原、車で行く、薪は現地調達',
      safety: '例：初対面の人が2人参加します',
      free: '何でも相談してください（例：ソロ同士の距離感ってどのくらい？）'
    };
    $('#aiText').placeholder = ph[state.aiTask];
  }

  function fillAiEventSelect() {
    const sel = $('#aiEventSelect');
    sel.innerHTML = '<option value="">（選ばない）</option>' + state.events.map(ev => `<option value="${esc(ev.id)}">${esc(ev.title)}（${esc(fmtRange(ev))}）</option>`).join('');
  }

  function runAiPanel(f) {
    stopMic();
    const task = state.aiTask;
    const area = f.area.value.trim();
    const input = { area, season: area, nights: f.nights.value.trim(), style: f.style.value.trim(), text: f.text.value.trim() };
    if (task === 'safety' && f.eventId.value) input.event = state.events.find(e => e.id === f.eventId.value);
    if (task === 'free' && !input.text) { toast('相談内容を入力してください', true); return; }
    run(async () => {
      const r = await aiCall(task, input);
      $('#aiResult').hidden = false;
      $('#aiResultText').textContent = r.text;
      $('#aiMeta').textContent = `モデル：${r.model}（APIキー 第${r.keyIndex}優先）／モード：${MODE_LABEL[r.mode] || r.mode}／思考：${THINK_LABEL[r.thinking] || r.thinking}`;
      $('#aiAudio').hidden = true;
      $('#aiResult').scrollIntoView({ behavior: 'smooth', block: 'start' });
    });
  }

  function speak(text, audioEl) {
    text = (text || '').replace(/[#*`_>|-]{1,}/g, ' ').replace(/\[ \]/g, '').trim().slice(0, 1400);
    if (!text) return;
    run(async () => {
      const r = await api('tts', { text, voice: state.ai.voice }, { text: '音声を生成中…' });
      audioEl.src = b64ToBlobUrl(r.data, r.mimeType);
      audioEl.hidden = false;
      audioEl.play().catch(() => {});
    });
  }

  /* ================= 共通イベント ================= */
  function setupCommon() {
    // パスワード表示・非表示
    document.addEventListener('click', e => {
      const b = e.target.closest('.pw-toggle');
      if (b) {
        const input = b.parentElement.querySelector('input');
        const show = input.type === 'password';
        input.type = show ? 'text' : 'password';
        b.classList.toggle('on', show);
        b.textContent = show ? '🙈' : '👁';
        b.setAttribute('aria-label', show ? 'パスワードを隠す' : 'パスワードを表示');
        return;
      }
      const op = e.target.closest('[data-open]');
      if (op) { $('#menu').hidden = true; openModal(op.dataset.open); return; }
      if (e.target.closest('[data-close]')) { closeModal(e.target); return; }
      if (e.target.closest('[data-action="logout"]')) { logout(); return; }
      if (e.target.closest('[data-action="login"]') || e.target.closest('[data-guest-login]')) { guestToLogin(); return; }
      if (e.target.closest('[data-action="guest"]')) { enterGuest(); return; }
      const micBtn = e.target.closest('.mic');
      if (micBtn && !micBtn.closest('#eventDetail')) { toggleMic(micBtn); }
    });
    $$('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) { m.hidden = true; if (m.id === 'eventModal') stopMic(); } }));
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeAllModals(); });
  }

  /* ================= 起動 ================= */
  async function boot() {
    document.title = C.APP_NAME || document.title;
    setupCommon();
    setupAuth();
    setupAiSettings();
    pingServer();

    const params = new URLSearchParams(location.search);
    const evId = params.get('e');
    if (evId) {
      sessionStorage.setItem(LS.pending, evId);
      history.replaceState(null, '', location.pathname);
    }

    let saved = null;
    try { saved = JSON.parse(localStorage.getItem(LS.session) || 'null'); } catch (e) {}
    if (saved && saved.token) {
      state.token = saved.token; state.user = saved.user;
      try {
        const r = await api('me', {}, { text: 'ログイン状態を確認中…' });
        state.user = r.user; saveSession();
        if (r.user.mustChange) showForceChange(); else enterApp();
        return;
      } catch (e) {
        clearSession();
      }
    }
    if (evId) {
      // 一般公開の集合ならログインなしで表示
      try {
        await api('publicGetEvent', { id: evId }, { text: '読み込み中…' });
        enterGuest();
        return;
      } catch (e) { /* 会員限定 */ }
    }
    showAuth();
    if (evId) toast('共有された集合を見るにはログインしてください');
  }

  document.addEventListener('DOMContentLoaded', boot);
})();
