"use client";

import { useQueryClient } from "@tanstack/react-query";
import clsx from "clsx";
import { Notification as BellIcon } from "iconsax-reactjs";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { api, messageOf, type Notification } from "@/lib/api";
import { keys, useNotifications } from "@/lib/data";
import { fullTime, timeAgo } from "@/lib/format";
import { Popover, PopoverContent, PopoverTrigger } from "./ui/popover";

function sentence({ kind, actorName, cardTitle, dueDate }: Notification) {
  const actor = <strong className="font-semibold">{actorName ?? "Một thành viên"}</strong>;
  const card = <strong className="font-semibold">{cardTitle}</strong>;
  if (kind === "assigned") return <>{actor} giao cho bạn thẻ {card}</>;
  if (kind === "mentioned") return <>{actor} nhắc tới bạn trong thẻ {card}</>;
  return <>Thẻ {card} đến hạn ngày {dueDate?.split("-").slice(1).reverse().map(Number).join("/")}</>;
}

export function Bell() {
  const client = useQueryClient();
  const [open, setOpen] = useState(false);
  const { data, error } = useNotifications();
  const unread = data?.unread ?? 0;

  async function read(id?: string) {
    try {
      await api("POST", "/notifications/read", { id });
    } catch (e) {
      toast.error(messageOf(e));
    }
    await client.invalidateQueries({ queryKey: keys.notifications });
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button type="button" aria-label={unread ? `Thông báo, ${unread} chưa đọc` : "Thông báo"} className="relative inline-flex size-9 items-center justify-center rounded-md text-muted-foreground hover:bg-ink/8 hover:text-ink">
          <BellIcon aria-hidden className="size-5" />
          {unread > 0 && (
            <span aria-hidden className="absolute top-0.5 right-0 min-w-4 rounded-full bg-danger px-1 text-center text-[10px] leading-4 font-semibold text-white">{unread > 99 ? "99+" : unread}</span>
          )}
        </button>
      </PopoverTrigger>
      <PopoverContent align="end" aria-label="Thông báo" className="w-[min(24rem,calc(100vw-1.5rem))] p-0 text-sm">
        <div className="flex min-h-11 items-center justify-between gap-3 border-b px-4">
          <h2 className="font-semibold">Thông báo</h2>
          {unread > 0 && <button type="button" onClick={() => read()} className="text-muted-foreground underline hover:text-ink">Đánh dấu đã đọc hết</button>}
        </div>
        {!data && <p className="p-4 text-muted-foreground">{error ? messageOf(error) : "Đang tải…"}</p>}
        {data?.items.length === 0 && <p className="p-4 text-muted-foreground">Chưa có gì mới. Bạn sẽ được báo ở đây khi có người giao thẻ, nhắc tên bạn, hoặc khi thẻ của bạn sắp tới hạn.</p>}
        {!!data?.items.length && (
          <ul className="max-h-[min(28rem,70dvh)] divide-y divide-line overflow-y-auto">
            {data.items.map((n) => (
              <li key={n.id}>
                <Link
                  href={`/boards/${n.boardId}?card=${n.cardId}`}
                  onClick={() => {
                    setOpen(false);
                    if (!n.readAt) void read(n.id);
                  }}
                  className={clsx("flex gap-3 px-4 py-3 -outline-offset-2 hover:bg-canvas", n.readAt && "text-muted-foreground")}
                >
                  <span className={clsx("relative mt-1.5 size-2 shrink-0 rounded-full", !n.readAt && "bg-brand")}>{!n.readAt && <span className="sr-only">Chưa đọc</span>}</span>
                  <span className="min-w-0">
                    <span className="block break-words">{sentence(n)}</span>
                    <span className="block text-xs text-muted-foreground" title={fullTime(n.createdAt)}>{n.boardName}, {timeAgo(n.createdAt).toLowerCase()}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </PopoverContent>
    </Popover>
  );
}
