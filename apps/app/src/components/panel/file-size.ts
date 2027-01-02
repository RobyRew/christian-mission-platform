/**
 * How large a file is, as the office and the fields for a file write it: "1.2 MB", "340 KB", and "1 KB" for the smallest.
 * Used by the page on the server and by the script of a field in the browser (FilePick.astro), so it imports nothing.
 */
export function fileSize(locale: string, bytes: number): string {
  const megabytes = bytes / (1024 * 1024);
  return megabytes >= 1
    ? `${new Intl.NumberFormat(locale, { maximumFractionDigits: 1 }).format(megabytes)} MB`
    : `${new Intl.NumberFormat(locale, { maximumFractionDigits: 0 }).format(Math.max(1, bytes / 1024))} KB`;
}
