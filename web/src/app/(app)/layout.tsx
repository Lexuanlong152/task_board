"use client";

import { Logout, User } from "iconsax-reactjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { toast } from "sonner";
import { Avatar, Loading, LoadError, Menu, MenuItem } from "@/components/common";
import { Bell } from "@/components/notifications";
import { SearchButton } from "@/components/search";
import { api, ApiError, messageOf } from "@/lib/api";
import { useMe } from "@/lib/data";

export default function AppLayout({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const me = useMe();

  async function logout() {
    try {
      await api("POST", "/auth/logout");
      // Tải lại hẳn trang để xóa sạch dữ liệu của người vừa đăng xuất khỏi bộ nhớ.
      // eslint-disable-next-line @next/next/no-location-assign-relative-destination
      window.location.assign("/login");
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  if (!me.data) {
    const leaving = me.error instanceof ApiError && me.error.status === 401;
    return me.error && !leaving ? <LoadError error={me.error} retry={me.refetch} /> : <Loading />;
  }
  return (
    <div className="flex h-dvh flex-col">
      <header className="flex h-13 shrink-0 items-center justify-between bg-brand-dark px-4 text-white sm:px-6">
        <Link href="/" className="rounded-sm text-base font-semibold focus-visible:outline-white">Task Board</Link>
        <div className="flex items-center gap-2">
          <SearchButton />
          <Bell />
          <Menu
            trigger={
              <button type="button" aria-label="Tài khoản" className="flex items-center gap-2.5 rounded-md py-1 pl-2 hover:bg-white/10 focus-visible:outline-white">
                <span className="hidden max-w-48 truncate sm:block">{me.data.name}</span>
                <Avatar user={me.data} className="size-8 text-xs" />
              </button>
            }
          >
            <MenuItem icon={<User />} onSelect={() => router.push("/profile")}>Hồ sơ</MenuItem>
            <MenuItem icon={<Logout />} onSelect={logout}>Đăng xuất</MenuItem>
          </Menu>
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
    </div>
  );
}
