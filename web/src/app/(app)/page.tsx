"use client";

import clsx from "clsx";
import { Add, Calendar, TaskSquare } from "iconsax-reactjs";
import Link from "next/link";
import { Tabs } from "radix-ui";
import { useState, type ReactNode } from "react";
import { BoardTile } from "@/components/board-link";
import { columnLook } from "@/components/board/badge-choice";
import { priorityIcons } from "@/components/board/card-tile";
import { Button, Loading, LoadError } from "@/components/common";
import { CreateWorkspaceDialog } from "@/components/create";
import type { MyCard } from "@/lib/api";
import { useBoards, useMyCards, useWorkspaces } from "@/lib/data";
import { daysUntil, dueInfo, priorityNames, timeAgo } from "@/lib/format";

/** Server trả về tối đa chừng này thẻ trong mỗi danh sách. */
const limit = 100;

const dueGroups: { title: string; has: (days: number | null) => boolean }[] = [
  { title: "Trễ hạn", has: (d) => d !== null && d < 0 },
  { title: "Hôm nay", has: (d) => d === 0 },
  { title: "Trong 7 ngày tới", has: (d) => d !== null && d > 0 && d <= 7 },
  { title: "Sau đó", has: (d) => d !== null && d > 7 },
  { title: "Không có hạn", has: (d) => d === null },
];

export default function HomePage() {
  const [creating, setCreating] = useState(false);
  const workspaces = useWorkspaces();
  const boards = useBoards();
  const assigned = useMyCards("assigned");
  if (!workspaces.data || !boards.data) {
    const error = workspaces.error ?? boards.error;
    return error ? <LoadError error={error} retry={() => Promise.all([workspaces.refetch(), boards.refetch()])} /> : <Loading />;
  }
  const opened = boards.data.some((b) => b.openedAt);
  const shown = [...boards.data].sort((a, b) => (b.openedAt ?? "").localeCompare(a.openedAt ?? "")).slice(0, 6);
  const count = assigned.data?.length ?? 0;

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-8">
      <h1 className="mb-6 text-2xl font-semibold">Dành cho bạn</h1>
      {workspaces.data.length === 0 ? (
        <div className="grid justify-items-start gap-4 rounded-lg border border-line bg-surface p-6">
          <p>Bạn chưa thuộc nhóm nào. Tạo một nhóm để bắt đầu dự án đầu tiên.</p>
          <Button onClick={() => setCreating(true)}><Add aria-hidden className="size-4" /> Tạo nhóm</Button>
        </div>
      ) : (
        <>
          <section aria-labelledby="boards">
            <h2 id="boards" className="mb-3 text-base font-semibold">{opened ? "Dự án gần đây" : "Dự án của bạn"}</h2>
            {shown.length > 0
              ? <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{shown.map((b) => <BoardTile key={b.id} board={b} note={b.workspaceName} />)}</ul>
              : <p className="rounded-lg border border-line p-5 text-muted-foreground">Chưa có dự án nào. Chọn nhóm ở thanh bên rồi tạo dự án đầu tiên.</p>}
          </section>
          <Tabs.Root defaultValue="assigned" className="mt-10">
            <div className="mb-2 flex flex-wrap items-center justify-between gap-3">
              <h2 className="text-base font-semibold">Thẻ của bạn</h2>
              <Tabs.List aria-label="Thẻ của bạn" className="flex rounded-lg bg-well p-1">
                <Tab value="assigned">
                  Giao cho tôi
                  {count > 0 && <span className="rounded bg-brand/15 px-1.5 text-xs leading-5 font-semibold text-brand">{count >= limit ? `${limit}+` : count}</span>}
                </Tab>
                <Tab value="worked">Vừa làm</Tab>
              </Tabs.List>
            </div>
            <Tabs.Content value="assigned" className="outline-none"><Assigned query={assigned} /></Tabs.Content>
            <Tabs.Content value="worked" className="outline-none"><Worked /></Tabs.Content>
          </Tabs.Root>
        </>
      )}
      {creating && <CreateWorkspaceDialog onClose={() => setCreating(false)} />}
    </div>
  );
}

function Tab({ value, children }: { value: string; children: ReactNode }) {
  return (
    <Tabs.Trigger value={value} className="inline-flex min-h-8 items-center gap-2 rounded-md px-3 font-medium text-muted-foreground hover:text-ink data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-card">
      {children}
    </Tabs.Trigger>
  );
}

const Empty = ({ children }: { children: ReactNode }) => <p className="rounded-lg border border-line p-5 text-muted-foreground">{children}</p>;

function Assigned({ query: { data, error, refetch } }: { query: ReturnType<typeof useMyCards> }) {
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;
  if (data.length === 0) return <Empty>Bạn không có thẻ nào đang chờ làm.</Empty>;
  return dueGroups.map(({ title, has }) => {
    const cards = data.filter((c) => has(c.dueDate ? daysUntil(c.dueDate) : null));
    return cards.length > 0 && (
      <section key={title} aria-label={title} className="mt-4">
        <h3 className="mb-1 px-2 text-xs font-semibold text-muted-foreground">{title}</h3>
        <ul>{cards.map((c) => <CardRow key={c.id} card={c} />)}</ul>
      </section>
    );
  });
}

function Worked() {
  const { data, error, refetch } = useMyCards("worked");
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;
  if (data.length === 0) return <Empty>Thẻ bạn tạo, sửa hoặc bình luận sẽ hiện ở đây.</Empty>;
  return <ul className="mt-4">{data.map((c) => <CardRow key={c.id} card={c} />)}</ul>;
}

function CardRow({ card }: { card: MyCard }) {
  const due = card.dueDate ? dueInfo(card.dueDate, card.columnDone) : null;
  const priority = card.priority === "none" ? null : priorityIcons[card.priority];
  const column = columnLook(card.columnDone, card.columnFirst);
  return (
    <li>
      <Link href={`/boards/${card.boardId}?card=${card.id}`} className="flex items-center gap-3 rounded-md px-2 py-2.5 -outline-offset-2 hover:bg-canvas">
        <span aria-hidden className="flex size-8 shrink-0 items-center justify-center rounded-md bg-well text-brand"><TaskSquare className="size-4.5" /></span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium" title={card.title}>{card.title}</span>
          <span className="block truncate text-xs text-muted-foreground">{card.boardName} · {card.workspaceName}{card.workedAt && ` · ${timeAgo(card.workedAt).toLowerCase()}`}</span>
        </span>
        {due && (
          <span className={clsx("inline-flex shrink-0 items-center gap-1 text-xs whitespace-nowrap", due.tone === "late" ? "font-semibold text-danger" : due.tone === "soon" ? "font-semibold text-amber-800" : "text-muted-foreground")}>
            <Calendar aria-hidden className="size-3.5" />{due.text}
          </span>
        )}
        {priority && <priority.Icon role="img" aria-label={`Ưu tiên: ${priorityNames[card.priority]}`} className={clsx("size-4 shrink-0 max-sm:hidden", priority.color)} />}
        <span className={clsx("max-w-32 shrink-0 truncate rounded px-2 py-0.5 text-xs font-medium max-sm:hidden", column.color)}>{card.columnName}</span>
      </Link>
    </li>
  );
}
