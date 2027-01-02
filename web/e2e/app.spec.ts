import { expect, test, type Locator, type Page } from "@playwright/test";
import { choose, newEmail, pickAccount, post, signIn } from "./helpers";

/** Tạo dự án qua API cho nhanh; phần tạo bằng giao diện có test riêng. */
async function newBoard(page: Page, cards: string[] = []) {
  await signIn(page);
  const ws = await post(page, "/workspaces", { name: "Nhóm thử" });
  const board = await post(page, `/workspaces/${ws.id}/boards`, { name: "Dự án thử" });
  const detail = await (await page.request.get(`/api/boards/${board.id}`)).json();
  for (const title of cards) await post(page, `/columns/${detail.columns[0].id}/cards`, { title });
  await page.goto(`/boards/${board.id}`);
  await expect(column(page, "Cần làm")).toBeVisible();
}

const column = (page: Page, name: string) => page.getByRole("region", { name, exact: true });
const titles = (page: Page, name: string) => column(page, name).locator("[data-card] p");
const columnNames = (page: Page) => page.locator("[data-column] h2");
const card = (page: Page, title: string) => page.locator("[data-card]", { hasText: title });

async function drag(page: Page, from: Locator, to: Locator, at: "top" | "bottom" | "center" = "center") {
  const a = (await from.boundingBox())!;
  const b = (await to.boundingBox())!;
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2);
  await page.mouse.down();
  await page.mouse.move(a.x + a.width / 2 + 10, a.y + a.height / 2 + 10, { steps: 3 });
  const y = at === "top" ? b.y + 4 : at === "bottom" ? b.y + b.height - 4 : b.y + b.height / 2;
  await page.mouse.move(b.x + b.width / 2, y, { steps: 15 });
  await page.waitForTimeout(250);
  await page.mouse.up();
  await page.waitForTimeout(300); // chờ thẻ trượt vào chỗ rồi mới đo vị trí lần kéo sau
}

const saved = (page: Page, part: string) => page.waitForResponse((r) => r.url().includes(part) && r.request().method() !== "GET" && r.ok());

test("đăng nhập Google: hủy, quay lại trang cũ, đăng xuất", async ({ page }) => {
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);
  await page.getByRole("link", { name: "Đăng nhập bằng Google" }).click();
  await page.getByRole("button", { name: "Hủy" }).click();
  await expect(page.getByText("Bạn đã hủy đăng nhập.")).toBeVisible();

  await page.getByRole("link", { name: "Đăng nhập bằng Google" }).click();
  await pickAccount(page, newEmail(), "Người Mới");
  await expect(page.getByRole("heading", { name: "Hồ sơ" })).toBeVisible();
  await expect(page.getByLabel("Tên", { exact: true })).toHaveValue("Người Mới");

  await page.getByRole("button", { name: "Tài khoản" }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/");
  await expect(page).toHaveURL(/\/login$/);
});

test("access token hết hạn: tự làm mới ở nhiều tab, hết cả hai thì về trang đăng nhập", async ({ page, context }) => {
  await newBoard(page, ["A"]);
  const other = await context.newPage();
  await other.goto(page.url());
  await expect(card(other, "A")).toBeVisible();
  const expire = (name: string, path: string) => context.addCookies([{ name, value: "het-han", domain: "localhost", path, httpOnly: true, sameSite: "Lax" }]);
  let refreshes = 0;
  context.on("request", (r) => { if (r.url().endsWith("/auth/refresh")) refreshes++; });

  await expire("session", "/");
  await Promise.all([page.reload(), other.reload()]);
  await expect(card(page, "A")).toBeVisible();
  await expect(card(other, "A")).toBeVisible();
  expect(refreshes).toBeGreaterThan(0);

  // Đang sửa dở mà hết hạn thì thay đổi vẫn được lưu.
  await expire("session", "/");
  await card(page, "A").click();
  await choose(page.getByRole("dialog").getByLabel("Mức ưu tiên"), "Cao");
  await expect(card(page, "A")).toContainText("Cao");
  await other.reload();
  await expect(card(other, "A")).toContainText("Cao");

  await expire("session", "/");
  await expire("refresh", "/api/auth");
  await page.reload();
  await expect(page).toHaveURL(/\/login\?next=/);
});

test("hồ sơ: đổi tên và ảnh đại diện", async ({ page }) => {
  await signIn(page);
  await page.goto("/profile");
  await page.getByLabel("Tên", { exact: true }).fill("Tên Mới");
  await page.getByRole("button", { name: "Lưu hồ sơ" }).click();
  await expect(page.getByRole("banner").getByRole("img", { name: "Tên Mới" })).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles("src/app/favicon.ico");
  await expect(page.getByText("Chỉ nhận ảnh JPG, PNG hoặc WebP.")).toBeVisible();
  const png = await page.screenshot();
  await page.locator('input[type="file"]').setInputFiles({ name: "a.png", mimeType: "image/png", buffer: png });
  const picture = page.getByRole("main").getByRole("img", { name: "Tên Mới" });
  await expect(picture).toHaveAttribute("src", /^\/api\/avatars\//);
  await expect.poll(() => picture.evaluate((img: HTMLImageElement) => img.naturalWidth)).toBe(256);
  await page.getByRole("button", { name: "Gỡ ảnh" }).click();
  await expect(page.getByRole("button", { name: "Gỡ ảnh" })).toBeHidden();
});

test("tạo nhóm, dự án, cột và thẻ; lưu trữ rồi khôi phục", async ({ page }) => {
  await signIn(page);
  await page.getByRole("main").getByRole("button", { name: "Tạo nhóm" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Tạo nhóm" }).click();
  await expect(page.getByText("Nhập tên nhóm, tối đa 80 ký tự.")).toBeVisible();
  await page.getByRole("textbox", { name: "Tên nhóm" }).fill("Đội Mobile");
  await page.getByRole("textbox", { name: "Tên nhóm" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Đội Mobile" })).toBeVisible();
  await expect(page.getByText("Chủ nhóm", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Tạo dự án" }).click();
  await page.getByRole("textbox", { name: "Tên dự án" }).fill("Phiên bản 2");
  await page.getByRole("textbox", { name: "Tên dự án" }).press("Enter");
  await expect(columnNames(page)).toHaveText(["Cần làm", "Đang làm", "Xong"]);

  await column(page, "Cần làm").getByRole("button", { name: "Thêm thẻ" }).click();
  for (const title of ["Một", "Hai"]) {
    await page.getByPlaceholder("Tiêu đề thẻ").fill(title);
    await page.keyboard.press("Enter");
    await expect(card(page, title)).toBeVisible();
    await expect(page.getByPlaceholder("Tiêu đề thẻ")).toHaveValue("");
  }
  await page.getByRole("button", { name: "Thêm cột" }).click();
  await page.getByRole("textbox", { name: "Tên cột" }).fill("Chờ duyệt");
  await page.getByRole("textbox", { name: "Tên cột" }).press("Enter");
  await expect(columnNames(page)).toHaveText(["Cần làm", "Đang làm", "Xong", "Chờ duyệt"]);
  await page.getByRole("button", { name: "Tùy chọn cột Chờ duyệt" }).click();
  await page.getByRole("menuitem", { name: "Đổi tên" }).click();
  await page.getByRole("textbox", { name: "Tên cột" }).fill("Kiểm thử");
  await page.getByRole("textbox", { name: "Tên cột" }).press("Enter");
  await expect(column(page, "Kiểm thử")).toBeVisible();
  await page.getByRole("button", { name: "Tùy chọn cột Kiểm thử" }).click();
  await page.getByRole("menuitem", { name: "Chuyển sang trái" }).click();
  await expect(columnNames(page)).toHaveText(["Cần làm", "Đang làm", "Kiểm thử", "Xong"]);

  await card(page, "Một").click();
  await page.getByRole("button", { name: "Lưu trữ thẻ" }).click();
  await expect(titles(page, "Cần làm")).toHaveText(["Hai"]);
  await page.getByRole("button", { name: "Tùy chọn cột Kiểm thử" }).click();
  await page.getByRole("menuitem", { name: "Lưu trữ cột" }).click();
  await expect(column(page, "Kiểm thử")).toBeHidden();
  await page.getByRole("button", { name: "Đã lưu trữ" }).click();
  const archive = page.getByRole("dialog");
  await archive.getByRole("listitem").filter({ hasText: "Một" }).getByRole("button", { name: "Khôi phục" }).click();
  await archive.getByRole("listitem").filter({ hasText: "Kiểm thử" }).getByRole("button", { name: "Khôi phục" }).click();
  await expect(archive.getByText("Chưa có cột hay thẻ nào")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(titles(page, "Cần làm")).toHaveText(["Hai", "Một"]);

  await page.getByRole("button", { name: "Tùy chọn dự án" }).click();
  await page.getByRole("menuitem", { name: "Lưu trữ dự án" }).click();
  await expect(page.getByText("chỉ xem được")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm thẻ" })).toHaveCount(0);
});

test("sửa mọi trường của thẻ, tải lại vẫn còn", async ({ page }) => {
  await newBoard(page, ["Việc cũ"]);
  await post(page, `${new URL(page.url()).pathname}/labels`, { name: "Lỗi", color: "red" });
  await card(page, "Việc cũ").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tiêu đề").fill("Việc mới");
  await dialog.getByLabel("Tiêu đề").press("Enter");
  await choose(dialog.getByLabel("Người phụ trách"), "Vũ Minh Khoa");
  await choose(dialog.getByLabel("Mức ưu tiên"), "Khẩn cấp");
  await dialog.getByRole("button", { name: "Hạn chót: Chưa đặt" }).click();
  await page.getByLabel("Chọn năm").selectOption("2020");
  await page.getByLabel("Chọn tháng").selectOption({ label: "Tháng 1" });
  await page.getByRole("button", { name: /ngày 15 tháng 01 năm 2020/ }).click();
  await expect(dialog.getByRole("button", { name: "Hạn chót: 15/01/2020" })).toBeVisible();
  await dialog.getByRole("button", { name: "Nhãn" }).click();
  await page.getByRole("checkbox", { name: "Lỗi" }).click();
  await expect(page.getByRole("checkbox", { name: "Lỗi" })).toBeChecked();
  await page.keyboard.press("Escape");
  await dialog.getByLabel("Mô tả").fill("Dòng một\nDòng hai");
  const done = page.waitForResponse((r) => r.request().method() === "PATCH" && !!r.request().postData()?.includes("description") && r.ok());
  await page.keyboard.press("Escape"); // đóng ngay khi còn đang gõ: vẫn phải lưu
  await done;
  await expect(dialog).toBeHidden();

  await page.reload();
  const tile = card(page, "Việc mới");
  await expect(tile).toContainText("Lỗi");
  await expect(tile).toContainText("Trễ hạn 15/1/2020");
  await expect(tile).toContainText("Khẩn cấp");
  await tile.click();
  await expect(dialog.getByLabel("Mô tả")).toHaveValue("Dòng một\nDòng hai");
  await expect(dialog.getByLabel("Người phụ trách")).toHaveText("Vũ Minh Khoa");

  // Vào cột hoàn thành thì không còn bị tính trễ hạn.
  await choose(dialog.getByLabel("Cột"), "Xong");
  await page.goBack();
  await expect(dialog).toBeHidden();
  await expect(column(page, "Xong").locator("[data-card]")).toContainText("15/1/2020");
  await expect(card(page, "Việc mới")).not.toContainText("Trễ hạn");
});

test("kéo thả thẻ và cột bằng chuột, tải lại vẫn đúng chỗ", async ({ page }) => {
  await newBoard(page, ["A", "B", "C"]);
  let done = saved(page, "/move");
  await drag(page, card(page, "C"), card(page, "A"), "top");
  await expect(titles(page, "Cần làm")).toHaveText(["C", "A", "B"]);
  await done;

  done = saved(page, "/move");
  await drag(page, card(page, "A"), column(page, "Đang làm")); // cột rỗng
  await expect(titles(page, "Đang làm")).toHaveText(["A"]);
  await done;

  done = saved(page, "/move");
  await drag(page, card(page, "B"), card(page, "A"), "top");
  await expect(titles(page, "Đang làm")).toHaveText(["B", "A"]);
  await done;

  done = saved(page, "/move");
  await drag(page, column(page, "Cần làm").locator("h2"), column(page, "Xong").locator("h2"));
  await expect(columnNames(page)).toHaveText(["Đang làm", "Xong", "Cần làm"]);
  await done;

  await expect(page.getByRole("dialog")).toHaveCount(0); // kéo không được mở thẻ
  await page.reload();
  await expect(columnNames(page)).toHaveText(["Đang làm", "Xong", "Cần làm"]);
  await expect(titles(page, "Đang làm")).toHaveText(["B", "A"]);
  await expect(titles(page, "Cần làm")).toHaveText(["C"]);
});

test("kéo thẻ bằng bàn phím", async ({ page }) => {
  await newBoard(page, ["A", "B"]);
  await card(page, "A").focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowDown");
  await page.waitForTimeout(300);
  const done = saved(page, "/move");
  await page.keyboard.press("Space");
  await done;
  await expect(titles(page, "Cần làm")).toHaveText(["B", "A"]);

  await page.waitForTimeout(300); // dnd-kit trả tiêu điểm về thẻ vừa thả
  await card(page, "B").focus();
  await page.keyboard.press("Space");
  await page.waitForTimeout(150);
  await page.keyboard.press("ArrowRight");
  await page.waitForTimeout(300);
  await page.keyboard.press("Space");
  await expect(titles(page, "Đang làm")).toHaveText(["B"]);
  await expect(card(page, "B")).toBeFocused();
});

test("server báo lỗi thì thẻ về chỗ cũ", async ({ page }) => {
  await newBoard(page, ["A", "B"]);
  await page.route("**/move", async (route) => {
    await new Promise((r) => setTimeout(r, 1500));
    await route.fulfill({ status: 500, json: { error: { code: "internal", message: "Máy chủ đang bận." } } });
  });
  await drag(page, card(page, "A"), column(page, "Xong"));
  await expect(titles(page, "Xong")).toHaveText(["A"], { timeout: 700 }); // đổi ngay, chưa chờ server
  await expect(page.getByText("Máy chủ đang bận.")).toBeVisible();
  await expect(titles(page, "Cần làm")).toHaveText(["A", "B"]);
});

test("hai người sửa cùng thẻ: khác trường thì gộp, trùng trường thì hỏi", async ({ page }) => {
  await newBoard(page, ["Chung"]);
  await card(page, "Chung").click();
  const id = new URL(page.url()).searchParams.get("card")!;
  const dialog = page.getByRole("dialog");
  const other = (data: object) => page.request.patch(`/api/cards/${id}`, { data });

  await dialog.getByLabel("Mô tả").fill("Của tôi");
  expect((await other({ version: 1, priority: "high" })).ok()).toBe(true);
  await dialog.getByLabel("Tiêu đề").click(); // rời ô mô tả để lưu
  await expect(dialog.getByLabel("Mức ưu tiên")).toHaveText("Cao");
  await expect(dialog.getByRole("alert")).toHaveCount(0);

  await dialog.getByLabel("Mô tả").fill("Của tôi, lần hai");
  expect((await other({ version: 3, description: "Của họ" })).ok()).toBe(true);
  await dialog.getByLabel("Tiêu đề").click();
  await expect(dialog.getByRole("alert")).toContainText("Của họ");
  await expect(dialog.getByRole("alert")).toContainText("Của tôi, lần hai");
  await dialog.getByRole("button", { name: "Dùng bản của tôi" }).click();
  await expect(dialog.getByRole("alert")).toHaveCount(0);
  await expect
    .poll(async () => {
      const boardId = page.url().match(/boards\/([^?]+)/)![1];
      return (await (await page.request.get(`/api/boards/${boardId}`)).json()).cards[0].description;
    })
    .toBe("Của tôi, lần hai");
});

test("người xem không sửa được gì", async ({ page }) => {
  await signIn(page, "dung@demo.local");
  await page.getByRole("navigation").getByRole("link", { name: "Nhóm Sản phẩm" }).click();
  await expect(page.getByRole("heading", { name: "Nhóm Sản phẩm" })).toBeVisible();
  const main = page.getByRole("main");
  await expect(main.getByRole("button", { name: "Tạo dự án" })).toHaveCount(0);
  await main.getByRole("link", { name: /Ra mắt ứng dụng/ }).click();
  await expect(page.getByText("Bạn là người xem")).toBeVisible();
  await expect(main.getByRole("button", { name: /Thêm|Tùy chọn/ })).toHaveCount(0);
  await page.getByRole("button", { name: "Tạo", exact: true }).click();
  await expect(page.getByRole("menuitem", { name: "Tạo thẻ" })).toBeDisabled();
  await page.keyboard.press("Escape");
  const before = await titles(page, "Cần làm").allTextContents();
  await drag(page, page.locator("[data-card]").first(), column(page, "Xong"));
  await expect(titles(page, "Cần làm")).toHaveText(before);
});
