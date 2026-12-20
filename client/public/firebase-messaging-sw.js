/* eslint-disable no-undef */
/**
 * Firebase Cloud Messaging background service worker scaffold.
 * Receives Firebase Web Config dynamically via URL query parameters during registration
 * so no credentials are ever hardcoded in client/public/.
 */
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/11.0.0/firebase-messaging-compat.js');

const params = new URLSearchParams(self.location.search);
const apiKey = params.get('apiKey');
const authDomain = params.get('authDomain');
const projectId = params.get('projectId');
const messagingSenderId = params.get('messagingSenderId');
const appId = params.get('appId');

if (apiKey && projectId && messagingSenderId && appId) {
  firebase.initializeApp({
    apiKey,
    authDomain,
    projectId,
    messagingSenderId,
    appId,
  });

  const messaging = firebase.messaging();
  messaging.onBackgroundMessage((payload) => {
    const title = payload.notification?.title || 'HerZone Safety Alert';
    const options = {
      body: payload.notification?.body || 'You have a new HerZone safety update.',
      data: payload.data || {},
    };
    self.registration.showNotification(title, options);
  });
}
