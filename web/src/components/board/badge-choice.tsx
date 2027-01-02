"use client";

import clsx from "clsx";
import { type Icon, ArrowDown2, ArrowUp2, Danger, Minus, Record as Circle, TickCircle, Timer1 } from "iconsax-reactjs";
import type { Board, Priority } from "@/lib/api";
import { priorityNames } from "@/lib/format";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "../ui/select";

type Look = { Icon: Icon; color: string };
export type BadgeOption = Look & { value: string; name: string };

// Dấu "!" giữ màu cả khi ô bị khóa, vì ô chọn bị khóa vốn có nền xám.
const gray = "bg-slate-200! text-ink";

const priorityLooks: Record<Priority, Look> = {
  none: { Icon: Circle, color: gray },
  low: { Icon: ArrowDown2, color: "bg-sky-100! text-sky-900" },
  medium: { Icon: Minus, color: "bg-amber-100! text-amber-900" },
  high: { Icon: ArrowUp2, color: "bg-orange-200! text-orange-950" },
  urgent: { Icon: Danger, color: "bg-red-100! text-red-900" },
};

export const priorityOptions: BadgeOption[] = (Object.keys(priorityLooks) as Priority[]).map((value) => ({ value, name: priorityNames[value], ...priorityLooks[value] }));

/** Cột do người dùng tự đặt tên, nên màu dựa vào vai trò: cột hoàn thành màu xanh lá, cột đầu tiên màu xám, còn lại là đang làm. */
export const columnLook = (isDone: boolean, isFirst: boolean): Look =>
  isDone ? { Icon: TickCircle, color: "bg-green-100! text-green-900" } : isFirst ? { Icon: Circle, color: gray } : { Icon: Timer1, color: "bg-blue-100! text-blue-900" };

export function columnOptions(columns: Board["columns"]): BadgeOption[] {
  return columns.map((c, i) => ({ value: c.id, name: c.name, ...columnLook(c.isDone, i === 0) }));
}

export const archivedColumn = (id: string): BadgeOption => ({ value: id, name: "Cột đã lưu trữ", Icon: Circle, color: gray });

/** Ô chọn có dạng nhãn màu. Người không được sửa chỉ thấy nhãn, không có mũi tên. */
export function BadgeChoice({ id, value, options, disabled, onChange }: { id: string; value: string; options: BadgeOption[]; disabled: boolean; onChange: (value: string) => void }) {
  const current = options.find((o) => o.value === value);
  return (
    <Select value={value} disabled={disabled} onValueChange={onChange}>
      <SelectTrigger
        id={id}
        className={clsx("max-w-full border-transparent font-medium shadow-none transition-[filter] not-disabled:hover:brightness-95 disabled:cursor-default disabled:opacity-100 disabled:[&>svg]:hidden [&>svg]:text-current!", current?.color)}
      >
        <SelectValue>{current && <><current.Icon aria-hidden className="size-4 text-current" /><span className="truncate">{current.name}</span></>}</SelectValue>
      </SelectTrigger>
      <SelectContent position="popper" align="start" className="max-w-[calc(100vw-1.5rem)]">
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            <span className={clsx("inline-flex max-w-64 min-w-0 items-center gap-1.5 rounded px-2 py-0.5 font-medium", o.color)}>
              <o.Icon aria-hidden className="size-3.5 text-current" /><span className="truncate">{o.name}</span>
            </span>
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
