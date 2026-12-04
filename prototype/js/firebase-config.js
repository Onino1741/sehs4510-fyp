/*
 * Firebase settings (project FYPPrototype).
 *
 * Add  ?local=1  to any page address to ignore this file and use browser storage (for example for screenshots).
 * Set  window.CPCE_FIREBASE = null;  to switch the prototype back to browser storage only.
 *
 * The web API key is not a secret: it only identifies the project. Access is controlled by firestore.rules.
 */
window.CPCE_FIREBASE = {
  firebase: {
    apiKey: 'AIzaSyA2lfXp7fX7Ngd5JsBp6elLesWAOpL587Q',
    authDomain: 'fypprototype-28d39.firebaseapp.com',
    projectId: 'fypprototype-28d39',
    storageBucket: 'fypprototype-28d39.firebasestorage.app',
    messagingSenderId: '646455879944',
    appId: '1:646455879944:web:a940667d9e863014e724bd'
  },
  // Peer-report mail. The Apps Script sends from a Gmail account. Students never type this value.
  mail: {
    url: 'https://script.google.com/macros/s/AKfycbzj1qlpvgRUZs7XcDnrAhnWf0EPsFZfaiU2lXGTfykWZ0qhdPYcR9OsQpqw_wjXnuRmuw/exec',
    secret: '' // YOUR_SECRET: leave blank here; put your own value in to test email
  }
};
