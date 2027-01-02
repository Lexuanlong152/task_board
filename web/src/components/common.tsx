"use client";

import clsx from "clsx";
import { CloseCircle, Status } from "iconsax-reactjs";
import { Dialog as RadixDialog, DropdownMenu } from "radix-ui";
import { useId, useState, type ComponentProps, type ReactNode } from "react";
import { messageOf, type User } from "@/lib/api";
import { useSubmit } from "@/lib/data";
import { fadeOutOnUnmount } from "@/lib/fade-out";
import { Input } from "./ui/input";
import { Label } from "./ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select";

const buttonStyles = {
  primary: "bg-brand text-white hover:bg-brand-dark",
  secondary: "border border-line bg-surface hover:bg-canvas",
  ghost: "text-muted-foreground hover:bg-ink/8 hover:text-ink",
  danger: "text-danger hover:bg-danger/10",
};

export function Button({ look = "primary", pending, className, children, ...props }: ComponentProps<"button"> & { look?: keyof typeof buttonStyles; pending?: boolean }) {
  return (
    <button
      type="button"
      {...props}
      disabled={props.disabled || pending}
      className={clsx("inline-flex min-h-9 items-center justify-center gap-2 rounded-md px-3 font-medium transition-colors disabled:opacity-60", buttonStyles[look], className)}
    >
      {pending && <Status aria-hidden className="size-4 animate-spin" />}
      {children}
    </button>
  );
}

export function IconButton({ label, className, ...props }: ComponentProps<"button"> & { label: string }) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...props}
      className={clsx("inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-ink/8 hover:text-ink", className)}
    />
  );
}

export function Field({ label, error, hint, ...props }: ComponentProps<"input"> & { label: string; error?: string; hint?: string }) {
  const id = useId();
  const note = error ?? hint;
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input {...props} id={id} aria-invalid={!!error} aria-describedby={note ? `${id}-note` : undefined} />
      {note && <p id={`${id}-note`} className={error ? "text-danger" : "text-muted-foreground"}>{note}</p>}
    </div>
  );
}

export function FormError({ children }: { children: ReactNode }) {
  return children ? <p role="alert" className="rounded-md bg-danger/10 px-3 py-2 text-danger">{children}</p> : null;
}

const avatarColors = ["bg-emerald-800", "bg-sky-800", "bg-amber-800", "bg-rose-800", "bg-violet-800", "bg-slate-700"];

export function Avatar({ user, className = "size-7 text-[11px]" }: { user: Pick<User, "id" | "name" | "avatarUrl">; className?: string }) {
  const shape = clsx("inline-flex shrink-0 items-center justify-center rounded-full object-cover font-semibold text-white", className);
  if (user.avatarUrl) {
    // Ảnh đã được server thu về 256px và cần cookie để tải, nên không qua bộ tối ưu của Next.
    // eslint-disable-next-line @next/next/no-img-element
    return <img src={user.avatarUrl} alt={user.name} title={user.name} className={shape} />;
  }
  // Người Việt gọi nhau bằng tên, nên lấy chữ cái của hai từ cuối.
  const initials = user.name.split(/\s+/).slice(-2).map((w) => w[0]).join("").toUpperCase();
  const color = avatarColors[parseInt(user.id.slice(0, 6), 16) % avatarColors.length];
  return <span role="img" aria-label={user.name} title={user.name} className={clsx(shape, color)}>{initials}</span>;
}

const dialogSizes = { md: "max-w-md", lg: "max-w-xl", xl: "max-w-4xl" };

/**
 * Hộp thoại cao tối đa bằng màn hình; nội dung dài thì cuộn bên trong, còn phần đầu và nút đóng đứng yên.
 * `header` thay cho dòng tiêu đề mặc định; khi đó `title` chỉ dành cho trình đọc màn hình.
 */
export function Dialog({ title, onClose, size = "md", header, children }: { title: string; onClose: () => void; size?: keyof typeof dialogSizes; header?: ReactNode; children: ReactNode }) {
  const padding = size === "xl" ? "px-5 sm:px-6" : "px-5";
  return (
    <RadixDialog.Root open onOpenChange={(open) => !open && onClose()}>
      <RadixDialog.Portal>
        <RadixDialog.Overlay
          ref={fadeOutOnUnmount}
          className="fixed inset-0 z-40 grid items-start justify-items-center overflow-y-auto bg-ink/50 p-3 ease-out fill-mode-forwards data-leaving:animate-out data-leaving:duration-150 data-leaving:fade-out-0 data-[state=open]:animate-in data-[state=open]:duration-200 data-[state=open]:fade-in-0 sm:p-10"
        >
          <RadixDialog.Content
            aria-describedby={undefined}
            onEscapeKeyDown={(e) => {
              // Đang chọn người trong danh sách nhắc tên thì Esc chỉ đóng danh sách đó.
              if (document.activeElement?.matches('textarea[aria-expanded="true"]')) e.preventDefault();
            }}
            onOpenAutoFocus={(e) => {
              if (!header) return;
              // Mở để xem thì chưa vào ô nhập nào, tránh bật bàn phím trên điện thoại.
              e.preventDefault();
              (e.currentTarget as HTMLElement).focus();
            }}
            className={clsx(
              "relative flex max-h-[calc(100dvh-1.5rem)] w-full flex-col rounded-lg bg-surface shadow-lift outline-none sm:max-h-[calc(100dvh-5rem)]",
              "ease-out fill-mode-forwards data-leaving:animate-out data-leaving:duration-150 data-leaving:zoom-out-97 data-[state=open]:animate-in data-[state=open]:duration-200 data-[state=open]:slide-in-from-top-2 data-[state=open]:zoom-in-97",
              dialogSizes[size],
            )}
          >
            {header && <div className={clsx("shrink-0 border-b border-line py-3 pr-14!", padding)}>{header}</div>}
            <RadixDialog.Title className={header ? "sr-only" : "shrink-0 px-5 pt-5 pr-14 pb-3 text-lg font-semibold"}>{title}</RadixDialog.Title>
            <div className={clsx("min-h-0 overflow-y-auto pb-5", header ? "pt-5" : "pt-1", padding)}>{children}</div>
            <RadixDialog.Close asChild>
              <IconButton label="Đóng" className="absolute top-3.5 right-3.5"><CloseCircle className="size-5" /></IconButton>
            </RadixDialog.Close>
          </RadixDialog.Content>
        </RadixDialog.Overlay>
      </RadixDialog.Portal>
    </RadixDialog.Root>
  );
}

/** Hộp thoại một ô tên, dùng chung cho tạo và đổi tên nhóm, bảng, cột. */
export function NameDialog({ title, label, initial = "", action, max, onSave, onClose }: {
  title: string; label: string; initial?: string; action: string; max: number;
  onSave: (name: string) => Promise<unknown>; onClose: () => void;
}) {
  const form = useSubmit(async ({ name }) => {
    if (!initial || name.trim() !== initial) await onSave(name);
    onClose();
  });
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={form.onSubmit} noValidate className="grid gap-4">
        <Field label={label} name="name" defaultValue={initial} maxLength={max} error={form.fields.name} autoComplete="off" onFocus={(e) => e.target.select()} />
        <FormError>{form.message}</FormError>
        <div className="flex justify-end gap-2">
          <Button look="secondary" onClick={onClose}>Hủy</Button>
          <Button type="submit" pending={form.pending}>{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export type Option = { value: string; label: string };

/** Ô chọn một giá trị. Có `name` thì gửi được cùng biểu mẫu như <select>. */
export function Choice({ id, options, error, ...props }: ComponentProps<typeof Select> & { id: string; options: Option[]; error?: string }) {
  return (
    <Select {...props}>
      <SelectTrigger id={id} aria-invalid={!!error} aria-describedby={error ? `${id}-note` : undefined} className="w-full"><SelectValue /></SelectTrigger>
      <SelectContent position="popper" className="max-w-[calc(100vw-1.5rem)]">
        {options.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
      </SelectContent>
    </Select>
  );
}

export function SelectField({ label, error, options, ...props }: { label: string; name: string; error?: string; options: Option[]; defaultValue?: string }) {
  const id = useId();
  return (
    <div className="grid gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Choice defaultValue={options[0].value} {...props} id={id} options={options} error={error} />
      {error && <p id={`${id}-note`} className="text-danger">{error}</p>}
    </div>
  );
}

/** Hỏi lại trước thao tác khó hoàn tác. `typed` bắt người dùng gõ lại tên, dành cho việc xóa hẳn. */
export function ConfirmDialog({ title, action, typed, onConfirm, onClose, children }: {
  title: string; action: string; typed?: string; onConfirm: () => Promise<unknown>; onClose: () => void; children: ReactNode;
}) {
  const [text, setText] = useState("");
  const form = useSubmit(async () => {
    await onConfirm();
    onClose();
  });
  return (
    <Dialog title={title} onClose={onClose}>
      <form onSubmit={form.onSubmit} className="grid gap-4">
        <div>{children}</div>
        {typed && <Field label={`Gõ "${typed}" để xác nhận`} value={text} onChange={(e) => setText(e.target.value)} autoComplete="off" />}
        <FormError>{form.message}</FormError>
        <div className="flex justify-end gap-2">
          <Button look="secondary" onClick={onClose}>Hủy</Button>
          <Button type="submit" pending={form.pending} disabled={!!typed && text.trim() !== typed} className="bg-danger!">{action}</Button>
        </div>
      </form>
    </Dialog>
  );
}

export function Menu({ trigger, children }: { trigger: ReactNode; children: ReactNode }) {
  return (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild>{trigger}</DropdownMenu.Trigger>
      <DropdownMenu.Portal>
        <DropdownMenu.Content ref={fadeOutOnUnmount} align="end" sideOffset={6} className="z-50 min-w-52 origin-(--radix-dropdown-menu-content-transform-origin) rounded-lg border border-line bg-surface p-1 text-sm shadow-lift ease-out fill-mode-forwards data-leaving:animate-out data-leaving:duration-150 data-leaving:fade-out-0 data-leaving:zoom-out-95 data-[state=open]:animate-in data-[state=open]:fade-in-0 data-[state=open]:zoom-in-95">
          {children}
        </DropdownMenu.Content>
      </DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
}

export function MenuItem({ icon, danger, ...props }: ComponentProps<typeof DropdownMenu.Item> & { icon: ReactNode; danger?: boolean }) {
  return (
    <DropdownMenu.Item
      {...props}
      className={clsx("flex min-h-9 cursor-pointer items-center gap-2.5 rounded-md px-2.5 outline-none data-highlighted:bg-canvas data-disabled:cursor-default data-disabled:opacity-50 [&>svg]:size-4 [&>svg]:shrink-0", danger && "text-danger")}
    >
      {icon}
      {props.children}
    </DropdownMenu.Item>
  );
}

export function Loading() {
  return (
    <div role="status" className="flex items-center gap-2 p-8 text-muted-foreground">
      <Status aria-hidden className="size-4 animate-spin" /> Đang tải…
    </div>
  );
}

export function LoadError({ error, retry }: { error: unknown; retry: () => void }) {
  const [busy, setBusy] = useState(false);
  return (
    <div role="alert" className="grid max-w-md justify-items-start gap-3 p-8">
      <p>{messageOf(error)}</p>
      <Button look="secondary" pending={busy} onClick={async () => { setBusy(true); await retry(); setBusy(false); }}>Thử lại</Button>
    </div>
  );
}
