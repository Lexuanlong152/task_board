"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { toast } from "sonner";
import { Button, Field, FormError } from "@/components/ui";
import { api } from "@/lib/api";
import { useSubmit } from "@/lib/data";

function ResetForm() {
  const router = useRouter();
  const token = useSearchParams().get("token") ?? "";
  const form = useSubmit(async ({ password }) => {
    await api("POST", "/auth/reset-password", { token, password });
    toast.success("Đã đổi mật khẩu. Hãy đăng nhập lại.");
    router.replace("/login");
  });
  return (
    <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
      <Field label="Mật khẩu mới" name="password" type="password" autoComplete="new-password" error={form.fields.password} hint="Ít nhất 8 ký tự. Các thiết bị khác sẽ bị đăng xuất." />
      <FormError>{form.message}</FormError>
      <Button type="submit" pending={form.pending} className="min-h-10">Đổi mật khẩu</Button>
    </form>
  );
}

export default function ResetPasswordPage() {
  return (
    <>
      <h1 className="mb-5 text-lg font-semibold">Đặt mật khẩu mới</h1>
      <Suspense><ResetForm /></Suspense>
      <Link href="/forgot-password" className="mt-5 inline-block font-medium text-brand hover:underline">Gửi lại link khác</Link>
    </>
  );
}
