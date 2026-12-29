"use client";

import type { ReactNode } from "react";
import type { Board, Card } from "@/lib/api";
import { useCardDetails, type BoardActions } from "@/lib/data";
import { Loading, LoadError } from "../common";
import { Attachments } from "./card-attachments";
import { Checklist } from "./card-checklist";
import { Comments } from "./card-comments";

/** Phần của thẻ chỉ được tải khi mở thẻ: checklist, file đính kèm và bình luận. */
export function CardDetailsSections({ card, board, canEdit, actions }: { card: Card; board: Board; canEdit: boolean; actions: BoardActions }) {
  const { data, error, refetch } = useCardDetails(card.boardId, card.id);
  if (!data) return error ? <LoadError error={error} retry={refetch} /> : <Loading />;
  return (
    <>
      <Checklist cardId={card.id} items={data.checklist} canEdit={canEdit} actions={actions} />
      <Attachments card={card} files={data.attachments} people={[...data.people, ...board.members]} canEdit={canEdit} actions={actions} />
      <Comments cardId={card.id} comments={data.comments} people={data.people} board={board} canEdit={canEdit} actions={actions} />
    </>
  );
}

export function Section({ title, aside, children }: { title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section aria-label={title} className="grid grid-cols-1 gap-2">
      <div className="flex min-h-8 items-center gap-2">
        <h3 className="font-medium">{title}</h3>
        {aside}
      </div>
      {children}
    </section>
  );
}
