"use client";

import type { ReactNode } from "react";
import { useArchived, type BoardActions } from "@/lib/data";
import { Button, Dialog, Loading, LoadError } from "../common";

export function ArchivedDialog({ boardId, canEdit, actions, onClose }: { boardId: string; canEdit: boolean; actions: BoardActions; onClose: () => void }) {
  const { data, error, refetch } = useArchived(boardId);
  const row = (id: string, name: string, note: string, action: ReactNode) => (
    <li key={id} className="flex items-center justify-between gap-4 py-2.5">
      <div className="min-w-0">
        <p className="break-words">{name}</p>
        <p className="text-muted-foreground">{note}</p>
      </div>
      {canEdit && action}
    </li>
  );
  return (
    <Dialog title="Đã lưu trữ" onClose={onClose}>
      {!data ? (error ? <LoadError error={error} retry={refetch} /> : <Loading />) : (
        <div className="grid gap-5">
          {data.columns.length + data.cards.length === 0 && <p className="text-muted-foreground">Chưa có cột hay thẻ nào được lưu trữ.</p>}
          {data.columns.length > 0 && (
            <section>
              <h3 className="font-semibold">Cột</h3>
              <ul className="divide-y divide-line">
                {data.columns.map((c) => row(c.id, c.name, `${c.cardCount} thẻ`,
                  <Button look="secondary" onClick={() => actions.send("PATCH", `/columns/${c.id}`, { archived: false })}>Khôi phục</Button>))}
              </ul>
            </section>
          )}
          {data.cards.length > 0 && (
            <section>
              <h3 className="font-semibold">Thẻ</h3>
              <ul className="divide-y divide-line">
                {data.cards.map((c) => row(c.id, c.title, c.columnArchived ? `Cột ${c.columnName} đang lưu trữ, hãy khôi phục cột trước` : `Trong cột ${c.columnName}`,
                  <Button look="secondary" disabled={c.columnArchived} onClick={() => actions.send("POST", `/cards/${c.id}/restore`)}>Khôi phục</Button>))}
              </ul>
            </section>
          )}
        </div>
      )}
    </Dialog>
  );
}
