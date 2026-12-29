import { expect, test, type Browser, type Page } from "@playwright/test";
import { choose, post, signIn } from "./helpers";

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const titles = (page: Page, name: string) => column(page, name).locator("[data-card] p");
const card = (page: Page, title: string) => page.locator("[data-card]", { hasText: title });
const viewers = (page: Page) => page.getByRole("list", { name: "Đang cùng xem" }).getByRole("img");

/** Hai người ở hai trình duyệt riêng cùng mở một bảng có sẵn các thẻ. */
async function twoPeople(page: Page, browser: Browser, cards: string[], prepare?: (guest: Page) => Promise<void>) {
  await signIn(page, undefined, "Chủ Nhóm");
  const ws = await post(page, "/workspaces", { name: "Nhóm thử" });
  const board = await post(page, `/workspaces/${ws.id}/boards`, { name: "Bảng thử" });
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

async function hold(page: Page, title: string) {
  const box = (await card(page, title).boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 10, box.y + box.height / 2 + 10, { steps: 3 });
}

test("thay đổi của người này hiện ngay ở người kia, và thấy ai đang xem", async ({ page, browser }) => {
  const { guest } = await twoPeople(page, browser, ["A", "B"]);

  await column(page, "Cần làm").getByRole("button", { name: "Thêm thẻ" }).click();
  await page.getByPlaceholder("Tiêu đề thẻ").fill("Thẻ mới");
  await page.keyboard.press("Enter");
  await expect(titles(guest, "Cần làm")).toHaveText(["A", "B", "Thẻ mới"]);

  // Khách đang gõ mô tả thì chủ nhóm đổi mức ưu tiên của đúng thẻ đó: không ai mất gì.
  await card(guest, "A").click();
  const theirs = guest.getByRole("dialog");
  await theirs.getByLabel("Mô tả").fill("Đang gõ dở");
  await card(page, "A").click();
  await choose(page.getByRole("dialog").getByLabel("Mức ưu tiên"), "Cao");
  await expect(theirs.getByLabel("Mức ưu tiên")).toHaveText("Cao");
  await expect(theirs.getByLabel("Mô tả")).toHaveValue("Đang gõ dở");
  await expect(theirs.getByLabel("Mô tả")).toBeFocused();
  await theirs.getByLabel("Tiêu đề").click();
  await expect(page.getByRole("dialog").getByLabel("Mô tả")).toHaveValue("Đang gõ dở");

  // Lưu trữ thẻ mà khách đang mở: khách được báo, người tự lưu trữ thì không.
  await page.getByRole("button", { name: "Lưu trữ thẻ" }).click();
  await expect(guest.getByText("Thẻ này không còn trên bảng")).toBeVisible();
  await expect(theirs).toBeHidden();
  await expect(titles(page, "Cần làm")).toHaveText(["B", "Thẻ mới"]);
  await expect(page.getByText("Thẻ này không còn trên bảng")).toHaveCount(0);

  await guest.goto("/");
  await expect(viewers(page)).toHaveCount(0);
});

test("đang kéo thẻ mà người khác sửa bảng: thẻ vẫn trên tay và rơi đúng chỗ", async ({ page, browser }) => {
  const { guest, columns } = await twoPeople(page, browser, ["A", "B", "C", "D"]);
  const board = await (await page.request.get(`/api${new URL(page.url()).pathname}`)).json();
  const id = (title: string) => board.cards.find((c: { title: string }) => c.title === title).id;

  await hold(guest, "A");
  const target = (await card(guest, "C").last().boundingBox())!;
  await guest.mouse.move(target.x + target.width / 2, target.y + target.height / 2 + 4, { steps: 8 });
  // Thẻ C, chỗ khách định thả xuống ngay sau, bị chuyển sang cột khác khi khách còn đang giữ thẻ A.
  await post(page, `/cards/${id("C")}/move`, { columnId: columns[1].id, afterId: null });
  await post(page, `/columns/${columns[1].id}/cards`, { title: "E" });
  await expect(titles(page, "Đang làm")).toHaveText(["C", "E"]);
  await guest.waitForTimeout(500);
  await expect(card(guest, "A")).toHaveCSS("opacity", "0.35"); // chỗ trống của thẻ đang được nhấc
  await guest.mouse.up();

  for (const p of [guest, page]) {
    await expect(titles(p, "Cần làm")).toHaveText(["B", "A", "D"]);
    await expect(titles(p, "Đang làm")).toHaveText(["C", "E"]);
  }
  await expect(guest.locator("[data-sonner-toast]")).toHaveCount(0);
});

test("rớt mạng thì tự nối lại và tải bù, kể cả khi access token đã hết hạn", async ({ page, browser }) => {
  let drop = () => {};
  let allowed = true;
  let connections = 0;
  const { guest, columns } = await twoPeople(page, browser, ["A"], (p) =>
    p.routeWebSocket("**/live", (ws) => {
      if (!allowed) return void ws.close();
      connections++;
      ws.connectToServer();
      drop = () => void ws.close();
    }),
  );
  allowed = false;
  drop();
  await expect(guest.getByText("Mất kết nối, đang thử lại")).toBeVisible();
  await guest.context().addCookies([{ name: "session", value: "het-han", domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
  await post(page, `/columns/${columns[0].id}/cards`, { title: "Lúc mất mạng" });
  allowed = true;
  await guest.evaluate(() => window.dispatchEvent(new Event("online"))); // như khi máy bắt được mạng lại
  await expect(titles(guest, "Cần làm")).toHaveText(["A", "Lúc mất mạng"]);
  await expect(guest.getByText("Mất kết nối, đang thử lại")).toHaveCount(0);
  await expect(viewers(guest)).toHaveAccessibleName("Chủ Nhóm");
  expect(connections).toBeGreaterThan(1);
  await post(page, `/columns/${columns[0].id}/cards`, { title: "Sau khi nối lại" });
  await expect(titles(guest, "Cần làm")).toHaveText(["A", "Lúc mất mạng", "Sau khi nối lại"]);
});

test("đổi vai trò và xóa khỏi nhóm có hiệu lực ngay trên bảng đang mở", async ({ page, browser }) => {
  const { guest, ws } = await twoPeople(page, browser, ["Bí mật"]);
  const me = await (await guest.request.get("/api/me")).json();
  await page.request.patch(`/api/workspaces/${ws}/members/${me.id}`, { data: { role: "viewer" } });
  await expect(guest.getByText("Bạn là người xem")).toBeVisible();
  await expect(guest.getByRole("button", { name: "Thêm thẻ" })).toHaveCount(0);

  await page.request.delete(`/api/workspaces/${ws}/members/${me.id}`);
  await expect(guest.getByText("Không tìm thấy nội dung này")).toBeVisible();
  await expect(guest.getByText("Bí mật")).toHaveCount(0);
  await expect(viewers(page)).toHaveCount(0);
});
