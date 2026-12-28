/** Chỉ cho quay lại đường dẫn nội bộ, để ?next= không thể đưa người dùng sang trang khác. */
export function safeNext(next: string | null): string {
  if (!next?.startsWith("/")) return "/";
  const base = "http://internal";
  try {
    const url = new URL(next, base);
    return url.origin === base ? url.pathname + url.search : "/";
  } catch {
    return "/";
  }
}
