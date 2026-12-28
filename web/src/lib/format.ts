import type { EmailStatus, Priority, Role } from "./api";

export const roleNames: Record<Role, string> = {
  owner: "Chủ nhóm",
  admin: "Quản trị",
  member: "Thành viên",
  viewer: "Người xem",
};

export const emailStatusNames: Record<EmailStatus, string> = {
  pending: "Đang gửi email",
  retrying: "Chưa gửi được email, sẽ tự thử lại",
  sent: "Đã gửi email",
  failed: "Không gửi được email",
};

export const priorityNames: Record<Priority, string> = {
  none: "Không đặt",
  low: "Thấp",
  medium: "Trung bình",
  high: "Cao",
  urgent: "Khẩn cấp",
};

export const labelColors: Record<string, { name: string; chip: string; dot: string }> = {
  red: { name: "Đỏ", chip: "bg-red-100 text-red-900", dot: "bg-red-500" },
  orange: { name: "Cam", chip: "bg-orange-100 text-orange-900", dot: "bg-orange-500" },
  yellow: { name: "Vàng", chip: "bg-yellow-100 text-yellow-900", dot: "bg-yellow-500" },
  green: { name: "Xanh lá", chip: "bg-green-100 text-green-900", dot: "bg-green-500" },
  teal: { name: "Xanh ngọc", chip: "bg-teal-100 text-teal-900", dot: "bg-teal-500" },
  blue: { name: "Xanh dương", chip: "bg-blue-100 text-blue-900", dot: "bg-blue-500" },
  purple: { name: "Tím", chip: "bg-purple-100 text-purple-900", dot: "bg-purple-500" },
  pink: { name: "Hồng", chip: "bg-pink-100 text-pink-900", dot: "bg-pink-500" },
};

/** Thời gian còn lại, làm tròn lên để không bao giờ báo "còn 0 ngày". */
export function timeLeft(until: string, now = Date.now()) {
  const hours = Math.max(1, Math.ceil((Date.parse(until) - now) / 3_600_000));
  return hours < 24 ? `còn ${hours} giờ` : `còn ${Math.ceil(hours / 24)} ngày`;
}

/** Hạn chót là ngày lịch không có múi giờ, nên so sánh theo ngày ở máy người dùng. */
export function dueInfo(date: string, done: boolean, now = new Date()) {
  const [y, m, d] = date.split("-").map(Number);
  const days = Math.round((Date.UTC(y, m - 1, d) - Date.UTC(now.getFullYear(), now.getMonth(), now.getDate())) / 86_400_000);
  const day = y === now.getFullYear() ? `${d}/${m}` : `${d}/${m}/${y}`;
  if (done) return { text: day, tone: "normal" as const };
  if (days < 0) return { text: `Trễ hạn ${day}`, tone: "late" as const };
  if (days === 0) return { text: "Hôm nay", tone: "soon" as const };
  if (days === 1) return { text: "Ngày mai", tone: "soon" as const };
  return { text: day, tone: "normal" as const };
}
