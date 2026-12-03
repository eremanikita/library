import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  output: 'standalone',
  reactStrictMode: true,
  // Каталог и страницы книг генерируются статически из SQLite при сборке,
  // перевыпуск — по расписанию (ISR).
  experimental: {},
};

export default nextConfig;
