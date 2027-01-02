import { expect, test, type Page } from "@playwright/test";
import { choose as pick, mailLink, newEmail, pickAccount, post, signIn } from "./helpers";

async function newWorkspace(page: Page) {
  const email = await signIn(page, newEmail(), "Chủ Nhóm");
  const ws = await post(page, "/workspaces", { name: "Đội Thiết kế" });
  await post(page, `/workspaces/${ws.id}/boards`, { name: "Dự án chung" });
  await page.goto(`/workspaces/${ws.id}`);
  await expect(page.getByRole("heading", { name: "Đội Thiết kế" })).toBeVisible();
  return { email, id: ws.id as string };
}

const members = (page: Page) => page.getByRole("region", { name: /^Thành viên/ });
const member = (page: Page, name: string) => members(page).getByRole("listitem").filter({ hasText: name });

async function choose(page: Page, name: string, item: string) {
  await page.getByRole("button", { name: `Tùy chọn cho ${name}` }).click();
  await page.getByRole("menuitem", { name: item }).click();
}

async function makeLink(page: Page, role: string) {
  await page.getByRole("button", { name: "Mời", exact: true }).click();
  await page.getByRole("tab", { name: "Tạo link" }).click();
  await pick(page.getByLabel("Vai trò"), role);
  await page.getByRole("button", { name: "Tạo link" }).click();
  const url = new URL(await page.getByLabel("Link mời").inputValue());
  await page.keyboard.press("Escape");
  return url.pathname + url.search;
}

test("mời qua email: người mới đăng ký rồi vào nhóm, đổi vai trò, xóa khỏi nhóm", async ({ page, browser, request }) => {
  await newWorkspace(page);
  const guestEmail = newEmail();
  await page.getByRole("button", { name: "Mời", exact: true }).click();
  await page.getByRole("button", { name: "Gửi lời mời" }).click();
  await expect(page.getByText("Nhập một địa chỉ email hợp lệ.")).toBeVisible();
  await page.getByLabel("Email người được mời").fill(guestEmail);
  await page.getByRole("button", { name: "Gửi lời mời" }).click();
  await expect(members(page)).toContainText(guestEmail);
  await expect(members(page)).toContainText("còn 7 ngày");
  await expect(members(page)).toContainText("Đã gửi email");

  const guest = await (await browser.newContext()).newPage();
  await guest.goto(await mailLink(request, guestEmail));
  await expect(guest.getByRole("heading", { name: "Tham gia Đội Thiết kế" })).toBeVisible();
  await guest.getByRole("link", { name: "Đăng nhập bằng Google" }).click();
  await expect(guest.getByLabel("Email khác")).toHaveValue(guestEmail);
  await pickAccount(guest, guestEmail, "Khách Mới");
  await guest.getByRole("button", { name: "Tham gia nhóm" }).click();
  await expect(guest.getByRole("heading", { name: "Đội Thiết kế" })).toBeVisible();
  await expect(member(guest, "Khách Mới")).toContainText("Thành viên");
  await expect(guest.getByRole("button", { name: "Mời", exact: true })).toHaveCount(0);

  await page.reload();
  await expect(page.getByText("Lời mời đang chờ")).toHaveCount(0);
  await choose(page, "Khách Mới", "Đổi thành Quản trị");
  await expect(member(page, "Khách Mới")).toContainText("Quản trị");
  await guest.reload();
  await expect(guest.getByRole("button", { name: "Mời", exact: true })).toBeVisible();

  await choose(page, "Khách Mới", "Xóa khỏi nhóm");
  await page.getByRole("dialog").getByRole("button", { name: "Xóa khỏi nhóm" }).click();
  await expect(page.getByRole("dialog")).toBeHidden(); // hộp thoại còn mở thì phần phía sau bị ẩn, đếm ra 0 dù chưa xóa xong
  await expect(member(page, "Khách Mới")).toHaveCount(0);
  await guest.reload();
  await expect(guest.getByText("Không tìm thấy nội dung này")).toBeVisible();
});

test("email mời gửi không được: hiện lỗi và gửi lại", async ({ page }) => {
  let failed = true; // server thật chỉ bỏ cuộc sau 36 phút, nên giả câu trả lời đầu tiên
  await page.route("**/api/workspaces/*/invites", async (route) => {
    if (route.request().method() === "POST") failed = false;
    if (route.request().method() !== "GET" || !failed) return route.continue();
    await route.fulfill({ json: [{ id: "1", email: "sai@test.local", role: "viewer", inviterName: "", expiresAt: new Date(Date.now() + 6e8), emailStatus: "failed" }] });
  });
  await newWorkspace(page);
  await expect(members(page)).toContainText("Không gửi được email");
  await page.getByRole("button", { name: "Gửi lại lời mời sai@test.local" }).click();
  await expect(members(page)).toContainText("Đã gửi email");
  await expect(members(page)).toContainText("Người xem");
  await expect(page.getByRole("button", { name: /^Gửi lại/ })).toHaveCount(0);
});

test("link mời: tài khoản có sẵn vào nhóm, thu hồi link, rời nhóm", async ({ page, browser }) => {
  await newWorkspace(page);
  const link = await makeLink(page, "Người xem");
  await expect(members(page)).toContainText("Link mời");

  const guest = await (await browser.newContext()).newPage();
  const guestEmail = await signIn(guest, newEmail(), "Người Xem");
  await guest.getByRole("button", { name: "Tài khoản" }).click();
  await guest.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(guest).toHaveURL(/\/login$/);
  await guest.goto(link);
  await guest.getByRole("link", { name: "Đăng nhập bằng Google" }).click();
  await pickAccount(guest, guestEmail);
  await guest.getByRole("button", { name: "Tham gia nhóm" }).click();
  await expect(member(guest, "Người Xem")).toContainText("Người xem");
  await guest.goto(link);
  await expect(guest.getByText("Bạn đã ở trong nhóm này.")).toBeVisible();

  await page.getByRole("button", { name: /^Thu hồi lời mời/ }).click();
  await expect(page.getByText("Lời mời đang chờ")).toHaveCount(0);
  await guest.goto(link);
  await expect(guest.getByText("Lời mời không còn hiệu lực")).toBeVisible();

  await guest.goto("/");
  await guest.getByRole("navigation").getByRole("link", { name: "Đội Thiết kế" }).click();
  await choose(guest, "Người Xem", "Rời nhóm");
  await guest.getByRole("dialog").getByRole("button", { name: "Rời nhóm" }).click();
  await expect(guest.getByText("Bạn chưa thuộc nhóm nào.")).toBeVisible();
});

test("lời mời gửi cho người khác, chủ nhóm cuối cùng và xóa nhóm", async ({ page, browser, request }) => {
  await newWorkspace(page);
  const invited = newEmail();
  await page.getByRole("button", { name: "Mời", exact: true }).click();
  await page.getByLabel("Email người được mời").fill(invited);
  await page.getByRole("button", { name: "Gửi lời mời" }).click();
  await expect(members(page)).toContainText(invited);
  const other = await (await browser.newContext()).newPage();
  await signIn(other);
  await other.goto(await mailLink(request, invited));
  await expect(other.getByText(`Lời mời này dành cho ${invited}`)).toBeVisible();
  await expect(other.getByRole("button", { name: "Tham gia nhóm" })).toHaveCount(0);
  await other.getByRole("link", { name: "Đổi tài khoản Google" }).click();
  await pickAccount(other, invited);
  await expect(other.getByRole("button", { name: "Tham gia nhóm" })).toBeVisible();

  await choose(page, "Chủ Nhóm", "Rời nhóm");
  await page.getByRole("dialog").getByRole("button", { name: "Rời nhóm" }).click();
  await expect(page.getByRole("dialog")).toContainText("Nhóm cần ít nhất một chủ nhóm");
  await page.keyboard.press("Escape");

  await page.getByRole("button", { name: "Tùy chọn nhóm" }).click();
  await page.getByRole("menuitem", { name: "Xóa nhóm" }).click();
  const confirm = page.getByRole("button", { name: "Xóa vĩnh viễn" });
  await expect(confirm).toBeDisabled();
  await page.getByLabel(/để xác nhận/).fill("Đội Thiết kế");
  await confirm.click();
  await expect(page.getByText("Bạn chưa thuộc nhóm nào.")).toBeVisible();
});
