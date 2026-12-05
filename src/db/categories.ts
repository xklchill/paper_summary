import { normalizeCategory, type Category } from '@/types';
import { apiJson, apiOk } from './api';

export async function listCategories(): Promise<Category[]> {
  const items = await apiJson<Category[]>('/api/categories');
  return items.map(normalizeCategory);
}

export async function getCategory(id: string): Promise<Category | undefined> {
  const res = await fetch(`/api/categories/${encodeURIComponent(id)}`);
  if (res.status === 404) return undefined;
  if (!res.ok) {
    const err = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(err.error ?? '加载分类失败');
  }
  return normalizeCategory((await res.json()) as Category);
}

export async function createCategory(
  name: string,
  parentId: string | null = null,
): Promise<Category> {
  return apiJson<Category>('/api/categories', {
    method: 'POST',
    body: JSON.stringify({ name, parentId }),
  });
}

export async function getUnreadPaperCount(): Promise<number> {
  const data = await apiJson<{ count: number }>('/api/unread-count');
  return data.count;
}

export async function renameCategory(id: string, name: string): Promise<Category> {
  return apiJson<Category>(`/api/categories/${encodeURIComponent(id)}`, {
    method: 'PATCH',
    body: JSON.stringify({ name }),
  });
}

export async function deleteCategoryOnly(id: string): Promise<void> {
  await apiOk(`/api/categories/${encodeURIComponent(id)}`, { method: 'DELETE' });
}

export async function countPapersInCategory(categoryId: string): Promise<number> {
  const counts = await getCategoryPaperCounts();
  return counts[categoryId] ?? 0;
}

export async function getCategoryPaperCounts(): Promise<Record<string, number>> {
  return apiJson<Record<string, number>>('/api/category-counts');
}
