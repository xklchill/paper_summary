import { useEffect, useState } from 'react';

/**
 * Create an object URL from a Blob/File and revoke it on cleanup or when source changes.
 */
export function useBlobUrl(source: Blob | null): string | null {
  const [url, setUrl] = useState<string | null>(null);

  useEffect(() => {
    if (!source) {
      setUrl(null);
      return;
    }
    const objectUrl = URL.createObjectURL(source);
    setUrl(objectUrl);
    return () => {
      URL.revokeObjectURL(objectUrl);
    };
  }, [source]);

  return url;
}
