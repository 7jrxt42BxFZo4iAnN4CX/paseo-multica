export function itemIdOf(item: unknown): string | null {
  if (!item || typeof item !== "object") return null;
  const id = (item as { id?: unknown }).id;
  if (typeof id === "string") return id;
  if (typeof id === "number") return String(id);
  return null;
}

/** Merge a polled first page with already loaded later pages without dropping them. */
export function mergePolledPage<T>(current: T[], firstPage: T[], pageSize: number, totalKnown: boolean): T[] {
  if (totalKnown) return firstPage;
  const headIds = new Set(firstPage.map(itemIdOf).filter((id): id is string => Boolean(id)));
  const tail = current.slice(pageSize).filter((item) => {
    const id = itemIdOf(item);
    return !id || !headIds.has(id);
  });
  return [...firstPage, ...tail];
}
