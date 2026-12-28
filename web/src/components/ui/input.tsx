import * as React from "react"
import { cn } from "cn"

/** Dùng chung cho những ô trông như input nhưng là nút, ví dụ ô chọn ngày. */
const inputLook =
  "h-9 w-full min-w-0 rounded-md border border-input bg-surface px-3 py-1 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:bg-canvas aria-invalid:border-destructive aria-invalid:ring-destructive/20 md:text-sm"

function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input
      type={type}
      data-slot="input"
      className={cn(
        inputLook,
        "selection:bg-primary selection:text-primary-foreground placeholder:text-muted-foreground",
        className
      )}
      {...props}
    />
  )
}

export { Input, inputLook }
