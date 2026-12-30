import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { AuthProvider } from './contexts/AuthContext';
import ResetPasswordModal from './components/ResetPasswordModal';
import './index.css';
import { captureSignupSource } from './lib/attribution';
import { offerReloadOnNewVersion } from './lib/newVersion';

// Before App mounts: App rewrites the URL (e.g. ?analizar=) on its first effects
captureSignupSource();
offerReloadOnNewVersion();

// Register service worker unconditionally for PWA installability + offline support
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js', { scope: '/' })
      .catch(err => console.warn('[SW] registration failed:', err));
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <AuthProvider>
      <App />
      <ResetPasswordModal />
    </AuthProvider>
  </React.StrictMode>
);
