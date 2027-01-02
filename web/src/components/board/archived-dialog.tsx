"use client";

import { Trash } from "iconsax-reactjs";
import { useState, type ReactNode } from "react";
import { useArchived, type BoardActions } from "@/lib/data";
import { Button, ConfirmDialog, Dialog, Loading, LoadError } from "../common";

/** Mục sắp bị xóa vĩnh viễn; `cards` là số thẻ mất theo cột. */
type Doomed = { kind: "cột" | "thẻ"; path: string; name: string; cards: number };

export function ArchivedDialog({ boardId, canEdit, canDelete, actions, onClose }: { boardId: string; canEdit: boolean; canDelete: boolean; actions: BoardActions; onClose: () => void }) {
  const { data, error, refetch } = useArchived(boardId);
  const [doomed, setDoomed] = useState<Doomed | null>(null);
  const row = (item: Doomed, note: string, restore: ReactNode) => (
    <li key={item.path} className="flex items-center justify-between gap-4 rounded-md border border-line py-2.5 pr-2.5 pl-3.5">
      <div className="min-w-0">
        <p className="font-medium break-words">{item.name}</p>
        <p className="text-muted-foreground">{note}</p>
      </div>
      {canEdit && (
        <div className="flex shrink-0 items-center gap-2">
          {restore}
          {canDelete && (
            <Button
              look="danger" aria-label={`Xóa vĩnh viễn ${item.kind} ${item.name}`} title="Xóa vĩnh viễn" onClick={() => setDoomed(item)}
              className="border border-danger/40"
            >
              <Trash aria-hidden className="size-4" /> <span className="hidden sm:inline">Xóa</span>
            </Button>
          )}
        </div>
      )}
    </li>
  );
  return (
    <Dialog title="Đã lưu trữ" size="lg" onClose={onClose}>
      {!data ? (error ? <LoadError error={error} retry={refetch} /> : <Loading />) : (
        <div className="grid gap-5">
          {data.columns.length + data.cards.length === 0 && <p className="text-muted-foreground">Chưa có cột hay thẻ nào được lưu trữ.</p>}
          {data.columns.length > 0 && (
            <section>
              <h3 className="mb-2 font-semibold">Cột</h3>
              <ul className="grid grid-cols-1 gap-2">
                {data.columns.map((c) => row(
                  // Thẻ được lưu trữ riêng cũng nằm trong cột nên cũng mất theo.
                  { kind: "cột", path: `/columns/${c.id}`, name: c.name, cards: c.cardCount + data.cards.filter((card) => card.columnId === c.id).length },
                  `${c.cardCount} thẻ`,
                  <Button look="secondary" onClick={() => actions.send("PATCH", `/columns/${c.id}`, { archived: false })}>Khôi phục</Button>))}
              </ul>
            </section>
          )}
          {data.cards.length > 0 && (
            <section>
              <h3 className="mb-2 font-semibold">Thẻ</h3>
              <ul className="grid grid-cols-1 gap-2">
                {data.cards.map((c) => row({ kind: "thẻ", path: `/cards/${c.id}`, name: c.title, cards: 0 }, c.columnArchived ? `Cột ${c.columnName} đang lưu trữ, hãy khôi phục cột trước` : `Trong cột ${c.columnName}`,
                  <Button look="secondary" disabled={c.columnArchived} onClick={() => actions.send("POST", `/cards/${c.id}/restore`)}>Khôi phục</Button>))}
              </ul>
            </section>
          )}
        </div>
      )}
      {doomed && (
        <ConfirmDialog title={`Xóa vĩnh viễn ${doomed.kind}`} action="Xóa vĩnh viễn" onClose={() => setDoomed(null)} onConfirm={() => actions.submit("DELETE", doomed.path)}>
          <p className="break-words">
            {doomed.kind === "thẻ" ? <>Thẻ <strong className="font-semibold">{doomed.name}</strong> sẽ mất cùng bình luận, file đính kèm và lịch sử của nó.</>
              : doomed.cards > 0 ? <>Cột <strong className="font-semibold">{doomed.name}</strong> sẽ mất cùng {doomed.cards} thẻ bên trong, kể cả bình luận và file đính kèm.</>
              : <>Cột <strong className="font-semibold">{doomed.name}</strong> không có thẻ nào và sẽ bị xóa.</>} Không thể khôi phục.
          </p>
        </ConfirmDialog>
      )}
    </Dialog>
  );
}
