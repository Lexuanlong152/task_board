"use client";

import { ArchiveBox } from "iconsax-reactjs";
import { useId, useRef, useState, type ReactNode } from "react";
import type { Board, Card, CardConflict, CardPatch, Priority } from "@/lib/api";
import type { BoardActions } from "@/lib/data";
import { labelColors, priorityNames } from "@/lib/format";
import { cardsIn } from "@/lib/order";
import { Button, Choice, Dialog } from "../common";
import { DatePicker } from "../date-picker";
import { Label } from "../ui/label";
import { Textarea } from "../ui/textarea";
import { archivedColumn, BadgeChoice, columnOptions, priorityOptions } from "./badge-choice";
import { CardDetailsSections } from "./card-details";
import { LabelChip } from "./card-tile";
import { LabelPicker } from "./label-picker";

const unassigned = "none"; // ô chọn của Radix không nhận giá trị rỗng

type Props = {
  card: Card; board: Board; canEdit: boolean; actions: BoardActions;
  conflict: CardConflict | null; clearConflict: () => void; onClose: () => void;
};
/** `base` là bản thẻ lúc bắt đầu gõ, dùng để phát hiện người khác sửa cùng trường. */
type Draft = { base: Card; text: string };

export function CardDialog({ card, board, canEdit, actions, conflict, clearConflict, onClose }: Props) {
  const [title, setTitle] = useState<Draft | null>(null);
  const [description, setDescription] = useState<Draft | null>(null);
  const titleInput = useRef<HTMLTextAreaElement>(null);
  const save = (patch: CardPatch, base = card) => void actions.saveCard(base, patch);

  function saveTitle() {
    const text = title?.text.replace(/\s+/g, " ").trim();
    if (title && text && text !== title.base.title) save({ title: text }, title.base);
    setTitle(null);
  }
  function saveDescription() {
    if (description && description.text !== description.base.description) save({ description: description.text }, description.base);
    setDescription(null);
  }
  // Đóng bằng Esc hoặc bấm ra ngoài vẫn lưu phần đang gõ dở.
  function close() {
    saveTitle();
    saveDescription();
    clearConflict();
    onClose();
  }

  const labels = board.labels.filter((l) => card.labelIds.includes(l.id));
  const column = board.columns.find((c) => c.id === card.columnId);

  return (
    <Dialog
      title={card.title} size="xl" onClose={close}
      header={
        <Textarea
          ref={titleInput} aria-label="Tiêu đề" rows={1} maxLength={200} readOnly={!canEdit}
          value={title?.text ?? card.title}
          onFocus={() => canEdit && setTitle({ base: card, text: card.title })}
          onChange={(e) => setTitle((d) => ({ base: d?.base ?? card, text: e.target.value }))}
          onBlur={saveTitle}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }}
          className="-ml-2 block min-h-0 w-[calc(100%+0.5rem)] resize-none border-transparent bg-transparent px-2 py-1 text-xl leading-snug font-semibold shadow-none hover:bg-canvas read-only:hover:bg-transparent md:text-xl"
        />
      }
    >
      {conflict && (
        <ConflictNotice
          conflict={conflict} board={board}
          onOverwrite={() => { save(conflict.patch, conflict.current); clearConflict(); }}
          onDiscard={clearConflict}
        />
      )}
      <div className="grid grid-cols-1 gap-6 sm:grid-cols-[minmax(0,1fr)_16rem] sm:gap-8">
        <div className="grid grid-cols-1 content-start gap-5">
          <div>
            <p className="mb-1.5 leading-none font-medium">Nhãn</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {labels.map((l) => <LabelChip key={l.id} {...l} />)}
              {!canEdit && labels.length === 0 && <span className="text-muted-foreground">Không có</span>}
              {canEdit && <LabelPicker board={board} selected={card.labelIds} actions={actions} onChange={(labelIds) => save({ labelIds })} />}
            </div>
          </div>
          <Labelled label="Mô tả">
            {(id) => (
              <Textarea
                id={id} readOnly={!canEdit} maxLength={20_000}
                placeholder={canEdit ? "Thêm mô tả: bối cảnh, việc cần làm, khi nào thì xong" : "Chưa có mô tả"}
                value={description?.text ?? card.description}
                onFocus={() => canEdit && setDescription({ base: card, text: card.description })}
                onChange={(e) => setDescription((d) => ({ base: d?.base ?? card, text: e.target.value }))}
                onBlur={saveDescription}
                className="max-h-96 min-h-36 resize-none leading-relaxed"
              />
            )}
          </Labelled>
          <CardDetailsSections card={card} board={board} canEdit={canEdit} actions={actions} />
        </div>
        <div className="grid content-start gap-4 sm:sticky sm:top-0 sm:self-start">
          <Labelled label="Cột">
            {(id) => (
              <BadgeChoice
                id={id} disabled={!canEdit} value={card.columnId}
                options={[...columnOptions(board.columns), ...(column ? [] : [archivedColumn(card.columnId)])]}
                onChange={(columnId) => {
                  const all = cardsIn(board.cards, card.columnId);
                  const from = { columnId: card.columnId, afterId: all[all.findIndex((c) => c.id === card.id) - 1]?.id ?? null };
                  void actions.moveCard(card.id, from, { columnId, afterId: cardsIn(board.cards, columnId).at(-1)?.id ?? null });
                }}
              />
            )}
          </Labelled>
          <Labelled label="Người phụ trách">
            {(id) => (
              <Choice
                id={id} disabled={!canEdit} value={card.assigneeId ?? unassigned}
                options={[{ value: unassigned, label: "Chưa giao" }, ...board.members.map((m) => ({ value: m.id, label: m.name }))]}
                onValueChange={(value) => save({ assigneeId: value === unassigned ? null : value })}
              />
            )}
          </Labelled>
          <Labelled label="Hạn chót">
            {(id) => (
              <>
                <DatePicker id={id} label="Hạn chót" disabled={!canEdit} value={card.dueDate} onChange={(dueDate) => save({ dueDate })} />
                {canEdit && card.dueDate && <button type="button" onClick={() => save({ dueDate: null })} className="justify-self-start text-muted-foreground underline hover:text-ink">Xóa hạn chót</button>}
              </>
            )}
          </Labelled>
          <Labelled label="Mức ưu tiên">
            {(id) => (
              <BadgeChoice
                id={id} disabled={!canEdit} value={card.priority} options={priorityOptions}
                onChange={(value) => save({ priority: value as Priority })}
              />
            )}
          </Labelled>
          {canEdit && (
            <Button look="secondary" className="justify-self-start" onClick={() => { void actions.archiveCard(card.id); clearConflict(); onClose(); }}>
              <ArchiveBox aria-hidden className="size-4" /> Lưu trữ thẻ
            </Button>
          )}
        </div>
      </div>
    </Dialog>
  );
}

function Labelled({ label, children }: { label: string; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  );
}

const fieldNames: Record<keyof CardPatch, string> = {
  title: "Tiêu đề", description: "Mô tả", assigneeId: "Người phụ trách", dueDate: "Hạn chót", priority: "Mức ưu tiên", labelIds: "Nhãn",
};

function describe(key: keyof CardPatch, source: CardPatch, board: Board): string {
  switch (key) {
    case "assigneeId": return board.members.find((m) => m.id === source.assigneeId)?.name ?? "Chưa giao";
    case "priority": return priorityNames[source.priority ?? "none"];
    case "labelIds": return board.labels.filter((l) => source.labelIds?.includes(l.id)).map((l) => `${l.name} (${labelColors[l.color]?.name})`).join(", ") || "Không có";
    case "dueDate": return source.dueDate?.split("-").reverse().join("/") ?? "Không có";
    default: return source[key] || "(trống)";
  }
}

function ConflictNotice({ conflict, board, onOverwrite, onDiscard }: { conflict: CardConflict; board: Board; onOverwrite: () => void; onDiscard: () => void }) {
  return (
    <section role="alert" className="mb-5 grid gap-3 rounded-md bg-amber-100 p-4 text-amber-950">
      <p className="font-semibold">Người khác vừa sửa đúng chỗ này nên thay đổi của bạn chưa được lưu.</p>
      {(Object.keys(conflict.patch) as (keyof CardPatch)[]).map((key) => (
        <dl key={key} className="grid gap-3 sm:grid-cols-2">
          <div>
            <dt className="font-medium">{fieldNames[key]} của bạn</dt>
            <dd className="max-h-40 overflow-y-auto break-words whitespace-pre-wrap">{describe(key, conflict.patch, board)}</dd>
          </div>
          <div>
            <dt className="font-medium">{fieldNames[key]} của họ</dt>
            <dd className="max-h-40 overflow-y-auto break-words whitespace-pre-wrap">{describe(key, conflict.current, board)}</dd>
          </div>
        </dl>
      ))}
      <div className="flex flex-wrap gap-2">
        <Button look="secondary" onClick={onOverwrite}>Dùng bản của tôi</Button>
        <Button look="secondary" onClick={onDiscard}>Giữ bản của họ</Button>
      </div>
    </section>
  );
}
