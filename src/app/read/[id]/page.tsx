import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import ReaderView from '@/components/ReaderView';

import { getBookDetail } from '../../_data/library';

/**
 * /read/[id] — читалка. Оболочка серверная (валидация id, метаданные),
 * вся логика — в клиентском ReaderView.
 */

interface PageProps {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const bookId = parseId(id);
  const book = bookId ? getBookDetail(bookId) : null;
  return {
    title: book ? `Чтение: ${book.title}` : 'Чтение',
    robots: { index: false },
  };
}

export default async function ReadPage({ params, searchParams }: PageProps) {
  const { id } = await params;
  const bookId = parseId(id);
  if (bookId === null) notFound();

  const { from } = await searchParams;
  const fromStart = from === '1' || (Array.isArray(from) && from.includes('1'));

  return <ReaderView bookId={bookId} fromStart={fromStart} />;
}
