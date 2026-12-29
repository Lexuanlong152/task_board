import type { Member, Person } from "./api";

const token = "<@([0-9a-f-]{36})>";

/**
 * Tên hiện sau dấu @ của từng người, không ai trùng ai: người trùng tên thì kèm email, người đã rời
 * nhóm thì ghi rõ. Nhờ vậy chữ trong ô nhập luôn đổi ngược lại được thành đúng người.
 */
export function mentionNames(members: Member[], people: Person[] = []): Map<string, string> {
  const names = new Map<string, string>();
  for (const p of people) names.set(p.id, `${p.name} (đã rời nhóm)`);
  for (const m of members) {
    const shared = members.some((o) => o.id !== m.id && o.name === m.name);
    names.set(m.id, shared ? `${m.name} (${m.email})` : m.name);
  }
  return names;
}

/** Từ nội dung lưu trên server ra chữ trong ô nhập. */
export const toText = (body: string, names: Map<string, string>) =>
  body.replace(new RegExp(token, "g"), (whole, id: string) => (names.has(id) ? `@${names.get(id)}` : whole));

/** Từ chữ trong ô nhập ra nội dung lưu trên server. */
export function toBody(text: string, names: Map<string, string>) {
  const ids = new Map([...names].map(([id, name]) => [name, id]));
  // Tên dài thử trước, để "@An Bình" không bị hiểu thành "@An".
  const options = [...ids.keys()].sort((a, b) => b.length - a.length).map((n) => n.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  if (options.length === 0) return text;
  return text.replace(new RegExp(`(?<![\\p{L}\\p{N}])@(${options.join("|")})(?![\\p{L}\\p{N}])`, "gu"), (_, name: string) => `<@${ids.get(name)}>`);
}

export type Part = { kind: "text" | "mention" | "link"; text: string };

/** Tách nội dung bình luận thành chữ thường, tên được nhắc và đường link. */
export function parts(body: string, names: Map<string, string>): Part[] {
  return body.split(new RegExp(`(${token.replace("(", "(?:")}|https?://[^\\s<>"]+)`)).filter(Boolean).map((text): Part => {
    const id = text.match(new RegExp(`^${token}$`))?.[1];
    if (id) return { kind: "mention", text: `@${names.get(id) ?? "không rõ"}` };
    return { kind: /^https?:\/\//.test(text) ? "link" : "text", text };
  });
}

/** Bỏ dấu để gõ "@hoai" cũng tìm được "Hoài". */
const fold = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/gi, "d").toLowerCase();

/** Phần đang gõ dở sau dấu @ ngay trước con trỏ, và những người khớp với nó. */
export function mentionAt(text: string, caret: number, members: Member[]) {
  const typed = text.slice(0, caret).match(/(?:^|[^\p{L}\p{N}])@([^@\n]{0,60})$/u)?.[1];
  if (typed === undefined) return null;
  const query = fold(typed);
  const found = members.filter((m) => ` ${fold(m.name)} `.includes(` ${query}`)).slice(0, 6);
  return found.length ? { start: caret - typed.length - 1, found } : null;
}
