'use client';

/**
 * Регистрация service worker'а: только production,
 * только https или localhost/127.0.0.1.
 */

import { useEffect } from 'react';

export default function ServiceWorkerRegister() {
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') return;
    if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return;

    const { protocol, hostname } = window.location;
    const isLocal = hostname === 'localhost' || hostname === '127.0.0.1';
    if (protocol !== 'https:' && !isLocal) return;

    const register = () => {
      navigator.serviceWorker.register('/sw.js').catch(() => {
        /* регистрация не критична для работы сайта */
      });
    };

    if (document.readyState === 'complete') {
      register();
    } else {
      window.addEventListener('load', register, { once: true });
    }
  }, []);

  return null;
}
