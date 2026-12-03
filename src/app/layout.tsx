import type { Metadata, Viewport } from 'next';

import Footer from '@/components/Footer';
import Header from '@/components/Header';
import ServiceWorkerRegister from '@/components/ServiceWorkerRegister';

import styles from './layout.module.css';
import './globals.css';

export const metadata: Metadata = {
  applicationName: 'Читальня',
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL ?? 'http://localhost:3000'),
  title: {
    default: 'Читальня — библиотека общественного достояния',
    template: '%s — Читальня',
  },
  description:
    'Электронная библиотека книг из общественного достояния: каталог, читалка, умный поиск по смыслу и рекомендации похожих книг.',
  manifest: '/manifest.webmanifest',
  icons: {
    icon: [
      { url: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' },
      { url: '/icons/icon-512.svg', sizes: '512x512', type: 'image/svg+xml' },
    ],
    apple: [{ url: '/icons/icon-192.svg', sizes: '192x192', type: 'image/svg+xml' }],
  },
  openGraph: {
    type: 'website',
    siteName: 'Читальня',
    title: 'Читальня — библиотека общественного достояния',
    description:
      'Читайте классику из общественного достояния: каталог, закладки, читалка с настройками и поиск по смыслу.',
  },
};

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#f3ecdd' },
    { media: '(prefers-color-scheme: dark)', color: '#201a15' },
  ],
};

/**
 * Применение темы до первой отрисовки — без всплеска светлой темы.
 * Дублирует ключ из src/lib/client/storage.ts.
 */
const THEME_INIT = `(function(){try{var t=localStorage.getItem('chitalnya:theme');if(t==='dark'||t==='light'){document.documentElement.setAttribute('data-theme',t);return;}if(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches){document.documentElement.setAttribute('data-theme','dark');}}catch(e){}})();`;

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ru" suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: THEME_INIT }} />
      </head>
      <body className={styles.body}>
        <Header />
        <main className={styles.main}>{children}</main>
        <Footer />
        <ServiceWorkerRegister />
      </body>
    </html>
  );
}
