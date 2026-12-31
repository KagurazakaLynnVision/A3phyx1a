export const WIKI_GRID_MD_BREAKPOINT_PX = 768;
export const WIKI_VIRTUAL_ROW_GAP_PX = 16;

export type WikiGridColumns = 1 | 2;

export function getWikiGridColumns(viewportWidth: number): WikiGridColumns {
  return viewportWidth >= WIKI_GRID_MD_BREAKPOINT_PX ? 2 : 1;
}

/**
 * Keep mounted cards well within <= 24 cards and <= 2,200 total DOM nodes
 * across desktop (2-col) and mobile 390px (1-col) viewports while leaving
 * comfortable offscreen buffer for fast scrolling and Tab focus transitions.
 */
export function getWikiVirtualOverscan(columns: WikiGridColumns): number {
  return columns === 2 ? 2 : 3;
}

export function getWikiRowEstimate(columns: WikiGridColumns): number {
  return columns === 2 ? 286 : 296;
}

export function getWikiRowCount(itemCount: number, columns: WikiGridColumns): number {
  if (itemCount <= 0) return 0;
  return Math.ceil(itemCount / columns);
}

export function getWikiRowSlice<T>(
  items: readonly T[],
  rowIndex: number,
  columns: WikiGridColumns,
): T[] {
  if (rowIndex < 0) return [];
  const start = rowIndex * columns;
  if (start >= items.length) return [];
  return items.slice(start, start + columns);
}

export function getWikiRowKey(
  items: readonly { id: string; name: string }[],
  rowIndex: number,
  columns: WikiGridColumns,
): string {
  const start = rowIndex * columns;
  const first = items[start];
  if (!first) return `${columns}:empty:${rowIndex}`;
  if (columns === 1) return `1:${first.id}:${first.name}`;
  const second = items[start + 1];
  return second
    ? `2:${first.id}:${first.name}|${second.id}:${second.name}`
    : `2:${first.id}:${first.name}|_`;
}

export function findWikiItemRowIndex(
  items: readonly { id: string }[],
  playerId: string,
  columns: WikiGridColumns,
): number {
  if (!playerId) return -1;
  const idx = items.findIndex((item) => item.id === playerId);
  return idx < 0 ? -1 : Math.floor(idx / columns);
}

export function computeScrollMarginOffset(
  containerRectTop: number,
  scrollElementRectTop: number,
  scrollElementScrollTop: number,
): number {
  const raw = Math.round(containerRectTop - scrollElementRectTop + scrollElementScrollTop);
  return Number.isFinite(raw) && raw > 0 ? raw : 0;
}

/**
 * When filters or sorting change while the user is scrolled past the list
 * header, reset scroll to the top of the container so the first results and
 * controls are immediately visible without jumping while already at top.
 */
export function shouldResetWikiScroll(currentScrollTop: number, scrollMargin: number): boolean {
  return currentScrollTop > Math.max(0, scrollMargin);
}
