export type Role = "owner" | "admin" | "member" | "viewer";
export type Priority = "none" | "low" | "medium" | "high" | "urgent";

export type User = { id: string; email: string; name: string; avatarUrl: string | null };
export type Member = User & { role: Role };
export type Workspace = { id: string; name: string; role: Role; memberCount: number; boardCount: number };
export type BoardSummary = { id: string; name: string; archivedAt: string | null; cardCount: number };
export type WorkspaceDetail = { workspace: Workspace; members: Member[]; boards: BoardSummary[] };
export type EmailStatus = "pending" | "retrying" | "sent" | "failed";
export type Invite = {
  id: string; email: string | null; role: Role; inviterName: string; expiresAt: string;
  emailStatus: EmailStatus | null;
};
export type InviteInfo = {
  workspaceId: string; workspaceName: string; inviterName: string; email: string | null; role: Role; expiresAt: string;
  signedInAs: string | null; isMember: boolean;
};
export type Column = { id: string; name: string; position: number; isDone: boolean };
export type Label = { id: string; name: string; color: string };
export type Card = {
  id: string;
  boardId: string;
  columnId: string;
  title: string;
  description: string;
  assigneeId: string | null;
  dueDate: string | null;
  priority: Priority;
  position: number;
  version: number;
  createdAt: string;
  updatedAt: string;
  labelIds: string[];
};
export type Board = {
  board: { id: string; workspaceId: string; workspaceName: string; name: string; archivedAt: string | null };
  role: Role;
  members: Member[];
  /** Thứ tự trong mảng chính là thứ tự hiển thị. */
  columns: Column[];
  cards: Card[];
  labels: Label[];
};
export type Archived = {
  columns: { id: string; name: string; archivedAt: string; cardCount: number }[];
  cards: { id: string; title: string; archivedAt: string; columnName: string; columnArchived: boolean }[];
};
export type CardPatch = Partial<Pick<Card, "title" | "description" | "assigneeId" | "dueDate" | "priority" | "labelIds">>;

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
    readonly current?: unknown,
  ) {
    super(message);
  }
}

export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      body: body === undefined || body instanceof Blob ? body : JSON.stringify(body),
      headers: body === undefined || body instanceof Blob ? {} : { "Content-Type": "application/json" },
    });
  } catch {
    throw new ApiError(0, "network", "Không kết nối được tới máy chủ. Hãy kiểm tra mạng rồi thử lại.");
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => null);
  if (res.ok && data !== null) return data as T;
  const e = data?.error;
  throw new ApiError(res.status, e?.code ?? "internal", e?.message ?? "Máy chủ chưa phản hồi. Hãy thử lại sau ít phút.", e?.fields, e?.current);
}

export const messageOf = (error: unknown) =>
  error instanceof ApiError ? error.message : "Có lỗi ngoài dự kiến. Hãy tải lại trang.";

/** Xung đột thật sự: người khác đã sửa đúng trường mà mình đang sửa. */
export class CardConflict extends Error {
  constructor(
    readonly current: Card,
    readonly patch: CardPatch,
  ) {
    super("Thẻ này vừa được người khác sửa.");
  }
}

const sameValue = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Lưu thẻ dựa trên bản `base` mà người dùng nhìn thấy lúc bắt đầu sửa. Nếu thẻ đã có phiên
 * bản mới nhưng các trường đang sửa chưa ai đụng tới thì gộp và gửi lại; nếu trùng trường thì báo.
 */
export async function patchCard(base: Card, patch: CardPatch): Promise<Card> {
  let version = base.version;
  for (let attempt = 0; ; attempt++) {
    try {
      return await api<Card>("PATCH", `/cards/${base.id}`, { version, ...patch });
    } catch (error) {
      if (!(error instanceof ApiError) || error.code !== "version_conflict") throw error;
      const current = error.current as Card;
      const untouched = (Object.keys(patch) as (keyof CardPatch)[]).every((key) => sameValue(current[key], base[key]));
      if (!untouched || attempt >= 4) throw new CardConflict(current, patch);
      version = current.version;
    }
  }
}
