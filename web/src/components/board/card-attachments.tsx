"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import { DocumentText, Paperclip2, Trash } from "iconsax-reactjs";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { api, messageOf, type Attachment, type Card, type Person } from "@/lib/api";
import { keys, type BoardActions } from "@/lib/data";
import { fileSize, fullTime, timeAgo } from "@/lib/format";
import { Button, ConfirmDialog, IconButton } from "../common";
import { Section } from "./card-details";

const maxSize = 20 * 1024 * 1024;

/** Mở bằng thẻ <a> thường thì access token hết hạn sẽ ra trang lỗi, nên gọi API trước để nó được làm mới. */
async function open(file: Attachment) {
  // Tab phải mở ngay trong lúc bấm, nếu đợi xong mới mở thì bị trình duyệt chặn.
  const tab = file.imageType ? window.open("", "_blank") : null;
  try {
    await api("GET", "/me");
    if (tab) {
      tab.opener = null;
      tab.location.href = `/api/attachments/${file.id}`;
    } else {
      // Đây là file để tải về, không phải một trang của Next.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign(`/api/attachments/${file.id}`);
    }
  } catch (error) {
    tab?.close();
    toast.error(messageOf(error));
  }
}

export function Attachments({ card, files, people, canEdit, actions }: { card: Card; files: Attachment[]; people: Person[]; canEdit: boolean; actions: BoardActions }) {
  const client = useQueryClient();
  const picker = useRef<HTMLInputElement>(null);
  const [deleting, setDeleting] = useState<Attachment | null>(null);
  // Không dùng BoardActions: hàng đợi ở đó gửi lần lượt, một file lớn sẽ chặn mọi thao tác khác trên bảng.
  const upload = useMutation({
    mutationFn: async (chosen: File[]) => {
      for (const file of chosen) {
        if (file.size > maxSize) toast.error(`${file.name} quá lớn, mỗi file tối đa 20 MB.`);
        else await api("POST", `/cards/${card.id}/attachments?name=${encodeURIComponent(file.name)}`, file);
      }
    },
    onError: (error) => toast.error(messageOf(error)),
    onSettled: () => client.invalidateQueries({ queryKey: keys.board(card.boardId) }),
  });

  if (!canEdit && files.length === 0) return null;
  return (
    <Section
      title="File đính kèm"
      aside={canEdit && (
        <Button look="secondary" pending={upload.isPending} onClick={() => picker.current?.click()} className="ml-auto min-h-8 px-2.5">
          {!upload.isPending && <Paperclip2 aria-hidden className="size-4" />} {upload.isPending ? "Đang tải lên" : "Đính kèm"}
        </Button>
      )}
    >
      <input
        ref={picker} type="file" multiple hidden aria-label="Chọn file đính kèm"
        onChange={(e) => {
          const chosen = [...(e.target.files ?? [])];
          e.target.value = "";
          if (chosen.length) upload.mutate(chosen);
        }}
      />
      {files.length > 0 && (
        <ul className="grid grid-cols-1 gap-1.5">
          {files.map((file) => (
            <li key={file.id} className="flex items-center gap-3 rounded-md border border-line p-2">
              <button type="button" onClick={() => void open(file)} className="flex min-w-0 flex-1 items-center gap-3 rounded-sm text-left">
                <span className="flex h-12 w-16 shrink-0 items-center justify-center overflow-hidden rounded-sm bg-canvas text-muted-foreground">
                  {file.imageType
                    // Ảnh cần cookie để tải nên không qua bộ tối ưu của Next.
                    // eslint-disable-next-line @next/next/no-img-element
                    ? <img src={`/api/attachments/${file.id}`} alt="" loading="lazy" className="size-full object-cover" />
                    : <DocumentText aria-hidden className="size-5" />}
                </span>
                <span className="min-w-0">
                  <span className="block truncate font-medium hover:underline" title={file.name}>{file.name}</span>
                  <span className="block truncate text-muted-foreground" title={fullTime(file.createdAt)}>
                    {[fileSize(file.size), people.find((p) => p.id === file.uploaderId)?.name, timeAgo(file.createdAt)].filter(Boolean).join(", ")}
                  </span>
                </span>
              </button>
              {canEdit && <IconButton label={`Xóa file ${file.name}`} onClick={() => setDeleting(file)}><Trash className="size-4" /></IconButton>}
            </li>
          ))}
        </ul>
      )}
      {deleting && (
        <ConfirmDialog title="Xóa file" action="Xóa file" onClose={() => setDeleting(null)} onConfirm={() => actions.submit("DELETE", `/attachments/${deleting.id}`)}>
          <p>Xóa <strong className="font-semibold break-all">{deleting.name}</strong> khỏi thẻ? Không thể khôi phục.</p>
        </ConfirmDialog>
      )}
    </Section>
  );
}
