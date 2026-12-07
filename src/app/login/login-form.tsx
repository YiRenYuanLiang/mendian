'use client'

import {Eye, EyeOff, LoaderCircle, LockKeyhole, TriangleAlert, UserRound} from 'lucide-react'
import {useRouter} from 'next/navigation'
import {useEffect, useState} from 'react'

import {Button} from '@/components/ui/button'
import {Input} from '@/components/ui/input'
import {Label} from '@/components/ui/label'

const REMEMBER_KEY = 'yl_login_username'

export function LoginForm() {
  const router = useRouter()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [remember, setRemember] = useState(false)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)

  // 恢复上次记住的账号（仅账号，绝不保存密码）。
  // 通过 microtask 异步设置，避免 effect 内同步 setState 触发的级联渲染告警。
  useEffect(() => {
    queueMicrotask(() => {
      try {
        const saved = localStorage.getItem(REMEMBER_KEY)
        if (saved) {
          setUsername(saved)
          setRemember(true)
        }
      } catch {
        // 隐私模式下 localStorage 可能不可用，忽略即可
      }
    })
  }, [])

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    setError('')
    setLoading(true)
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({username: username.trim(), password}),
      })
      const data = await res.json()
      if (!res.ok) {
        setError(data.error ?? '登录失败')
        setLoading(false)
        return
      }

      try {
        if (remember) localStorage.setItem(REMEMBER_KEY, username.trim())
        else localStorage.removeItem(REMEMBER_KEY)
      } catch {
        // 存储不可用时不影响登录
      }

      if (data.mustChangePassword) {
        router.push('/change-password?required=1')
      } else {
        router.push('/')
        router.refresh()
      }
    } catch {
      setError('网络错误，请重试')
      setLoading(false)
    }
  }

  return (
    <form onSubmit={handleSubmit} className="space-y-5">
      <div className="space-y-2">
        <Label htmlFor="username">账号</Label>
        <div className="relative">
          <UserRound
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="username"
            name="username"
            autoComplete="username"
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            placeholder="请输入账号"
            className="h-12 rounded-2xl bg-white/70 pl-11"
            required
          />
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="password">密码</Label>
        <div className="relative">
          <LockKeyhole
            aria-hidden
            className="pointer-events-none absolute left-3.5 top-1/2 size-[18px] -translate-y-1/2 text-muted-foreground"
          />
          <Input
            id="password"
            name="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="请输入密码"
            className="h-12 rounded-2xl bg-white/70 pl-11 pr-12"
            required
          />
          <button
            type="button"
            onClick={() => setShowPassword((v) => !v)}
            aria-label={showPassword ? '隐藏密码' : '显示密码'}
            className="absolute right-2 top-1/2 flex size-9 -translate-y-1/2 items-center justify-center rounded-xl text-muted-foreground transition-colors hover:bg-secondary/70 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
          >
            {showPassword ? <EyeOff className="size-[18px]" /> : <Eye className="size-[18px]" />}
          </button>
        </div>
      </div>

      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-muted-foreground select-none">
        <input
          type="checkbox"
          checked={remember}
          onChange={(e) => setRemember(e.target.checked)}
          className="size-4 rounded border-input accent-[var(--primary)]"
        />
        记住账号
      </label>

      {error && (
        <p
          className="login-error flex items-start gap-2 rounded-2xl bg-[var(--danger-soft)] px-3.5 py-2.5 text-sm text-[var(--danger)]"
          role="alert"
        >
          <TriangleAlert aria-hidden className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      )}

      <Button
        type="submit"
        disabled={loading}
        className="h-12 w-full rounded-2xl text-[15px] font-semibold shadow-[0_6px_16px_rgba(0,122,255,0.28)] disabled:opacity-70"
      >
        {loading ? (
          <>
            <LoaderCircle aria-hidden className="mr-2 size-4 animate-spin" />
            登录中…
          </>
        ) : (
          '登录'
        )}
      </Button>
    </form>
  )
}
