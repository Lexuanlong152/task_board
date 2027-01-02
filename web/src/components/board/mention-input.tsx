"use client";

import clsx from "clsx";
import { useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Member } from "@/lib/api";
import { mentionAt } from "@/lib/mentions";
import { Avatar } from "../common";
import { Textarea } from "../ui/textarea";

/** Ô nhập nhiều dòng, gõ @ thì hiện danh sách thành viên để chọn. */
export function MentionInput({ label, value, onChange, onSubmit, members, names, placeholder, autoFocus }: {
  label: string; value: string; onChange: (value: string) => void; onSubmit: () => void;
  members: Member[]; names: Map<string, string>; placeholder?: string; autoFocus?: boolean;
}) {
  const listId = useId();
  const input = useRef<HTMLTextAreaElement>(null);
  const [caret, setCaret] = useState<number | null>(null); // null khi không cần gợi ý
  const [closedAt, setClosedAt] = useState<number | null>(null); // dấu @ mà người dùng đã bấm Esc
  const [active, setActive] = useState(0);

  const at = caret === null ? null : mentionAt(value, caret, members);
  const open = at !== null && at.start !== closedAt;
  const index = open ? Math.min(active, at.found.length - 1) : 0;

  function pick(member: Member) {
    if (!at || caret === null) return;
    const inserted = `@${names.get(member.id)} `;
    const next = at.start + inserted.length;
    // Đưa chữ mới vào ô ngay để đặt được con trỏ. Đợi tới khung hình sau thì người gõ nhanh bị kéo con trỏ về giữa chừng.
    flushSync(() => {
      onChange(value.slice(0, at.start) + inserted + value.slice(caret));
      setCaret(null);
    });
    input.current?.focus();
    input.current?.setSelectionRange(next, next);
  }

  function onKeyDown(event: React.KeyboardEvent) {
    if (event.nativeEvent.isComposing) return;
    if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) {
      event.preventDefault();
      return onSubmit();
    }
    if (!open) return;
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step) setActive((index + step + at.found.length) % at.found.length);
    else if (event.key === "Enter" || event.key === "Tab") pick(at.found[index]);
    else if (event.key === "Escape") setClosedAt(at.start);
    else return;
    event.preventDefault();
  }

  return (
    <div className="relative">
      <Textarea
        ref={input} aria-label={label} value={value} placeholder={placeholder} autoFocus={autoFocus} maxLength={5_000}
        role="combobox" aria-autocomplete="list" aria-expanded={open} aria-controls={open ? listId : undefined}
        aria-activedescendant={open ? `${listId}-${index}` : undefined}
        onChange={(e) => {
          onChange(e.target.value);
          setCaret(e.target.selectionStart);
          setActive(0);
          setClosedAt((start) => (start !== null && e.target.value[start] === "@" ? start : null));
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setCaret(null)}
        className="max-h-64 min-h-18 resize-none leading-relaxed"
      />
      {open && (
        <ul id={listId} role="listbox" aria-label="Nhắc tới" className="absolute top-full left-0 z-10 mt-1 w-72 max-w-full rounded-md border bg-popover p-1 shadow-md">
          {at.found.map((m, i) => (
            <li
              key={m.id} id={`${listId}-${i}`} role="option" aria-selected={i === index}
              onMouseDown={(e) => { e.preventDefault(); pick(m); }} // mousedown, vì click thì ô nhập đã mất focus
              className={clsx("flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2", i === index ? "bg-canvas" : "hover:bg-canvas")}
            >
              <Avatar user={m} className="size-6 text-[10px]" />
              <span className="truncate">{names.get(m.id)}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
