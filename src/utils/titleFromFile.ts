/** Use PDF file name as paper title (strip .pdf extension). */
export function titleFromPdfFileName(fileName: string): string {
  const base = fileName.replace(/\.pdf$/i, '').trim();
  return base || fileName;
}
