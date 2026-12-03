'use client';

/**
 * Обложка книги с аккуратной заглушкой:
 * если файла нет (covers/{id}.jpg может отсутствовать) или картинка
 * не загрузилась — показываем инициалы на фоне, цвет которого
 * детерминированно выводится из хеша названия.
 */

import { useState } from 'react';

import styles from './Cover.module.css';

export interface CoverProps {
  id: number;
  title: string;
  coverUrl?: string | null;
  /** aria-label для доступности */
  label?: string;
}

/** djb2-хеш строки → hue 0..359. */
function hashHue(text: string): number {
  let hash = 5381;
  for (let i = 0; i < text.length; i += 1) {
    hash = (hash * 33) ^ text.charCodeAt(i);
  }
  return Math.abs(hash) % 360;
}

/** Инициалы: первые буквы первых двух «настоящих» слов названия. */
function initialsOf(title: string): string {
  const words = title
    .replace(/[\p{P}\p{S}]+/gu, ' ')
    .split(/\s+/)
    .filter((w) => w.length > 1 || /[a-zа-яё]/i.test(w));
  if (words.length === 0) return '…';
  const first = words[0]?.charAt(0) ?? '';
  const second = words.length > 1 ? (words[words.length - 1] ?? '').charAt(0) : '';
  return (first + second).toUpperCase() || '…';
}

export default function Cover({ id, title, coverUrl, label }: CoverProps) {
  const [failed, setFailed] = useState(false);

  const src = coverUrl && coverUrl.trim() ? coverUrl : `/covers/${id}.jpg`;
  const hue = hashHue(title);

  if (failed || !src) {
    return (
      <div
        className={styles.placeholder}
        style={{ background: `hsl(${hue}, 34%, 40%)` }}
        role="img"
        aria-label={label ?? `Обложка: ${title}`}
      >
        <span
          className={styles.placeholderInner}
          style={{ color: `hsl(${hue}, 65%, 88%)` }}
        >
          {initialsOf(title)}
        </span>
        <span className={styles.placeholderFrame} aria-hidden="true" />
      </div>
    );
  }

  return (
    <img
      className={styles.image}
      src={src}
      alt={label ?? `Обложка: ${title}`}
      loading="lazy"
      decoding="async"
      onError={() => setFailed(true)}
    />
  );
}
