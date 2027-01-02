"use client";

import { SortableContext, useSortable, verticalListSortingStrategy } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";
import clsx from "clsx";
import { Add, ArchiveBox, ArrowLeft, ArrowRight, Edit2, Menu as GripIcon, More, TickCircle } from "iconsax-reactjs";
import { useRef, useState } from "react";
import type { Board, Card, Column } from "@/lib/api";
import { useSubmit, type BoardActions } from "@/lib/data";
import { afterIdOf } from "@/lib/order";
import { Button, FormError, IconButton, Menu, MenuItem, NameDialog } from "../common";
import { Textarea } from "../ui/textarea";
import { SortableCard } from "./card-tile";

type Props = {
  column: Column;
  /** Các thẻ được hiện, có thể ít hơn `total` khi đang lọc. */
  cards: Card[]; total: number;
  board: Board; canEdit: boolean; actions: BoardActions; onOpenCard: (id: string) => void; onAdded: (card: Card) => void;
};

export function BoardColumn({ column, cards, total, board, canEdit, actions, onOpenCard, onAdded }: Props) {
  const [renaming, setRenaming] = useState(false);
  const { setNodeRef, setActivatorNodeRef, attributes, listeners, transform, transition, isDragging } = useSortable({
    id: column.id,
    data: { type: "column" },
    disabled: !canEdit,
  });

  const index = board.columns.findIndex((c) => c.id === column.id);
  const from = afterIdOf(board.columns, column.id);
  const moveLeft = () => actions.moveColumn(column.id, from, board.columns[index - 2]?.id ?? null);
  const moveRight = () => actions.moveColumn(column.id, from, board.columns[index + 1].id);

  return (
    <section
      ref={setNodeRef}
      aria-label={column.name}
      data-column={column.id}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={clsx("flex max-h-full w-72 shrink-0 flex-col rounded-lg bg-well", isDragging && "opacity-40")}
    >
      <header {...listeners} className={clsx("flex items-center gap-1 py-2 pr-2 pl-3", canEdit && "cursor-grab touch-manipulation")}>
        {canEdit && (
          <button
            ref={setActivatorNodeRef}
            type="button"
            {...attributes}
            aria-label={`Kéo cột ${column.name}`}
            aria-roledescription="cột kéo được"
            className="-ml-1.5 cursor-grab! rounded p-0.5 text-muted-foreground hover:text-ink"
          >
            <GripIcon aria-hidden className="size-4" />
          </button>
        )}
        <h2 className="min-w-0 truncate font-semibold" title={column.name}>{column.name}</h2>
        {column.isDone && <TickCircle role="img" aria-label="Cột hoàn thành" className="size-4 shrink-0 text-brand" />}
        <span className="ml-1 text-muted-foreground">{cards.length === total ? total : `${cards.length}/${total}`}</span>
        {canEdit && (
          <div className="ml-auto">
            <Menu trigger={<IconButton label={`Tùy chọn cột ${column.name}`}><More className="size-4.5" /></IconButton>}>
              <MenuItem icon={<Edit2 />} onSelect={() => setRenaming(true)}>Đổi tên</MenuItem>
              <MenuItem icon={<TickCircle />} onSelect={() => actions.send("PATCH", `/columns/${column.id}`, { done: !column.isDone })}>
                {column.isDone ? "Bỏ đánh dấu hoàn thành" : "Đánh dấu là cột hoàn thành"}
              </MenuItem>
              <MenuItem icon={<ArrowLeft />} disabled={index <= 0} onSelect={moveLeft}>Chuyển sang trái</MenuItem>
              <MenuItem icon={<ArrowRight />} disabled={index >= board.columns.length - 1} onSelect={moveRight}>Chuyển sang phải</MenuItem>
              <MenuItem icon={<ArchiveBox />} onSelect={() => actions.send("PATCH", `/columns/${column.id}`, { archived: true })}>Lưu trữ cột</MenuItem>
            </Menu>
          </div>
        )}
      </header>
      <SortableContext items={cards.map((c) => c.id)} strategy={verticalListSortingStrategy}>
        <ul className="flex min-h-3 flex-col gap-2 overflow-y-auto px-2 py-0.5">
          {cards.map((card) => <SortableCard key={card.id} card={card} board={board} canEdit={canEdit} onOpen={onOpenCard} />)}
        </ul>
      </SortableContext>
      <div className="p-2">{canEdit && <AddCard column={column} actions={actions} onAdded={onAdded} />}</div>
      {renaming && (
        <NameDialog
          title="Đổi tên cột" label="Tên cột" action="Lưu" max={50} initial={column.name} onClose={() => setRenaming(false)}
          onSave={(name) => actions.submit("PATCH", `/columns/${column.id}`, { name })}
        />
      )}
    </section>
  );
}

function AddCard({ column, actions, onAdded }: { column: Column; actions: BoardActions; onAdded: (card: Card) => void }) {
  const [open, setOpen] = useState(false);
  const input = useRef<HTMLTextAreaElement>(null);
  const form = useSubmit(async ({ title }) => {
    if (!title.trim()) return input.current?.focus();
    onAdded(await actions.submit<Card>("POST", `/columns/${column.id}/cards`, { title: title.trim() }));
    if (input.current) {
      input.current.value = ""; // giữ ô mở để nhập liền nhiều thẻ
      input.current.focus();
      input.current.scrollIntoView({ block: "nearest" });
    }
  });
  if (!open) {
    return <Button look="ghost" onClick={() => setOpen(true)} className="w-full justify-start!"><Add aria-hidden className="size-4" /> Thêm thẻ</Button>;
  }
  return (
    <form
      onSubmit={form.onSubmit}
      className="grid gap-2"
      onKeyDown={(e) => {
        if (e.key === "Escape") setOpen(false);
        // isComposing: đang gõ dấu bằng bộ gõ thì Enter chưa phải là gửi.
        if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing && e.target === input.current) {
          e.preventDefault();
          if (!form.pending) e.currentTarget.requestSubmit();
        }
      }}
    >
      <Textarea ref={input} name="title" aria-label={`Tiêu đề thẻ mới trong cột ${column.name}`} placeholder="Tiêu đề thẻ" rows={2} maxLength={200} autoFocus className="resize-none" />
      <FormError>{form.message ?? form.fields.title}</FormError>
      <div className="flex gap-2">
        <Button type="submit" pending={form.pending}>Thêm thẻ</Button>
        <Button look="ghost" onClick={() => setOpen(false)}>Đóng</Button>
      </div>
    </form>
  );
}
