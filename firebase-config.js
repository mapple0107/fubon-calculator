// CRM 用的 Firebase 設定。這些值本來就是公開的（Firebase 網頁 App 都會放在前端），
// 真正的保護在 Firebase 主控台的 Firestore 安全規則：只允許本人的 Google 帳號讀寫。
// 尚未設定時保持 null，CRM 頁面會顯示「還沒接上 Firebase」。
window.FIREBASE_CONFIG = null;
