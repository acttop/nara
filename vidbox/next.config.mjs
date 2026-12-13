/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  // 배포마다 바뀌는 값. 홈 화면 앱이 예전 코드로 계속 떠 있으면 새로 불러오는 데 씀
  env: { NEXT_PUBLIC_BUILD_ID: process.env.VERCEL_GIT_COMMIT_SHA || process.env.BUILD_ID_OVERRIDE || "dev" },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [
          // 이 앱 자체가 다른 사이트에 끼워 넣어지지 않게 하고, 외부로 주소를 흘리지 않음
          { key: "X-Frame-Options", value: "DENY" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
        ],
      },
    ];
  },
};

export default nextConfig;
