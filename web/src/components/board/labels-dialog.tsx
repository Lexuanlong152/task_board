"use client";

import clsx from "clsx";
import { Edit2, Trash } from "iconsax-reactjs";
import { useState } from "react";
import type { Board, Label } from "@/lib/api";
import { useSubmit, type BoardActions } from "@/lib/data";
import { labelColors } from "@/lib/format";
import { Button, ConfirmDialog, Dialog, Field, FormError } from "../common";
import { LabelChip } from "./card-tile";

type Values = { name: string; color: string };

/** Nơi duy nhất tạo, sửa và xóa nhãn của bảng, dành cho chủ nhóm và quản trị viên. Trong thẻ chỉ chọn nhãn có sẵn. */
export function LabelsDialog({ board, actions, onClose }: { board: Board; actions: BoardActions; onClose: () => void }) {
  const [created, setCreated] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Label | null>(null);
  const unusedColor = Object.keys(labelColors).find((color) => !board.labels.some((l) => l.color === color));
  return (
    <Dialog title="Quản lý nhãn" size="lg" onClose={onClose}>
      {/* Đổi key để biểu mẫu trống lại sau mỗi lần tạo, tiện nhập liền nhiều nhãn. */}
      <LabelForm
        key={created} action="Tạo nhãn" color={unusedColor} autoFocus
        onSave={async (values) => {
          await actions.submit("POST", `/boards/${board.board.id}/labels`, values);
          setCreated((n) => n + 1);
        }}
      />
      <h3 className="mt-6 mb-2 font-semibold">Nhãn của dự án</h3>
      {board.labels.length === 0 && <p className="text-muted-foreground">Chưa có nhãn nào. Nhãn tạo ở đây sẽ hiện trong thẻ để mọi người chọn.</p>}
      <ul className="grid grid-cols-1 gap-2">
        {board.labels.map((label) => {
          const used = board.cards.filter((c) => c.labelIds.includes(label.id)).length;
          return (
            <li key={label.id} className="rounded-md border border-line py-2.5 pr-2.5 pl-3.5">
              {editing === label.id ? (
                <LabelForm
                  action="Lưu" name={label.name} color={label.color} autoFocus onCancel={() => setEditing(null)}
                  onSave={async (values) => {
                    await actions.submit("PATCH", `/labels/${label.id}`, values);
                    setEditing(null);
                  }}
                />
              ) : (
                <div className="flex items-center gap-3">
                  <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-3 gap-y-1">
                    <LabelChip name={label.name} color={label.color} />
                    <span className="text-muted-foreground">{used} thẻ</span>
                  </div>
                  <Button look="secondary" aria-label={`Sửa nhãn ${label.name}`} title="Sửa" onClick={() => setEditing(label.id)}>
                    <Edit2 aria-hidden className="size-4" /> <span className="hidden sm:inline">Sửa</span>
                  </Button>
                  <Button look="danger" aria-label={`Xóa nhãn ${label.name}`} title="Xóa" onClick={() => setDeleting(label)} className="border border-danger/40">
                    <Trash aria-hidden className="size-4" /> <span className="hidden sm:inline">Xóa</span>
                  </Button>
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {deleting && (
        <ConfirmDialog title="Xóa nhãn" action="Xóa nhãn" onClose={() => setDeleting(null)} onConfirm={() => actions.submit("DELETE", `/labels/${deleting.id}`)}>
          <p className="break-words">Nhãn <strong className="font-semibold">{deleting.name}</strong> sẽ bị gỡ khỏi mọi thẻ trong dự án. Không thể khôi phục.</p>
        </ConfirmDialog>
      )}
    </Dialog>
  );
}

function LabelForm({ action, name, color = Object.keys(labelColors)[0], autoFocus, onSave, onCancel }: Partial<Values> & {
  action: string; autoFocus?: boolean; onSave: (values: Values) => Promise<unknown>; onCancel?: () => void;
}) {
  const form = useSubmit(({ name, color }) => onSave({ name, color }));
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid gap-3">
      <Field label="Tên nhãn" name="name" defaultValue={name} maxLength={30} autoComplete="off" autoFocus={autoFocus} error={form.fields.name} />
      <fieldset>
        <legend className="mb-1.5 font-medium">Màu</legend>
        <div className="flex flex-wrap gap-2">
          {Object.entries(labelColors).map(([value, c]) => (
            <label key={value} title={c.name} className={clsx("size-7 cursor-pointer rounded-md ring-offset-2 has-checked:ring-2 has-checked:ring-ink has-focus-visible:ring-2 has-focus-visible:ring-brand", c.dot)}>
              <input type="radio" name="color" value={value} aria-label={c.name} defaultChecked={value === color} className="sr-only" />
            </label>
          ))}
        </div>
      </fieldset>
      <FormError>{form.message ?? form.fields.color}</FormError>
      <div className="flex gap-2">
        <Button type="submit" pending={form.pending}>{action}</Button>
        {onCancel && <Button look="ghost" onClick={onCancel}>Hủy</Button>}
      </div>
    </form>
  );
}
