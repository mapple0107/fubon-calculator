// 共用密碼鎖：首頁、理財工具選單、建議書系統都共用同一道鎖，
// 同一個瀏覽器分頁內只要解鎖過一次，其他頁面就不用再輸入密碼。
// 這只是客戶端 JS 檢查，不是真正的安全機制（看原始碼就能繞過），
// 目的只是避免別人誤點進來，不是用來保護機密資料。
// 要改密碼，改下面這行就好。
//
// 第二組「本人密碼」：用它解鎖會多看到首頁的 CRM 入口。
// 這裡只存它的 SHA-256 雜湊，不存明文。CRM 的客戶資料本身不在這個網站裡，
// 而是加密存在本人裝置的瀏覽器（見 crm.html）。要改本人密碼，這裡和 crm.html 的 OWNER_HASH 都要換，舊資料要先匯出。
(function () {
  const SITE_PASSWORD = "0988";
  const OWNER_PASSWORD_SHA256 = "0e0b0d1ee85722d11d3fec998f6197f92b114058515ce34802bef8972c7d27c7";
  const STORAGE_KEY = "mapleSiteUnlocked";
  const ROLE_KEY = "mapleSiteRole"; // "guest" 或 "owner"

  async function sha256(text) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
  }

  // 清掉舊版 #owner 做法留下的旗標（舊版會讓這台裝置不管用哪組密碼都顯示 CRM）
  try { localStorage.removeItem('mapleOwnerDevice'); } catch (e) {}

  function announceRole() {
    const crm = document.getElementById('crm-card');
    if (crm) crm.hidden = sessionStorage.getItem(ROLE_KEY) !== 'owner';
    window.dispatchEvent(new CustomEvent('maple-role', { detail: sessionStorage.getItem(ROLE_KEY) || 'guest' }));
  }

  function unlockPage() {
    const lock = document.getElementById('lock-screen');
    if (lock) lock.remove();
    const main = document.getElementById('main-content');
    if (main) main.style.display = '';
    // 有些頁面（例如建議書系統）會在 resize 事件時重新計算版面，
    // 解鎖、顯示內容後補發一次 resize，讓那些頁面立刻套用正確版面。
    window.dispatchEvent(new Event('resize'));
    announceRole();
  }

  function injectLockScreen() {
    const lock = document.createElement('div');
    lock.id = 'lock-screen';
    lock.innerHTML = `
      <div class="lock-card">
        <div class="lock-icon">🔒</div>
        <h1>買樂理財工具</h1>
        <p>請輸入密碼以繼續</p>
        <input type="password" id="password-input" placeholder="●●●●" maxlength="20" autocomplete="off">
        <button id="unlock-btn">進入</button>
        <div id="lock-error"></div>
      </div>
    `;
    document.body.appendChild(lock);

    async function tryUnlock() {
      const input = document.getElementById('password-input');
      const errorEl = document.getElementById('lock-error');
      let role = null;
      if (input.value === SITE_PASSWORD) role = 'guest';
      else {
        try { if (await sha256(input.value) === OWNER_PASSWORD_SHA256) role = 'owner'; } catch (e) {}
      }
      if (role) {
        sessionStorage.setItem(STORAGE_KEY, '1');
        sessionStorage.setItem(ROLE_KEY, role);
        unlockPage();
      } else {
        errorEl.textContent = '密碼錯誤，請再試一次';
        input.value = '';
        input.focus();
      }
    }
    document.getElementById('unlock-btn').addEventListener('click', tryUnlock);
    document.getElementById('password-input').addEventListener('keydown', function (e) {
      if (e.key === 'Enter') tryUnlock();
    });
    document.getElementById('password-input').focus();
  }

  document.addEventListener('DOMContentLoaded', function () {
    if (sessionStorage.getItem(STORAGE_KEY) === '1') {
      unlockPage();
    } else {
      injectLockScreen();
    }
  });
})();
