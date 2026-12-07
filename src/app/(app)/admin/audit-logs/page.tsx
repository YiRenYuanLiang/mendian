import { PageHeader } from '@/components/page-header'
import { Card, CardContent } from '@/components/ui/card'
import { requirePageAuth, storeScopeFilter } from '@/lib/auth'
import { prisma } from '@/lib/db'

export const dynamic = 'force-dynamic'

type SearchParams = Promise<{ page?: string; action?: string }>

const ACTION_LABELS: Record<string, string> = {
  LOGIN_SUCCESS: '登录成功',
  LOGIN_FAILED: '登录失败',
  ACCOUNT_LOCKED: '账号锁定',
  LOGOUT: '退出登录',
  PASSWORD_CHANGED: '修改密码',
  USER_CREATED: '创建用户',
  USER_UPDATED: '更新用户',
  USER_DISABLED: '停用用户',
  USER_ENABLED: '启用用户',
  STORE_UPDATED: '更新门店',
}

export default async function AuditLogsPage({ searchParams }: { searchParams: SearchParams }) {
  const ctx = await requirePageAuth('audit.read')

  const params = await searchParams
  const page = Math.max(1, Number(params.page) || 1)
  const action = params.action || ''
  const pageSize = 50

  // 【门店隔离】与 API 一致：非超管仅见授权门店日志 + 自己产生的全局日志。
  const where: Record<string, unknown> = action ? { action } : {}
  if (!ctx.isSuperAdmin) {
    const storeScope = storeScopeFilter(ctx)
    where.OR = [
      ...(storeScope.storeId ? [storeScope] : []),
      { storeId: null, userId: ctx.userId },
    ]
  }
  const [logs, total] = await Promise.all([
    prisma.auditLog.findMany({
      where: where as never,
      orderBy: { createdAt: 'desc' },
      skip: (page - 1) * pageSize,
      take: pageSize,
    }),
    prisma.auditLog.count({ where: where as never }),
  ])

  const totalPages = Math.ceil(total / pageSize)

  return (
    <div className="space-y-6">
      <PageHeader
        title="操作日志"
        description={<>
          记录登录、账号变更等关键操作，日志只增不改，共 {total} 条
        </>}
      />

      <div className="flex flex-wrap gap-2">
        <a
          href="/admin/audit-logs"
          className={`rounded-md border px-3 py-1.5 text-sm ${!action ? 'bg-primary text-primary-foreground' : ''}`}
        >
          全部
        </a>
        {Object.entries(ACTION_LABELS).slice(0, 8).map(([code, label]) => (
          <a
            key={code}
            href={`/admin/audit-logs?action=${code}`}
            className={`rounded-md border px-3 py-1.5 text-sm ${action === code ? 'bg-primary text-primary-foreground' : ''}`}
          >
            {label}
          </a>
        ))}
      </div>

      <Card>
        <CardContent className="p-0">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th className="px-4 py-3 font-medium">时间</th>
                  <th className="px-4 py-3 font-medium">操作人</th>
                  <th className="px-4 py-3 font-medium">动作</th>
                  <th className="px-4 py-3 font-medium">模块</th>
                  <th className="px-4 py-3 font-medium">详情</th>
                  <th className="px-4 py-3 font-medium">IP</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap px-4 py-3 text-xs">
                      {new Date(log.createdAt).toLocaleString('zh-CN')}
                    </td>
                    <td className="px-4 py-3">{log.username}</td>
                    <td className="px-4 py-3">
                      <span className="rounded bg-secondary px-1.5 py-0.5 text-xs">
                        {ACTION_LABELS[log.action] ?? log.action}
                      </span>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{log.module}</td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">
                      {log.detail ? JSON.stringify(log.detail) : '—'}
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{log.ip ?? '本机'}</td>
                  </tr>
                ))}
                {logs.length === 0 && (
                  <tr>
                    <td colSpan={6} className="px-4 py-8 text-center text-muted-foreground">
                      暂无日志记录
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </CardContent>
      </Card>

      {totalPages > 1 && (
        <div className="flex items-center justify-center gap-4 text-sm">
          <a
            href={`/admin/audit-logs?page=${Math.max(1, page - 1)}${action ? `&action=${action}` : ''}`}
            className={`rounded border px-3 py-1 ${page <= 1 ? 'pointer-events-none opacity-40' : ''}`}
          >
            上一页
          </a>
          <span>第 {page} / {totalPages} 页</span>
          <a
            href={`/admin/audit-logs?page=${Math.min(totalPages, page + 1)}${action ? `&action=${action}` : ''}`}
            className={`rounded border px-3 py-1 ${page >= totalPages ? 'pointer-events-none opacity-40' : ''}`}
          >
            下一页
          </a>
        </div>
      )}
    </div>
  )
}
