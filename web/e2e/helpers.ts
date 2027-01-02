import { expect, type APIRequestContext, type Browser, type Locator, type Page } from "@playwright/test";

export const newEmail = () => `e2e-${crypto.randomUUID()}@test.local`;

/** Chọn tài khoản trên trang của Google giả (api/cmd/fakegoogle). */
export async function pickAccount(page: Page, email: string, name = "") {
  await expect(page.getByRole("heading", { name: "Đăng nhập thử" })).toBeVisible();
  await page.getByLabel("Email khác").fill(email);
  await page.getByLabel("Tên").fill(name);
  await page.getByRole("button", { name: "Tiếp tục" }).click();
}

/** Chọn một mục trong ô chọn của shadcn/ui. */
export async function choose(field: Locator, option: string) {
  await field.click();
  await field.page().getByRole("option", { name: option }).click();
}

export async function signIn(page: Page, email = newEmail(), name = "Vũ Minh Khoa") {
  await page.goto("/login");
  await page.getByRole("link", { name: "Đăng nhập bằng Google" }).click();
  await pickAccount(page, email, name);
  await expect(page.getByRole("heading", { name: "Dành cho bạn" })).toBeVisible();
  return email;
}

export async function post(page: Page, path: string, data: object) {
  return (await page.request.post(`/api${path}`, { data })).json();
}

/** Đọc link trong email mới nhất gửi tới địa chỉ này, qua Mailpit. */
export async function mailLink(request: APIRequestContext, email: string) {
  let link = "";
  await expect(async () => {
    const found = await (await request.get(`http://127.0.0.1:8026/api/v1/search?query=to:${email}`)).json();
    const mail = await (await request.get(`http://127.0.0.1:8026/api/v1/message/${found.messages[0].ID}`)).json();
    link = mail.Text.match(/https?:\/\/\S+token=\S+/)[0];
  }).toPass();
  return new URL(link).pathname + new URL(link).search;
}

export const viewers = (page: Page) => page.getByRole("list", { name: "Đang cùng xem" }).getByRole("img");

/** Hai người ở hai trình duyệt riêng cùng mở một dự án có sẵn các thẻ. */
export async function twoPeople(page: Page, browser: Browser, cards: string[], prepare?: (guest: Page) => Promise<void>) {
  await signIn(page, undefined, "Chủ Nhóm");
  const ws = await post(page, "/workspaces", { name: "Nhóm thử" });
  const board = await post(page, `/workspaces/${ws.id}/boards`, { name: "Dự án thử" });
  const detail = await (await page.request.get(`/api/boards/${board.id}`)).json();
  for (const title of cards) await post(page, `/columns/${detail.columns[0].id}/cards`, { title });
  const { url } = await post(page, `/workspaces/${ws.id}/invites`, { role: "member", days: 1 });

  const guest = await (await browser.newContext()).newPage();
  await signIn(guest, undefined, "Khách Mời");
  await post(guest, "/invites/accept", { token: new URL(url).searchParams.get("token") });
  await prepare?.(guest);
  await Promise.all([page.goto(`/boards/${board.id}`), guest.goto(`/boards/${board.id}`)]);
  await expect(viewers(page)).toHaveAccessibleName("Khách Mời");
  await expect(viewers(guest)).toHaveAccessibleName("Chủ Nhóm");
  return { guest, ws: ws.id as string, columns: detail.columns as { id: string; name: string }[] };
}
