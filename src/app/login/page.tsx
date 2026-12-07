import {redirect} from 'next/navigation'

import {getAuthContext} from '@/lib/auth'

import {LoginForm} from './login-form'

export const dynamic = 'force-dynamic'

export default async function LoginPage() {
  const ctx = await getAuthContext()
  if (ctx) redirect('/')

  return (
    <main className="login-page relative flex min-h-[100dvh] items-center justify-center overflow-hidden px-4 py-10">
      {/* 背景装饰：柔和光晕，纯 CSS 实现，不额外请求图片 */}
      <div aria-hidden className="login-glow login-glow-a" />
      <div aria-hidden className="login-glow login-glow-b" />

      <div className="relative z-10 w-full max-w-[420px]">
        {/* 品牌区 */}
        <div className="mb-8 text-center">
          <div className="login-brand-icon mx-auto mb-4 flex size-16 items-center justify-center rounded-[22px] text-white shadow-lg">
            <BrandGlyph />
          </div>
          <h1 className="text-[26px] font-semibold tracking-tight text-foreground">元良门店</h1>
          <p className="mt-1.5 text-sm text-muted-foreground">手机门店经营管理系统</p>
        </div>

        {/* 登录卡片 */}
        <div className="login-card rounded-[26px] border border-white/60 bg-[var(--material-thick)] p-6 shadow-[var(--shadow-pop)] backdrop-blur-xl sm:p-8">
          <div className="mb-6">
            <h2 className="text-xl font-semibold tracking-tight text-foreground">账号登录</h2>
            <p className="mt-1 text-sm text-muted-foreground">请使用公司分配的账号登录</p>
          </div>
          <LoginForm />
        </div>

        <p className="mt-6 text-center text-xs text-muted-foreground/80">
          元良科技 · 内部系统，请勿共享账号
        </p>
      </div>
    </main>
  )
}

/** 品牌图形：简化的门店/手机轮廓，纯 SVG，无外部依赖。 */
function BrandGlyph() {
  return (
    <svg width="34" height="34" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <rect x="5" y="2.5" width="14" height="19" rx="3" stroke="currentColor" strokeWidth="1.8" />
      <path d="M10 4.8h4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
      <circle cx="12" cy="18.3" r="1" fill="currentColor" />
      <path d="M8.5 9h7M8.5 12h5" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" opacity="0.75" />
    </svg>
  )
}
