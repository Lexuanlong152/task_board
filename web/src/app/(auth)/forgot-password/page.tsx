"use client";

import Link from "next/link";
import { useState } from "react";
import { Button, Field, FormError } from "@/components/ui";
import { api } from "@/lib/api";
import { useSubmit } from "@/lib/data";

export default function ForgotPasswordPage() {
  const [sentTo, setSentTo] = useState<string | null>(null);
  const form = useSubmit(async ({ email }) => {
    await api("POST", "/auth/forgot-password", { email });
    setSentTo(email.trim());
  });
  return (
    <>
      <h1 className="mb-3 text-lg font-semibold">Quên mật khẩu</h1>
      {sentTo ? (
        <p role="status">
          Nếu <strong className="font-semibold break-words">{sentTo}</strong> đã đăng ký, bạn sẽ nhận được email chứa link đặt lại mật khẩu. Link có hiệu lực trong 1 giờ.
        </p>
      ) : (
        <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
          <p className="text-muted">Nhập email đã đăng ký để nhận link đặt lại mật khẩu.</p>
          <Field label="Email" name="email" type="email" autoComplete="email" error={form.fields.email} />
          <FormError>{form.message}</FormError>
          <Button type="submit" pending={form.pending} className="min-h-10">Gửi link</Button>
        </form>
      )}
      <Link href="/login" className="mt-5 inline-block font-medium text-brand hover:underline">Về trang đăng nhập</Link>
    </>
  );
}
