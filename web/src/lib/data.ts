"use client";

import { keepPreviousData, useInfiniteQuery, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState, type SubmitEvent } from "react";
import { toast } from "sonner";
import {
  api, ApiError, CardConflict, messageOf, patchCard,
  type ActivityPage, type Archived, type Board, type BoardLink, type BoardStats, type Card, type CardDetails, type CardPatch, type ChecklistItem, type Invite, type Me, type MyCard, type Notifications,
  type SearchHit, type Workspace, type WorkspaceDetail,
} from "./api";
import { moveCard, placeAfter, type Place } from "./order";

export const keys = {
  me: ["me"],
  workspaces: ["workspaces"],
  // Nằm dưới khóa của danh sách nhóm nên tự tải lại khi nhóm thay đổi.
  boards: ["workspaces", "boards"],
  myCards: (list?: "assigned" | "worked") => (list ? ["cards", list] : ["cards"]),
  workspace: (id: string) => ["workspace", id],
  invites: (id: string) => ["workspace", id, "invites"],
  board: (id: string) => ["board", id],
  archived: (id: string) => ["board", id, "archived"],
  card: (boardId: string, id: string) => ["board", boardId, "card", id],
  // Nằm dưới khóa của bảng nên tự tải lại khi bảng thay đổi.
  activity: (boardId: string, cardId?: string) => ["board", boardId, "activity", cardId ?? "all"],
  stats: (id: string) => ["board", id, "stats"],
  search: (text: string) => ["search", text],
  notifications: ["notifications"],
};

export const useMe = () => useQuery({ queryKey: keys.me, queryFn: () => api<Me>("GET", "/me"), staleTime: Infinity });
export const useWorkspaces = () => useQuery({ queryKey: keys.workspaces, queryFn: () => api<Workspace[]>("GET", "/workspaces") });
export const useBoards = () => useQuery({ queryKey: keys.boards, queryFn: () => api<BoardLink[]>("GET", "/boards") });
export const useMyCards = (list: "assigned" | "worked") => useQuery({ queryKey: keys.myCards(list), queryFn: () => api<MyCard[]>("GET", `/me/cards/${list}`) });
export const useWorkspace = (id: string) =>
  useQuery({ queryKey: keys.workspace(id), queryFn: () => api<WorkspaceDetail>("GET", `/workspaces/${id}`) });
export const useInvites = (id: string) =>
  useQuery({
    queryKey: keys.invites(id),
    queryFn: () => api<Invite[]>("GET", `/workspaces/${id}/invites`),
    // Thư được gửi sau ở server, nên hỏi lại tới khi mọi thư có kết quả.
    refetchInterval: ({ state }) => state.data?.some((i) => i.emailStatus === "pending" || i.emailStatus === "retrying") ? 2_000 : false,
  });
export const useBoard = (id: string) => useQuery({ queryKey: keys.board(id), queryFn: () => api<Board>("GET", `/boards/${id}`) });
export const useArchived = (id: string) =>
  useQuery({ queryKey: keys.archived(id), queryFn: () => api<Archived>("GET", `/boards/${id}/archived`) });
export const useCardDetails = (boardId: string, id: string) =>
  useQuery({ queryKey: keys.card(boardId, id), queryFn: () => api<CardDetails>("GET", `/cards/${id}/details`) });
export const useActivity = (boardId: string, cardId?: string) =>
  useInfiniteQuery({
    queryKey: keys.activity(boardId, cardId),
    queryFn: ({ pageParam }) =>
      api<ActivityPage>("GET", `${cardId ? `/cards/${cardId}` : `/boards/${boardId}`}/activity${pageParam ? `?before=${pageParam}` : ""}`),
    initialPageParam: 0,
    getNextPageParam: (page) => (page.more ? page.items.at(-1)?.id : undefined),
  });
export const useStats = (boardId: string) => useQuery({ queryKey: keys.stats(boardId), queryFn: () => api<BoardStats>("GET", `/boards/${boardId}/stats`) });
export const useSearch = (text: string) =>
  useQuery({
    queryKey: keys.search(text),
    queryFn: () => api<SearchHit[]>("GET", `/search?q=${encodeURIComponent(text)}`),
    enabled: text !== "",
    placeholderData: keepPreviousData, // giữ kết quả cũ trong lúc gõ tiếp để danh sách không chớp
  });
/** Trong trang bảng, thông báo tới ngay qua WebSocket; ở các trang khác thì hỏi lại mỗi phút. */
export const useNotifications = () =>
  useQuery({ queryKey: keys.notifications, queryFn: () => api<Notifications>("GET", "/notifications"), refetchInterval: 60_000 });

/** Gắn hoặc bỏ sao một bảng; giao diện đổi ngay, lỗi thì trở về như cũ. */
export function useStar() {
  const client = useQueryClient();
  return async (id: string, starred: boolean) => {
    const put = (value: boolean) => client.setQueryData<BoardLink[]>(keys.boards, (old) => old?.map((b) => (b.id === id ? { ...b, starred: value } : b)));
    await client.cancelQueries({ queryKey: keys.boards });
    put(starred);
    try {
      await api(starred ? "PUT" : "DELETE", `/boards/${id}/star`);
    } catch (error) {
      put(!starred);
      toast.error(messageOf(error));
    }
    await client.invalidateQueries({ queryKey: keys.boards });
  };
}

/** Ghi nhận vừa mở bảng rồi tải lại thanh bên. Chạy lại khi tên hay trạng thái lưu trữ đổi, kể cả do người khác đổi. */
export function useOpened({ id, name, archivedAt }: Board["board"]) {
  const client = useQueryClient();
  useEffect(() => {
    void api("POST", `/boards/${id}/opened`)
      .catch(() => {}) // lối tắt không lưu được thì bảng vẫn dùng bình thường
      .then(() => client.invalidateQueries({ queryKey: keys.boards }));
  }, [client, id, name, archivedAt]);
}

/** Gửi biểu mẫu: lấy giá trị theo tên ô, giữ lỗi từng ô do server trả về. */
export function useSubmit(send: (values: Record<string, string>) => Promise<unknown>) {
  const [error, setError] = useState<ApiError | null>(null);
  const [pending, setPending] = useState(false);
  async function onSubmit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const values = Object.fromEntries([...new FormData(event.currentTarget)].map(([k, v]) => [k, String(v)]));
    setPending(true);
    setError(null);
    try {
      await send(values);
    } catch (e) {
      setError(e instanceof ApiError ? e : new ApiError(0, "unknown", messageOf(e)));
    } finally {
      setPending(false);
    }
  }
  return { onSubmit, pending, fields: error?.fields ?? {}, message: error && !Object.keys(error.fields).length ? error.message : null };
}

/**
 * Mọi thay đổi trên một bảng. Giao diện đổi ngay, còn yêu cầu được gửi lần lượt (scope) để
 * server nhận đúng thứ tự thao tác. Khi server báo lỗi, `undo` trả giao diện về như cũ.
 */
export function useBoardActions(boardId: string, onConflict: (c: CardConflict) => void) {
  const client = useQueryClient();
  const key = keys.board(boardId);
  const edit = (change: (board: Board) => Board) => client.setQueryData<Board>(key, (old) => old && change(old));
  const editCard = (id: string, change: Partial<Card>) =>
    edit((b) => ({ ...b, cards: b.cards.map((c) => (c.id === id ? { ...c, ...change } : c)) }));

  const editChecklist = (cardId: string, change: (items: ChecklistItem[]) => ChecklistItem[]) =>
    client.setQueryData<CardDetails>(keys.card(boardId, cardId), (old) => old && { ...old, checklist: change(old.checklist) });

  type Job = { send: () => Promise<unknown>; undo?: (error: unknown) => void; quiet?: boolean };
  const { mutateAsync } = useMutation({
    mutationKey: ["write", boardId],
    scope: { id: `board-${boardId}` },
    mutationFn: (job: Job) => job.send(),
    onError: (error, job) => {
      job.undo?.(error);
      if (error instanceof CardConflict) onConflict(error);
      else if (!job.quiet) toast.error(messageOf(error));
    },
    onSettled: () => {
      // Chỉ tải lại sau thay đổi cuối cùng, tránh dữ liệu cũ đè lên thao tác đang chờ gửi.
      if (client.isMutating({ mutationKey: ["write", boardId] }) === 1) return client.invalidateQueries({ queryKey: key });
    },
  });

  /** Trả về true nếu server đã nhận; lỗi đã được báo cho người dùng ở onError. */
  async function run(job: Job, optimistic?: () => void, queryKey: string[] = key) {
    if (optimistic) {
      void client.cancelQueries({ queryKey, exact: true });
      optimistic();
    }
    return mutateAsync(job).then(() => true, () => false);
  }

  return {
    moveCard: (id: string, from: Place, to: Place) =>
      run(
        {
          send: () => api("POST", `/cards/${id}/move`, to),
          undo: () => edit((b) => ({ ...b, cards: moveCard(b.cards, id, from) })),
        },
        () => edit((b) => ({ ...b, cards: moveCard(b.cards, id, to) })),
      ),
    moveColumn: (id: string, from: string | null, to: string | null) => {
      const place = (afterId: string | null) =>
        edit((b) => {
          const column = b.columns.find((c) => c.id === id);
          return column ? { ...b, columns: placeAfter(b.columns, column, afterId) } : b;
        });
      return run({ send: () => api("POST", `/columns/${id}/move`, { afterId: to }), undo: () => place(from) }, () => place(to));
    },
    saveCard: (base: Card, patch: CardPatch) =>
      run(
        {
          send: () => patchCard(base, patch),
          undo: (error) => {
            const source = error instanceof CardConflict ? error.current : base;
            editCard(base.id, Object.fromEntries(Object.keys(patch).map((k) => [k, source[k as keyof CardPatch]])));
          },
        },
        () => editCard(base.id, patch),
      ),
    archiveCard: (id: string) => {
      const before = client.getQueryData<Board>(key)?.cards;
      return run(
        { send: () => api("POST", `/cards/${id}/archive`), undo: () => before && edit((b) => ({ ...b, cards: before })) },
        () => edit((b) => ({ ...b, cards: b.cards.filter((c) => c.id !== id) })),
      );
    },
    saveItem: (cardId: string, item: ChecklistItem, patch: Partial<ChecklistItem>) => {
      const put = (values: Partial<ChecklistItem>) => editChecklist(cardId, (items) => items.map((i) => (i.id === item.id ? { ...i, ...values } : i)));
      return run({ send: () => api("PATCH", `/checklist/${item.id}`, patch), undo: () => put(item) }, () => put(patch), keys.card(boardId, cardId));
    },
    deleteItem: (cardId: string, id: string) =>
      run({ send: () => api("DELETE", `/checklist/${id}`) }, () => editChecklist(cardId, (items) => items.filter((i) => i.id !== id)), keys.card(boardId, cardId)),
    send: (method: string, path: string, body?: unknown) => run({ send: () => api(method, path, body) }),
    /** Dùng trong biểu mẫu: lỗi được ném ra để hiển thị cạnh ô nhập. */
    submit: <T>(method: string, path: string, body?: unknown) =>
      mutateAsync({ send: () => api<T>(method, path, body), quiet: true }) as Promise<T>,
  };
}

export type BoardActions = ReturnType<typeof useBoardActions>;
