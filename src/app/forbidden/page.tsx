import Link from 'next/link'

import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'

export default function ForbiddenPage() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-secondary/40 px-4">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <CardTitle className="text-2xl">无访问权限</CardTitle>
          <CardDescription>您的账号没有权限访问该功能，请联系老板或系统管理员。</CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild>
            <Link href="/">返回工作台</Link>
          </Button>
        </CardContent>
      </Card>
    </main>
  )
}
