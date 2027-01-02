"use client";

import clsx from "clsx";
import { Kanban, Star1 } from "iconsax-reactjs";
import Link from "next/link";
import { useStar } from "@/lib/data";
import type { BoardLink } from "@/lib/api";
import { IconButton } from "./common";

const colors = ["bg-emerald-600", "bg-sky-600", "bg-amber-600", "bg-rose-600", "bg-violet-600", "bg-slate-600"];

/** Ô màu đứng trước tên nhóm hoặc bảng. Màu lấy theo mã nên mỗi nhóm, bảng luôn giữ một màu. */
export function Mark({ id, name, className = "size-5 rounded text-[11px]" }: { id: string; /** Có thì hiện chữ cái đầu (nhóm), không thì hiện hình bảng. */ name?: string; className?: string }) {
  return (
    <span aria-hidden className={clsx("inline-flex shrink-0 items-center justify-center font-semibold text-white", colors[parseInt(id.slice(0, 6), 16) % colors.length], className)}>
      {name ? name.trim()[0].toUpperCase() : <Kanban variant="Bold" className="size-[65%]" />}
    </span>
  );
}

export function StarButton({ board, className }: { board: BoardLink; className?: string }) {
  const star = useStar();
  return (
    <IconButton label={`${board.starred ? "Bỏ sao" : "Gắn sao"} dự án ${board.name}`} onClick={() => star(board.id, !board.starred)} className={className}>
      {/* Kiểu Bold của icon này có gạch chéo, nên tự tô kín kiểu thường. */}
      <Star1 aria-hidden className={clsx("size-4.5", board.starred && "text-amber-500 [&_path]:fill-current")} />
    </IconButton>
  );
}

/** Ô bảng ở trang chủ và trang nhóm. */
export function BoardTile({ board, note }: { board: BoardLink; note: string }) {
  return (
    <li className="relative">
      <Link href={`/boards/${board.id}`} className="flex h-full items-center gap-3 rounded-lg border border-line bg-surface p-3.5 pr-12 transition-colors hover:border-brand hover:bg-canvas">
        <Mark id={board.id} className="size-9 rounded-md" />
        <span className="min-w-0">
          <span className="block truncate font-semibold" title={board.name}>{board.name}</span>
          <span className="block truncate text-xs text-muted-foreground">{note}</span>
        </span>
      </Link>
      <StarButton board={board} className="absolute top-1/2 right-2.5 -translate-y-1/2" />
    </li>
  );
}
