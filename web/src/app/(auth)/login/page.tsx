"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { Button, Field, FormError } from "@/components/ui";
import { api, type User } from "@/lib/api";
import { keys, useSubmit } from "@/lib/data";
import { safeNext } from "@/lib/next-path";

function LoginForm() {
  const router = useRouter();
  const client = useQueryClient();
  const next = useSearchParams().get("next");
  const form = useSubmit(async (values) => {
    const user = await api<User>("POST", "/auth/login", values);
    client.clear();
    client.setQueryData(keys.me, user);
    router.replace(safeNext(next));
  });
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
      <Field label="Email" name="email" type="email" autoComplete="email" error={form.fields.email} />
      <Field label="Mật khẩu" name="password" type="password" autoComplete="current-password" error={form.fields.password} />
      <FormError>{form.message}</FormError>
      <Button type="submit" pending={form.pending} className="min-h-10">Đăng nhập</Button>
    </form>
  );
}

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-5 text-lg font-semibold">Đăng nhập</h1>
      <Suspense><LoginForm /></Suspense>
      <div className="mt-5 flex flex-wrap justify-between gap-2">
        <Link href="/register" className="font-medium text-brand hover:underline">Tạo tài khoản</Link>
        <Link href="/forgot-password" className="font-medium text-brand hover:underline">Quên mật khẩu?</Link>
      </div>
    </>
  );
}
