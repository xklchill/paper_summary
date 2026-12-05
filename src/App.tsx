import { useEffect, useState } from 'react';
import {
  createBrowserRouter,
  Navigate,
  RouterProvider,
} from 'react-router-dom';
import { Layout } from '@/components/Layout';
import { ToastProvider } from '@/components/Toast';
import { ensureMigrated } from '@/db/migrate';
import { CategoriesPage } from '@/pages/CategoriesPage';
import { CategoryDetailPage } from '@/pages/CategoryDetailPage';
import { PaperDetailPage } from '@/pages/PaperDetailPage';
import { ReadCategoriesPage } from '@/pages/ReadCategoriesPage';
import { SearchPage } from '@/pages/SearchPage';

const router = createBrowserRouter([
  {
    path: '/',
    element: <Layout />,
    children: [
      { index: true, element: <CategoriesPage /> },
      { path: 'search', element: <SearchPage /> },
      { path: 'read', element: <ReadCategoriesPage /> },
      { path: 'categories/:categoryId', element: <CategoryDetailPage /> },
      { path: 'papers/:paperId', element: <PaperDetailPage /> },
      { path: '*', element: <Navigate to="/" replace /> },
    ],
  },
]);

export default function App() {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);

  useEffect(() => {
    void (async () => {
      try {
        await ensureMigrated();
        setReady(true);
      } catch (err) {
        setBootError(err instanceof Error ? err.message : '无法初始化本地数据目录');
      }
    })();
  }, []);

  if (bootError) {
    return (
      <div className="boot-error" role="alert">
        <h1>本地论文库</h1>
        <p>{bootError}</p>
        <p>请先运行 npm run dev，数据会写入项目下的 data 文件夹。</p>
      </div>
    );
  }

  if (!ready) {
    return (
      <div className="boot-loading">
        <p>正在初始化本地数据目录…</p>
      </div>
    );
  }

  return (
    <ToastProvider>
      <RouterProvider router={router} />
    </ToastProvider>
  );
}
