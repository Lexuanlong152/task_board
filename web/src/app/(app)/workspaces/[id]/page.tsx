"use client";

import { useQueryClient } from "@tanstack/react-query";
import { ArchiveRestore, Plus } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import { Avatar, Button, Loading, LoadError, NameDialog } from "@/components/ui";
import { api, messageOf } from "@/lib/api";
import { keys, useWorkspace } from "@/lib/data";
import { roleNames } from "@/lib/format";

export default function WorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const { data, error, refetch } = useWorkspace(id);
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;

  const { workspace, members, boards } = data;
  const canManage = workspace.role === "owner" || workspace.role === "admin";
  const active = boards.filter((b) => !b.archivedAt);
  const archived = boards.filter((b) => b.archivedAt);

  async function restore(boardId: string) {
    try {
      await api("PATCH", `/boards/${boardId}`, { archived: false });
      await client.invalidateQueries({ queryKey: keys.workspace(id) });
    } catch (e) {
      toast.error(messageOf(e));
    }
  }

  return (
    <div className="mx-auto max-w-5xl px-4 py-8 sm:px-6">
      <Link href="/" className="text-muted hover:text-ink hover:underline">Nhóm của bạn</Link>
      <h1 className="mt-1 mb-8 text-2xl font-semibold break-words">{workspace.name}</h1>
      <div className="grid gap-10 md:grid-cols-[1fr_17rem]">
        <section aria-labelledby="boards">
          <div className="mb-3 flex min-h-9 items-center justify-between">
            <h2 id="boards" className="text-base font-semibold">Bảng</h2>
            {canManage && <Button onClick={() => setCreating(true)}><Plus aria-hidden className="size-4" /> Tạo bảng</Button>}
          </div>
          {active.length === 0 && (
            <p className="rounded-lg border border-line bg-surface p-5 text-muted">
              {canManage ? "Chưa có bảng nào. Bảng mới có sẵn ba cột: Cần làm, Đang làm, Xong." : "Chưa có bảng nào. Chủ nhóm hoặc quản trị viên có thể tạo bảng."}
            </p>
          )}
          <ul className="grid gap-3 sm:grid-cols-2">
            {active.map((b) => (
              <li key={b.id}>
                <Link href={`/boards/${b.id}`} className="flex h-full min-h-24 flex-col justify-between gap-3 rounded-lg border border-line bg-surface p-4 transition-colors hover:border-brand">
                  <span className="text-base font-medium break-words">{b.name}</span>
                  <span className="text-muted">{b.cardCount} thẻ</span>
                </Link>
              </li>
            ))}
          </ul>
          {archived.length > 0 && (
            <details className="mt-6">
              <summary className="cursor-pointer text-muted hover:text-ink">Bảng đã lưu trữ ({archived.length})</summary>
              <ul className="mt-2 divide-y divide-line">
                {archived.map((b) => (
                  <li key={b.id} className="flex items-center justify-between gap-3 py-2">
                    <Link href={`/boards/${b.id}`} className="min-w-0 break-words hover:underline">{b.name}</Link>
                    {canManage && <Button look="secondary" onClick={() => restore(b.id)}><ArchiveRestore aria-hidden className="size-4" /> Khôi phục</Button>}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </section>
        <section aria-labelledby="members">
          <h2 id="members" className="mb-3 flex min-h-9 items-center text-base font-semibold">Thành viên ({members.length})</h2>
          <ul className="grid gap-3.5">
            {members.map((m) => (
              <li key={m.id} className="flex items-center gap-3">
                <Avatar user={m} className="size-9 text-xs" />
                <div className="min-w-0">
                  <p className="truncate font-medium">{m.name}</p>
                  <p className="text-muted">{roleNames[m.role]}</p>
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>
      {creating && (
        <NameDialog
          title="Tạo bảng" label="Tên bảng" action="Tạo bảng" max={80} onClose={() => setCreating(false)}
          onSave={async (name) => {
            const board = await api<{ id: string }>("POST", `/workspaces/${id}/boards`, { name });
            void client.invalidateQueries({ queryKey: keys.workspace(id) });
            router.push(`/boards/${board.id}`);
          }}
        />
      )}
    </div>
  );
}
