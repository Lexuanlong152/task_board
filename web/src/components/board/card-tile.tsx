"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { type Icon, ArrowDown2, ArrowUp2, Calendar, Danger, Message, Minus, Paperclip2, TaskSquare, TextalignLeft } from "iconsax-reactjs";
import type { Board, Card, Priority } from "@/lib/api";
import { dueInfo, labelColors, priorityNames } from "@/lib/format";
import { Avatar } from "../common";

export const priorityIcons: Record<Exclude<Priority, "none">, { Icon: Icon; color: string }> = {
  low: { Icon: ArrowDown2, color: "text-sky-800" },
  medium: { Icon: Minus, color: "text-amber-800" },
  high: { Icon: ArrowUp2, color: "text-orange-800" },
  urgent: { Icon: Danger, color: "text-danger" },
};

export function LabelChip({ name, color }: { name: string; color: string }) {
  return <span className={clsx("max-w-full truncate rounded px-1.5 py-0.5 text-xs font-medium", labelColors[color]?.chip)}>{name}</span>;
}

/** Phần nhìn của thẻ, dùng cho cả thẻ trong cột và thẻ đang được kéo. */
export function CardFace({ card, board, lifted }: { card: Card; board: Board; lifted?: boolean }) {
  const labels = board.labels.filter((l) => card.labelIds.includes(l.id));
  const assignee = board.members.find((m) => m.id === card.assigneeId);
  const done = !!board.columns.find((c) => c.id === card.columnId)?.isDone;
  const due = card.dueDate ? dueInfo(card.dueDate, done) : null;
  const priority = card.priority === "none" ? null : priorityIcons[card.priority];
  const counts = [
    { Icon: TaskSquare, label: `Đã xong ${card.checklistDone} trên ${card.checklistTotal} việc`, show: card.checklistTotal > 0, text: `${card.checklistDone}/${card.checklistTotal}` },
    { Icon: Message, label: `${card.commentCount} bình luận`, show: card.commentCount > 0, text: card.commentCount },
    { Icon: Paperclip2, label: `${card.attachmentCount} file đính kèm`, show: card.attachmentCount > 0, text: card.attachmentCount },
  ].filter((c) => c.show);
  return (
    <div className={clsx("grid gap-2 rounded-md bg-surface p-3", lifted ? "rotate-2 cursor-grabbing shadow-lift" : "shadow-card hover:ring-1 hover:ring-brand")}>
      {labels.length > 0 && <div className="flex flex-wrap gap-1">{labels.map((l) => <LabelChip key={l.id} {...l} />)}</div>}
      <p className="leading-snug break-words">{card.title}</p>
      {(due || priority || assignee || card.description || counts.length > 0) && (
        <div className="flex items-end gap-2 text-xs text-muted-foreground">
          <div className="flex min-h-6 min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
            {due && (
              <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap", due.tone === "late" && "font-semibold text-danger", due.tone === "soon" && "font-semibold text-amber-800")}>
                <Calendar aria-hidden className="size-3.5" />{due.text}
              </span>
            )}
            {priority && (
              <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap", priority.color)}>
                <priority.Icon aria-hidden className="size-3.5" />{priorityNames[card.priority]}
              </span>
            )}
            {card.description && <TextalignLeft role="img" aria-label="Có mô tả" className="size-3.5" />}
            {counts.map(({ Icon, label, text }) => (
              <span key={label} role="img" aria-label={label} title={label} className="inline-flex items-center gap-1 whitespace-nowrap">
                <Icon aria-hidden className="size-3.5" />{text}
              </span>
            ))}
          </div>
          {assignee && <Avatar user={assignee} className="size-6 text-[10px]" />}
        </div>
      )}
    </div>
  );
}

export function SortableCard({ card, board, canEdit, onOpen }: { card: Card; board: Board; canEdit: boolean; onOpen: (id: string) => void }) {
  const { setNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: card.id,
    data: { type: "card", columnId: card.columnId },
    disabled: !canEdit,
  });
  return (
    <li
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      {...attributes}
      {...listeners}
      role="button"
      tabIndex={0}
      aria-disabled={undefined}
      aria-roledescription={canEdit ? "thẻ kéo được" : undefined}
      data-card={card.id}
      onClick={() => onOpen(card.id)}
      onKeyDown={(event) => {
        if (event.key === "Enter" && !isDragging) {
          event.preventDefault();
          onOpen(card.id);
        } else listeners?.onKeyDown?.(event);
      }}
      className={clsx("touch-manipulation list-none rounded-md select-none", isDragging && "opacity-35")}
    >
      <CardFace card={card} board={board} />
    </li>
  );
}
