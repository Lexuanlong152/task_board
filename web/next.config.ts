import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://127.0.0.1:8090";

const nextConfig: NextConfig = {
  output: process.env.STANDALONE ? "standalone" : undefined, // chỉ dùng trong Dockerfile; khi đó Caddy chuyển /api, xem deploy/
  experimental: {
    optimizePackageImports: ["iconsax-reactjs"], // gói có gần 1000 icon, chỉ nạp những icon được dùng
    // Mặc định Next cắt mọi yêu cầu đi qua rewrites ở 10 MB. Phải lớn hơn giới hạn 20 MB của file đính kèm ở API.
    proxyClientMaxBodySize: "21mb",
  },
  turbopack: {
    rules: {
      "*.css": { loaders: ["@tailwindcss/turbopack"], as: "*.css" },
    },
  },
  // Trình duyệt chỉ nói chuyện với một địa chỉ, nên cookie đăng nhập không cần CORS.
  rewrites() {
    return [{ source: "/api/:path*", destination: `${apiUrl}/api/:path*` }];
  },
};

export default nextConfig;
