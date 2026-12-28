"use client";

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { AlignLeft, Calendar, ChevronDown, ChevronsUp, ChevronUp, Equal } from "lucide-react";
import type { Board, Card, Priority } from "@/lib/api";
import { dueInfo, labelColors, priorityNames } from "@/lib/format";
import { Avatar } from "../ui";

const priorityIcons: Record<Exclude<Priority, "none">, { Icon: typeof Equal; color: string }> = {
  low: { Icon: ChevronDown, color: "text-sky-800" },
  medium: { Icon: Equal, color: "text-amber-800" },
  high: { Icon: ChevronUp, color: "text-orange-800" },
  urgent: { Icon: ChevronsUp, color: "text-danger" },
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
  return (
    <div className={clsx("grid gap-2 rounded-md bg-surface p-3", lifted ? "rotate-2 cursor-grabbing shadow-lift" : "shadow-card hover:ring-1 hover:ring-brand")}>
      {labels.length > 0 && <div className="flex flex-wrap gap-1">{labels.map((l) => <LabelChip key={l.id} {...l} />)}</div>}
      <p className="leading-snug break-words">{card.title}</p>
      {(due || priority || assignee || card.description) && (
        <div className="flex min-h-6 items-center gap-3 text-xs text-muted">
          {due && (
            <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap", due.tone === "late" && "font-semibold text-danger", due.tone === "soon" && "font-semibold text-amber-800")}>
              <Calendar aria-hidden className="size-3.5" />{due.text}
            </span>
          )}
          {priority && (
            <span className={clsx("inline-flex items-center gap-1 whitespace-nowrap", priority.color)}>
              <priority.Icon aria-hidden className="size-3.5" strokeWidth={2.5} />{priorityNames[card.priority]}
            </span>
          )}
          {card.description && <AlignLeft role="img" aria-label="Có mô tả" className="size-3.5" />}
          {assignee && <span className="ml-auto"><Avatar user={assignee} className="size-6 text-[10px]" /></span>}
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
