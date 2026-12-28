"use client";

import { useQueryClient } from "@tanstack/react-query";
import { Check, Copy, Ellipsis, Link2, LogOut, Mail, RotateCw, UserCog, UserMinus, UserPlus, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { Tabs } from "radix-ui";
import { useState } from "react";
import { toast } from "sonner";
import { api, messageOf, type Invite, type Member, type Role, type WorkspaceDetail } from "@/lib/api";
import { keys, useInvites, useMe, useSubmit } from "@/lib/data";
import { emailStatusNames, roleNames, timeLeft } from "@/lib/format";
import { Avatar, Button, ConfirmDialog, Dialog, Field, FormError, IconButton, inputStyle, Menu, MenuItem, Select } from "./ui";

const rank: Record<Role, number> = { viewer: 1, member: 2, admin: 3, owner: 4 };
const roles = Object.keys(roleNames) as Role[];

/** Chỉ để ẩn hiện nút; server kiểm tra lại mọi quyền này. */
export function MembersSection({ data }: { data: WorkspaceDetail }) {
  const { workspace, members } = data;
  const router = useRouter();
  const client = useQueryClient();
  const me = useMe().data;
  const [inviting, setInviting] = useState(false);
  const [removing, setRemoving] = useState<Member | null>(null);
  const isOwner = workspace.role === "owner";
  const canManage = isOwner || workspace.role === "admin";
  const path = `/workspaces/${workspace.id}/members`;

  function refresh() {
    void client.invalidateQueries({ queryKey: ["board"] }); // bảng cũng hiện thành viên và người phụ trách
    void client.invalidateQueries({ queryKey: keys.workspaces });
    return client.invalidateQueries({ queryKey: keys.workspace(workspace.id) });
  }
  async function setRole(member: Member, role: Role) {
    try {
      await api("PATCH", `${path}/${member.id}`, { role });
      toast.success(`${member.name} giờ là ${roleNames[role]}.`);
    } catch (error) {
      toast.error(messageOf(error));
    }
    await refresh();
  }

  return (
    <section aria-labelledby="members">
      <div className="mb-3 flex min-h-9 items-center justify-between">
        <h2 id="members" className="text-base font-semibold">Thành viên ({members.length})</h2>
        {canManage && <Button look="secondary" onClick={() => setInviting(true)}><UserPlus aria-hidden className="size-4" /> Mời</Button>}
      </div>
      <ul className="grid grid-cols-1 gap-3.5">
        {members.map((m) => {
          const self = m.id === me?.id;
          const canRemove = !self && (isOwner || (canManage && rank[workspace.role] > rank[m.role]));
          return (
            <li key={m.id} className="flex items-center gap-3">
              <Avatar user={m} className="size-9 text-xs" />
              <div className="min-w-0 flex-1">
                <p className="truncate font-medium" title={m.email}>{m.name}{self && " (bạn)"}</p>
                <p className="text-muted">{roleNames[m.role]}</p>
              </div>
              {(self || isOwner || canRemove) && (
                <Menu trigger={<IconButton label={`Tùy chọn cho ${m.name}`}><Ellipsis className="size-4.5" /></IconButton>}>
                  {isOwner && roles.filter((r) => r !== m.role).map((r) => (
                    <MenuItem key={r} icon={<UserCog />} onSelect={() => setRole(m, r)}>Đổi thành {roleNames[r]}</MenuItem>
                  ))}
                  {self && <MenuItem danger icon={<LogOut />} onSelect={() => setRemoving(m)}>Rời nhóm</MenuItem>}
                  {canRemove && <MenuItem danger icon={<UserMinus />} onSelect={() => setRemoving(m)}>Xóa khỏi nhóm</MenuItem>}
                </Menu>
              )}
            </li>
          );
        })}
      </ul>
      {canManage && <PendingInvites workspaceId={workspace.id} />}
      {inviting && <InviteDialog workspaceId={workspace.id} canInviteAdmin={isOwner} onClose={() => setInviting(false)} />}
      {removing && (
        <ConfirmDialog
          title={removing.id === me?.id ? "Rời nhóm" : "Xóa khỏi nhóm"}
          action={removing.id === me?.id ? "Rời nhóm" : "Xóa khỏi nhóm"}
          onClose={() => setRemoving(null)}
          onConfirm={async () => {
            await api("DELETE", `${path}/${removing.id}`);
            if (removing.id !== me?.id) return refresh();
            router.replace("/");
            void client.invalidateQueries({ queryKey: keys.workspaces });
            client.removeQueries({ queryKey: ["board"] });
          }}
        >
          {removing.id === me?.id
            ? `Bạn sẽ không còn xem được các bảng của ${workspace.name}. Muốn vào lại thì cần được mời.`
            : `${removing.name} sẽ không còn xem được các bảng của nhóm. Thẻ đang giao cho người này sẽ trở về "Chưa giao".`}
        </ConfirmDialog>
      )}
    </section>
  );
}

function PendingInvites({ workspaceId }: { workspaceId: string }) {
  const client = useQueryClient();
  const { data = [] } = useInvites(workspaceId);
  if (data.length === 0) return null;
  async function revoke(invite: Invite) {
    try {
      await api("DELETE", `/workspaces/${workspaceId}/invites/${invite.id}`);
    } catch (error) {
      toast.error(messageOf(error));
    }
    await client.invalidateQueries({ queryKey: keys.invites(workspaceId) });
  }
  /** Mời lại cùng email: server tạo link mới và thay lời mời cũ. */
  async function resend({ email, role }: Invite) {
    try {
      await api("POST", `/workspaces/${workspaceId}/invites`, { email, role });
    } catch (error) {
      toast.error(messageOf(error));
    }
    await client.invalidateQueries({ queryKey: keys.invites(workspaceId) });
  }
  return (
    <div className="mt-7">
      <h3 className="mb-2 font-semibold">Lời mời đang chờ</h3>
      <ul className="grid grid-cols-1 gap-3">
        {data.map((i) => {
          const Icon = i.email ? Mail : Link2;
          return (
            <li key={i.id} className="flex items-center gap-3">
              <Icon aria-hidden className="size-4 shrink-0 text-muted" />
              <div className="min-w-0 flex-1">
                <p className="truncate" title={i.email ?? undefined}>{i.email ?? "Link mời"}</p>
                <p className="text-muted">{roleNames[i.role]}, {timeLeft(i.expiresAt)}</p>
                {i.emailStatus && <p className={i.emailStatus === "failed" ? "text-danger" : "text-muted"}>{emailStatusNames[i.emailStatus]}</p>}
              </div>
              {i.emailStatus === "failed" && <IconButton label={`Gửi lại lời mời ${i.email}`} onClick={() => resend(i)}><RotateCw className="size-4" /></IconButton>}
              <IconButton label={`Thu hồi lời mời ${i.email ?? `bằng link cho ${roleNames[i.role]}`}`} onClick={() => revoke(i)}><X className="size-4" /></IconButton>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

const tabStyle = "min-h-9 flex-1 rounded-md px-3 font-medium text-muted data-[state=active]:bg-surface data-[state=active]:text-ink data-[state=active]:shadow-card";

function InviteDialog({ workspaceId, canInviteAdmin, onClose }: { workspaceId: string; canInviteAdmin: boolean; onClose: () => void }) {
  const client = useQueryClient();
  const [url, setUrl] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const send = async (body: object) => {
    const result = await api<{ url?: string }>("POST", `/workspaces/${workspaceId}/invites`, body);
    void client.invalidateQueries({ queryKey: keys.invites(workspaceId) });
    return result;
  };
  const byEmail = useSubmit(async ({ email, role }) => {
    await send({ email, role });
    toast.success(`Đã tạo lời mời cho ${email.trim()}. Email đang được gửi.`);
    onClose();
  });
  const byLink = useSubmit(async ({ role, days }) => {
    setCopied(false);
    setUrl((await send({ role, days: Number(days) })).url ?? null);
  });
  async function copy() {
    try {
      await navigator.clipboard.writeText(url!);
      setCopied(true);
    } catch {
      toast.error("Trình duyệt không cho chép tự động. Hãy chọn link rồi chép bằng tay.");
    }
  }
  const roleOptions = (
    <>
      <option value="member">Thành viên: tạo, sửa và kéo thẻ</option>
      <option value="viewer">Người xem: chỉ xem</option>
      {canInviteAdmin && <option value="admin">Quản trị: thêm quyền quản lý bảng và thành viên</option>}
    </>
  );
  return (
    <Dialog title="Mời vào nhóm" onClose={onClose}>
      <Tabs.Root defaultValue="email">
        <Tabs.List aria-label="Cách mời" className="mb-4 flex rounded-lg bg-well p-1">
          <Tabs.Trigger value="email" className={tabStyle}>Gửi email</Tabs.Trigger>
          <Tabs.Trigger value="link" className={tabStyle}>Tạo link</Tabs.Trigger>
        </Tabs.List>
        <Tabs.Content value="email" tabIndex={-1}>
          <form onSubmit={byEmail.onSubmit} noValidate className="grid gap-4">
            <Field label="Email người được mời" name="email" type="email" autoComplete="off" error={byEmail.fields.email} hint="Người được mời cần đăng nhập Google bằng đúng email này. Lời mời có hiệu lực 7 ngày." />
            <Select label="Vai trò" name="role" error={byEmail.fields.role}>{roleOptions}</Select>
            <FormError>{byEmail.message}</FormError>
            <Button type="submit" pending={byEmail.pending} className="justify-self-end">Gửi lời mời</Button>
          </form>
        </Tabs.Content>
        <Tabs.Content value="link" tabIndex={-1}>
          {url ? (
            <div className="grid gap-4">
              <p>Ai có link này đều vào được nhóm cho tới khi link hết hạn. Link chỉ hiện một lần, hãy chép ngay.</p>
              <div className="flex gap-2">
                <input readOnly aria-label="Link mời" value={url} onFocus={(e) => e.target.select()} className={inputStyle} />
                <Button onClick={copy} className="shrink-0">{copied ? <Check aria-hidden className="size-4" /> : <Copy aria-hidden className="size-4" />}{copied ? "Đã chép" : "Chép"}</Button>
              </div>
              <Button look="secondary" onClick={() => setUrl(null)} className="justify-self-start">Tạo link khác</Button>
            </div>
          ) : (
            <form onSubmit={byLink.onSubmit} className="grid gap-4">
              <Select label="Vai trò" name="role" error={byLink.fields.role}>{roleOptions}</Select>
              <Select label="Hết hạn sau" name="days" defaultValue="7" error={byLink.fields.days}>
                <option value="1">1 ngày</option>
                <option value="7">7 ngày</option>
                <option value="30">30 ngày</option>
              </Select>
              <FormError>{byLink.message}</FormError>
              <Button type="submit" pending={byLink.pending} className="justify-self-end">Tạo link</Button>
            </form>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </Dialog>
  );
}
