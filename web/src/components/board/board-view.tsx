"use client";

import {
  closestCenter, DndContext, DragOverlay, KeyboardSensor, MouseSensor, pointerWithin, TouchSensor, useSensor, useSensors,
  type Announcements, type CollisionDetection, type DragEndEvent, type DragOverEvent, type DragStartEvent, type KeyboardCoordinateGetter, type UniqueIdentifier,
} from "@dnd-kit/core";
import { horizontalListSortingStrategy, SortableContext, sortableKeyboardCoordinates } from "@dnd-kit/sortable";
import { Add, ArchiveBox, ArrowRotateLeft, Chart2, Clock, Edit2, More, Tag } from "iconsax-reactjs";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { useEffect, useEffectEvent, useState } from "react";
import { toast } from "sonner";
import type { Board, CardConflict } from "@/lib/api";
import { useBoardActions, useBoards, useMe, useOpened } from "@/lib/data";
import { clean, matcher, readFilter, writeFilter } from "@/lib/filter";
import { useLiveBoard } from "@/lib/live";
import { afterIdOf, cardsIn, moveCard, placeOf, type Place } from "@/lib/order";
import { Avatar, Button, IconButton, Menu, MenuItem, NameDialog } from "../common";
import { StarButton } from "../board-link";
import { ActivityDialog } from "./activity";
import { ArchivedDialog } from "./archived-dialog";
import { CardDialog } from "./card-dialog";
import { CardFace } from "./card-tile";
import { BoardColumn } from "./column";
import { FilterBar } from "./filter-bar";
import { LabelsDialog } from "./labels-dialog";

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

/**
 * Trong lúc kéo, thẻ làm mốc có thể đã bị người khác chuyển đi. Khi đó lấy thẻ gần nhất phía trên mà
 * vẫn còn trong cột, để thẻ rơi đúng chỗ người dùng nhìn thấy thay vì bị server từ chối.
 */
function stillThere(now: Board["cards"], drag: Drag, to: Place): Place {
  const real = new Set(cardsIn(now, to.columnId).map((c) => c.id));
  const seen = cardsIn(drag.cards, to.columnId).filter((c) => c.id !== drag.id);
  const above = seen.slice(0, seen.findIndex((c) => c.id === to.afterId) + 1).reverse();
  return { ...to, afterId: above.find((c) => real.has(c.id))?.id ?? null };
}

/** Địa chỉ hiện tại sau khi đổi vài tham số, giữ nguyên các tham số khác. */
function urlWith(change: (params: URLSearchParams) => void) {
  const params = new URLSearchParams(window.location.search);
  change(params);
  return window.location.pathname + (params.size ? `?${params}` : "");
}

type Drag = { type: "card" | "column"; id: string; cards: Board["cards"] };

/** `fetching`: đang tải bản mới hơn của bảng, nên thẻ chưa thấy có thể chỉ là chưa tải tới. */
export function BoardView({ data, fetching }: { data: Board; fetching: boolean }) {
  const boardId = data.board.id;
  const [drag, setDrag] = useState<Drag | null>(null);
  const [dialog, setDialog] = useState<"rename" | "archived" | "activity" | "column" | "labels" | null>(null);
  const [conflict, setConflict] = useState<CardConflict | null>(null);
  const params = useSearchParams();
  const openId = params.get("card");
  const [chosen, setFilter] = useState(() => readFilter(params, data));
  const live = useLiveBoard(boardId);
  const me = useMe().data;
  const shortcut = useBoards().data?.find((b) => b.id === boardId); // bảng đã lưu trữ thì không có
  useOpened(data.board);
  const others = data.members.filter((m) => m.id !== me?.id && live.viewers.includes(m.id));

  // Thẻ đang mở nằm trên URL để gửi link được và nút Back đóng được thẻ.
  const openCard = (id: string | null) => {
    if (id !== openId) window.history.pushState(null, "", urlWith((p) => (id ? p.set("card", id) : p.delete("card"))));
  };

  // Bộ lọc cũng được chép lên URL để tải lại trang hay gửi link vẫn còn. Đợi gõ xong mới chép vì trình
  // duyệt giới hạn số lần đổi URL; chép lại cả khi mở thẻ khác, vì link tới thẻ không mang theo bộ lọc.
  useEffect(() => {
    const timer = setTimeout(() => {
      const url = urlWith((p) => writeFilter(p, chosen));
      if (url !== window.location.pathname + window.location.search) window.history.replaceState(null, "", url);
    }, 300);
    return () => clearTimeout(timer);
  }, [chosen, openId]);
  const actions = useBoardActions(boardId, (c) => {
    setConflict(c);
    openCard(c.current.id);
  });

  const board = drag ? { ...data, cards: drag.cards } : data;
  const filter = clean(chosen, data);
  const matches = matcher(filter, board);
  // Thẻ đang kéo luôn được hiện: đi ngang cột hoàn thành nó có thể tạm thời không còn khớp.
  const shown = board.cards.filter((c) => c.id === drag?.id || matches(c));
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
      const aimed = target(drag.cards, event);
      const to = aimed && stillThere(data.cards, drag, aimed);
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

  const missing = openId !== null && !fetching && !data.cards.some((c) => c.id === openId);
  const closeMissing = useEffectEvent(() => {
    // Tự mình lưu trữ thẻ thì URL đã đổi rồi, chỉ là React chưa kịp vẽ lại.
    if (new URLSearchParams(window.location.search).get("card") !== openId) return;
    toast.info("Thẻ này không còn trong dự án, có thể vừa được lưu trữ.");
    window.history.replaceState(null, "", urlWith((p) => p.delete("card")));
  });
  useEffect(() => {
    if (missing) closeMissing();
  }, [missing]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 pt-4 pb-3 sm:px-6">
        <div className="min-w-0">
          <Link href={`/workspaces/${data.board.workspaceId}`} className="text-muted-foreground hover:text-ink hover:underline">{data.board.workspaceName}</Link>
          <div className="flex items-center gap-1">
            <h1 className="truncate text-xl font-semibold" title={data.board.name}>{data.board.name}</h1>
            {shortcut && <StarButton board={shortcut} />}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          {live.offline && <p role="status" className="mr-2 text-danger">Mất kết nối, đang thử lại</p>}
          {others.length > 0 && (
            <ul aria-label="Đang cùng xem" className="mr-2 flex -space-x-1.5">
              {others.slice(0, 5).map((m) => <li key={m.id} className="flex rounded-full ring-2 ring-surface"><Avatar user={m} className="size-8 text-xs" /></li>)}
              {others.length > 5 && (
                <li title={others.slice(5).map((m) => m.name).join(", ")} className="flex size-8 items-center justify-center rounded-full bg-well text-xs font-semibold ring-2 ring-surface">
                  +{others.length - 5}
                </li>
              )}
            </ul>
          )}
          <Link href={`/boards/${boardId}/stats`} aria-label="Thống kê" title="Thống kê" className="inline-flex min-h-9 items-center gap-2 rounded-md px-2.5 font-medium text-muted-foreground transition-colors hover:bg-ink/8 hover:text-ink"><Chart2 aria-hidden className="size-4" /> <span className="hidden lg:inline">Thống kê</span></Link>
          <Button look="ghost" aria-label="Hoạt động" title="Hoạt động" onClick={() => setDialog("activity")} className="px-2.5!"><Clock aria-hidden className="size-4" /> <span className="hidden lg:inline">Hoạt động</span></Button>
          <Button look="ghost" aria-label="Đã lưu trữ" title="Đã lưu trữ" onClick={() => setDialog("archived")} className="px-2.5!"><ArchiveBox aria-hidden className="size-4" /> <span className="hidden lg:inline">Đã lưu trữ</span></Button>
          {canManage && (
            <Menu trigger={<IconButton label="Tùy chọn dự án"><More className="size-5" /></IconButton>}>
              <MenuItem icon={<Edit2 />} onSelect={() => setDialog("rename")}>Đổi tên dự án</MenuItem>
              {!data.board.archivedAt && <MenuItem icon={<Tag />} onSelect={() => setDialog("labels")}>Quản lý nhãn</MenuItem>}
              <MenuItem
                icon={data.board.archivedAt ? <ArrowRotateLeft /> : <ArchiveBox />}
                onSelect={() => actions.send("PATCH", `/boards/${boardId}`, { archived: !data.board.archivedAt })}
              >
                {data.board.archivedAt ? "Khôi phục dự án" : "Lưu trữ dự án"}
              </MenuItem>
            </Menu>
          )}
        </div>
        {(data.board.archivedAt || data.role === "viewer") && (
          <p className="w-full rounded-md bg-well px-3 py-2">
            {data.board.archivedAt ? "Dự án này đang được lưu trữ nên chỉ xem được." : "Bạn là người xem nên không thể sửa dự án này."}
          </p>
        )}
      </div>

      <FilterBar board={data} me={me?.id} filter={filter} shown={shown.length} onChange={setFilter} />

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
                key={column.id} column={column} cards={cardsIn(shown, column.id)} total={cardsIn(board.cards, column.id).length} board={board}
                canEdit={canEdit} actions={actions} onOpenCard={openCard}
                onAdded={(card) => { if (!matches(card)) toast.info("Đã thêm thẻ, nhưng bộ lọc đang ẩn nó."); }}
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
      {dialog === "activity" && (
        <ActivityDialog
          boardId={boardId} onClose={() => setDialog(null)}
          openCard={{ ids: new Set(data.cards.map((c) => c.id)), open: (id) => { setDialog(null); openCard(id); } }}
        />
      )}
      {dialog === "labels" && <LabelsDialog board={data} actions={actions} onClose={() => setDialog(null)} />}
      {dialog === "archived" && <ArchivedDialog boardId={boardId} canEdit={canEdit} canDelete={canEdit && canManage} actions={actions} onClose={() => setDialog(null)} />}
      {dialog === "rename" && (
        <NameDialog
          title="Đổi tên dự án" label="Tên dự án" action="Lưu" max={80} initial={data.board.name} onClose={() => setDialog(null)}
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
