import { defineConfig, devices } from "@playwright/test";

// Cần PostgreSQL và Mailpit đang chạy (docker compose up -d). Mỗi test tự đăng ký tài khoản riêng.
export default defineConfig({
  testDir: "e2e",
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  workers: 4,
  timeout: 45_000,
  expect: { timeout: 10_000 },
  use: { baseURL: process.env.BASE_URL ?? "http://localhost:3000", locale: "vi-VN", trace: "retain-on-failure" },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  // Có BASE_URL tức là đang trỏ vào một bộ đã chạy sẵn, không bật thêm gì để khỏi đụng database khác.
  webServer: process.env.BASE_URL ? undefined : [
    { command: "go run ./cmd/fakegoogle", cwd: "../api", url: "http://127.0.0.1:8091/keys", reuseExistingServer: true, timeout: 240_000 },
    {
      command: "go run ./cmd/seed && go run ./cmd/server", cwd: "../api", url: "http://127.0.0.1:8090/api/health", reuseExistingServer: true, timeout: 240_000,
      // Luôn dùng Google giả và Mailpit, kể cả khi api/.env có khóa thật.
      env: { GOOGLE_CLIENT_ID: "", SMTP_ADDR: "", SMTP_USER: "", SMTP_PASSWORD: "", MAIL_FROM: "" },
    },
    // CI kiểm tra đúng bản production sẽ được deploy.
    { command: process.env.CI ? "npm run build && npm run start" : "npm run dev", url: "http://localhost:3000/login", reuseExistingServer: true, timeout: 240_000 },
  ],
});
