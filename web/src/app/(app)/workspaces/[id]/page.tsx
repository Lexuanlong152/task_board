"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Add, ArrowRotateLeft, More, Trash } from "iconsax-reactjs";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { BoardTile, Mark } from "@/components/board-link";
import { CreateBoardDialog } from "@/components/create";
import { MembersSection } from "@/components/members";
import { Button, ConfirmDialog, IconButton, Loading, LoadError, Menu, MenuItem } from "@/components/common";
import { api, messageOf } from "@/lib/api";
import { keys, useBoards, useWorkspace } from "@/lib/data";

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { data, error, refetch } = useWorkspace(id);
  const links = useBoards().data;
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;

  const { workspace, boards } = data;
  const canManage = workspace.role === "owner" || workspace.role === "admin";
  const active = boards.filter((b) => !b.archivedAt);
  const archived = boards.filter((b) => b.archivedAt);

  async function restore(boardId: string) {
    try {
      await api("PATCH", `/boards/${boardId}`, { archived: false });
      await Promise.all([keys.workspace(id), keys.workspaces].map((queryKey) => client.invalidateQueries({ queryKey })));
    } catch (e) {
      toast.error(messageOf(e));
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <div className="mb-8 flex items-start gap-3">
        <Mark id={workspace.id} name={workspace.name} className="size-9 rounded-md text-lg" />
        <h1 className="min-w-0 flex-1 text-2xl font-semibold break-words">{workspace.name}</h1>
        {workspace.role === "owner" && (
          <Menu trigger={<IconButton label="Tùy chọn nhóm"><More className="size-5" /></IconButton>}>
            <MenuItem danger icon={<Trash />} onSelect={() => setDeleting(true)}>Xóa nhóm</MenuItem>
          </Menu>
        )}
      </div>
      <div className="grid gap-10 md:grid-cols-[1fr_17rem]">
        <section aria-labelledby="boards">
          <div className="mb-3 flex min-h-9 items-center justify-between">
            <h2 id="boards" className="text-base font-semibold">Dự án</h2>
            {canManage && <Button onClick={() => setCreating(true)}><Add aria-hidden className="size-4" /> Tạo dự án</Button>}
          </div>
          {active.length === 0 && (
            <p className="rounded-lg border border-line bg-surface p-5 text-muted-foreground">
              {canManage ? "Chưa có dự án nào. Dự án mới có sẵn ba cột: Cần làm, Đang làm, Xong." : "Chưa có dự án nào. Chủ nhóm hoặc quản trị viên có thể tạo dự án."}
            </p>
          )}
          <ul className="grid gap-3 sm:grid-cols-2">
            {active.map((b) => (
              <BoardTile key={b.id} note={`${b.cardCount} thẻ`} board={{ workspaceId: id, workspaceName: workspace.name, starred: !!links?.find((l) => l.id === b.id)?.starred, openedAt: null, ...b }} />
            ))}
          </ul>
          {archived.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer text-muted-foreground hover:text-ink">Dự án đã lưu trữ ({archived.length})</summary>
              <ul className="mt-2 divide-y divide-line">
                {archived.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`/boards/${b.id}`} className="min-w-0 break-words hover:underline">{b.name}</Link>
                    {canManage && <Button look="secondary" onClick={() => restore(b.id)}><ArrowRotateLeft aria-hidden className="size-4" /> Khôi phục</Button>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <MembersSection data={data} />
      </div>
      {deleting && (
        <ConfirmDialog
          title="Xóa nhóm" action="Xóa vĩnh viễn" typed={workspace.name} onClose={() => setDeleting(false)}
          onConfirm={async () => {
            await api("DELETE", `/workspaces/${id}`);
            router.replace("/");
            void client.invalidateQueries({ queryKey: keys.workspaces });
          }}
        >
          Toàn bộ {boards.length} dự án cùng mọi thẻ trong nhóm sẽ bị xóa với tất cả thành viên. Không thể khôi phục.
        </ConfirmDialog>
      )}
      {creating && (
        <CreateBoardDialog workspaces={[workspace]} initial={id} onClose={() => setCreating(false)} />
      )}
    </div>
  );
}
