import { expect, test, type Page } from "@playwright/test";
import { choose, post, signIn, twoPeople } from "./helpers";

const card = (page: Page, title: string) => page.locator("[data-card]", { hasText: title });
const patch = async (page: Page, id: string, data: object) => expect((await page.request.patch(`/api/cards/${id}`, { data: { version: 1, ...data } })).ok()).toBe(true);
const dayFromNow = (days: number) => {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
};

async function newBoard(page: Page, titles: string[]) {
  await signIn(page);
  const ws = await post(page, "/workspaces", { name: "Nhóm thử" });
  const { id } = await post(page, `/workspaces/${ws.id}/boards`, { name: "Dự án thử" });
  const { columns } = await (await page.request.get(`/api/boards/${id}`)).json();
  const cards = [];
  for (const title of titles) cards.push(await post(page, `/columns/${columns[0].id}/cards`, { title }));
  return { id: id as string, columns: columns as { id: string }[], cards: cards as { id: string }[] };
}

test("lọc thẻ: theo chữ không dấu, theo lựa chọn, giữ trên URL khi mở thẻ và tải lại", async ({ page }) => {
  const board = await newBoard(page, ["Đặt lịch", "Gửi email", "Trễ rồi"]);
  await patch(page, board.cards[1].id, { priority: "high" });
  await patch(page, board.cards[2].id, { dueDate: dayFromNow(-1) });
  await page.goto(`/boards/${board.id}`);
  const status = page.getByRole("search").getByRole("status");

  await page.getByLabel("Lọc theo chữ").fill("dat lich");
  await expect(page.locator("[data-card]")).toHaveText(["Đặt lịch"]);
  await expect(status).toHaveText("Hiện 1 trên 3 thẻ");
  await expect(page).toHaveURL(/\?q=dat\+lich$/);

  // Mở rồi đóng thẻ, tải lại trang: bộ lọc vẫn còn.
  await card(page, "Đặt lịch").click();
  await expect(page).toHaveURL(/q=dat\+lich&card=/);
  await page.getByRole("button", { name: "Đóng" }).click();
  await page.reload();
  await expect(page.locator("[data-card]")).toHaveText(["Đặt lịch"]);

  // Thẻ mới không khớp thì báo, để người dùng không tưởng là bị mất.
  await page.getByRole("region", { name: "Cần làm" }).getByRole("button", { name: "Thêm thẻ" }).click();
  await page.getByLabel("Tiêu đề thẻ mới").fill("Việc khác");
  await page.keyboard.press("Enter");
  await expect(page.getByText("bộ lọc đang ẩn nó")).toBeVisible();
  await expect(status).toHaveText("Hiện 1 trên 4 thẻ");
  await page.getByRole("button", { name: "Bỏ lọc" }).click();
  await expect(page.locator("[data-card]")).toHaveCount(4);
  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}$`));

  await page.getByRole("button", { name: "Bộ lọc" }).click();
  await page.getByRole("checkbox", { name: "Trễ hạn" }).click();
  await expect(page.locator("[data-card] p")).toHaveText(["Trễ rồi"]);
  await page.getByRole("checkbox", { name: "Cao" }).click(); // khác nhóm thì phải khớp cả hai
  await expect(status).toHaveText("Không có thẻ nào khớp");
  await page.getByRole("checkbox", { name: "Trễ hạn" }).click();
  await expect(page.locator("[data-card] p")).toHaveText(["Gửi email"]);
});

test("kéo thẻ khi đang lọc không làm xáo trộn các thẻ bị ẩn", async ({ page }) => {
  const board = await newBoard(page, ["A lọc", "ẩn 1", "B lọc", "ẩn 2", "C lọc"]);
  await page.goto(`/boards/${board.id}?q=loc`);
  await expect(page.locator("[data-card]")).toHaveText(["A lọc", "B lọc", "C lọc"]);
  await card(page, "C lọc").focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowUp");
  await page.waitForTimeout(250);
  const saved = page.waitForResponse((r) => r.url().endsWith("/move") && r.ok());
  await page.keyboard.press("Space");
  await saved;
  await expect(page.locator("[data-card]")).toHaveText(["A lọc", "C lọc", "B lọc"]);
  await page.getByRole("button", { name: "Bỏ lọc" }).click();
  await expect(page.locator("[data-card]")).toHaveText(["A lọc", "ẩn 1", "C lọc", "B lọc", "ẩn 2"]);
});

test("tìm ở mọi dự án bằng Ctrl+K, chỉ dùng bàn phím", async ({ page }) => {
  const board = await newBoard(page, ["Khảo sát khách hàng", "Thẻ có bình luận"]);
  await post(page, `/cards/${board.cards[1].id}/comments`, { body: "Khách đồng ý <b>rồi</b>" });
  await page.goto("/profile");
  await expect(page.getByRole("heading", { name: "Hồ sơ" })).toBeVisible();
  await page.keyboard.press("Control+k");
  const results = page.getByRole("option");
  await page.getByLabel("Từ khóa").fill("khach");
  await expect(results).toHaveCount(2);
  await expect(results.first()).toContainText("Khảo sát khách hàng");
  await expect(results.first().locator("mark")).toHaveText(["khách"]);
  await expect(results.last()).toContainText("Bình luận: Khách đồng ý <b>rồi</b>");
  await page.getByLabel("Từ khóa").fill("không có gì như vậy");
  await expect(page.getByText("Không có thẻ nào khớp với")).toBeVisible();
  await page.getByLabel("Từ khóa").fill("khach");
  await expect(results).toHaveCount(2);
  await page.keyboard.press("ArrowDown");
  await expect(results.last()).toHaveAttribute("aria-selected", "true");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(new RegExp(`/boards/${board.id}\\?card=${board.cards[1].id}$`));
  await expect(page.getByRole("dialog", { name: "Thẻ có bình luận" })).toBeVisible();

  // Đang mở thẻ này vẫn tìm và chuyển sang thẻ khác được, phần đang gõ dở được lưu.
  await page.getByLabel("Mô tả").fill("Gõ dở");
  const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.ok());
  await page.keyboard.press("Control+k");
  await saved;
  await page.getByLabel("Từ khóa").fill("khao sat");
  await page.getByRole("option").click();
  await expect(page.getByRole("dialog", { name: "Khảo sát khách hàng" })).toBeVisible();
});

test("lịch sử: hiện ngay việc người khác vừa làm, có giá trị cũ và mới", async ({ page, browser }) => {
  const { guest } = await twoPeople(page, browser, ["Việc chung"]);
  await page.getByRole("button", { name: "Hoạt động" }).click();
  const log = page.getByRole("dialog", { name: "Hoạt động" }).getByRole("listitem");
  await expect(log.nth(1)).toContainText("Chủ Nhóm đã tạo thẻ Việc chung trong cột “Cần làm”");

  await card(guest, "Việc chung").click();
  const open = guest.getByRole("dialog", { name: "Việc chung" });
  await choose(open.getByLabel("Mức ưu tiên"), "Cao");
  await expect(log.nth(1)).toContainText("Khách Mời đã sửa thẻ Việc chung: đặt ưu tiên cao");
  await choose(open.getByLabel("Mức ưu tiên"), "Thấp");
  await expect(log.nth(1)).toContainText("đổi ưu tiên từ cao sang thấp");
  await choose(open.getByLabel("Người phụ trách"), "Chủ Nhóm");
  await expect(log.nth(1)).toContainText("giao cho Chủ Nhóm");
  await choose(open.getByLabel("Cột", { exact: true }), "Xong");
  await expect(log.nth(1)).toContainText("Khách Mời đã chuyển thẻ Việc chung từ “Cần làm” sang “Xong”");

  await open.getByRole("region", { name: "Hoạt động" }).getByRole("button", { name: "Xem" }).click();
  await expect(open.getByText("đã chuyển thẻ từ “Cần làm” sang “Xong”")).toBeVisible();

  await log.nth(1).getByRole("link", { name: "Việc chung" }).click();
  await expect(page.getByRole("dialog", { name: "Việc chung" })).toBeVisible();
});

test("thống kê khớp với dự án và dẫn tới đúng các thẻ", async ({ page }) => {
  const board = await newBoard(page, ["Trễ", "Sắp tới", "Xong việc"]);
  await patch(page, board.cards[0].id, { dueDate: dayFromNow(-2) });
  await patch(page, board.cards[1].id, { dueDate: dayFromNow(3) });
  await post(page, `/cards/${board.cards[2].id}/move`, { columnId: board.columns[2].id });
  await page.goto(`/boards/${board.id}`);
  await page.getByRole("link", { name: "Thống kê" }).click();
  const tile = (name: string) => page.locator("dl > div", { hasText: name });
  await expect(tile("Đang mở").locator("dd").first()).toHaveText("2");
  await expect(tile("Trễ hạn").locator("dd").first()).toHaveText("1");
  await expect(page.getByRole("listitem", { name: /3 tạo mới, 1 xong/ })).toBeVisible();
  await expect(page.getByRole("listitem", { name: "Chưa giao: 2 thẻ, 1 trễ hạn" })).toBeVisible();

  // Người khác (ở đây là một yêu cầu khác) làm xong thêm một thẻ thì số liệu tự đổi.
  await post(page, `/cards/${board.cards[1].id}/move`, { columnId: board.columns[2].id });
  await expect(page.getByRole("listitem", { name: /3 tạo mới, 2 xong/ })).toBeVisible();
  await expect(tile("Đang mở").locator("dd").first()).toHaveText("1");

  await tile("Trễ hạn").getByRole("link", { name: "Xem các thẻ" }).click();
  await expect(page.locator("[data-card] p")).toHaveText(["Trễ"]);
});

test("xóa vĩnh viễn cột và thẻ đã lưu trữ; thành viên thường không có nút xóa", async ({ page, browser }) => {
  const { guest, columns } = await twoPeople(page, browser, ["Thẻ thừa", "Giữ lại"]);
  await post(page, `/columns/${columns[1].id}/cards`, { title: "Trong cột thừa" });
  await card(page, "Thẻ thừa").click();
  await page.getByRole("button", { name: "Lưu trữ thẻ" }).click();
  await page.getByRole("button", { name: "Tùy chọn cột Đang làm" }).click();
  await page.getByRole("menuitem", { name: "Lưu trữ cột" }).click();
  await expect(guest.getByRole("region", { name: "Đang làm" })).toBeHidden();

  await guest.getByRole("button", { name: "Đã lưu trữ" }).click();
  const theirs = guest.getByRole("dialog", { name: "Đã lưu trữ" });
  await expect(theirs.getByRole("listitem")).toHaveCount(2);
  await expect(theirs.getByRole("button", { name: /Xóa vĩnh viễn/ })).toHaveCount(0);

  await page.getByRole("button", { name: "Đã lưu trữ" }).click();
  const mine = page.getByRole("dialog", { name: "Đã lưu trữ" });
  await mine.getByRole("button", { name: "Xóa vĩnh viễn cột Đang làm" }).click();
  const confirm = page.getByRole("dialog", { name: "Xóa vĩnh viễn cột" });
  await expect(confirm).toContainText("sẽ mất cùng 1 thẻ bên trong");
  await confirm.getByRole("button", { name: "Hủy" }).click();
  await expect(mine.getByRole("listitem")).toHaveCount(2);
  await mine.getByRole("button", { name: "Xóa vĩnh viễn cột Đang làm" }).click();
  await confirm.getByRole("button", { name: "Xóa vĩnh viễn" }).click();
  await expect(confirm).toBeHidden();
  await mine.getByRole("button", { name: "Xóa vĩnh viễn thẻ Thẻ thừa" }).click();
  await page.getByRole("dialog", { name: "Xóa vĩnh viễn thẻ" }).getByRole("button", { name: "Xóa vĩnh viễn" }).click();
  await expect(mine.getByText("Chưa có cột hay thẻ nào")).toBeVisible();
  await expect(theirs.getByText("Chưa có cột hay thẻ nào")).toBeVisible();

  await mine.getByRole("button", { name: "Đóng" }).click();
  await expect(page.locator("[data-card]")).toHaveText(["Giữ lại"]);
  await page.getByRole("button", { name: "Hoạt động" }).click();
  await expect(page.getByText("đã xóa vĩnh viễn cột “Đang làm” cùng 1 thẻ")).toBeVisible();
  await expect(page.getByText("đã xóa vĩnh viễn thẻ “Thẻ thừa”")).toBeVisible();
});
