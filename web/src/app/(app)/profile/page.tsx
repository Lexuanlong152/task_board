"use client";

import { useQueryClient } from "@tanstack/react-query";
import { GalleryExport } from "iconsax-reactjs";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Avatar, Button, Field, FormError } from "@/components/common";
import { api, messageOf, type User } from "@/lib/api";
import { keys, useMe, useSubmit } from "@/lib/data";

export default function ProfilePage() {
  const client = useQueryClient();
  const user = useMe().data!; // layout chỉ hiển thị trang khi đã có người dùng
  const picker = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  function update(next: User) {
    client.setQueryData(keys.me, next);
    // Tên và ảnh cũng xuất hiện trong danh sách thành viên.
    void client.invalidateQueries({ queryKey: ["workspace"] });
    void client.invalidateQueries({ queryKey: ["board"] });
  }
  const form = useSubmit(async ({ name }) => {
    update(await api<User>("PATCH", "/me", { name }));
    toast.success("Đã lưu hồ sơ.");
  });
  async function changeAvatar(file?: File) {
    if (file && file.size > 5 * 1024 * 1024) return toast.error("Ảnh quá lớn, tối đa 5 MB.");
    setBusy(true);
    try {
      update(await api<User>(file ? "PUT" : "DELETE", "/me/avatar", file));
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-8 sm:px-6">
      <h1 className="mb-6 text-2xl font-semibold">Hồ sơ</h1>
      <div className="grid gap-6 rounded-lg border border-line bg-surface p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-5">
          <Avatar user={user} className="size-20 text-2xl" />
          <div className="grid gap-2">
            <div className="flex flex-wrap gap-2">
              <Button look="secondary" pending={busy} onClick={() => picker.current?.click()}>
                {!busy && <GalleryExport aria-hidden className="size-4" />} Đổi ảnh
              </Button>
              {user.avatarUrl && <Button look="danger" disabled={busy} onClick={() => changeAvatar()}>Gỡ ảnh</Button>}
            </div>
            <p className="text-muted-foreground">JPG, PNG hoặc WebP, tối đa 5 MB.</p>
          </div>
          <input
            ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label="Ảnh đại diện"
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = "";
              if (file) void changeAvatar(file);
            }}
          />
        </div>
        <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
          <Field label="Tên" name="name" defaultValue={user.name} autoComplete="name" maxLength={80} error={form.fields.name} />
          <Field label="Email" value={user.email} readOnly hint="Lấy từ tài khoản Google của bạn." />
          <FormError>{form.message}</FormError>
          <Button type="submit" pending={form.pending} className="justify-self-start">Lưu hồ sơ</Button>
        </form>
      </div>
    </div>
  );
}
