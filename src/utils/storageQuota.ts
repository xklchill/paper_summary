import { apiJson } from '@/db/api';
import { formatFileSize } from './format';

export interface QuotaInfo {
  storagePath: string;
  usage: number;
  usageLabel: string;
}

export async function getStorageQuota(): Promise<QuotaInfo | null> {
  try {
    const stats = await apiJson<{ storagePath: string; usageBytes: number }>(
      '/api/storage',
    );
    return {
      storagePath: stats.storagePath,
      usage: stats.usageBytes,
      usageLabel: formatFileSize(stats.usageBytes),
    };
  } catch {
    return null;
  }
}
