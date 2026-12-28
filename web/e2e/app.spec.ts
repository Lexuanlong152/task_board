import { expect, test, type Locator, type Page } from "@playwright/test";

const password = "mat-khau-dai";
const newEmail = () => `e2e-${crypto.randomUUID()}@test.local`;

async function register(page: Page, email = newEmail()) {
  await page.goto("/register");
  await page.getByLabel("Tên của bạn").fill("Vũ Minh Khoa");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill(password);
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByRole("heading", { name: "Nhóm của bạn" })).toBeVisible();
  return email;
}

/** Tạo bảng qua API cho nhanh; phần tạo bằng giao diện có test riêng. */
async function newBoard(page: Page, cards: string[] = []) {
  await register(page);
  const post = async (path: string, data: object) => (await page.request.post(`/api${path}`, { data })).json();
  const ws = await post("/workspaces", { name: "Nhóm thử" });
  const board = await post(`/workspaces/${ws.id}/boards`, { name: "Bảng thử" });
  const detail = await (await page.request.get(`/api/boards/${board.id}`)).json();
  for (const title of cards) await post(`/columns/${detail.columns[0].id}/cards`, { title });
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

test("tài khoản: báo lỗi, đăng xuất, quay lại trang cũ, quên mật khẩu", async ({ page, request }) => {
  await page.goto("/register");
  await page.getByRole("button", { name: "Tạo tài khoản" }).click();
  await expect(page.getByText("Nhập một địa chỉ email hợp lệ.")).toBeVisible();

  const email = await register(page);
  await page.getByRole("button", { name: "Tài khoản" }).click();
  await page.getByRole("menuitem", { name: "Đăng xuất" }).click();
  await expect(page).toHaveURL(/\/login$/);
  await page.goto("/profile");
  await expect(page).toHaveURL(/\/login\?next=%2Fprofile$/);

  await page.getByRole("link", { name: "Quên mật khẩu?" }).click();
  await expect(page.getByRole("heading", { name: "Quên mật khẩu" })).toBeVisible();
  await page.getByLabel("Email").fill(email);
  await page.getByRole("button", { name: "Gửi link" }).click();
  await expect(page.getByRole("status")).toContainText(email);
  let link = "";
  await expect(async () => {
    const found = await (await request.get(`http://127.0.0.1:8026/api/v1/search?query=to:${email}`)).json();
    const mail = await (await request.get(`http://127.0.0.1:8026/api/v1/message/${found.messages[0].ID}`)).json();
    link = mail.Text.match(/https?:\/\/\S+token=\S+/)[0];
  }).toPass();
  await page.goto(link);
  await page.getByLabel("Mật khẩu mới").fill("mat-khau-moi");
  await page.getByRole("button", { name: "Đổi mật khẩu" }).click();
  await expect(page).toHaveURL(/\/login$/);

  await page.goto("/login?next=/profile");
  await page.getByLabel("Email").fill(email);
  await page.getByLabel("Mật khẩu").fill("mat-khau-moi");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await expect(page.getByRole("heading", { name: "Hồ sơ" })).toBeVisible();
});

test("hồ sơ: đổi tên và ảnh đại diện", async ({ page }) => {
  await register(page);
  await page.goto("/profile");
  await page.getByLabel("Tên", { exact: true }).fill("Tên Mới");
  await page.getByRole("button", { name: "Lưu hồ sơ" }).click();
  await expect(page.getByRole("banner")).toContainText("Tên Mới");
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

test("tạo nhóm, bảng, cột và thẻ; lưu trữ rồi khôi phục", async ({ page }) => {
  await register(page);
  await page.getByRole("button", { name: "Tạo nhóm" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Tạo nhóm" }).click();
  await expect(page.getByText("Nhập tên nhóm, tối đa 80 ký tự.")).toBeVisible();
  await page.getByRole("textbox", { name: "Tên nhóm" }).fill("Đội Mobile");
  await page.getByRole("textbox", { name: "Tên nhóm" }).press("Enter");
  await expect(page.getByRole("heading", { name: "Đội Mobile" })).toBeVisible();
  await expect(page.getByText("Chủ nhóm", { exact: true })).toBeVisible();

  await page.getByRole("button", { name: "Tạo bảng" }).click();
  await page.getByRole("textbox", { name: "Tên bảng" }).fill("Phiên bản 2");
  await page.getByRole("textbox", { name: "Tên bảng" }).press("Enter");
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
  await archive.getByRole("listitem").filter({ hasText: "Một" }).getByRole("button").click();
  await archive.getByRole("listitem").filter({ hasText: "Kiểm thử" }).getByRole("button").click();
  await expect(archive.getByText("Chưa có cột hay thẻ nào")).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(titles(page, "Cần làm")).toHaveText(["Hai", "Một"]);

  await page.getByRole("button", { name: "Tùy chọn bảng" }).click();
  await page.getByRole("menuitem", { name: "Lưu trữ bảng" }).click();
  await expect(page.getByText("chỉ xem được")).toBeVisible();
  await expect(page.getByRole("button", { name: "Thêm thẻ" })).toHaveCount(0);
});

test("sửa mọi trường của thẻ, tải lại vẫn còn", async ({ page }) => {
  await newBoard(page, ["Việc cũ"]);
  await card(page, "Việc cũ").click();
  const dialog = page.getByRole("dialog");
  await dialog.getByLabel("Tiêu đề").fill("Việc mới");
  await dialog.getByLabel("Tiêu đề").press("Enter");
  await dialog.getByLabel("Người phụ trách").selectOption({ label: "Vũ Minh Khoa" });
  await dialog.getByLabel("Mức ưu tiên").selectOption("urgent");
  await dialog.getByLabel("Hạn chót").fill("2020-01-15");
  await dialog.getByRole("button", { name: "Nhãn" }).click();
  await page.getByRole("button", { name: "Tạo nhãn mới" }).click();
  await page.getByRole("textbox", { name: "Tên nhãn" }).fill("Lỗi");
  await page.getByRole("button", { name: "Tạo nhãn", exact: true }).click();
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
  await expect(dialog.getByLabel("Người phụ trách").locator("option:checked")).toHaveText("Vũ Minh Khoa");

  // Vào cột hoàn thành thì không còn bị tính trễ hạn.
  await dialog.getByLabel("Cột").selectOption({ label: "Xong" });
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
  await expect(dialog.getByLabel("Mức ưu tiên")).toHaveValue("high");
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
  await page.goto("/login");
  await page.getByLabel("Email").fill("dung@demo.local");
  await page.getByLabel("Mật khẩu").fill("taskboard123");
  await page.getByRole("button", { name: "Đăng nhập" }).click();
  await page.getByRole("link", { name: /Nhóm Sản phẩm/ }).click();
  await expect(page.getByRole("button", { name: "Tạo bảng" })).toHaveCount(0);
  await page.getByRole("link", { name: /Ra mắt ứng dụng/ }).click();
  await expect(page.getByText("Bạn là người xem")).toBeVisible();
  await expect(page.getByRole("button", { name: /Thêm|Tùy chọn/ })).toHaveCount(0);
  const before = await titles(page, "Cần làm").allTextContents();
  await drag(page, page.locator("[data-card]").first(), column(page, "Xong"));
  await expect(titles(page, "Cần làm")).toHaveText(before);
});
