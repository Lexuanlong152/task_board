"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { GoogleButton } from "@/components/google-button";
import { FormError } from "@/components/common";

const errors: Record<string, string> = {
  login_cancelled: "Bạn đã hủy đăng nhập.",
  login_expired: "Lần đăng nhập này đã hết hạn. Hãy bấm đăng nhập lại.",
  email_unverified: "Google chưa xác minh email của tài khoản này. Hãy dùng tài khoản khác.",
  email_taken: "Email này đang gắn với một tài khoản Google khác. Hãy đăng nhập bằng tài khoản đã dùng trước đây.",
  google_unavailable: "Chưa kết nối được tới Google. Hãy thử lại sau ít phút.",
};

function Login() {
  const params = useSearchParams();
  const error = params.get("error");
  return (
    <div className="grid gap-4">
      <FormError>{error && (errors[error] ?? "Đăng nhập không thành công. Hãy thử lại.")}</FormError>
      <GoogleButton next={params.get("next")}>Đăng nhập bằng Google</GoogleButton>
    </div>
  );
}

export default function LoginPage() {
  return (
    <>
      <h1 className="mb-1 text-lg font-semibold">Đăng nhập</h1>
      <p className="mb-5 text-muted-foreground">Lần đầu đăng nhập, tài khoản sẽ được tạo tự động.</p>
      <Suspense><Login /></Suspense>
    </>
  );
}
