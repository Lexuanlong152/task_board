export type Role = "owner" | "admin" | "member" | "viewer";
export type Priority = "none" | "low" | "medium" | "high" | "urgent";

export type User = { id: string; email: string; name: string; avatarUrl: string | null };
/** Tài khoản của chính mình, có thêm các lựa chọn riêng. */
export type Me = User & { emailNotifications: boolean };
export type Person = Omit<User, "email">;
export type Member = User & { role: Role };
export type Workspace = { id: string; name: string; role: Role; memberCount: number; boardCount: number };
export type BoardSummary = { id: string; name: string; archivedAt: string | null; cardCount: number };
/** Một bảng trong thanh bên, kèm lối tắt riêng của mình. */
export type BoardLink = { id: string; name: string; workspaceId: string; workspaceName: string; starred: boolean; openedAt: string | null };
/** Thẻ ở trang "Dành cho bạn". `workedAt` chỉ có trong danh sách vừa làm. */
export type MyCard = {
  id: string; title: string; boardId: string; boardName: string; workspaceName: string;
  columnName: string; columnFirst: boolean; columnDone: boolean; dueDate: string | null; priority: Priority; workedAt: string | null;
};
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
  checklistDone: number;
  checklistTotal: number;
  commentCount: number;
  attachmentCount: number;
};
export type ChecklistItem = { id: string; text: string; done: boolean };
/** Trong `body`, người được nhắc là <@mã>; xem lib/mentions.ts. */
export type Comment = { id: string; authorId: string | null; body: string; createdAt: string; editedAt: string | null };
export type Attachment = { id: string; name: string; size: number; imageType: string | null; uploaderId: string | null; createdAt: string };
export type CardDetails = {
  checklist: ChecklistItem[];
  comments: Comment[];
  attachments: Attachment[];
  /** Những người xuất hiện trong bình luận và file, kể cả người đã rời nhóm. */
  people: Person[];
};
export type Notification = {
  id: string; kind: "assigned" | "mentioned" | "due_soon"; actorName: string | null;
  boardId: string; boardName: string; cardId: string; cardTitle: string; dueDate: string | null; createdAt: string; readAt: string | null;
};
export type Notifications = { items: Notification[]; unread: number };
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
  cards: { id: string; title: string; archivedAt: string; columnId: string; columnName: string; columnArchived: boolean }[];
};
export type SearchHit = {
  cardId: string; title: string; boardId: string; boardName: string; boardArchived: boolean; workspaceName: string; columnName: string;
  match: "title" | "description" | "comment";
  /** Đoạn chữ quanh chỗ khớp, rỗng khi khớp ở tiêu đề. */
  snippet: string;
};
/** Dòng ghi trước khi có tính năng này không có from, to. */
export type Change = { from?: string | null; to?: string | null };
export type ActivityData = {
  name?: string; cards?: number; title?: string; text?: string; done?: boolean; columnId?: string; from?: string; to?: string;
  changes?: Partial<Record<Exclude<keyof CardPatch, "labelIds">, Change>> & { labelIds?: { added?: string[]; removed?: string[] } };
};
export type Activity = {
  id: number; actorId: string | null; cardId: string | null; cardTitle: string | null; action: string; data: ActivityData; createdAt: string;
};
export type ActivityPage = { items: Activity[]; more: boolean; people: Person[]; columns: { id: string; name: string }[] };
export type BoardStats = { weeks: { start: string; created: number; done: number }[]; medianDays: number | null };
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

async function send<T>(method: string, path: string, body?: unknown): Promise<T> {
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

const refreshedAt = "refreshedAt";
let refreshing: Promise<void> | null = null;

/** Xin cặp token mới, trừ khi yêu cầu hay tab khác vừa xin xong sau thời điểm `since`. */
async function renew(since: number) {
  if (Number(localStorage.getItem(refreshedAt)) >= since) return;
  try {
    await send("POST", "/auth/refresh");
    localStorage.setItem(refreshedAt, String(Date.now()));
  } catch (error) {
    // Hết hạn hẳn: server đã xóa cookie, lần gửi lại sẽ nhận "unauthorized" và về trang đăng nhập.
    if (!(error instanceof ApiError) || error.status !== 401) throw error;
  }
}

/** Mỗi refresh token chỉ dùng được một lần, nên các yêu cầu và các tab phải lần lượt, không cùng làm mới. */
function refresh(since: number) {
  const run = async () => {
    // navigator.locks chỉ có trên https và localhost; thiếu nó thì vẫn đúng trong từng tab.
    if (navigator.locks) await navigator.locks.request("refresh", () => renew(since));
    else await renew(since);
  };
  refreshing ??= run().finally(() => {
    refreshing = null;
  });
  return refreshing;
}

/** Gọi API. Access token chỉ sống 15 phút; hết hạn thì tự làm mới rồi gửi lại, người dùng không thấy gì. */
export async function api<T = void>(method: string, path: string, body?: unknown): Promise<T> {
  const since = Date.now();
  try {
    return await send<T>(method, path, body);
  } catch (error) {
    if (!(error instanceof ApiError) || error.code !== "session_expired") throw error;
  }
  await refresh(since);
  return send<T>(method, path, body);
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
