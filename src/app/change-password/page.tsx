import { Suspense } from 'react'

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { requirePageAuth } from '@/lib/auth'

import { ChangePasswordForm } from './change-password-form'

export const dynamic = 'force-dynamic'

export default async function ChangePasswordPage() {
  await requirePageAuth()

  return (
    <main className="flex min-h-screen items-center justify-center bg-secondary/40 px-4 py-12">
      <Card className="w-full max-w-md">
        <CardHeader className="space-y-2">
          <CardTitle className="text-2xl">修改密码</CardTitle>
          <CardDescription>请定期更换密码，保障账号安全</CardDescription>
        </CardHeader>
        <CardContent>
          <Suspense fallback={<div className="text-sm text-muted-foreground">加载中…</div>}>
            <ChangePasswordForm />
          </Suspense>
        </CardContent>
      </Card>
    </main>
  )
}
