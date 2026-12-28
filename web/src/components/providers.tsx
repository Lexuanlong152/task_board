"use client";

import { MutationCache, QueryCache, QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { useState } from "react";
import { Toaster } from "sonner";
import { ApiError } from "@/lib/api";

function toLogin(error: unknown) {
  if (error instanceof ApiError && error.code === "unauthorized" && window.location.pathname !== "/login") {
    const next = window.location.pathname + window.location.search;
    window.location.assign(next === "/" ? "/login" : `/login?next=${encodeURIComponent(next)}`);
  }
}

export function Providers({ children }: { children: React.ReactNode }) {
  const [client] = useState(
    () =>
      new QueryClient({
        queryCache: new QueryCache({ onError: toLogin }),
        mutationCache: new MutationCache({ onError: toLogin }),
        defaultOptions: {
          queries: { retry: (count, error) => count < 2 && !(error instanceof ApiError && error.status >= 400 && error.status < 500) },
        },
      }),
  );
  return (
    <QueryClientProvider client={client}>
      {children}
      <Toaster position="bottom-left" theme="light" toastOptions={{ className: "font-sans" }} />
    </QueryClientProvider>
  );
}
