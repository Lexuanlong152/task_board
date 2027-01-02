"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Add, Kanban, People, TaskSquare } from "iconsax-reactjs";
import { usePathname, useRouter } from "next/navigation";
import { useId, useState } from "react";
import { toast } from "sonner";
import { api, type Card, type Workspace } from "@/lib/api";
import { keys, useBoard, useBoards, useSubmit, useWorkspaces } from "@/lib/data";
import { Button, Choice, Dialog, Field, FormError, Menu, MenuItem, NameDialog, SelectField } from "./common";
import { Label } from "./ui/label";

export function CreateWorkspaceDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const client = useQueryClient();
  return (
    <NameDialog
      title="Tạo nhóm" label="Tên nhóm" action="Tạo nhóm" max={80} onClose={onClose}
      onSave={async (name) => {
        const ws = await api<Workspace>("POST", "/workspaces", { name });
        void client.invalidateQueries({ queryKey: keys.workspaces });
        router.push(`/workspaces/${ws.id}`);
      }}
    />
  );
}

/** Nút Tạo trên thanh đầu trang, dùng được ở mọi trang. */
export function CreateMenu({ onCreateWorkspace }: { onCreateWorkspace: () => void }) {
  const path = usePathname();
  const [creating, setCreating] = useState<"card" | "board" | null>(null);
  const workspaces = useWorkspaces().data ?? [];
  const boards = useBoards().data ?? [];
  const managed = workspaces.filter((w) => w.role === "owner" || w.role === "admin");
  const editable = boards.filter((b) => workspaces.some((w) => w.id === b.workspaceId && w.role !== "viewer"));

  // Chọn sẵn nơi đang mở; không ở bảng nào thì chọn bảng mở gần nhất.
  const at = (id: string) => path.split("/")[2] === id;
  const latest = [...editable].sort((a, b) => (b.openedAt ?? "").localeCompare(a.openedAt ?? ""))[0];
  const board = editable.find((b) => at(b.id)) ?? latest;
  const here = boards.find((b) => at(b.id))?.workspaceId;
  const workspace = managed.find((w) => at(w.id) || w.id === here) ?? managed[0];

  return (
    <>
      <Menu trigger={<Button aria-label="Tạo" className="max-sm:px-2.5!"><Add aria-hidden className="size-4.5" /> <span className="max-sm:hidden">Tạo</span></Button>}>
        <MenuItem icon={<TaskSquare />} disabled={!board} onSelect={() => setCreating("card")}>Tạo thẻ</MenuItem>
        <MenuItem icon={<Kanban />} disabled={!workspace} onSelect={() => setCreating("board")}>Tạo dự án</MenuItem>
        <MenuItem icon={<People />} onSelect={onCreateWorkspace}>Tạo nhóm</MenuItem>
      </Menu>
      {creating === "card" && board && (
        <CreateCardDialog
          options={editable.map((b) => ({ value: b.id, label: workspaces.length > 1 ? `${b.name} (${b.workspaceName})` : b.name }))}
          initial={board.id} onClose={() => setCreating(null)}
        />
      )}
      {creating === "board" && workspace && <CreateBoardDialog workspaces={managed} initial={workspace.id} onClose={() => setCreating(null)} />}
    </>
  );
}

function CreateCardDialog({ options, initial, onClose }: { options: { value: string; label: string }[]; initial: string; onClose: () => void }) {
  const id = useId();
  const router = useRouter();
  const client = useQueryClient();
  const [boardId, setBoardId] = useState(initial);
  const { data, error } = useBoard(boardId);
  const columns = data?.columns ?? [];
  const form = useSubmit(async ({ title, column }) => {
    const card = await api<Card>("POST", `/columns/${column}/cards`, { title: title.trim() });
    await Promise.all([client.invalidateQueries({ queryKey: keys.board(boardId) }), client.invalidateQueries({ queryKey: keys.myCards() })]);
    onClose();
    toast.success(`Đã tạo thẻ “${card.title}”.`, { action: { label: "Mở thẻ", onClick: () => router.push(`/boards/${boardId}?card=${card.id}`) } });
  });
  return (
    <Dialog title="Tạo thẻ" onClose={onClose}>
      <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
        <Field label="Tiêu đề" name="title" maxLength={200} autoFocus autoComplete="off" error={form.fields.title} />
        <div className="grid gap-1.5">
          <Label htmlFor={`${id}-board`}>Dự án</Label>
          <Choice id={`${id}-board`} value={boardId} onValueChange={setBoardId} options={options} />
        </div>
        {columns.length > 0
          ? <SelectField key={boardId} label="Cột" name="column" options={columns.map((c) => ({ value: c.id, label: c.name }))} />
          : <p role="status" className="text-muted-foreground">{data ? "Dự án này chưa có cột nào. Hãy thêm cột trước." : error ? error.message : "Đang tải các cột…"}</p>}
        <FormError>{form.message}</FormError>
        <div className="flex justify-end gap-2">
          <Button look="secondary" onClick={onClose}>Hủy</Button>
          <Button type="submit" pending={form.pending} disabled={columns.length === 0}>Tạo thẻ</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function CreateBoardDialog({ workspaces, initial, onClose }: { workspaces: Workspace[]; initial: string; onClose: () => void }) {
  const router = useRouter();
  const client = useQueryClient();
  const form = useSubmit(async ({ name, workspace = initial }) => {
    const board = await api<{ id: string }>("POST", `/workspaces/${workspace}/boards`, { name });
    void client.invalidateQueries({ queryKey: keys.workspace(workspace) });
    void client.invalidateQueries({ queryKey: keys.workspaces });
    onClose();
    router.push(`/boards/${board.id}`);
  });
  return (
    <Dialog title="Tạo dự án" onClose={onClose}>
      <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
        <Field label="Tên dự án" name="name" maxLength={80} autoFocus autoComplete="off" error={form.fields.name} />
        {workspaces.length > 1 && <SelectField label="Nhóm" name="workspace" defaultValue={initial} options={workspaces.map((w) => ({ value: w.id, label: w.name }))} />}
        <FormError>{form.message}</FormError>
        <div className="flex justify-end gap-2">
          <Button look="secondary" onClick={onClose}>Hủy</Button>
          <Button type="submit" pending={form.pending}>Tạo dự án</Button>
        </div>
      </form>
    </Dialog>
  );
}
