"use client";

import { useState } from "react";
import type { Board, Comment, Person } from "@/lib/api";
import { useMe, type BoardActions } from "@/lib/data";
import { fullTime, timeAgo } from "@/lib/format";
import { mentionNames, parts, toBody, toText } from "@/lib/mentions";
import { Avatar, Button, ConfirmDialog } from "../common";
import { Section } from "./card-details";
import { MentionInput } from "./mention-input";

/** Bình luận đang gõ dở của từng thẻ, để lỡ đóng thẻ rồi mở lại vẫn còn. */
const drafts = new Map<string, string>();

export function Comments({ cardId, comments, people, board, canEdit, actions }: {
  cardId: string; comments: Comment[]; people: Person[]; board: Board; canEdit: boolean; actions: BoardActions;
}) {
  const me = useMe().data;
  const [text, setText] = useState(drafts.get(cardId) ?? "");
  const [sending, setSending] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<Comment | null>(null);
  const names = mentionNames(board.members, people);
  const everyone = [...board.members, ...people];
  const canModerate = board.role === "owner" || board.role === "admin";

  function write(value: string) {
    setText(value);
    drafts.set(cardId, value);
  }
  async function send() {
    if (!text.trim() || sending) return;
    setSending(true);
    if (await actions.send("POST", `/cards/${cardId}/comments`, { body: toBody(text, names) })) write("");
    setSending(false);
  }

  return (
    <Section title="Bình luận">
      {canEdit && (
        <div className="grid gap-2">
          <MentionInput label="Viết bình luận" placeholder="Viết bình luận, gõ @ để nhắc tên" value={text} onChange={write} onSubmit={send} members={board.members} names={names} />
          {text.trim() && <Button pending={sending} onClick={send} className="justify-self-start">Gửi</Button>}
        </div>
      )}
      {comments.length === 0 && !canEdit && <p className="text-muted-foreground">Chưa có bình luận</p>}
      <ul className="grid grid-cols-1 gap-4">
        {comments.map((c) => {
          const author = everyone.find((p) => p.id === c.authorId);
          const mine = c.authorId !== null && c.authorId === me?.id;
          return (
            <li key={c.id} className="flex gap-2.5">
              {author ? <Avatar user={author} /> : <span aria-hidden className="size-7 shrink-0 rounded-full bg-well" />}
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-baseline gap-x-2">
                  <span className="font-medium">{author?.name ?? "Tài khoản đã xóa"}</span>
                  <time dateTime={c.createdAt} title={fullTime(c.createdAt)} className="text-xs text-muted-foreground">{timeAgo(c.createdAt)}{c.editedAt && ", đã sửa"}</time>
                </p>
                {editing === c.id ? (
                  <EditComment
                    initial={toText(c.body, names)} members={board.members} names={names} onCancel={() => setEditing(null)}
                    onSave={async (value) => {
                      if (await actions.send("PATCH", `/comments/${c.id}`, { body: toBody(value, names) })) setEditing(null);
                    }}
                  />
                ) : (
                  <>
                    <CommentText body={c.body} names={names} me={me && names.get(me.id)} />
                    {canEdit && (mine || canModerate) && (
                      <div className="mt-0.5 flex gap-3 text-xs text-muted-foreground">
                        {mine && <button type="button" onClick={() => setEditing(c.id)} className="underline hover:text-ink">Sửa</button>}
                        <button type="button" onClick={() => setDeleting(c)} className="underline hover:text-ink">Xóa</button>
                      </div>
                    )}
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {deleting && (
        <ConfirmDialog title="Xóa bình luận" action="Xóa bình luận" onClose={() => setDeleting(null)} onConfirm={() => actions.submit("DELETE", `/comments/${deleting.id}`)}>
          <p>Xóa bình luận này? Không thể khôi phục.</p>
        </ConfirmDialog>
      )}
    </Section>
  );
}

function CommentText({ body, names, me }: { body: string; names: Map<string, string>; me?: string }) {
  return (
    <p className="break-words whitespace-pre-wrap">
      {parts(body, names).map((part, i) => {
        if (part.kind === "mention") return <span key={i} className={part.text === `@${me}` ? "rounded bg-amber-100 px-0.5 font-medium text-amber-950" : "font-medium text-brand"}>{part.text}</span>;
        if (part.kind === "link") return <a key={i} href={part.text} target="_blank" rel="noopener noreferrer nofollow" className="text-brand underline">{part.text}</a>;
        return part.text;
      })}
    </p>
  );
}

function EditComment({ initial, members, names, onSave, onCancel }: {
  initial: string; members: Board["members"]; names: Map<string, string>; onSave: (text: string) => Promise<void>; onCancel: () => void;
}) {
  const [text, setText] = useState(initial);
  const [saving, setSaving] = useState(false);
  async function save() {
    if (!text.trim() || saving) return;
    if (text === initial) return onCancel();
    setSaving(true);
    await onSave(text);
    setSaving(false);
  }
  return (
    <div className="mt-1 grid gap-2">
      <MentionInput label="Sửa bình luận" value={text} onChange={setText} onSubmit={save} members={members} names={names} autoFocus />
      <div className="flex gap-2">
        <Button pending={saving} disabled={!text.trim()} onClick={save}>Lưu</Button>
        <Button look="ghost" onClick={onCancel}>Hủy</Button>
      </div>
    </div>
  );
}
