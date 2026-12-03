import type { Metadata } from 'next';

import ShelfView from '@/components/ShelfView';

export const metadata: Metadata = {
  title: 'Моя полка',
  description: 'Закладки и книги, которые вы читаете, — с прогрессом чтения.',
};

export default function ShelfPage() {
  return (
    <div className="container">
      <ShelfView />
    </div>
  );
}
