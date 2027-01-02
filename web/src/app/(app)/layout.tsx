"use client";

import clsx from "clsx";
import { CloseCircle, Kanban, Logout, SidebarLeft, User } from "iconsax-reactjs";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Dialog as RadixDialog } from "radix-ui";
import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Avatar, IconButton, Loading, LoadError, Menu, MenuItem } from "@/components/common";
import { CreateMenu, CreateWorkspaceDialog } from "@/components/create";
import { Bell } from "@/components/notifications";
import { SearchButton } from "@/components/search";
import { SidebarNav } from "@/components/sidebar";
import { api, ApiError, messageOf, type Me } from "@/lib/api";
import { useMe } from "@/lib/data";
import { fadeOutOnUnmount } from "@/lib/fade-out";

export default function AppLayout({ children }: { children: ReactNode }) {
  const me = useMe();
  if (!me.data) {
    const leaving = me.error instanceof ApiError && me.error.status === 401;
    return me.error && !leaving ? <LoadError error={me.error} retry={me.refetch} /> : <Loading />;
  }
  return <Shell me={me.data}>{children}</Shell>;
}

const hiddenKey = "sidebar.hidden";

/** Chỉ được vẽ ở trình duyệt, sau khi đã có người dùng, nên đọc thẳng localStorage được. */
function Shell({ me, children }: { me: Me; children: ReactNode }) {
  const router = useRouter();
  const [hidden, setHidden] = useState(() => localStorage.getItem(hiddenKey) === "1");
  const [drawer, setDrawer] = useState(false); // màn hình nhỏ: thanh bên trượt ra đè lên trang
  const [creatingWorkspace, setCreatingWorkspace] = useState(false);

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
  function toggle() {
    localStorage.setItem(hiddenKey, hidden ? "0" : "1");
    setHidden(!hidden);
  }
  const createWorkspace = () => {
    setDrawer(false);
    setCreatingWorkspace(true);
  };

  return (
    <div className="flex h-dvh">
      {/* Khung ngoài co lại, phần trong giữ nguyên bề rộng và bám mép phải, nên trông như trượt ra khỏi màn hình. */}
      <aside className={clsx("flex shrink-0 justify-end overflow-hidden transition-[width,visibility] duration-200 ease-out max-lg:hidden", hidden ? "invisible w-0" : "w-64")}>
        <div className="flex w-64 shrink-0 flex-col border-r border-line bg-surface">
          <div className="flex h-14 shrink-0 items-center border-b border-line px-4"><Logo /></div>
          <div className="min-h-0 flex-1 overflow-y-auto"><SidebarNav onCreateWorkspace={createWorkspace} /></div>
        </div>
      </aside>
      <div className="flex min-w-0 flex-1 flex-col">
        <header className="flex h-14 shrink-0 items-center gap-2 border-b border-line bg-surface px-3 sm:gap-4 sm:px-4">
          <div className="flex shrink-0 items-center gap-2">
            <IconButton label={hidden ? "Hiện thanh bên" : "Ẩn thanh bên"} aria-expanded={!hidden} onClick={toggle} className="size-9! max-lg:hidden"><SidebarLeft className="size-5" /></IconButton>
            <IconButton label="Mở thanh bên" onClick={() => setDrawer(true)} className="size-9! lg:hidden"><SidebarLeft className="size-5" /></IconButton>
            {/* Logo nằm trên thanh bên; không thấy thanh bên thì logo chuyển sang đây, sau một vạch ngăn. */}
            <div className={clsx("flex items-center gap-2 duration-200 lg:animate-in lg:fade-in-0", !hidden && "lg:hidden")}>
              <span aria-hidden className="h-5 w-px bg-line max-sm:hidden" />
              <Logo short />
            </div>
          </div>
          <div className="flex min-w-0 flex-1 items-center justify-end gap-2 sm:justify-center">
            <SearchButton />
            <CreateMenu onCreateWorkspace={createWorkspace} />
          </div>
          <div className="flex shrink-0 items-center justify-end gap-1.5">
            <Bell />
            <Menu trigger={<button type="button" aria-label="Tài khoản" className="rounded-full"><Avatar user={me} className="size-8 text-xs" /></button>}>
              <div className="mb-1 max-w-64 border-b border-line px-2.5 pt-1.5 pb-2.5">
                <p className="truncate font-semibold">{me.name}</p>
                <p className="truncate text-xs text-muted-foreground">{me.email}</p>
              </div>
              <MenuItem icon={<User />} onSelect={() => router.push("/profile")}>Hồ sơ</MenuItem>
              <MenuItem icon={<Logout />} onSelect={logout}>Đăng xuất</MenuItem>
            </Menu>
          </div>
        </header>
        <main className="min-h-0 flex-1 overflow-y-auto">{children}</main>
      </div>
      <RadixDialog.Root open={drawer} onOpenChange={setDrawer}>
        <RadixDialog.Portal>
          <RadixDialog.Overlay ref={fadeOutOnUnmount} className="fixed inset-0 z-40 bg-ink/50 ease-out fill-mode-forwards data-leaving:animate-out data-leaving:duration-150 data-leaving:fade-out-0 data-[state=open]:animate-in data-[state=open]:duration-250 data-[state=open]:fade-in-0 lg:hidden" />
          <RadixDialog.Content ref={fadeOutOnUnmount} aria-describedby={undefined} className="fixed inset-y-0 left-0 z-40 flex w-72 max-w-[85vw] flex-col bg-surface shadow-lift ease-out outline-none fill-mode-forwards data-leaving:animate-out data-leaving:duration-150 data-leaving:slide-out-to-left data-[state=open]:animate-in data-[state=open]:duration-250 data-[state=open]:slide-in-from-left lg:hidden">
            <div className="flex h-14 shrink-0 items-center justify-between border-b border-line px-4">
              <Logo onClick={() => setDrawer(false)} />
              <RadixDialog.Close asChild><IconButton label="Đóng"><CloseCircle className="size-5" /></IconButton></RadixDialog.Close>
            </div>
            <RadixDialog.Title className="sr-only">Lối tắt</RadixDialog.Title>
            <div className="min-h-0 flex-1 overflow-y-auto"><SidebarNav onNavigate={() => setDrawer(false)} onCreateWorkspace={createWorkspace} /></div>
          </RadixDialog.Content>
        </RadixDialog.Portal>
      </RadixDialog.Root>
      {creatingWorkspace && <CreateWorkspaceDialog onClose={() => setCreatingWorkspace(false)} />}
    </div>
  );
}

/** `short`: màn hình điện thoại chỉ hiện hình, nhường chỗ cho các nút. */
function Logo({ short, onClick }: { short?: boolean; onClick?: () => void }) {
  return (
    <Link href="/" aria-label="Task Board" onClick={onClick} className="flex items-center gap-2 rounded-md px-1 text-base font-semibold">
      <span className="flex size-7 items-center justify-center rounded-md bg-brand text-white"><Kanban aria-hidden variant="Bold" className="size-4.5" /></span>
      <span className={short ? "max-sm:hidden" : undefined}>Task Board</span>
    </Link>
  );
}
