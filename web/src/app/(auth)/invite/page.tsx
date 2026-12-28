"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense } from "react";
import { GoogleButton } from "@/components/google-button";
import { Button, FormError, Loading } from "@/components/common";
import { api, messageOf, type InviteInfo } from "@/lib/api";
import { useSubmit } from "@/lib/data";
import { roleNames, timeLeft } from "@/lib/format";

function Invite() {
  const router = useRouter();
  const client = useQueryClient();
  const token = useSearchParams().get("token") ?? "";
  const { data, error } = useQuery({ queryKey: ["invite", token], queryFn: () => api<InviteInfo>("POST", "/invites/lookup", { token }) });
  const form = useSubmit(async () => {
    const { workspaceId } = await api<{ workspaceId: string }>("POST", "/invites/accept", { token });
    client.clear();
    router.replace(`/workspaces/${workspaceId}`);
  });

  if (!data) {
    return error ? (
      <>
        <h1 className="mb-3 text-lg font-semibold">Không mở được lời mời</h1>
        <p>{messageOf(error)}</p>
        <Link href="/" className="mt-5 inline-block font-medium text-brand hover:underline">Về trang chính</Link>
      </>
    ) : <Loading />;
  }

  const next = `/invite?token=${encodeURIComponent(token)}`;
  const wrongAccount = data.email !== null && data.signedInAs !== null && data.signedInAs !== data.email;
  return (
    <>
      <h1 className="mb-3 text-lg font-semibold break-words">Tham gia {data.workspaceName}</h1>
      <p className="mb-5">
        {data.inviterName} mời bạn tham gia với vai trò <strong className="font-semibold">{roleNames[data.role]}</strong>. Lời mời {timeLeft(data.expiresAt)}.
      </p>
      {data.isMember ? (
        <div className="grid gap-3">
          <p>Bạn đã ở trong nhóm này.</p>
          <Link href={`/workspaces/${data.workspaceId}`} className="inline-flex min-h-10 items-center justify-center rounded-md bg-brand px-3 font-medium text-white hover:bg-brand-dark">Mở nhóm</Link>
        </div>
      ) : data.signedInAs && !wrongAccount ? (
        <form onSubmit={form.onSubmit} className="grid gap-3">
          <FormError>{form.message}</FormError>
          <Button type="submit" pending={form.pending} className="min-h-10">Tham gia nhóm</Button>
          <p className="text-muted-foreground">Đang đăng nhập bằng <span className="break-words">{data.signedInAs}</span>.</p>
          {!data.email && <GoogleButton next={next}>Dùng tài khoản khác</GoogleButton>}
        </form>
      ) : (
        <div className="grid gap-3">
          {wrongAccount && (
            <p>Lời mời này dành cho <strong className="font-semibold break-words">{data.email}</strong>, còn bạn đang đăng nhập bằng <span className="break-words">{data.signedInAs}</span>.</p>
          )}
          <GoogleButton next={next} hint={data.email}>{wrongAccount ? "Đổi tài khoản Google" : "Đăng nhập bằng Google"}</GoogleButton>
        </div>
      )}
    </>
  );
}

export default function InvitePage() {
  return <Suspense fallback={<Loading />}><Invite /></Suspense>;
}
