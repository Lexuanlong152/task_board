"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Button, Field, FormError } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { keys, useSubmit } from "@/lib/data";

export default function RegisterPage() {
  const router = useRouter();
  const client = useQueryClient();
  const form = useSubmit(async (values) => {
    const user = await api<User>("POST", "/auth/register", values);
    client.clear();
    client.setQueryData(keys.me, user);
    router.replace("/");
  });
  return (
    <>
      <h1 className="mb-5 text-lg font-semibold">Tạo tài khoản</h1>
      <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
        <Field label="Tên của bạn" name="name" autoComplete="name" error={form.fields.name} />
        <Field label="Email" name="email" type="email" autoComplete="email" error={form.fields.email} />
        <Field label="Mật khẩu" name="password" type="password" autoComplete="new-password" error={form.fields.password} hint="Ít nhất 8 ký tự." />
        <FormError>{form.message}</FormError>
        <Button type="submit" pending={form.pending} className="min-h-10">Tạo tài khoản</Button>
      </form>
      <p className="mt-5 text-muted">
        Đã có tài khoản? <Link href="/login" className="font-medium text-brand hover:underline">Đăng nhập</Link>
      </p>
    </>
  );
}
