"use client";

import clsx from "clsx";
import { Add, Edit2 } from "iconsax-reactjs";
import { useState } from "react";
import type { Board, Label } from "@/lib/api";
import { useSubmit, type BoardActions } from "@/lib/data";
import { labelColors } from "@/lib/format";
import { Button, Field, FormError, IconButton } from "../common";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

type Props = { board: Board; selected: string[]; onChange: (ids: string[]) => void; actions: BoardActions };

export function LabelPicker({ board, selected, onChange, actions }: Props) {
  const [editing, setEditing] = useState<Label | "new" | null>(null);
  const toggle = (id: string) =>
    // Server trả về nhãn theo thứ tự id, giữ giống vậy để so sánh khi có xung đột.
    onChange((selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]).sort());

  return (
    <Popover onOpenChange={() => setEditing(null)}>
      <PopoverTrigger asChild>
        <Button look="secondary" className="min-h-8 px-2.5"><Add aria-hidden className="size-4" /> Nhãn</Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Chọn nhãn" className="p-3 text-sm">
        {editing ? (
          <LabelForm
            label={editing === "new" ? null : editing}
            onDone={() => setEditing(null)}
            onSave={async (values) => {
              if (editing !== "new") return actions.submit("PATCH", `/labels/${editing.id}`, values);
              const created = await actions.submit<Label>("POST", `/boards/${board.board.id}/labels`, values);
              toggle(created.id); // tạo nhãn ngay trong thẻ là để gắn vào thẻ
            }}
            onDelete={(id) => actions.submit("DELETE", `/labels/${id}`)}
          />
        ) : (
          <>
            {board.labels.length === 0 && <p className="pb-2 text-muted-foreground">Bảng này chưa có nhãn nào.</p>}
            <ul className="max-h-64 overflow-y-auto">
              {board.labels.map((label) => (
                <li key={label.id} className="flex items-center gap-1">
                  <label className="flex min-h-9 min-w-0 flex-1 cursor-pointer items-center gap-2.5 rounded-md px-2 hover:bg-canvas">
                    <Checkbox checked={selected.includes(label.id)} onCheckedChange={() => toggle(label.id)} />
                    <span aria-hidden className={clsx("size-3.5 shrink-0 rounded-sm", labelColors[label.color]?.dot)} />
                    <span className="truncate">{label.name}</span>
                  </label>
                  <IconButton label={`Sửa nhãn ${label.name}`} onClick={() => setEditing(label)}><Edit2 className="size-3.5" /></IconButton>
                </li>
              ))}
            </ul>
            <Button look="ghost" onClick={() => setEditing("new")} className="mt-1 w-full justify-start! px-2"><Add aria-hidden className="size-4" /> Tạo nhãn mới</Button>
          </>
        )}
      </PopoverContent>
    </Popover>
  );
}

function LabelForm({ label, onDone, onSave, onDelete }: {
  label: Label | null; onDone: () => void;
  onSave: (values: { name: string; color: string }) => Promise<unknown>; onDelete: (id: string) => Promise<unknown>;
}) {
  const [confirming, setConfirming] = useState(false);
  const form = useSubmit(async ({ name, color }) => {
    if (confirming && label) await onDelete(label.id);
    else await onSave({ name, color });
    onDone();
  });
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid gap-3">
      <div hidden={confirming} className="grid gap-3">
        <Field label="Tên nhãn" name="name" defaultValue={label?.name} maxLength={30} autoComplete="off" autoFocus error={form.fields.name} />
        <fieldset>
          <legend className="mb-1.5 font-medium">Màu</legend>
          <div className="flex flex-wrap gap-2">
            {Object.entries(labelColors).map(([value, color], i) => (
              <label key={value} title={color.name} className={clsx("size-7 cursor-pointer rounded-md ring-offset-2 has-checked:ring-2 has-checked:ring-ink has-focus-visible:ring-2 has-focus-visible:ring-brand", color.dot)}>
                <input type="radio" name="color" value={value} aria-label={color.name} defaultChecked={label ? label.color === value : i === 0} className="sr-only" />
              </label>
            ))}
          </div>
        </fieldset>
      </div>
      {confirming && <p>Xóa nhãn <strong className="font-semibold">{label?.name}</strong> khỏi mọi thẻ trong bảng? Không thể khôi phục.</p>}
      <FormError>{form.message}</FormError>
      <div className="flex gap-2">
        <Button type="submit" pending={form.pending} className={confirming ? "bg-danger!" : ""}>{confirming ? "Xóa nhãn" : label ? "Lưu" : "Tạo nhãn"}</Button>
        <Button look="ghost" onClick={() => (confirming ? setConfirming(false) : onDone())}>Hủy</Button>
        {label && !confirming && <Button look="danger" onClick={() => setConfirming(true)} className="ml-auto">Xóa</Button>}
      </div>
    </form>
  );
}
