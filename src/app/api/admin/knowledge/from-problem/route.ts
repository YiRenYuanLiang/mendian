import { NextRequest, NextResponse } from 'next/server'
import { z } from 'zod'

import { getClientIp, writeAudit } from '@/lib/audit'
import { requireApiAuth } from '@/lib/auth'
import { createFromProblem, KnowledgeError } from '@/lib/knowledge'

export const dynamic = 'force-dynamic'

const schema = z.object({
  problemId: z.string().uuid('问题单 ID 无效'),
})

/** 由已归档问题生成知识库文章草稿。 */
export async function POST(request: NextRequest) {
  const auth = await requireApiAuth('knowledge.write')
  if (!auth.ok) return auth.response
  const { ctx } = auth

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return NextResponse.json({ error: '请求格式错误' }, { status: 400 })
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: parsed.error.issues[0]?.message ?? '参数错误' }, { status: 400 })
  }

  try {
    const created = await createFromProblem(ctx, parsed.data.problemId)

    await writeAudit({
      userId: ctx.userId,
      username: ctx.username,
      action: 'KNOWLEDGE_FROM_PROBLEM',
      module: '知识库',
      targetType: 'knowledge_article',
      targetId: created.id,
      detail: { problemId: parsed.data.problemId },
      ip: getClientIp(request.headers),
      userAgent: request.headers.get('user-agent'),
    })

    return NextResponse.json({ ok: true, id: created.id }, { status: 201 })
  } catch (err) {
    if (err instanceof KnowledgeError) {
      return NextResponse.json({ error: err.message }, { status: err.status })
    }
    throw err
  }
}
