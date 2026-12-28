import type { Card } from "./api";

/** Đặt `item` ngay sau `afterId` (null = đầu danh sách). Mốc không còn thì đặt ở cuối. */
export function placeAfter<T extends { id: string }>(list: T[], item: T, afterId: string | null): T[] {
  const rest = list.filter((x) => x.id !== item.id);
  const anchor = rest.findIndex((x) => x.id === afterId);
  const at = afterId === null ? 0 : anchor < 0 ? rest.length : anchor + 1;
  return [...rest.slice(0, at), item, ...rest.slice(at)];
}

export function afterIdOf(list: { id: string }[], id: string): string | null {
  return list[list.findIndex((x) => x.id === id) - 1]?.id ?? null;
}

export const cardsIn = (cards: Card[], columnId: string) => cards.filter((c) => c.columnId === columnId);

export type Place = { columnId: string; afterId: string | null };

export function placeOf(cards: Card[], id: string): Place | null {
  const card = cards.find((c) => c.id === id);
  return card ? { columnId: card.columnId, afterId: afterIdOf(cardsIn(cards, card.columnId), id) } : null;
}

export function moveCard(cards: Card[], id: string, { columnId, afterId }: Place): Card[] {
  const card = cards.find((c) => c.id === id);
  if (!card) return cards;
  const others = cards.filter((c) => c.id !== id && c.columnId !== columnId);
  return [...others, ...placeAfter(cardsIn(cards, columnId), { ...card, columnId }, afterId)];
}
