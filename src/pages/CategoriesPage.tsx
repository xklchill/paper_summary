import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useToast } from '@/components/Toast';
import { getCategoryPaperCounts, getUnreadPaperCount, listCategories } from '@/db/categories';
import { isArchiveCategory, READING_CATEGORY_ID, UNREAD_CATEGORY_ID } from '@/types';
import { formatDateTime } from '@/utils/format';

interface StatusCard {
  title: string;
  description: string;
  href: string;
  count: number;
  updatedAt?: number;
}

async function loadStatusCards(): Promise<StatusCard[]> {
  const [categories, counts, unreadCount] = await Promise.all([
    listCategories(),
    getCategoryPaperCounts(),
    getUnreadPaperCount(),
  ]);
  const readCategories = categories.filter(isArchiveCategory);
  const readCount = readCategories.reduce((total, category) => total + (counts[category.id] ?? 0), 0);
  const readUpdatedAt = readCategories.reduce((latest, category) => Math.max(latest, category.updatedAt), 0);

  return [
    {
      title: '未读',
      description: '按细分分类查看待读论文',
      href: `/categories/${UNREAD_CATEGORY_ID}`,
      count: unreadCount,
      updatedAt: categories.find((category) => category.id === UNREAD_CATEGORY_ID)?.updatedAt,
    },
    {
      title: '在读',
      description: '记录阅读时遇到的问题和解决后的答案',
      href: `/categories/${READING_CATEGORY_ID}`,
      count: counts[READING_CATEGORY_ID] ?? 0,
    },
    {
      title: '已读',
      description: '按分类查看已读论文',
      href: '/read',
      count: readCount,
      updatedAt: readUpdatedAt || undefined,
    },
  ];
}

export function CategoriesPage() {
  const { showToast } = useToast();
  const [cards, setCards] = useState<StatusCard[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    const load = async () => {
      setLoading(true);
      try {
        const result = await loadStatusCards();
        if (active) setCards(result);
      } catch (err) {
        if (active) showToast(err instanceof Error ? err.message : '加载分类失败', 'error');
      } finally {
        if (active) setLoading(false);
      }
    };

    void load();
    window.addEventListener('paper-summary:data-changed', load);
    return () => {
      active = false;
      window.removeEventListener('paper-summary:data-changed', load);
    };
  }, [showToast]);

  return (
    <div className="page">
      <header className="page-header">
        <h1>论文库</h1>
      </header>

      {loading ? (
        <p className="muted">加载中…</p>
      ) : cards.map(({ title, description, href, count, updatedAt }) => (
        <section className="library-status-section" aria-label={title} key={href}>
          <Link to={href} className="library-status-card">
            <div>
              <h2 className="library-status-title">{title}</h2>
              <p className="library-status-desc">{description}</p>
            </div>
            <div className="library-status-count" aria-label={`${count} 篇${title}`}>
              <span className="library-status-count-num">{count}</span>
              <span className="library-status-count-unit">篇</span>
            </div>
          </Link>
          {updatedAt !== undefined ? (
            <p className="muted library-status-hint">更新于 {formatDateTime(updatedAt)}</p>
          ) : null}
        </section>
      ))}
    </div>
  );
}
