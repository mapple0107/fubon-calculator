// 建議書系統、理財工具 × 銷售水線 CRM：從水線名單挑客戶，自動帶入姓名、生日、性別。
// - 建議書系統（proposal.html）是預設行為；理財工具各頁在載入本檔之前先設定 window.CRM_PICK_PAGE：
//     before  名單列要插在哪個元素前面（CSS 選擇器）
//     births  出生年月日欄位 id（<input type="date">）　genders  性別欄位 id（<select>，選項文字為男／女）
//     changed(name)  換客戶或改性別後呼叫，用來重算、收起舊客戶的結果；清除客戶時 name 是空字串
// - 只有用本人密碼解鎖網站（role = owner）才會出現；0988 看不到。
// - 名單直接讀 crm.html 存在這台裝置瀏覽器裡的加密資料（localStorage mapleCrmVault1），
//   每次打開都重讀，所以永遠是最新的水線名單。這裡只讀不寫。
// - 沒有本人密碼就解不開。金鑰與名單只留在記憶體，關掉或重新整理就清掉，不會另存一份。
// 加密格式要和 crm.html 的 seal() / deriveKey() / unpack() 一致。
(function () {
  const VAULT_KEY = 'mapleCrmVault1';
  const STAGES = ['未知', '初訪', '複訪', '理資金', '締結', '已成交', '放置中'];
  const PREFIXES = ['pfa', 'lts', 'ltqt', 'sd'];   // 各試算表單的欄位 id 前綴

  const PAGE = window.CRM_PICK_PAGE || null;       // 理財工具頁的設定；建議書系統沒有
  const usesBirth = !PAGE || PAGE.births.length > 0;
  const usesGender = !PAGE || PAGE.genders.length > 0;

  let key = null, keySalt = null;   // 解鎖後的金鑰（只在記憶體）
  let clients = [];
  let picked = null;                // { id, name, birth: {y,m,d}|null, gender: ''|'男'|'女' }

  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const unb64 = t => Uint8Array.from(atob(t), c => c.charCodeAt(0));
  const isOwner = () => sessionStorage.getItem('mapleSiteRole') === 'owner';

  // ---------- 讀取水線資料 ----------
  function readVault() {
    try { return JSON.parse(localStorage.getItem(VAULT_KEY) || 'null'); } catch (e) { return null; }
  }
  async function deriveKey(pw, salt) {
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pw), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 250000, hash: 'SHA-256' }, base,
      { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  }
  async function loadClients(vault, k) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(vault.iv) }, k, unb64(vault.ct));
    const data = JSON.parse(new TextDecoder().decode(pt));
    const map = data && data.__v === 2 ? data.clients || {} : data || {};
    return Object.entries(map).filter(([, c]) => c && c.name && !c.deletedAt)
      .map(([id, c]) => ({ id, name: String(c.name).trim(), phone: c.phone || '', bday: c.bday || '', stage: Number(c.stage) || 0 }))
      .sort((a, b) => a.stage - b.stage || a.name.localeCompare(b.name, 'zh-Hant'));
  }

  // 生日轉民國年月日。接受 1990-04-26、1990/4/26、19900426、79/4/26、民國79年4月26日、0790426
  function parseBirth(text) {
    const s = String(text || '').trim();
    let p = s.match(/\d+/g) || [];
    if (p.length === 1 && /^\d{6,8}$/.test(p[0])) {
      const n = p[0];
      p = [n.slice(0, -4), n.slice(-4, -2), n.slice(-2)];
    }
    if (p.length < 3) return null;
    let [y, m, d] = p.map(Number);
    if (y > 1911) y -= 1911;
    const dt = new Date(y + 1911, m - 1, d);
    if (!(y >= 1 && y < 200) || dt.getMonth() !== m - 1 || dt.getDate() !== d || dt > new Date()) return null;
    return { y, m, d };
  }

  // ---------- 帶入表單 ----------
  const byId = id => document.getElementById(id);
  function setField(id, value) {
    const el = byId(id);
    if (!el) return;
    el.value = value;
    el.dispatchEvent(new Event('input', { bubbles: true }));   // 讓年齡提示重算
  }
  function setGender(prefix, gender) {
    const hidden = byId(prefix + '-gender');
    if (!hidden || !gender) return;
    hidden.value = gender;
    document.querySelectorAll(`.radio-group[data-target="${prefix}-gender"] .radio-pill`)
      .forEach(p => p.classList.toggle('active', p.dataset.value === gender));
  }
  function fillForm(prefix) {
    const b = picked.birth;
    setField(prefix + '-name', picked.name);
    setField(prefix + '-birth-year', b ? b.y : '');
    setField(prefix + '-birth-month', b ? b.m : '');
    setField(prefix + '-birth-day', b ? b.d : '');
    setGender(prefix, picked.gender);
  }
  // 理財工具頁：日期欄位是西元 YYYY-MM-DD，性別是下拉選單。沒有生日就留空，不沿用上一位客戶的
  function setPageGender() {
    PAGE.genders.forEach(id => {
      const opt = [...byId(id).options].find(o => o.textContent.trim() === picked.gender);
      if (opt) byId(id).value = opt.value;
    });
  }
  function applyToPage() {
    const b = picked.birth, p2 = n => String(n).padStart(2, '0');
    const iso = b ? `${b.y + 1911}-${p2(b.m)}-${p2(b.d)}` : '';
    PAGE.births.forEach(id => { byId(id).value = iso; });
    setPageGender();
    PAGE.changed(picked.name);
  }
  function resetPage() {
    PAGE.births.forEach(id => { byId(id).value = byId(id).defaultValue; });
    PAGE.genders.forEach(id => { const el = byId(id); el.selectedIndex = Math.max(0, [...el.options].findIndex(o => o.defaultSelected)); });
    PAGE.changed('');
  }

  function applyPicked() {
    if (PAGE) { applyToPage(); return; }
    PREFIXES.forEach(fillForm);
    // 換人之後，畫面上舊客戶的試算結果與 PDF 下載先收起來，避免拿錯
    document.querySelectorAll('[id$="-result-box"]').forEach(el => { el.style.display = 'none'; });
    // 防癌險工作台的資料存在 cs 狀態裡
    const b = picked.birth;
    cs.name = picked.name;
    cs.birthY = b ? String(b.y) : ''; cs.birthM = b ? String(b.m) : ''; cs.birthD = b ? String(b.d) : '';
    if (byId('view-cancer').classList.contains('active')) renderCancerStudio();
  }

  // ---------- 畫面 ----------
  const style = document.createElement('style');
  style.textContent = `
    #crm-pick[hidden], body:has(#view-home.active) #crm-pick { display: none; }
    #crm-pick { display: flex; flex-wrap: wrap; align-items: center; gap: 10px 14px; margin-bottom: 18px; padding: 14px 20px;
      background: #fff; border: 0; border-radius: 20px; box-shadow: 0 10px 30px rgba(30,58,138,.06); font-size: 15px; color: #1d1d1f; }
    #crm-pick .who { flex: 1 1 200px; min-width: 0; }
    #crm-pick .who b { font-size: 17px; }
    #crm-pick .who small { display: block; font-size: 13px; color: #6b7484; margin-top: 2px; }
    #crm-pick .who small.warn { color: #b42318; }
    #crm-pick button, #crm-dlg button { font: inherit; cursor: pointer; border-radius: 10px; border: 1px solid #d9e3f7; background: #f4f7fc; color: #1e3a8a; min-height: 44px; padding: 0 14px; font-weight: 600; }
    #crm-pick button.pri, #crm-dlg button.pri { background: #2554e0; border-color: #2554e0; color: #fff; }
    #crm-pick .g { display: inline-flex; gap: 6px; }
    #crm-pick .g button[aria-pressed=true] { background: #2554e0; border-color: #2554e0; color: #fff; }
    #crm-dlg { margin: auto; border: 0; border-radius: 20px; padding: 22px; width: min(520px, 94vw); max-height: 88vh; color: #1d1d1f; background: #fff; }
    #crm-dlg::backdrop { background: rgba(0,0,0,.45); }
    #crm-dlg h2 { font-size: 21px; margin-bottom: 6px; }
    #crm-dlg p { font-size: 14px; color: #6b7484; margin-bottom: 14px; line-height: 1.6; }
    #crm-dlg p.err { color: #b42318; margin: 10px 0 0; }
    #crm-dlg p.err:empty { display: none; }
    #crm-dlg .line { display: flex; gap: 8px; margin-bottom: 12px; }
    #crm-dlg input, #crm-dlg select { font: inherit; font-size: 16px; min-height: 44px; border: 1.5px solid #e3e9f3; border-radius: 10px; padding: 0 12px; background: #f4f7fc; color: #1d1d1f; min-width: 0; }
    #crm-dlg input { flex: 1; }
    #crm-dlg ul { list-style: none; max-height: 50vh; overflow: auto; display: grid; gap: 6px; margin-bottom: 14px; }
    #crm-dlg li button { width: 100%; min-height: 54px; display: flex; align-items: center; gap: 10px; text-align: left; padding: 8px 14px; border-color: #e3e9f3; background: #fff; color: #1d1d1f; }
    #crm-dlg li button:hover { border-color: #2554e0; }
    #crm-dlg li span { flex: 1; min-width: 0; }
    #crm-dlg li small { display: block; font-weight: 400; font-size: 13px; color: #6b7484; }
    #crm-dlg li i { font-style: normal; font-size: 12px; background: #eef3fc; color: #1e3a8a; border-radius: 99px; padding: 2px 10px; white-space: nowrap; }
    #crm-dlg .none { padding: 20px 0; text-align: center; color: #6b7484; font-size: 14px; }
    #crm-dlg .end { display: flex; justify-content: flex-end; }
  `;
  document.head.appendChild(style);

  const bar = document.createElement('div');
  bar.id = 'crm-pick';
  bar.hidden = true;
  (PAGE ? document.querySelector(PAGE.before) : byId('view-home')).before(bar);

  const dlg = document.createElement('dialog');
  dlg.id = 'crm-dlg';
  dlg.setAttribute('aria-label', '從水線挑客戶');
  document.body.appendChild(dlg);
  dlg.addEventListener('close', () => { dlg.innerHTML = ''; });   // 關掉後畫面上不留名單

  function renderBar() {
    if (!picked) {
      bar.innerHTML = `<div class="who">銷售水線<small>${usesBirth ? '挑一位客戶，自動帶入姓名和生日' : '挑一位客戶，標示這份試算是為誰做的'}</small></div>
        <button type="button" class="pri" data-act="open">從水線挑客戶</button>`;
      return;
    }
    const b = picked.birth;
    const warn = [usesBirth && !b && '水線裡沒有可用的生日，請自行填寫', usesGender && !picked.gender && '水線沒有記錄性別，請先點選'].filter(Boolean).join('；');
    bar.innerHTML = `<div class="who"><b>${esc(picked.name)}</b>${b ? `　民國 ${b.y}/${b.m}/${b.d}` : ''}
        ${warn ? `<small class="warn">${warn}</small>` : ''}</div>
      ${usesGender ? `<div class="g" role="group" aria-label="性別">${['女', '男'].map(g =>
        `<button type="button" data-g="${g}" aria-pressed="${picked.gender === g}">${g}</button>`).join('')}</div>` : ''}
      <button type="button" data-act="open">換客戶</button>
      <button type="button" data-act="clear">清除</button>`;
  }

  bar.addEventListener('click', e => {
    const btn = e.target.closest('button');
    if (!btn) return;
    if (btn.dataset.g) {
      picked.gender = btn.dataset.g;
      if (PAGE) { setPageGender(); PAGE.changed(picked.name); }
      else PREFIXES.forEach(p => setGender(p, picked.gender));
      renderBar();
    } else if (btn.dataset.act === 'open') openPicker();
    else if (btn.dataset.act === 'clear') {
      if (PAGE) resetPage();
      else {
        picked = { name: '客戶', birth: null, gender: '女' };   // 回到表單原本的預設值
        applyPicked();
      }
      picked = null;
      renderBar();
    }
  });

  async function openPicker() {
    const vault = readVault();
    if (!vault) {
      dlg.innerHTML = `<h2>這台裝置沒有水線名單</h2>
        <p>水線資料只存在你輸入它的那台裝置。請先在這裡打開 <a href="crm.html">銷售水線 CRM</a>，匯入另一台裝置匯出的備份。</p>
        <div class="end"><button type="button" data-close>關閉</button></div>`;
      dlg.showModal();
      return;
    }
    if (key && keySalt === vault.salt) {
      try { clients = await loadClients(vault, key); showList(); return; } catch (e) { key = null; }
    }
    dlg.innerHTML = `<h2>輸入本人密碼</h2><p>水線名單是加密的，輸入一次後，在離開或重新整理這個頁面之前都不用再輸入。</p>
      <form class="line"><input type="password" autocomplete="current-password" aria-label="本人密碼" placeholder="本人密碼">
      <button class="pri">打開名單</button></form><p class="err" role="alert"></p>
      <div class="end"><button type="button" data-close>取消</button></div>`;
    dlg.showModal();
    const form = dlg.querySelector('form'), input = form.querySelector('input'), go = form.querySelector('button');
    input.focus();
    form.addEventListener('submit', async e => {
      e.preventDefault();
      go.disabled = true;
      try {
        const k = await deriveKey(input.value, unb64(vault.salt));
        clients = await loadClients(vault, k);
        key = k; keySalt = vault.salt;
        if (dlg.open) showList();
      } catch (err) {
        dlg.querySelector('.err') && (dlg.querySelector('.err').textContent = '密碼不對，解不開名單');
        input.value = ''; input.focus();
      }
      go.disabled = false;
    });
  }

  function showList() {
    dlg.innerHTML = `<h2>從水線挑客戶</h2>
      <div class="line"><input type="search" placeholder="搜尋姓名、電話" aria-label="搜尋客戶">
      <select aria-label="階段"><option value="">全部階段</option>${STAGES.map((s, i) => `<option value="${i}">${s}</option>`).join('')}</select></div>
      <ul></ul><div class="end"><button type="button" data-close>關閉</button></div>`;
    const q = dlg.querySelector('input'), st = dlg.querySelector('select'), ul = dlg.querySelector('ul');
    const draw = () => {
      const t = q.value.trim().toLowerCase();
      const list = clients.filter(c => (st.value === '' || c.stage === Number(st.value)) && (!t || (c.name + ' ' + c.phone).toLowerCase().includes(t)));
      ul.innerHTML = list.map(c => {
        const b = parseBirth(c.bday);
        return `<li><button type="button" data-id="${esc(c.id)}"><span>${esc(c.name)}<small>${b ? `民國 ${b.y}/${b.m}/${b.d}` : '沒有生日'}${c.phone ? '・' + esc(c.phone) : ''}</small></span><i>${STAGES[c.stage] || ''}</i></button></li>`;
      }).join('') || `<li class="none">${clients.length ? '找不到符合的客戶' : '水線裡還沒有客戶'}</li>`;
    };
    q.addEventListener('input', draw);
    st.addEventListener('change', draw);
    draw();
    if (!dlg.open) dlg.showModal();
    q.focus();
  }

  dlg.addEventListener('click', e => {
    if (e.target === dlg || e.target.closest('[data-close]')) { dlg.close(); return; }
    const row = e.target.closest('[data-id]');
    if (!row) return;
    const c = clients.find(x => x.id === row.dataset.id);
    if (!c) return;
    const same = picked && picked.id === c.id;
    picked = { id: c.id, name: c.name, birth: parseBirth(c.bday), gender: same ? picked.gender : '' };
    applyPicked();
    renderBar();
    dlg.close();
  });

  // 直接在表單上改性別時，上方也跟著改，換商品時才會沿用
  document.addEventListener('click', e => {
    const pill = e.target.closest('.radio-group[data-target$="-gender"] .radio-pill');
    if (pill && picked) { picked.gender = pill.dataset.value; renderBar(); }
  });

  if (PAGE) PAGE.genders.forEach(id => byId(id).addEventListener('change', () => {
    if (!picked) return;
    picked.gender = byId(id).selectedOptions[0].textContent.trim();
    setPageGender();
    PAGE.changed(picked.name);
    renderBar();
  }));

  // 商品頁每次打開都會重建表單，重建後再帶入一次（proposal.html 的 switchView 會發出 maple-view）
  window.addEventListener('maple-view', e => {
    if (picked && e.detail === 'view-product') PREFIXES.filter(p => p !== 'pfa').forEach(fillForm);
  });

  function sync() { bar.hidden = !isOwner(); }
  window.addEventListener('maple-role', sync);
  renderBar();
  sync();
})();
