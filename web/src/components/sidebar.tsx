"use client";

import clsx from "clsx";
import { type Icon, Add, ArrowRight2, Clock, Home2, Star1 } from "iconsax-reactjs";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { Collapsible } from "radix-ui";
import { useState, type ReactNode } from "react";
import type { BoardLink, Workspace } from "@/lib/api";
import { useBoards, useWorkspaces } from "@/lib/data";
import { Mark } from "./board-link";
import { IconButton } from "./common";

const storageKey = "sidebar.closed";

/** Nhớ những mục người dùng đã thu gọn; mặc định mọi mục đều mở. */
function useClosed() {
  const [closed, setClosed] = useState<string[]>(() => {
    try {
      const saved: unknown = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
      return Array.isArray(saved) ? saved : [];
    } catch {
      return [];
    }
  });
  const toggle = (id: string) => {
    const next = closed.includes(id) ? closed.filter((c) => c !== id) : [...closed, id];
    setClosed(next);
    localStorage.setItem(storageKey, JSON.stringify(next));
  };
  return { isOpen: (id: string) => !closed.includes(id), toggle };
}

const row = "flex min-h-8 w-full min-w-0 items-center gap-2.5 rounded-md px-2 text-left -outline-offset-2 transition-colors hover:bg-ink/6";
const fold = "overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down";
const active = "bg-brand/10 font-medium text-brand hover:bg-brand/15";

/** Lối tắt: trang của mình, bảng vừa mở, bảng gắn sao, và mọi nhóm cùng các bảng bên trong. */
export function SidebarNav({ onNavigate, onCreateWorkspace }: { onNavigate?: () => void; onCreateWorkspace: () => void }) {
  const path = usePathname();
  const { isOpen, toggle } = useClosed();
  const workspaces = useWorkspaces().data ?? [];
  const boards = useBoards().data ?? [];
  const recent = boards.filter((b) => b.openedAt).sort((a, b) => b.openedAt!.localeCompare(a.openedAt!)).slice(0, 5);
  const starred = boards.filter((b) => b.starred);
  const boardId = path.match(/^\/boards\/([^/]+)/)?.[1];

  const link = (b: BoardLink, current = false) => (
    <li key={b.id}>
      <Link href={`/boards/${b.id}`} title={`${b.name} (${b.workspaceName})`} aria-current={current ? "page" : undefined} onClick={onNavigate} className={clsx(row, current && active)}>
        <Mark id={b.id} /> <span className="truncate">{b.name}</span>
      </Link>
    </li>
  );

  return (
    <nav aria-label="Lối tắt" className="grid grid-cols-1 content-start gap-1 p-3">
      <Link href="/" aria-current={path === "/" ? "page" : undefined} onClick={onNavigate} className={clsx(row, path === "/" && active)}>
        <Home2 aria-hidden className="size-4.5 shrink-0" /> Dành cho bạn
      </Link>
      <Section Icon={Clock} title="Gần đây" open={isOpen("recent")} onToggle={() => toggle("recent")} empty="Dự án bạn mở sẽ hiện ở đây.">
        {recent.map((b) => link(b))}
      </Section>
      <Section Icon={Star1} title="Gắn sao" open={isOpen("starred")} onToggle={() => toggle("starred")} empty="Bấm ngôi sao cạnh tên dự án để ghim vào đây.">
        {starred.map((b) => link(b))}
      </Section>
      <div className="mt-3 flex min-h-8 items-center justify-between border-t border-line pt-3 pl-2">
        <p id="sidebar-groups" className="text-xs font-semibold text-muted-foreground">Nhóm</p>
        <IconButton label="Tạo nhóm" onClick={onCreateWorkspace}><Add className="size-4.5" /></IconButton>
      </div>
      <ul aria-labelledby="sidebar-groups" className="grid grid-cols-1 gap-0.5">
        {workspaces.map((w) => {
          const own = boards.filter((b) => b.workspaceId === w.id);
          const open = isOpen(w.id);
          // Nhóm đang thu gọn thì tô nhóm, để lúc nào cũng thấy mình đang ở đâu.
          const here = path === `/workspaces/${w.id}` || (!open && own.some((b) => b.id === boardId));
          return (
            <Collapsible.Root key={w.id} asChild open={open} onOpenChange={() => toggle(w.id)}>
              <li>
                <Group workspace={w} open={open} here={here} onNavigate={onNavigate} />
                <Collapsible.Content className={fold}>
                  <ul className="ml-4.5 grid grid-cols-1 gap-0.5 border-l border-line py-0.5 pl-2">
                    {own.map((b) => link(b, b.id === boardId))}
                    {own.length === 0 && <li className="px-2 py-1 text-xs text-muted-foreground">Chưa có dự án nào</li>}
                  </ul>
                </Collapsible.Content>
              </li>
            </Collapsible.Root>
          );
        })}
      </ul>
    </nav>
  );
}

function Chevron({ open }: { open: boolean }) {
  return <ArrowRight2 aria-hidden className={clsx("size-3.5 shrink-0 transition-transform duration-200 ease-out", open && "rotate-90")} />;
}

function Section({ Icon, title, open, onToggle, empty, children }: { Icon: Icon; title: string; open: boolean; onToggle: () => void; empty: string; children: ReactNode[] }) {
  return (
    <Collapsible.Root open={open} onOpenChange={onToggle}>
      <Collapsible.Trigger className={row}>
        <Icon aria-hidden className="size-4.5 shrink-0" /> <span className="flex-1">{title}</span> <Chevron open={open} />
      </Collapsible.Trigger>
      <Collapsible.Content className={fold}>
        <ul aria-label={title} className="mt-0.5 ml-4.5 grid grid-cols-1 gap-0.5 border-l border-line pl-2">
          {children.length ? children : <li className="px-2 py-1 text-xs text-muted-foreground">{empty}</li>}
        </ul>
      </Collapsible.Content>
    </Collapsible.Root>
  );
}

function Group({ workspace, open, here, onNavigate }: { workspace: Workspace; open: boolean; here: boolean; onNavigate?: () => void }) {
  return (
    <div className="relative">
      <Link href={`/workspaces/${workspace.id}`} title={workspace.name} aria-current={here ? "page" : undefined} onClick={onNavigate} className={clsx(row, "pr-9", here && active)}>
        <Mark id={workspace.id} name={workspace.name} /> <span className="truncate">{workspace.name}</span>
      </Link>
      <Collapsible.Trigger
        aria-label={`Các dự án của ${workspace.name}`}
        className="absolute top-1 right-1 inline-flex size-6 items-center justify-center rounded hover:bg-ink/10"
      >
        <Chevron open={open} />
      </Collapsible.Trigger>
    </div>
  );
}
