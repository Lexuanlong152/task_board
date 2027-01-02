"use client";

import clsx from "clsx";
import { Add } from "iconsax-reactjs";
import type { Board } from "@/lib/api";
import { labelColors } from "@/lib/format";
import { Button } from "../common";
import { Checkbox } from "../ui/checkbox";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

/** Chọn nhãn có sẵn để gắn vào thẻ. Việc tạo và sửa nhãn nằm ở LabelsDialog. */
export function LabelPicker({ board, selected, onChange }: { board: Board; selected: string[]; onChange: (ids: string[]) => void }) {
  const toggle = (id: string) =>
    // Server trả về nhãn theo thứ tự id, giữ giống vậy để so sánh khi có xung đột.
    onChange((selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]).sort());

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button look="secondary" className="min-h-8 px-2.5"><Add aria-hidden className="size-4" /> Nhãn</Button>
      </PopoverTrigger>
      <PopoverContent align="start" aria-label="Chọn nhãn" className="p-3 text-sm">
        {board.labels.length === 0 && (
          <p className="text-muted-foreground">
            Dự án này chưa có nhãn nào. {board.role === "owner" || board.role === "admin" ? "Tạo nhãn ở mục Quản lý nhãn trong menu của dự án." : "Chủ nhóm hoặc quản trị viên có thể tạo nhãn cho dự án."}
          </p>
        )}
        <ul className="max-h-64 overflow-y-auto">
          {board.labels.map((label) => (
            <li key={label.id}>
              <label className="flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2 hover:bg-canvas">
                <Checkbox checked={selected.includes(label.id)} onCheckedChange={() => toggle(label.id)} />
                <span aria-hidden className={clsx("size-3.5 shrink-0 rounded-sm", labelColors[label.color]?.dot)} />
                <span className="min-w-0 truncate">{label.name}</span>
              </label>
            </li>
          ))}
        </ul>
      </PopoverContent>
    </Popover>
  );
}
