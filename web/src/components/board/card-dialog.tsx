"use client";

import { Archive } from "lucide-react";
import { useId, useRef, useState, type ReactNode } from "react";
import type { Board, Card, CardConflict, CardPatch, Priority } from "@/lib/api";
import type { BoardActions } from "@/lib/data";
import { labelColors, priorityNames } from "@/lib/format";
import { cardsIn } from "@/lib/order";
import { Button, Dialog, inputStyle } from "../ui";
import { LabelChip } from "./card-tile";
import { LabelPicker } from "./label-picker";

type Props = {
  card: Card; board: Board; canEdit: boolean; actions: BoardActions;
  conflict: CardConflict | null; clearConflict: () => void; onClose: () => void;
};
/** `base` là bản thẻ lúc bắt đầu gõ, dùng để phát hiện người khác sửa cùng trường. */
type Draft = { base: Card; text: string };

export function CardDialog({ card, board, canEdit, actions, conflict, clearConflict, onClose }: Props) {
  const [title, setTitle] = useState<Draft | null>(null);
  const [description, setDescription] = useState<Draft | null>(null);
  const [date, setDate] = useState<string | null>(null);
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
    <Dialog title={card.title} hideTitle wide onClose={close}>
      {conflict && (
        <ConflictNotice
          conflict={conflict} board={board}
          onOverwrite={() => { save(conflict.patch, conflict.current); clearConflict(); }}
          onDiscard={clearConflict}
        />
      )}
      <textarea
        ref={titleInput} aria-label="Tiêu đề" rows={1} maxLength={200} readOnly={!canEdit}
        value={title?.text ?? card.title}
        onFocus={() => canEdit && setTitle({ base: card, text: card.title })}
        onChange={(e) => setTitle((d) => ({ base: d?.base ?? card, text: e.target.value }))}
        onBlur={saveTitle}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }}
        className="-ml-2 field-sizing-content w-[calc(100%-2.5rem)] resize-none rounded-md px-2 py-1 text-xl leading-snug font-semibold hover:bg-canvas read-only:hover:bg-transparent"
      />
      <div className="mt-4 grid gap-6 sm:grid-cols-[1fr_14rem]">
        <div className="grid content-start gap-5">
          <div>
            <p className="mb-1.5 font-medium">Nhãn</p>
            <div className="flex flex-wrap items-center gap-1.5">
              {labels.map((l) => <LabelChip key={l.id} {...l} />)}
              {!canEdit && labels.length === 0 && <span className="text-muted">Không có</span>}
              {canEdit && <LabelPicker board={board} selected={card.labelIds} actions={actions} onChange={(labelIds) => save({ labelIds })} />}
            </div>
          </div>
          <Labelled label="Mô tả">
            {(id) => (
              <textarea
                id={id} readOnly={!canEdit} maxLength={20_000}
                placeholder={canEdit ? "Thêm mô tả: bối cảnh, việc cần làm, khi nào thì xong" : "Chưa có mô tả"}
                value={description?.text ?? card.description}
                onFocus={() => canEdit && setDescription({ base: card, text: card.description })}
                onChange={(e) => setDescription((d) => ({ base: d?.base ?? card, text: e.target.value }))}
                onBlur={saveDescription}
                className={`${inputStyle} field-sizing-content max-h-96 min-h-36 resize-none py-2 leading-relaxed`}
              />
            )}
          </Labelled>
        </div>
        <div className="grid content-start gap-4">
          <Labelled label="Cột">
            {(id) => (
              <select
                id={id} disabled={!canEdit} value={card.columnId} className={inputStyle}
                onChange={(e) => {
                  const all = cardsIn(board.cards, card.columnId);
                  const from = { columnId: card.columnId, afterId: all[all.findIndex((c) => c.id === card.id) - 1]?.id ?? null };
                  void actions.moveCard(card.id, from, { columnId: e.target.value, afterId: cardsIn(board.cards, e.target.value).at(-1)?.id ?? null });
                }}
              >
                {board.columns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {!column && <option value={card.columnId}>Cột đã lưu trữ</option>}
              </select>
            )}
          </Labelled>
          <Labelled label="Người phụ trách">
            {(id) => (
              <select id={id} disabled={!canEdit} value={card.assigneeId ?? ""} onChange={(e) => save({ assigneeId: e.target.value || null })} className={inputStyle}>
                <option value="">Chưa giao</option>
                {board.members.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
              </select>
            )}
          </Labelled>
          <Labelled label="Hạn chót">
            {(id) => (
              <>
                <input
                  id={id} type="date" min="2000-01-01" max="2100-12-31" readOnly={!canEdit} value={date ?? card.dueDate ?? ""} className={inputStyle}
                  onChange={(e) => {
                    setDate(e.target.value);
                    // Khi đang gõ dở năm, giá trị chưa hợp lệ nên chưa lưu.
                    if (e.target.value && e.target.validity.valid && e.target.value !== card.dueDate) save({ dueDate: e.target.value });
                  }}
                  onBlur={() => setDate(null)}
                />
                {canEdit && card.dueDate && <button type="button" onClick={() => save({ dueDate: null })} className="justify-self-start text-muted underline hover:text-ink">Xóa hạn chót</button>}
              </>
            )}
          </Labelled>
          <Labelled label="Mức ưu tiên">
            {(id) => (
              <select id={id} disabled={!canEdit} value={card.priority} onChange={(e) => save({ priority: e.target.value as Priority })} className={inputStyle}>
                {Object.entries(priorityNames).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
              </select>
            )}
          </Labelled>
          {canEdit && (
            <Button look="secondary" className="justify-self-start" onClick={() => { void actions.archiveCard(card.id); clearConflict(); onClose(); }}>
              <Archive aria-hidden className="size-4" /> Lưu trữ thẻ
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
      <label htmlFor={id} className="font-medium">{label}</label>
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
    <section role="alert" className="mt-8 mb-4 grid gap-3 rounded-md bg-amber-100 p-4 text-amber-950">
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
