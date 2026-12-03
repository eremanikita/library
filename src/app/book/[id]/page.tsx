import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import BookActions from '@/components/BookActions';
import Cover from '@/components/Cover';
import SimilarBooks from '@/components/SimilarBooks';
import type { Author, BookDetail } from '@/types';

import { getBookDetail, listBookIds } from '../../_data/library';
import styles from './book.module.css';

/**
 * /book/[id] — SSG: страницы всех книг генерируются при сборке из SQLite
 * (node:sqlite напрямую, путь LIBRARY_DB). Несуществующие id → 404.
 */

export const dynamicParams = true;

interface PageProps {
  params: Promise<{ id: string }>;
}

function parseId(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const id = Number.parseInt(raw, 10);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

export function generateStaticParams(): Array<{ id: string }> {
  return listBookIds().map((id) => ({ id: String(id) }));
}

export async function generateMetadata({ params }: PageProps): Promise<Metadata> {
  const { id } = await params;
  const book = getBookDetail(parseId(id) ?? -1);
  if (!book) {
    return { title: 'Книга не найдена' };
  }
  const description =
    book.description.length > 300
      ? `${book.description.slice(0, 300).trimEnd()}…`
      : book.description || `${book.title} — книга из общественного достояния.`;

  const images = book.coverUrl?.startsWith('/') ? [book.coverUrl] : undefined;

  return {
    title: book.title,
    description,
    openGraph: {
      type: 'article',
      title: book.title,
      description,
      images,
    },
  };
}

/** «Достоевский, Фёдор · 1821–1881» */
function authorWithYears(author: Author): string {
  const years = [author.birth, author.death].filter((year) => year != null);
  return years.length > 0 ? `${author.name} (${years.join('–')})` : author.name;
}

function formatNumber(value: number): string {
  return value.toLocaleString('ru-RU');
}

const LANG_TITLE: Record<string, string> = { ru: 'Русский', en: 'English' };

export default async function BookPage({ params }: PageProps) {
  const { id } = await params;
  const bookId = parseId(id);
  const book: BookDetail | null = bookId ? getBookDetail(bookId) : null;
  if (!bookId || !book) notFound();

  const paragraphs = book.description
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);

  return (
    <article className={`container ${styles.page}`}>
      <nav className={styles.breadcrumb} aria-label="Навигация">
        <Link href="/">← Каталог</Link>
      </nav>

      <header className={styles.header}>
        <div className={styles.coverColumn}>
          <Cover
            id={book.id}
            title={book.title}
            coverUrl={book.coverUrl}
            label={`Обложка книги «${book.title}»`}
          />
        </div>

        <div className={styles.infoColumn}>
          <h1 className={styles.title}>{book.title}</h1>

          {book.authors.length > 0 ? (
            <p className={styles.authors}>
              {book.authors.map((author) => authorWithYears(author)).join('; ')}
            </p>
          ) : (
            <p className={styles.authors}>Автор неизвестен</p>
          )}

          <dl className={styles.meta}>
            <div className={styles.metaItem}>
              <dt>Язык</dt>
              <dd>{LANG_TITLE[book.language] ?? book.language}</dd>
            </div>
            <div className={styles.metaItem}>
              <dt>Объём</dt>
              <dd>{book.pageCount ? `${formatNumber(book.pageCount)} стр.` : '—'}</dd>
            </div>
            {book.year ? (
              <div className={styles.metaItem}>
                <dt>Год издания</dt>
                <dd>{book.year}</dd>
              </div>
            ) : null}
            <div className={styles.metaItem}>
              <dt>Популярность</dt>
              <dd>{formatNumber(book.downloads)} загрузок</dd>
            </div>
          </dl>

          {book.genres.length > 0 ? (
            <div className={styles.genres}>
              {book.genres.map((genre) => (
                <span key={genre} className="badge">
                  {genre}
                </span>
              ))}
            </div>
          ) : null}

          <BookActions bookId={book.id} title={book.title} />
        </div>
      </header>

      {paragraphs.length > 0 ? (
        <section className={styles.annotation} aria-labelledby="annotation-heading">
          <h2 id="annotation-heading" className={styles.annotationTitle}>
            Аннотация
          </h2>
          <div className={styles.annotationText}>
            {paragraphs.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>
        </section>
      ) : null}

      <SimilarBooks bookId={book.id} limit={6} />
    </article>
  );
}
