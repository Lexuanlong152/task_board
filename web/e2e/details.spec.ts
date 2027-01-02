import { readFile } from "node:fs/promises";
import { expect, test, type Page } from "@playwright/test";
import { choose, post, twoPeople } from "./helpers";

const card = (page: Page, title: string) => page.locator("[data-card]", { hasText: title });
const dialog = (page: Page) => page.getByRole("dialog");

test("checklist: thêm, tích, sửa, xóa; phần trăm và số trên thẻ khớp nhau ở cả hai người", async ({ page, browser }) => {
  const { guest } = await twoPeople(page, browser, ["Thẻ A"]);
  await Promise.all([card(page, "Thẻ A").click(), card(guest, "Thẻ A").click()]);
  const mine = dialog(page).getByRole("region", { name: "Checklist" });
  const theirs = dialog(guest).getByRole("region", { name: "Checklist" });

  // Gõ liền tay, không đợi từng việc được lưu.
  await mine.getByLabel("Việc mới").click();
  for (const text of ["Một", "Hai", "Ba"]) await page.keyboard.type(`${text}\n`);
  await expect(theirs.getByRole("checkbox")).toHaveCount(3);
  await theirs.getByRole("checkbox", { name: "Hai" }).click();
  await expect(mine.getByText("1/3 việc, 33%")).toBeVisible();
  await expect(mine.getByRole("progressbar")).toHaveAttribute("aria-valuenow", "33");

  await mine.getByLabel("Sửa việc Ba").fill("Ba đã sửa");
  await page.keyboard.press("Enter");
  await expect(theirs.getByRole("checkbox", { name: "Ba đã sửa" })).toBeVisible();
  await mine.getByLabel("Sửa việc Một").hover();
  await mine.getByRole("button", { name: "Xóa việc Một" }).click();
  await expect(theirs.getByText("1/2 việc, 50%")).toBeVisible();

  await page.keyboard.press("Escape");
  await expect(card(page, "Thẻ A").getByRole("img", { name: "Đã xong 1 trên 2 việc" })).toBeVisible();
});

test("bình luận và nhắc tên: người được nhắc thấy thông báo ngay và mở đúng thẻ", async ({ page, browser }) => {
  const { guest } = await twoPeople(page, browser, ["Thẻ A"]);
  await card(page, "Thẻ A").click();
  const box = dialog(page).getByLabel("Viết bình luận");
  await box.click();
  await page.keyboard.type("Nhờ @khach");
  await expect(page.getByRole("option", { name: "Khách Mời" })).toBeVisible();
  // Esc chỉ đóng danh sách gợi ý, không đóng thẻ.
  await page.keyboard.press("Escape");
  await expect(page.getByRole("listbox")).toHaveCount(0);
  await expect(dialog(page)).toBeVisible();

  // Đóng thẻ khi chưa gửi thì mở lại vẫn còn bản nháp.
  await page.keyboard.press("Escape");
  await expect(dialog(page)).toHaveCount(0);
  await card(page, "Thẻ A").click();
  await expect(box).toHaveValue("Nhờ @khach");
  await box.fill("Nhờ @moi");
  await page.keyboard.press("Enter");
  await expect(box).toHaveValue("Nhờ @Khách Mời ");
  await page.keyboard.type("xem https://vi.wikipedia.org/wiki/Kanban <b>nhé</b>");
  await page.keyboard.press("Control+Enter");
  await expect(box).toHaveValue("");
  const comments = dialog(page).getByRole("region", { name: "Bình luận" }).getByRole("listitem");
  await expect(comments).toHaveCount(1);
  await expect(comments).toContainText("Nhờ @Khách Mời xem https://vi.wikipedia.org/wiki/Kanban <b>nhé</b>");
  await expect(comments.getByRole("link")).toHaveAttribute("href", "https://vi.wikipedia.org/wiki/Kanban");

  await guest.getByRole("button", { name: "Thông báo, 1 chưa đọc" }).click();
  await guest.getByRole("link", { name: /Chủ Nhóm nhắc tới bạn trong thẻ Thẻ A/ }).click();
  const theirs = dialog(guest).getByRole("region", { name: "Bình luận" });
  await expect(theirs).toContainText("Nhờ @Khách Mời xem");
  await expect(guest.getByRole("button", { name: "Thông báo", exact: true, includeHidden: true })).toBeAttached();
  await expect(theirs.getByRole("button", { name: "Xóa" })).toHaveCount(0); // không phải bình luận của khách

  await comments.getByRole("button", { name: "Sửa" }).click();
  await expect(comments.getByLabel("Sửa bình luận")).toHaveValue(/^Nhờ @Khách Mời xem/);
  await comments.getByLabel("Sửa bình luận").fill("@Khách Mời khỏi cần nữa");
  await comments.getByRole("button", { name: "Lưu" }).click();
  await expect(theirs).toContainText("@Khách Mời khỏi cần nữa");
  await expect(theirs).toContainText("đã sửa");
  await comments.getByRole("button", { name: "Xóa" }).click();
  await page.getByRole("button", { name: "Xóa bình luận" }).click();
  await expect(theirs.getByRole("listitem")).toHaveCount(0);
});

test("file đính kèm: tải lên, xem ảnh, tải về kể cả khi access token hết hạn, xóa", async ({ page, browser }) => {
  const { guest } = await twoPeople(page, browser, ["Thẻ A"]);
  await Promise.all([card(page, "Thẻ A").click(), card(guest, "Thẻ A").click()]);
  const mine = dialog(page).getByRole("region", { name: "File đính kèm" });
  const picker = mine.getByLabel("Chọn file đính kèm");
  const big = Buffer.alloc(19 * 1024 * 1024, "x"); // sát giới hạn, để chắc rằng Next không cắt bớt
  await picker.setInputFiles([
    { name: "ảnh chụp.png", mimeType: "image/png", buffer: await page.screenshot() },
    { name: "trang.html", mimeType: "text/html", buffer: Buffer.from("<script>document.title='bị lừa'</script>") },
    { name: "lớn.bin", mimeType: "application/octet-stream", buffer: big },
    { name: "quá lớn.bin", mimeType: "application/octet-stream", buffer: Buffer.alloc(20 * 1024 * 1024 + 1) },
  ]);
  await expect(page.getByText("quá lớn.bin quá lớn, mỗi file tối đa 20 MB.")).toBeVisible();
  const theirs = dialog(guest).getByRole("region", { name: "File đính kèm" });
  await expect(theirs.getByRole("listitem")).toHaveCount(3);
  await expect(theirs).toContainText("19 MB, Chủ Nhóm");
  await expect.poll(() => theirs.locator("img").evaluate((img: HTMLImageElement) => img.naturalWidth)).toBeGreaterThan(0);

  const [tab] = await Promise.all([guest.waitForEvent("popup"), theirs.getByRole("button", { name: /ảnh chụp\.png/ }).first().click()]);
  await tab.waitForURL(/\/api\/attachments\//);
  await tab.close();

  await guest.context().addCookies([{ name: "session", value: "het-han", domain: "localhost", path: "/", httpOnly: true, sameSite: "Lax" }]);
  const [html] = await Promise.all([guest.waitForEvent("download"), theirs.getByRole("button", { name: /trang\.html/ }).first().click()]);
  expect(html.suggestedFilename()).toBe("trang.html");
  const [file] = await Promise.all([guest.waitForEvent("download"), theirs.getByRole("button", { name: /lớn\.bin/ }).first().click()]);
  expect((await readFile(await file.path())).equals(big)).toBe(true);

  await mine.getByRole("button", { name: "Xóa file trang.html" }).click();
  await page.getByRole("button", { name: "Xóa file", exact: true }).click();
  await expect(theirs.getByRole("listitem")).toHaveCount(2);
  await expect(mine).toBeVisible(); // chờ hộp xác nhận đóng, nếu không Esc chỉ đóng hộp đó
  await page.keyboard.press("Escape");
  await expect(card(page, "Thẻ A").getByRole("img", { name: "2 file đính kèm" })).toBeVisible();
});

test("thông báo được giao thẻ, đánh dấu đã đọc hết, tắt email trong hồ sơ", async ({ page, browser }) => {
  const { guest, columns } = await twoPeople(page, browser, ["Thẻ A", "Thẻ B"]);
  await expect(guest.getByRole("button", { name: "Thông báo", exact: true })).toBeVisible();
  for (const title of ["Thẻ A", "Thẻ B"]) {
    await card(page, title).click();
    await choose(dialog(page).getByLabel("Người phụ trách"), "Khách Mời");
    await page.keyboard.press("Escape");
    await expect(dialog(page)).toHaveCount(0);
  }
  await guest.getByRole("button", { name: "Thông báo, 2 chưa đọc" }).click();
  await expect(guest.getByRole("link", { name: /Chủ Nhóm giao cho bạn thẻ/ })).toHaveCount(2);
  await guest.getByRole("button", { name: "Đánh dấu đã đọc hết" }).click();
  await expect(guest.getByRole("button", { name: "Đánh dấu đã đọc hết" })).toHaveCount(0);
  await guest.keyboard.press("Escape");

  // Từ trang khác, bấm thông báo vẫn mở đúng dự án và đúng thẻ.
  await guest.goto("/profile");
  await guest.getByRole("checkbox", { name: /Gửi email khi có thông báo mới/ }).click();
  await expect.poll(async () => (await (await guest.request.get("/api/me")).json()).emailNotifications).toBe(false);
  await guest.reload();
  await expect(guest.getByRole("checkbox", { name: /Gửi email/ })).not.toBeChecked();
  await guest.getByRole("button", { name: "Thông báo" }).click();
  await guest.getByRole("link", { name: /thẻ Thẻ A/ }).click();
  await expect(dialog(guest).getByLabel("Tiêu đề")).toHaveValue("Thẻ A");
  expect(columns.length).toBe(3);
});

test("người xem đọc được mọi thứ trong thẻ nhưng không sửa được", async ({ page, browser }) => {
  const { guest, ws, columns } = await twoPeople(page, browser, []);
  const made = await post(page, `/columns/${columns[0].id}/cards`, { title: "Thẻ A" });
  await post(page, `/cards/${made.id}/checklist`, { text: "Việc" });
  await post(page, `/cards/${made.id}/comments`, { body: "Xin chào" });
  const me = await (await guest.request.get("/api/me")).json();
  await page.request.patch(`/api/workspaces/${ws}/members/${me.id}`, { data: { role: "viewer" } });
  await expect(guest.getByText("Bạn là người xem")).toBeVisible();
  await card(guest, "Thẻ A").click();
  await expect(dialog(guest).getByText("Xin chào")).toBeVisible();
  await expect(dialog(guest).getByRole("checkbox", { name: "Việc" })).toBeDisabled();
  for (const label of ["Viết bình luận", "Việc mới"]) await expect(dialog(guest).getByLabel(label)).toHaveCount(0);
  for (const name of ["Đính kèm", "Xóa việc Việc", "Sửa", "Xóa"]) await expect(dialog(guest).getByRole("button", { name, exact: true })).toHaveCount(0);
});

test("điện thoại: thẻ có đủ mọi thứ vẫn vừa bề ngang màn hình", async ({ page, browser }) => {
  const { guest, columns } = await twoPeople(page, browser, []);
  const made = await post(page, `/columns/${columns[0].id}/cards`, { title: "Thẻ A" });
  await post(page, `/cards/${made.id}/checklist`, { text: "Việc" });
  await post(page, `/cards/${made.id}/comments`, { body: `https://vi.wikipedia.org/${"dai".repeat(60)}` });
  await page.request.post(`/api/cards/${made.id}/attachments?name=${"ten-file-rat-dai-".repeat(8)}.pdf`, { data: "x" });
  await guest.setViewportSize({ width: 390, height: 844 });
  const width = () => guest.evaluate(() => document.documentElement.scrollWidth);
  await expect(card(guest, "Thẻ A").getByRole("img", { name: "1 file đính kèm" })).toBeVisible();
  expect(await width()).toBe(390);
  await card(guest, "Thẻ A").click();
  await expect(dialog(guest).getByRole("button", { name: /^Xóa file/ })).toBeInViewport();
  expect(await dialog(guest).evaluate((d) => d.scrollWidth <= d.clientWidth)).toBe(true);
  expect(await width()).toBe(390);
});

test("nhãn: chủ nhóm và quản trị viên tạo sẵn, sửa, xóa; thành viên chỉ chọn để gắn vào thẻ", async ({ page, browser }) => {
  const { guest, ws } = await twoPeople(page, browser, ["Việc chung"]);
  const tile = (p: Page) => p.locator("[data-card]", { hasText: "Việc chung" });

  // Chưa có nhãn: thành viên được chỉ rõ ai tạo, và không có chỗ nào để tự tạo.
  await expect(guest.getByRole("button", { name: "Tùy chọn dự án" })).toHaveCount(0);
  await tile(guest).click();
  await guest.getByRole("dialog").getByRole("button", { name: "Nhãn" }).click();
  await expect(guest.getByText("Chủ nhóm hoặc quản trị viên có thể tạo nhãn cho dự án.")).toBeVisible();

  await page.getByRole("button", { name: "Tùy chọn dự án" }).click();
  await page.getByRole("menuitem", { name: "Quản lý nhãn" }).click();
  const manage = page.getByRole("dialog", { name: "Quản lý nhãn" });
  const name = manage.getByLabel("Tên nhãn");
  await manage.getByRole("button", { name: "Tạo nhãn" }).click();
  await expect(manage.getByText("Nhập tên nhãn")).toBeVisible();
  for (const label of ["Giao diện", "Lỗi"]) {
    await name.fill(label);
    await name.press("Enter"); // nhập liền nhiều nhãn
    await expect(manage.getByRole("listitem").filter({ hasText: label })).toContainText("0 thẻ");
    await expect(name).toHaveValue("");
    await expect(name).toBeFocused();
  }

  // Nhãn hiện ngay ở thành viên đang mở danh sách chọn.
  await guest.getByRole("checkbox", { name: "Lỗi" }).click();
  await expect(guest.getByRole("dialog", { name: "Chọn nhãn" }).getByRole("button")).toHaveCount(0);
  await expect(manage.getByRole("listitem").filter({ hasText: "Lỗi" })).toContainText("1 thẻ");

  await manage.getByRole("button", { name: "Sửa nhãn Lỗi" }).click();
  await manage.getByRole("listitem").getByLabel("Tên nhãn").fill("Lỗi nặng");
  await manage.getByRole("button", { name: "Lưu" }).click();
  await expect(tile(guest)).toContainText("Lỗi nặng");

  await manage.getByRole("button", { name: "Xóa nhãn Lỗi nặng" }).click();
  await page.getByRole("dialog", { name: "Xóa nhãn" }).getByRole("button", { name: "Xóa nhãn" }).click();
  await expect(manage.getByRole("listitem")).toHaveCount(1);
  await expect(tile(guest)).not.toContainText("Lỗi nặng");

  // Được lên quản trị viên thì tạo được nhãn, không cần tải lại trang.
  const { members } = await (await page.request.get(`/api/workspaces/${ws}`)).json();
  const id = members.find((m: { name: string }) => m.name === "Khách Mời").id;
  await page.request.patch(`/api/workspaces/${ws}/members/${id}`, { data: { role: "admin" } });
  await guest.keyboard.press("Escape");
  await guest.keyboard.press("Escape");
  await expect(guest.getByRole("dialog")).toHaveCount(0);
  await guest.getByRole("button", { name: "Tùy chọn dự án" }).click();
  await guest.getByRole("menuitem", { name: "Quản lý nhãn" }).click();
  await guest.getByLabel("Tên nhãn").fill("Của quản trị viên");
  await guest.getByRole("button", { name: "Tạo nhãn" }).click();
  await expect(manage.getByRole("listitem").filter({ hasText: "Của quản trị viên" })).toBeVisible();
});
