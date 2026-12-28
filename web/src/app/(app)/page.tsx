"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Add } from "iconsax-reactjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Button, Loading, LoadError, NameDialog } from "@/components/common";
import { api, type Workspace } from "@/lib/api";
import { keys, useWorkspaces } from "@/lib/data";
import { roleNames } from "@/lib/format";

export default function HomePage() {
  const router = useRouter();
  const client = useQueryClient();
  const [creating, setCreating] = useState(false);
  const { data, error, refetch } = useWorkspaces();
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
      <div className="mb-5 flex items-center justify-between gap-4">
        <h1 className="text-2xl font-semibold">Nhóm của bạn</h1>
        {data.length > 0 && <Button onClick={() => setCreating(true)}><Add aria-hidden className="size-4" /> Tạo nhóm</Button>}
      </div>
      {data.length === 0 ? (
        <div className="grid justify-items-start gap-4 rounded-lg border border-line bg-surface p-6">
          <p>Bạn chưa thuộc nhóm nào. Tạo một nhóm để bắt đầu lập bảng công việc.</p>
          <Button onClick={() => setCreating(true)}><Add aria-hidden className="size-4" /> Tạo nhóm</Button>
        </div>
      ) : (
        <ul className="divide-y divide-line overflow-hidden rounded-lg border border-line bg-surface">
          {data.map((w) => (
            <li key={w.id}>
              <Link href={`/workspaces/${w.id}`} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-5 py-4 -outline-offset-2 hover:bg-canvas">
                <span className="min-w-0 text-base font-medium break-words">{w.name}</span>
                <span className="text-muted-foreground">{w.boardCount} bảng, {w.memberCount} thành viên. Vai trò: {roleNames[w.role]}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {creating && (
        <NameDialog
          title="Tạo nhóm" label="Tên nhóm" action="Tạo nhóm" max={80} onClose={() => setCreating(false)}
          onSave={async (name) => {
            const ws = await api<Workspace>("POST", "/workspaces", { name });
            void client.invalidateQueries({ queryKey: keys.workspaces });
            router.push(`/workspaces/${ws.id}`);
          }}
        />
      )}
    </div>
  );
}
