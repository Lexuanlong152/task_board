"use client";

import { Fragment, type ReactNode } from "react";
import type { Activity, Person } from "@/lib/api";
import { useActivity } from "@/lib/data";
import { fullTime, priorityNames } from "@/lib/format";
import { Avatar, Button, Dialog, Loading, LoadError } from "../common";

const day = (date: string | null) => date?.split("-").reverse().map(Number).join("/");
const list = (names: string[]) => names.map((n) => `“${n}”`).join(", ");

type Names = { person: (id?: string | null) => string; column: (id?: string) => string };

/** Những gì đã đổi trong một lần sửa thẻ. Dòng ghi từ trước chỉ biết trường nào đổi, không biết giá trị. */
function changesOf({ changes = {} }: Activity["data"], names: Names): string[] {
  const out: string[] = [];
  const { title, description, assigneeId, dueDate, priority, labelIds } = changes;
  if (title) out.push(title.from === undefined ? "đổi tên" : `đổi tên từ “${title.from}” thành “${title.to}”`);
  if (description) out.push("sửa mô tả");
  if (assigneeId) {
    if (assigneeId.to === undefined) out.push("đổi người phụ trách");
    else out.push(assigneeId.to ? `giao cho ${names.person(assigneeId.to)}` : `không giao cho ${names.person(assigneeId.from)} nữa`);
  }
  if (dueDate) {
    if (dueDate.to === undefined) out.push("đổi hạn chót");
    else if (!dueDate.to) out.push(`xóa hạn chót ${day(dueDate.from ?? null)}`);
    else out.push(dueDate.from ? `đổi hạn chót từ ${day(dueDate.from)} sang ${day(dueDate.to)}` : `đặt hạn chót ${day(dueDate.to)}`);
  }
  if (priority) {
    const name = (v?: string | null) => priorityNames[v as keyof typeof priorityNames]?.toLowerCase();
    if (!priority.to) out.push("đổi mức ưu tiên");
    else if (priority.to === "none") out.push("bỏ mức ưu tiên");
    else out.push(priority.from === "none" ? `đặt ưu tiên ${name(priority.to)}` : `đổi ưu tiên từ ${name(priority.from)} sang ${name(priority.to)}`);
  }
  if (labelIds) {
    if (labelIds.added?.length) out.push(`gắn nhãn ${list(labelIds.added)}`);
    if (labelIds.removed?.length) out.push(`gỡ nhãn ${list(labelIds.removed)}`);
    if (!labelIds.added) out.push("đổi nhãn");
  }
  return out;
}

/** Phần sau tên người làm. `card` rỗng khi đang xem lịch sử của chính thẻ đó. */
function sentence({ action, data, cardTitle }: Activity, card: ReactNode, names: Names): ReactNode {
  const onCard = card && <> trong thẻ {card}</>;
  switch (action) {
    case "board.created": return `đã tạo dự án “${data.name}”`;
    case "board.renamed": return `đã đổi tên dự án thành “${data.name}”`;
    case "board.archived": return "đã lưu trữ dự án";
    case "board.restored": return "đã khôi phục dự án";
    case "column.created": return `đã thêm cột “${data.name}”`;
    case "column.renamed": return `đã đổi tên một cột thành “${data.name}”`;
    case "column.done_changed": return `đã ${data.done ? "đánh dấu" : "bỏ đánh dấu"} cột “${names.column(data.columnId)}” là cột hoàn thành`;
    case "column.archived": return `đã lưu trữ cột “${names.column(data.columnId)}”`;
    case "column.restored": return `đã khôi phục cột “${names.column(data.columnId)}”`;
    case "column.deleted": return `đã xóa vĩnh viễn cột “${data.name}”${data.cards ? ` cùng ${data.cards} thẻ` : ""}`;
    case "card.deleted": return `đã xóa vĩnh viễn thẻ “${data.title}”`;
    case "card.created": return <>đã tạo thẻ {card ?? (data.title === cardTitle ? "" : `“${data.title}” `)} trong cột “{names.column(data.columnId)}”</>;
    case "card.moved": return <>đã chuyển thẻ {card} từ “{names.column(data.from)}” sang “{names.column(data.to)}”</>;
    case "card.archived": return <>đã lưu trữ thẻ {card}</>;
    case "card.restored": return <>đã khôi phục thẻ {card}</>;
    case "card.updated": {
      const changes = changesOf(data, names).join(", ");
      if (card) return <>đã sửa thẻ {card}{changes && `: ${changes}`}</>;
      return `đã ${changes || "sửa thẻ"}`;
    }
    case "checklist.added": return <>đã thêm việc “{data.text}”{onCard}</>;
    case "checklist.toggled": return <>đã {data.done ? "làm xong" : "mở lại"} việc “{data.text}”{onCard}</>;
    case "checklist.deleted": return <>đã xóa việc “{data.text}”{onCard}</>;
    case "comment.added": return <>đã bình luận{onCard}</>;
    case "comment.deleted": return <>đã xóa một bình luận{onCard}</>;
    case "attachment.added": return <>đã đính kèm file “{data.name}”{onCard}</>;
    case "attachment.deleted": return <>đã xóa file “{data.name}”{onCard}</>;
    default: return <>đã thay đổi dự án{onCard}</>;
  }
}

function dayName(at: string) {
  const date = new Date(at);
  const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const ago = Math.round((midnight(new Date()) - midnight(date)) / 86_400_000);
  if (ago === 0) return "Hôm nay";
  if (ago === 1) return "Hôm qua";
  const year = date.getFullYear() === new Date().getFullYear() ? undefined : "numeric";
  const text = date.toLocaleDateString("vi-VN", { weekday: "long", day: "numeric", month: "numeric", year });
  return text[0].toUpperCase() + text.slice(1);
}

/** Lịch sử của cả bảng, hoặc của một thẻ khi có `cardId`. `openCard` nhận mã các thẻ còn mở ra được. */
export function ActivityList({ boardId, cardId, openCard }: { boardId: string; cardId?: string; openCard?: { ids: Set<string>; open: (id: string) => void } }) {
  const { data, error, refetch, hasNextPage, fetchNextPage, isFetchingNextPage } = useActivity(boardId, cardId);
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;

  const people = new Map<string, Person>(data.pages.flatMap((p) => p.people).map((p) => [p.id, p]));
  const columns = new Map(data.pages.flatMap((p) => p.columns).map((c) => [c.id, c.name]));
  const names: Names = {
    person: (id) => (id && people.get(id)?.name) || "một người",
    column: (id) => (id && columns.get(id)) || "không rõ",
  };
  const items = data.pages.flatMap((p) => p.items);
  if (items.length === 0) return <p className="text-muted-foreground">Chưa có hoạt động nào.</p>;

  return (
    <div className="grid grid-cols-1 gap-3">
      <ol className="grid grid-cols-1 gap-3">
        {items.map((item, i) => {
          const actor = item.actorId ? people.get(item.actorId) : undefined;
          const heading = dayName(item.createdAt);
          const id = item.cardId;
          const card = cardId || !id ? null
            : openCard?.ids.has(id) ? <CardLink href={`/boards/${boardId}?card=${id}`} open={() => openCard.open(id)}>{item.cardTitle}</CardLink>
            : <span className="font-medium">{item.cardTitle}</span>;
          return (
            <Fragment key={item.id}>
              {(i === 0 || heading !== dayName(items[i - 1].createdAt)) && <li className="font-semibold not-first:mt-2">{heading}</li>}
              <li className="flex gap-2.5">
                {actor ? <Avatar user={actor} /> : <span aria-hidden className="size-7 shrink-0 rounded-full bg-well" />}
                <p className="min-w-0 flex-1 pt-1 break-words">
                  <span className="font-medium">{actor?.name ?? "Tài khoản đã xóa"}</span> {sentence(item, card, names)}
                </p>
                <time dateTime={item.createdAt} title={fullTime(item.createdAt)} className="shrink-0 pt-1.5 text-xs text-muted-foreground tabular-nums">
                  {new Date(item.createdAt).toLocaleTimeString("vi-VN", { hour: "2-digit", minute: "2-digit" })}
                </time>
              </li>
            </Fragment>
          );
        })}
      </ol>
      {error && <p role="alert" className="text-danger">Chưa tải được phần mới nhất. Hãy thử lại.</p>}
      {hasNextPage && <Button look="secondary" pending={isFetchingNextPage} onClick={() => fetchNextPage()} className="justify-self-start">Xem cũ hơn</Button>}
    </div>
  );
}

/** Là link thật để mở được ở tab mới; bấm thường thì mở thẻ ngay trên bảng, không phải tải trang. */
function CardLink({ href, open, children }: { href: string; open: () => void; children: ReactNode }) {
  return (
    <a
      href={href}
      onClick={(e) => {
        if (e.ctrlKey || e.metaKey || e.shiftKey) return;
        e.preventDefault();
        open();
      }}
      className="font-medium underline decoration-muted-foreground/50 underline-offset-2 hover:decoration-ink"
    >
      {children}
    </a>
  );
}

export function ActivityDialog({ boardId, openCard, onClose }: { boardId: string; openCard: { ids: Set<string>; open: (id: string) => void }; onClose: () => void }) {
  return (
    <Dialog title="Hoạt động" size="lg" onClose={onClose}>
      <ActivityList boardId={boardId} openCard={openCard} />
    </Dialog>
  );
}
