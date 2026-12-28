"use client";

import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors,
  type Announcements, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent, type KeyboardCoordinateGetter, type UniqueIdentifier,
} from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Add, ArchiveBox, ArrowRotateLeft, Edit2, More } from "iconsax-reactjs";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import type { Board, CardConflict } from "@/lib/api";
import { useBoardActions } from "@/lib/data";
import { afterIdOf, cardsIn, moveCard, placeOf, type Place } from "@/lib/order";
import { Button, IconButton, Menu, MenuItem, NameDialog } from "../common";
import { ArchivedDialog } from "./archived-dialog";
import { CardDialog } from "./card-dialog";
import { CardFace } from "./card-tile";
import { BoardColumn } from "./column";

/**
 * Cột chỉ so với cột. Thẻ thì chọn cột trước (theo con trỏ, hoặc theo vị trí ngang khi dùng bàn
 * phím), rồi mới tìm thẻ gần nhất trong cột đó; nhờ vậy cột rỗng vẫn thả vào được và thẻ không
 * nhảy qua lại giữa hai cột.
 */
const detectCollision: CollisionDetection = (args) => {
  const columns = args.droppableContainers.filter((c) => c.data.current?.type === "column");
  if (args.active.data.current?.type === "column") return closestCenter({ ...args, droppableContainers: columns });

  const cards = args.droppableContainers.filter((c) => c.data.current?.type === "card");
  const inColumns = { ...args, droppableContainers: columns };
  const middle = args.pointerCoordinates?.x ?? args.collisionRect.left + args.collisionRect.width / 2;
  const distance = (id: UniqueIdentifier) => {
    const rect = args.droppableRects.get(id);
    return rect ? Math.abs(rect.left + rect.width / 2 - middle) : Infinity;
  };
  const column = pointerWithin(inColumns)[0] ?? columns.map((c) => ({ id: c.id })).sort((a, b) => distance(a.id) - distance(b.id))[0];
  if (!column) return [];
  const near = closestCenter({ ...args, droppableContainers: cards.filter((c) => c.data.current?.columnId === column.id) });
  return near.length ? near : [column];
};

/** Mũi tên trái/phải đưa thẻ sang đúng cột kế bên; các hướng khác dùng cách tính của dnd-kit. */
const keyboardCoordinates: KeyboardCoordinateGetter = (event, args) => {
  const { active, droppableContainers, droppableRects, collisionRect } = args.context;
  const step = { ArrowLeft: -1, ArrowRight: 1 }[event.code];
  if (!step || !collisionRect || active?.data.current?.type !== "card") return sortableKeyboardCoordinates(event, args);
  event.preventDefault();
  const middle = collisionRect.left + collisionRect.width / 2;
  const next = droppableContainers
    .getEnabled()
    .filter((c) => c.data.current?.type === "column")
    .flatMap((c) => droppableRects.get(c.id) ?? [])
    .filter((rect) => (step > 0 ? rect.left > middle : rect.right < middle))
    .sort((a, b) => step * (a.left - b.left))[0];
  return next && { x: next.left + (next.width - collisionRect.width) / 2, y: args.currentCoordinates.y };
};

type Drag = { type: "card" | "column"; id: string; cards: Board["cards"] };

export function BoardView({ data }: { data: Board }) {
  const boardId = data.board.id;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dialog, setDialog] = useState<"rename" | "archived" | "column" | null>(null);
  const [conflict, setConflict] = useState<CardConflict | null>(null);
  const openId = useSearchParams().get("card");

  // Thẻ đang mở nằm trên URL để gửi link được và nút Back đóng được thẻ.
  const openCard = (id: string | null) => {
    if (id !== openId) window.history.pushState(null, "", id ? `?card=${id}` : window.location.pathname);
  };
  const actions = useBoardActions(boardId, (c) => {
    setConflict(c);
    openCard(c.current.id);
  });

  const board = drag ? { ...data, cards: drag.cards } : data;
  const canEdit = data.role !== "viewer" && !data.board.archivedAt;
  const canManage = data.role === "owner" || data.role === "admin";

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 8 } }),
    useSensor(KeyboardSensor, {
      coordinateGetter: keyboardCoordinates,
      keyboardCodes: { start: ["Space"], cancel: ["Escape"], end: ["Space", "Enter"] },
    }),
  );

  function onDragStart({ active }: DragStartEvent) {
    setDrag({ type: active.data.current?.type, id: String(active.id), cards: data.cards });
  }

  /** Vị trí thẻ sẽ rơi vào, tính từ phần tử đang nằm dưới thẻ. */
  function target(cards: Board["cards"], { active, over }: DragOverEvent | DragEndEvent): Place | null {
    const id = String(active.id);
    const current = placeOf(cards, id);
    if (!over || !current || over.id === active.id) return current;
    if (over.data.current?.type === "column") {
      if (over.id === current.columnId) return current;
      return { columnId: String(over.id), afterId: cardsIn(cards, String(over.id)).at(-1)?.id ?? null };
    }
    const overCard = cards.find((c) => c.id === over.id);
    if (!overCard) return current;
    const siblings = cardsIn(cards, overCard.columnId);
    const overIndex = siblings.indexOf(overCard);
    let below: boolean;
    if (overCard.columnId === current.columnId) {
      below = siblings.findIndex((c) => c.id === id) < overIndex;
    } else {
      const top = active.rect.current.translated?.top ?? 0;
      below = top > over.rect.top + over.rect.height / 2;
    }
    return { columnId: overCard.columnId, afterId: below ? overCard.id : afterIdOf(siblings, overCard.id) };
  }

  function onDragOver(event: DragOverEvent) {
    setDrag((now) => {
      if (now?.type !== "card") return now;
      const to = target(now.cards, event);
      const from = placeOf(now.cards, now.id);
      // Trong cùng một cột, dnd-kit tự dời chỗ; chỉ cần đổi dữ liệu khi sang cột khác.
      return to && from && to.columnId !== from.columnId ? { ...now, cards: moveCard(now.cards, now.id, to) } : now;
    });
  }

  function onDragEnd(event: DragEndEvent) {
    setDrag(null);
    if (event.activatorEvent instanceof KeyboardEvent) {
      // Sang cột khác thì thẻ được dựng lại, nên phải tự đưa tiêu điểm về đúng thẻ.
      setTimeout(() => document.querySelector<HTMLElement>(`[data-card="${event.active.id}"]`)?.focus(), 50);
    }
    if (!drag || !event.over) return;
    if (drag.type === "card") {
      const from = placeOf(data.cards, drag.id);
      const to = target(drag.cards, event);
      if (from && to && (from.columnId !== to.columnId || from.afterId !== to.afterId)) void actions.moveCard(drag.id, from, to);
      return;
    }
    const oldIndex = data.columns.findIndex((c) => c.id === drag.id);
    const newIndex = data.columns.findIndex((c) => c.id === event.over?.id);
    if (oldIndex < 0 || newIndex < 0 || oldIndex === newIndex) return;
    const to = newIndex > oldIndex ? data.columns[newIndex].id : (data.columns[newIndex - 1]?.id ?? null);
    void actions.moveColumn(drag.id, afterIdOf(data.columns, drag.id), to);
  }

  const nameOf = (id: string | number) =>
    data.cards.find((c) => c.id === id)?.title ?? data.columns.find((c) => c.id === id)?.name ?? "";
  const announcements: Announcements = {
    onDragStart: ({ active }) => `Đã nhấc ${nameOf(active.id)}.`,
    onDragOver: ({ active, over }) => (over && over.id !== active.id ? `${nameOf(active.id)} đang ở cạnh ${nameOf(over.id)}.` : undefined),
    onDragEnd: ({ active }) => `Đã thả ${nameOf(active.id)}.`,
    onDragCancel: ({ active }) => `Đã hủy, ${nameOf(active.id)} về chỗ cũ.`,
  };

  const draggedCard = drag?.type === "card" ? board.cards.find((c) => c.id === drag.id) : undefined;
  const draggedColumn = drag?.type === "column" ? board.columns.find((c) => c.id === drag.id) : undefined;
  const shownCard = board.cards.find((c) => c.id === openId);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 pb-3 sm:px-6">
        <div className="min-w-0">
          <Link href={`/workspaces/${data.board.workspaceId}`} className="text-muted-foreground hover:text-ink hover:underline">{data.board.workspaceName}</Link>
          <h1 className="truncate text-xl font-semibold" title={data.board.name}>{data.board.name}</h1>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button look="ghost" onClick={() => setDialog("archived")}><ArchiveBox aria-hidden className="size-4" /> Đã lưu trữ</Button>
          {canManage && (
            <Menu trigger={<IconButton label="Tùy chọn bảng"><More className="size-5" /></IconButton>}>
              <MenuItem icon={<Edit2 />} onSelect={() => setDialog("rename")}>Đổi tên bảng</MenuItem>
              <MenuItem
                icon={data.board.archivedAt ? <ArrowRotateLeft /> : <ArchiveBox />}
                onSelect={() => actions.send("PATCH", `/boards/${boardId}`, { archived: !data.board.archivedAt })}
              >
                {data.board.archivedAt ? "Khôi phục bảng" : "Lưu trữ bảng"}
              </MenuItem>
            </Menu>
          )}
        </div>
        {(data.board.archivedAt || data.role === "viewer") && (
          <p className="w-full rounded-md bg-well px-3 py-2">
            {data.board.archivedAt ? "Bảng này đang được lưu trữ nên chỉ xem được." : "Bạn là người xem nên không thể sửa bảng này."}
          </p>
        )}
      </div>

      <DndContext
        id={boardId}
        sensors={sensors}
        collisionDetection={detectCollision}
        onDragStart={onDragStart}
        onDragOver={onDragOver}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDrag(null)}
        accessibility={{
          announcements,
          screenReaderInstructions: { draggable: "Nhấn phím cách để nhấc lên, dùng phím mũi tên để di chuyển, nhấn phím cách lần nữa để thả, hoặc Escape để hủy." },
        }}
      >
        <div className="flex min-h-0 flex-1 items-start gap-3 overflow-x-auto px-4 pb-4 sm:px-6">
          <SortableContext items={board.columns.map((c) => c.id)} strategy={horizontalListSortingStrategy}>
            {board.columns.map((column) => (
              <BoardColumn
                key={column.id} column={column} cards={cardsIn(board.cards, column.id)} board={board}
                canEdit={canEdit} actions={actions} onOpenCard={openCard}
              />
            ))}
          </SortableContext>
          {canEdit && (
            <Button look="ghost" onClick={() => setDialog("column")} className="min-h-12 w-72 shrink-0 justify-start! bg-well/60">
              <Add aria-hidden className="size-4" /> Thêm cột
            </Button>
          )}
        </div>
        <DragOverlay>
          {draggedCard && <CardFace card={draggedCard} board={board} lifted />}
          {draggedColumn && (
            <div className="w-72 cursor-grabbing rounded-lg bg-well p-3 shadow-lift">
              <p className="truncate font-semibold">{draggedColumn.name}</p>
              <p className="mt-1 text-muted-foreground">{cardsIn(board.cards, draggedColumn.id).length} thẻ</p>
            </div>
          )}
        </DragOverlay>
      </DndContext>

      {shownCard && (
        <CardDialog
          key={shownCard.id} card={shownCard} board={data} canEdit={canEdit} actions={actions}
          conflict={conflict?.current.id === shownCard.id ? conflict : null}
          clearConflict={() => setConflict(null)}
          onClose={() => openCard(null)}
        />
      )}
      {dialog === "archived" && <ArchivedDialog boardId={boardId} canEdit={canEdit} actions={actions} onClose={() => setDialog(null)} />}
      {dialog === "rename" && (
        <NameDialog
          title="Đổi tên bảng" label="Tên bảng" action="Lưu" max={80} initial={data.board.name} onClose={() => setDialog(null)}
          onSave={(name) => actions.submit("PATCH", `/boards/${boardId}`, { name })}
        />
      )}
      {dialog === "column" && (
        <NameDialog
          title="Thêm cột" label="Tên cột" action="Thêm cột" max={50} onClose={() => setDialog(null)}
          onSave={(name) => actions.submit("POST", `/boards/${boardId}/columns`, { name })}
        />
      )}
    </div>
  );
}
