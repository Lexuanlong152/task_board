"use client";

import clsx from "clsx";
import { Trash } from "iconsax-reactjs";
import { useState } from "react";
import type { ChecklistItem } from "@/lib/api";
import type { BoardActions } from "@/lib/data";
import { Button, IconButton } from "../common";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Textarea } from "../ui/textarea";
import { Section } from "./card-details";

export function Checklist({ cardId, items, canEdit, actions }: { cardId: string; items: ChecklistItem[]; canEdit: boolean; actions: BoardActions }) {
  const [text, setText] = useState("");
  const done = items.filter((i) => i.done).length;
  const percent = items.length ? Math.round((done / items.length) * 100) : 0;

  async function add() {
    const adding = text.trim();
    if (!adding) return;
    setText(""); // xóa ngay để gõ tiếp việc sau mà không phải đợi server
    if (!(await actions.send("POST", `/cards/${cardId}/checklist`, { text: adding }))) setText((now) => now || adding);
  }

  if (!canEdit && items.length === 0) return null;
  return (
    <Section title="Checklist" aside={items.length > 0 && <span className="ml-auto text-muted-foreground">{done}/{items.length} việc, {percent}%</span>}>
      {items.length > 0 && (
        <>
          <div role="progressbar" aria-label="Tiến độ checklist" aria-valuenow={percent} className="h-1.5 overflow-hidden rounded-full bg-well">
            <div className="h-full rounded-full bg-brand transition-[width]" style={{ width: `${percent}%` }} />
          </div>
          <ul>
            {items.map((item) => <Row key={item.id} cardId={cardId} item={item} canEdit={canEdit} actions={actions} />)}
          </ul>
        </>
      )}
      {canEdit && (
        <form className="flex gap-2" onSubmit={(e) => { e.preventDefault(); void add(); }}>
          <Input aria-label="Việc mới" placeholder="Thêm một việc" value={text} maxLength={500} autoComplete="off" onChange={(e) => setText(e.target.value)} />
          <Button type="submit" look="secondary" disabled={!text.trim()}>Thêm</Button>
        </form>
      )}
    </Section>
  );
}

function Row({ cardId, item, canEdit, actions }: { cardId: string; item: ChecklistItem; canEdit: boolean; actions: BoardActions }) {
  const [draft, setDraft] = useState<string | null>(null);
  function save() {
    const text = draft?.replace(/\s+/g, " ").trim();
    if (text && text !== item.text) void actions.saveItem(cardId, item, { text });
    setDraft(null);
  }
  return (
    <li className="group flex items-start gap-1.5 rounded-md hover:bg-canvas">
      <span className="flex h-9 items-center pl-1.5">
        <Checkbox aria-label={item.text} checked={item.done} disabled={!canEdit} onCheckedChange={(checked) => void actions.saveItem(cardId, item, { done: checked === true })} />
      </span>
      <Textarea
        aria-label={`Sửa việc ${item.text}`} rows={1} maxLength={500} readOnly={!canEdit} value={draft ?? item.text}
        onFocus={() => canEdit && setDraft(item.text)}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={save}
        onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); e.currentTarget.blur(); } }}
        className={clsx("min-h-9 flex-1 resize-none border-transparent bg-transparent px-1.5 py-1.5 shadow-none", item.done && draft === null && "text-muted-foreground line-through")}
      />
      {canEdit && (
        <IconButton label={`Xóa việc ${item.text}`} onClick={() => void actions.deleteItem(cardId, item.id)} className="mt-0.5 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100">
          <Trash className="size-4" />
        </IconButton>
      )}
    </li>
  );
}
