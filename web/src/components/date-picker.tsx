"use client";

import { Calendar as CalendarIcon } from "iconsax-reactjs";
import { useState } from "react";
import { vi } from "react-day-picker/locale/vi";
import { Calendar } from "./ui/calendar";
import { inputLook } from "./ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

// Hạn chót là ngày lịch không có múi giờ. new Date("2026-01-15") hiểu là giờ UTC nên có thể lệch một ngày.
function toDate(value: string) {
  const [y, m, d] = value.split("-").map(Number);
  return new Date(y, m - 1, d);
}
const two = (n: number) => String(n).padStart(2, "0");
const toValue = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;

/** `value` có dạng YYYY-MM-DD. */
export function DatePicker({ id, label, value, disabled, onChange }: {
  id: string; label: string; value: string | null; disabled?: boolean; onChange: (value: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const selected = value ? toDate(value) : undefined;
  const text = value ? value.split("-").reverse().join("/") : "Chưa đặt";
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger id={id} disabled={disabled} aria-label={`${label}: ${text}`} className={`${inputLook} flex items-center justify-between gap-2 text-left ${value ? "" : "text-muted-foreground"}`}>
        {text}
        <CalendarIcon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
      </PopoverTrigger>
      <PopoverContent align="start" aria-label={label} className="w-auto p-0">
        <Calendar
          mode="single" required autoFocus locale={vi} captionLayout="dropdown"
          startMonth={new Date(2000, 0)} endMonth={new Date(2100, 11)}
          selected={selected} defaultMonth={selected}
          formatters={{ formatMonthDropdown: (month) => `Tháng ${month.getMonth() + 1}` }}
          onSelect={(day) => {
            setOpen(false);
            if (toValue(day) !== value) onChange(toValue(day));
          }}
        />
      </PopoverContent>
    </Popover>
  );
}
