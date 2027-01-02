import { expect, test } from "@playwright/test";
import { choose, post, signIn } from "./helpers";

test("thanh bên: gần đây, gắn sao, đổi tên, thu gọn và ẩn", async ({ page }) => {
  await signIn(page);
  const ws = await post(page, "/workspaces", { name: "Nhóm A" });
  for (const name of ["Dự án Một", "Dự án Hai"]) await post(page, `/workspaces/${ws.id}/boards`, { name });
  await page.reload();

  const nav = page.getByRole("navigation", { name: "Lối tắt" });
  const recent = nav.getByRole("list", { name: "Gần đây" }).getByRole("link");
  const starred = nav.getByRole("list", { name: "Gắn sao" }).getByRole("link");
  const group = nav.getByRole("list", { name: "Nhóm" });
  await expect(recent).toHaveCount(0);
  await expect(nav.getByRole("link", { name: "Dành cho bạn" })).toHaveAttribute("aria-current", "page");

  await group.getByRole("link", { name: "Dự án Một" }).click();
  await expect(recent).toHaveText(["Dự án Một"]);
  await expect(group.getByRole("link", { name: "Dự án Một" })).toHaveAttribute("aria-current", "page");
  await group.getByRole("link", { name: "Dự án Hai" }).click();
  await expect(recent).toHaveText(["Dự án Hai", "Dự án Một"]); // mở sau đứng trước

  await page.getByRole("main").getByRole("button", { name: "Gắn sao dự án Dự án Hai" }).click();
  await expect(starred).toHaveText(["Dự án Hai"]);
  await expect(page.getByRole("main").getByRole("button", { name: "Bỏ sao dự án Dự án Hai" })).toBeVisible();

  await page.getByRole("button", { name: "Tùy chọn dự án" }).click();
  await page.getByRole("menuitem", { name: "Đổi tên dự án" }).click();
  await page.getByRole("textbox", { name: "Tên dự án" }).fill("Dự án Mới");
  await page.getByRole("button", { name: "Lưu", exact: true }).click();
  await expect(starred).toHaveText(["Dự án Mới"]);

  // Nhóm thu gọn thì chính nhóm được tô, và lựa chọn này còn sau khi tải lại.
  await nav.getByRole("button", { name: "Các dự án của Nhóm A" }).click();
  await page.reload();
  await expect(starred).toHaveText(["Dự án Mới"]);
  await expect(group.getByRole("link", { name: "Dự án Mới" })).toHaveCount(0);
  await expect(group.getByRole("link", { name: "Nhóm A" })).toHaveAttribute("aria-current", "page");

  await starred.hover(); // để chuột không đứng trên nút ngôi sao
  await page.getByRole("main").getByRole("button", { name: "Bỏ sao dự án Dự án Mới" }).click();
  await expect(starred).toHaveCount(0);
  await page.getByRole("button", { name: "Ẩn thanh bên" }).click();
  await expect(nav).toHaveCount(0);
  await page.reload();
  await page.getByRole("button", { name: "Hiện thanh bên" }).click();
  await expect(nav).toBeVisible();

  // Lưu trữ thì dự án biến khỏi mọi lối tắt.
  await page.getByRole("button", { name: "Tùy chọn dự án" }).click();
  await page.getByRole("menuitem", { name: "Lưu trữ dự án" }).click();
  await expect(recent).toHaveText(["Dự án Một"]);
});

test("nút Tạo: thẻ mới hiện ở trang chủ khi được giao, mở được từ đó", async ({ page }) => {
  await signIn(page);
  await expect(page.getByText("Bạn chưa thuộc nhóm nào.")).toBeVisible();
  const create = page.getByRole("button", { name: "Tạo", exact: true });
  const dialog = page.getByRole("dialog");
  await create.click();
  await expect(page.getByRole("menuitem", { name: "Tạo thẻ" })).toBeDisabled();
  await page.getByRole("menuitem", { name: "Tạo nhóm" }).click();
  await dialog.getByLabel("Tên nhóm").fill("Nhóm A");
  await dialog.getByRole("button", { name: "Tạo nhóm" }).click();
  await expect(page.getByRole("heading", { name: "Nhóm A" })).toBeVisible();

  for (const name of ["Dự án Một", "Dự án Hai"]) {
    await create.click();
    await page.getByRole("menuitem", { name: "Tạo dự án" }).click();
    await dialog.getByLabel("Tên dự án").fill(name);
    await dialog.getByRole("button", { name: "Tạo dự án" }).click();
    await expect(page.getByRole("heading", { name })).toBeVisible();
  }

  // Đang ở Dự án Hai nhưng tạo thẻ cho Dự án Một, nơi dữ liệu đã tải từ trước.
  await create.click();
  await page.getByRole("menuitem", { name: "Tạo thẻ" }).click();
  await expect(dialog.getByLabel("Dự án")).toContainText("Dự án Hai");
  await dialog.getByRole("button", { name: "Tạo thẻ" }).click();
  await expect(dialog.getByText("Nhập tiêu đề")).toBeVisible();
  await dialog.getByLabel("Tiêu đề").fill("Viết báo cáo");
  await choose(dialog.getByLabel("Dự án"), "Dự án Một");
  await choose(dialog.getByLabel("Cột"), "Đang làm");
  await dialog.getByRole("button", { name: "Tạo thẻ" }).click();
  await page.getByRole("button", { name: "Mở thẻ" }).click();
  await expect(page.getByRole("dialog", { name: "Viết báo cáo" })).toBeVisible();
  await choose(dialog.getByLabel("Người phụ trách"), "Vũ Minh Khoa");
  await page.keyboard.press("Escape");

  await page.getByRole("link", { name: "Dành cho bạn" }).click();
  const main = page.getByRole("main");
  const row = main.getByRole("link", { name: /Viết báo cáo/ });
  await expect(row).toContainText("Đang làm");
  await expect(main.getByRole("tab", { name: /Giao cho tôi/ })).toContainText("1");
  await main.getByRole("tab", { name: "Vừa làm" }).click();
  await expect(row).toContainText("vừa xong");
  await row.click();
  await expect(page.getByRole("dialog", { name: "Viết báo cáo" })).toBeVisible();
});

test("mở thẻ vừa được người khác tạo trong lúc dự án cũ còn trong bộ nhớ", async ({ page }) => {
  await signIn(page);
  const ws = await post(page, "/workspaces", { name: "Nhóm A" });
  const board = await post(page, `/workspaces/${ws.id}/boards`, { name: "Dự án Một" });
  await page.goto(`/boards/${board.id}`);
  await expect(page.getByRole("heading", { name: "Cần làm" })).toBeVisible();
  await page.getByRole("link", { name: "Dành cho bạn" }).click();
  await expect(page.getByText("Bạn không có thẻ nào đang chờ làm.")).toBeVisible();

  // Tạo ngoài giao diện nên bản của dự án trong bộ nhớ chưa biết tới thẻ này.
  const detail = await (await page.request.get(`/api/boards/${board.id}`)).json();
  await post(page, `/columns/${detail.columns[0].id}/cards`, { title: "Thẻ rất mới" });
  await page.getByRole("tab", { name: "Vừa làm" }).click();
  await page.getByRole("main").getByRole("link", { name: /Thẻ rất mới/ }).click();
  await expect(page.getByRole("dialog", { name: "Thẻ rất mới" })).toBeVisible();
  await expect(page.getByText("Thẻ này không còn trong dự án")).toHaveCount(0);
});

test("màn hình điện thoại: thanh bên trượt ra và tự đóng khi chọn", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await signIn(page);
  await post(page, "/workspaces", { name: "Nhóm A" });
  await page.reload();
  await expect(page.getByRole("navigation")).toHaveCount(0);
  await page.getByRole("button", { name: "Mở thanh bên" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Nhóm A" }).click();
  await expect(page.getByRole("heading", { name: "Nhóm A" })).toBeVisible();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
});
