import type { NextConfig } from "next";

const apiUrl = process.env.API_URL ?? "http://127.0.0.1:8090";

const nextConfig: NextConfig = {
  experimental: { optimizePackageImports: ["iconsax-reactjs"] }, // gói có gần 1000 icon, chỉ nạp những icon được dùng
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
