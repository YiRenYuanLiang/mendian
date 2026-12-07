'use client'

import { Camera, Loader2 } from 'lucide-react'
import { useCallback, useRef, useState } from 'react'

import { ImeiCameraScanner } from '@/components/imei-camera-scanner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'

type Props = {
  /** 扫到或输入一个 IMEI 后回调；抛错请自行在页面里提示。 */
  onScan: (imei: string) => void | Promise<void>
  disabled?: boolean
  placeholder?: string
  autoFocus?: boolean
  inputId?: string
  /** 已经录入的 IMEI 列表：摄像头扫码时据此拦截同一台扫两次。 */
  scanned?: string[]
}

/**
 * IMEI 录入控件：扫码枪（键盘输入 + 回车）、手动输入、摄像头三种方式合一。
 * 提交后清空并保持焦点，方便连续扫描。
 */
export function ImeiScanInput({
  onScan,
  disabled = false,
  placeholder = '扫码枪扫描或手动输入 15 位 IMEI，回车确认',
  autoFocus = false,
  inputId,
  scanned,
}: Props) {
  const [value, setValue] = useState('')
  const [cameraOpen, setCameraOpen] = useState(false)
  const [pending, setPending] = useState(0)
  const inputRef = useRef<HTMLInputElement | null>(null)

  const submit = useCallback(
    async (raw: string) => {
      const trimmed = raw.trim()
      if (!trimmed) return
      // 先清空并回焦，再执行回调：扫码枪是连续扫描，
      // 若等回调（可能含网络请求）返回才清空，下一枪的字符会接在上一枪后面。
      setValue('')
      inputRef.current?.focus()
      // 不阻塞后续扫描：只做计数用于展示「校验中」，连续扫多台时不能丢码
      setPending((p) => p + 1)
      try {
        await onScan(trimmed)
      } finally {
        setPending((p) => p - 1)
        // 回调里可能重渲染，回焦保证下一枪还能落到输入框
        inputRef.current?.focus()
      }
    },
    [onScan],
  )

  const handleDetect = useCallback(
    (code: string) => {
      // 不关闭摄像头：门店是连续扫多台，每扫一台都弹一次窗反而更慢。
      // 重复码已由 ImeiCameraScanner 内部拦截，这里只负责提交。
      void submit(code)
    },
    [submit],
  )

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative min-w-[200px] flex-1 basis-full sm:basis-auto">
        <Input
          id={inputId}
          ref={inputRef}
          value={value}
          autoFocus={autoFocus}
          disabled={disabled}
          inputMode="numeric"
          autoComplete="off"
          placeholder={placeholder}
          onChange={(e) => setValue(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault()
              void submit(value)
            }
          }}
        />
        {pending > 0 && (
          <Loader2 className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 animate-spin text-muted-foreground" />
        )}
      </div>
      <Button
        type="button"
        variant="outline"
        className="h-10 flex-1 sm:flex-none"
        disabled={disabled || !value.trim()}
        onClick={() => void submit(value)}
      >
        添加
      </Button>
      <Button
        type="button"
        variant="outline"
        className="h-10 flex-1 sm:flex-none"
        disabled={disabled}
        onClick={() => setCameraOpen(true)}
      >
        <Camera className="h-4 w-4" />
        摄像头
      </Button>
      {cameraOpen && (
        <ImeiCameraScanner
          onDetect={handleDetect}
          onClose={() => setCameraOpen(false)}
          scanned={scanned}
        />
      )}
    </div>
  )
}
