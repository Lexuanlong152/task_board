"use client";

import clsx from "clsx";
import { SearchNormal1 } from "iconsax-reactjs";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type KeyboardEvent } from "react";
import { messageOf, type SearchHit } from "@/lib/api";
import { useSearch } from "@/lib/data";
import { highlight } from "@/lib/text";
import { Dialog } from "./common";
import { Input } from "./ui/input";

/** Nút tìm thẻ trên thanh đầu trang; mở được bằng Ctrl+K hoặc ⌘K ở bất kỳ đâu. */
export function SearchButton() {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key.toLowerCase() !== "k" || !(e.ctrlKey || e.metaKey) || e.shiftKey || e.altKey) return;
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  return (
    <>
      <button
        type="button" aria-label="Tìm thẻ" aria-keyshortcuts="Control+K Meta+K" title="Tìm thẻ (Ctrl+K)" onClick={() => setOpen(true)}
        className="inline-flex size-9 shrink-0 items-center justify-center gap-2 rounded-md text-muted-foreground hover:bg-canvas sm:w-full sm:max-w-xl sm:shrink sm:justify-start sm:border sm:border-input sm:bg-surface sm:px-3"
      >
        <SearchNormal1 aria-hidden className="size-4.5" /> <span className="max-sm:hidden">Tìm thẻ</span>
        <kbd aria-hidden className="ml-auto rounded border border-line px-1.5 font-sans text-xs max-sm:hidden">Ctrl K</kbd>
      </button>
      {open && <SearchDialog onClose={() => setOpen(false)} />}
    </>
  );
}

function SearchDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const listId = useId();
  const [text, setText] = useState("");
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(0);
  const typed = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => {
      setQuery(typed);
      setIndex(0);
    }, 200);
    return () => clearTimeout(timer);
  }, [typed]);
  const { data, error, isPlaceholderData } = useSearch(query);
  const hits = typed && query && data ? data : [];
  const settled = typed === query && !isPlaceholderData;

  function go(hit: SearchHit) {
    onClose();
    router.push(`/boards/${hit.boardId}?card=${hit.cardId}`);
  }
  function onKeyDown(e: KeyboardEvent) {
    if (e.nativeEvent.isComposing || hits.length === 0) return;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const next = (index + (e.key === "ArrowDown" ? 1 : -1) + hits.length) % hits.length;
      setIndex(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      e.preventDefault();
      if (settled) go(hits[index]); // danh sách còn là của từ khóa cũ thì chưa mở gì
    }
  }

  return (
    <Dialog title="Tìm thẻ" onClose={onClose}>
      <Input
        role="combobox" aria-label="Từ khóa" aria-expanded={hits.length > 0} aria-controls={listId} aria-autocomplete="list"
        aria-activedescendant={hits.length ? `${listId}-${index}` : undefined}
        value={text} maxLength={200} autoFocus autoComplete="off" placeholder="Tên thẻ, mô tả hoặc bình luận"
        onChange={(e) => setText(e.target.value)} onKeyDown={onKeyDown}
      />
      <p role="status" className={clsx("text-muted-foreground", (hits.length === 0 || error) && "mt-3")}>
        {error ? messageOf(error)
          : !typed ? "Tìm trong mọi dự án của bạn. Không cần gõ dấu."
          : hits.length > 0 ? <span className="sr-only">{hits.length} kết quả</span>
          : settled && data ? `Không có thẻ nào khớp với “${typed}”.` : "Đang tìm…"}
      </p>
      <ul id={listId} role="listbox" aria-label="Kết quả" className={clsx("-mx-2 grid max-h-[60dvh] grid-cols-1 overflow-y-auto", hits.length > 0 && "mt-3", !settled && "opacity-60")}>
        {hits.map((hit, i) => (
          <li
            key={hit.cardId} id={`${listId}-${i}`} role="option" aria-selected={i === index}
            onMouseMove={() => setIndex(i)} onClick={() => go(hit)}
            className={clsx("cursor-pointer rounded-md px-3 py-2.5", i === index && "bg-canvas")}
          >
            <p className="font-medium break-words"><Marked text={hit.title} query={query} /></p>
            {hit.snippet && (
              <p className="line-clamp-2 break-words text-muted-foreground">
                {hit.match === "comment" && "Bình luận: "}<Marked text={hit.snippet} query={query} />
              </p>
            )}
            <p className="mt-0.5 truncate text-xs text-muted-foreground">
              {hit.workspaceName} / {hit.boardName}{hit.boardArchived && " (đã lưu trữ)"} / {hit.columnName}
            </p>
          </li>
        ))}
      </ul>
    </Dialog>
  );
}

function Marked({ text, query }: { text: string; query: string }) {
  return highlight(text, query).map((part, i) =>
    part.hit ? <mark key={i} className="rounded-xs bg-amber-200 text-ink">{part.text}</mark> : part.text);
}
