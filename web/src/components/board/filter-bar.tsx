"use client";

import clsx from "clsx";
import { Filter as FilterIcon, SearchNormal1 } from "iconsax-reactjs";
import type { ReactNode } from "react";
import type { Board, Priority } from "@/lib/api";
import { choices, dueNames, isFiltering, noFilter, unassigned, type Due, type Filter } from "@/lib/filter";
import { labelColors, priorityNames } from "@/lib/format";
import { Avatar, Button } from "../common";
import { Checkbox } from "../ui/checkbox";
import { Input } from "../ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "../ui/popover";

type Props = { board: Board; me?: string; filter: Filter; shown: number; onChange: (filter: Filter) => void };

export function FilterBar({ board, me, filter, shown, onChange }: Props) {
  const count = choices(filter);
  const members = [...board.members].sort((a, b) => Number(b.id === me) - Number(a.id === me)); // mình đứng đầu
  function group<T extends string>(title: string, key: "labels" | "people" | "dues" | "priorities", options: { value: T; name: string; icon?: ReactNode }[]) {
    if (options.length === 0) return null;
    const selected: string[] = filter[key];
    return (
      <fieldset>
        <legend className="mb-1 font-medium">{title}</legend>
        {options.map((o) => (
          <label key={o.value} className="flex min-h-8 cursor-pointer items-center gap-2.5 rounded-md px-1.5 hover:bg-canvas">
            <Checkbox
              checked={selected.includes(o.value)}
              onCheckedChange={(on) => onChange({ ...filter, [key]: on ? [...selected, o.value] : selected.filter((v) => v !== o.value) })}
            />
            {o.icon}
            <span className="min-w-0 truncate">{o.name}</span>
          </label>
        ))}
      </fieldset>
    );
  }

  return (
    <div role="search" aria-label="Lọc thẻ" className="flex flex-wrap items-center gap-2 px-4 pb-3 sm:px-6">
      <div className="relative min-w-0 flex-1 sm:w-64 sm:flex-none">
        <SearchNormal1 aria-hidden className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
        <Input
          type="search" aria-label="Lọc theo chữ" placeholder="Lọc thẻ trong dự án" maxLength={100} value={filter.text}
          onChange={(e) => onChange({ ...filter, text: e.target.value })}
          className="bg-surface pl-8"
        />
      </div>
      <Popover>
        <PopoverTrigger asChild>
          <Button look="secondary">
            <FilterIcon aria-hidden className="size-4" /> Bộ lọc{count > 0 && ` (${count})`}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="start" aria-label="Bộ lọc" className="grid max-h-(--radix-popover-content-available-height) w-[min(30rem,calc(100vw-1.5rem))] gap-x-4 gap-y-4 overflow-y-auto text-sm sm:grid-cols-2">
          <div className="grid content-start gap-4">
            {group("Người phụ trách", "people", [
              ...members.map((m) => ({ value: m.id, name: m.id === me ? `${m.name} (bạn)` : m.name, icon: <Avatar user={m} className="size-6 text-[10px]" /> })),
              { value: unassigned, name: "Chưa giao" },
            ])}
            {group("Nhãn", "labels", board.labels.map((l) => ({
              value: l.id, name: l.name, icon: <span aria-hidden className={clsx("size-3.5 shrink-0 rounded-sm", labelColors[l.color]?.dot)} />,
            })))}
          </div>
          <div className="grid content-start gap-4">
            {group("Hạn chót", "dues", (Object.keys(dueNames) as Due[]).map((value) => ({ value, name: dueNames[value] })))}
            {group("Mức ưu tiên", "priorities", (Object.keys(priorityNames) as Priority[]).reverse().map((value) => ({ value, name: priorityNames[value] })))}
          </div>
        </PopoverContent>
      </Popover>
      {isFiltering(filter) && (
        <>
          <Button look="ghost" onClick={() => onChange(noFilter)}>Bỏ lọc</Button>
          <p role="status" className="text-muted-foreground">{shown ? `Hiện ${shown} trên ${board.cards.length} thẻ` : "Không có thẻ nào khớp"}</p>
        </>
      )}
    </div>
  );
}
