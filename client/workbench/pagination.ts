export function itemIdOf(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const id = (item as { id?: unknown }).id;
  if (typeof id === "string") return id;
  if (typeof id === "number") return String(id);
  return null;
}

/** Merge a polled first page with already loaded later pages without dropping them. */
export function mergePolledPage<T>(current: T[], firstPage: T[], _pageSize: number, totalKnown: boolean): T[] {
  if (totalKnown) return firstPage;
  const headIds = new Set(firstPage.map(itemIdOf).filter((id): id is string => Boolean(id)));
  // Keep every previously loaded item that is not already in the new first
  // page (including the old page-1 boundary item). `pageSize` is only a hint
  // for callers; never drop items that fell out of the refreshed head.
  const tail = current.filter((item) => {
    const id = itemIdOf(item);
    return !id || !headIds.has(id);
  });
  return [...firstPage, ...tail];
}
