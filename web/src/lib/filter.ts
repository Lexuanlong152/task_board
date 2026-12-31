import type { Board, Card, Priority } from "./api";
import { daysUntil } from "./format";
import { fold } from "./text";

export const dueNames = { late: "Trễ hạn", today: "Hôm nay", week: "Trong 7 ngày tới", none: "Không có hạn" };
export type Due = keyof typeof dueNames;
export const unassigned = "none";

/** Trong một nhóm chỉ cần khớp một lựa chọn; giữa các nhóm thì phải khớp tất cả. */
export type Filter = { text: string; labels: string[]; people: string[]; dues: Due[]; priorities: Priority[] };

export const noFilter: Filter = { text: "", labels: [], people: [], dues: [], priorities: [] };

/** Số lựa chọn đang bật, không tính ô chữ. */
export const choices = (f: Filter) => f.labels.length + f.people.length + f.dues.length + f.priorities.length;
export const isFiltering = (f: Filter) => choices(f) > 0 || f.text.trim() !== "";

const params: Record<Exclude<keyof Filter, "text">, string> = { labels: "label", people: "who", dues: "due", priorities: "priority" };

/** Đọc bộ lọc từ URL. Nhãn hay người không còn trong bảng bị bỏ, nếu không bảng sẽ trống mà không rõ vì sao. */
export function readFilter(search: URLSearchParams, board: Board): Filter {
  return clean({
    text: search.get("q") ?? "",
    labels: search.getAll(params.labels),
    people: search.getAll(params.people),
    dues: search.getAll(params.dues) as Due[],
    priorities: search.getAll(params.priorities) as Priority[],
  }, board);
}

export function clean(f: Filter, board: Board): Filter {
  return {
    text: f.text,
    labels: f.labels.filter((id) => board.labels.some((l) => l.id === id)),
    people: f.people.filter((id) => id === unassigned || board.members.some((m) => m.id === id)),
    dues: f.dues.filter((d) => Object.hasOwn(dueNames, d)),
    priorities: f.priorities.filter((p) => ["none", "low", "medium", "high", "urgent"].includes(p)),
  };
}

/** Ghi bộ lọc vào URL, giữ nguyên các tham số khác. */
export function writeFilter(search: URLSearchParams, f: Filter) {
  if (f.text.trim()) search.set("q", f.text.trim());
  else search.delete("q");
  for (const [key, name] of Object.entries(params) as [keyof typeof params, string][]) {
    search.delete(name);
    for (const value of f[key]) search.append(name, value);
  }
}

function matchesDue(card: Card, due: Due, done: boolean, now: Date) {
  if (!card.dueDate) return due === "none";
  if (due === "none" || done) return false; // việc đã xong thì không còn gấp nữa
  const days = daysUntil(card.dueDate, now);
  if (due === "late") return days < 0;
  if (due === "today") return days === 0;
  return days >= 0 && days <= 7;
}

export function matcher(f: Filter, board: Board, now = new Date()) {
  const words = fold(f.text).split(/\s+/).filter(Boolean);
  const done = new Set(board.columns.filter((c) => c.isDone).map((c) => c.id));
  return (card: Card) => {
    if (f.labels.length && !f.labels.some((id) => card.labelIds.includes(id))) return false;
    if (f.people.length && !f.people.includes(card.assigneeId ?? unassigned)) return false;
    if (f.priorities.length && !f.priorities.includes(card.priority)) return false;
    if (f.dues.length && !f.dues.some((d) => matchesDue(card, d, done.has(card.columnId), now))) return false;
    if (!words.length) return true;
    const text = fold(`${card.title} ${card.description}`);
    return words.every((w) => text.includes(w));
  };
}
