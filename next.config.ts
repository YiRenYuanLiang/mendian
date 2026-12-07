import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  // 经营管理系统以实时数据库读写为主，关闭缓存组件以避免静态缓存业务数据。
  cacheComponents: false,
  // 默认输出到 .next；设置 NEXT_DIST_DIR 可把构建产物写到别处，
  // 用于在不影响线上服务的前提下做预览验证。
  distDir: process.env.NEXT_DIST_DIR || '.next',
  // 【安全修复】统一安全响应头：防点击劫持、MIME 嗅探、信息泄露；
  // CSP 采用宽松自托管策略（Next.js 内联样式/脚本需要 'unsafe-inline'），
  // 后续如需收紧可改为 nonce 方案。
  async headers() {
    return [
      {
        source: '/:path*',
        headers: [
          { key: 'X-Frame-Options', value: 'DENY' },
          { key: 'X-Content-Type-Options', value: 'nosniff' },
          { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
          { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
          {
            key: 'Content-Security-Policy',
            value:
              "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; " +
              "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; " +
              "font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; " +
              "base-uri 'self'; form-action 'self'",
          },
          ...(process.env.NODE_ENV === 'production'
            ? [{ key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' }]
            : []),
        ],
      },
    ]
  },
  turbopack: {
    rules: {
      '*.css': {
        loaders: ['@tailwindcss/turbopack'],
        as: '*.css',
      },
    },
  },
}

export default nextConfig
