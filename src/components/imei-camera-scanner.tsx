'use client'

import { AlertCircle, CheckCircle2, Loader2, RefreshCw, X } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'

import type { BrowserMultiFormatReader } from '@zxing/browser'

import { Button } from '@/components/ui/button'
import { normalizeImei, validateImei } from '@/lib/imei-format'

/** 扫码结果状态：给用户明确反馈，而不是扫完什么都没发生。 */
type ScanState =
  | { kind: 'idle' }
  | { kind: 'ok'; imei: string; note?: string }
  | { kind: 'invalid'; raw: string; reason: string }
  | { kind: 'duplicate'; imei: string }

/** 同一码在这么短时间内重复识别不算「扫了两台」，只是镜头还对着同一个码。 */
const DUPLICATE_WINDOW_MS = 2500
/** 两次识别之间的间隔，避免每帧都解码占满 CPU（手机发烫）。 */
const DETECT_INTERVAL_MS = 250

/**
 * 摄像头扫码弹层。
 *
 * 解码方案用 @zxing 而不是浏览器原生 BarcodeDetector：
 * 原生 API 只有 Chrome / Edge 新版有，微信内置浏览器、Safari、
 * 大部分国产浏览器内核都没有 —— 门店实际用的手机里一大半会直接报「不支持」。
 * zxing 纯 JS 实现，一维码（Code128 / EAN，手机盒上的 IMEI 多是这类）
 * 和二维码都能解，任何浏览器都跑。
 *
 * 库体积较大（gzip 后约 150KB），所以用动态 import：
 * 只有真正点开摄像头才加载，不拖慢首屏。
 *
 * 浏览器要求摄像头必须在安全上下文（HTTPS 或 localhost）下使用，
 * 内网以 HTTP 访问时无法调用，组件会给出明确提示并让用户改用扫码枪或手动输入。
 */
export function ImeiCameraScanner({
  onDetect,
  onClose,
  /** 已经扫到的码，用于拦截同一台设备扫两次。 */
  scanned = [],
}: {
  onDetect: (code: string) => void
  onClose: () => void
  scanned?: string[]
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const [message, setMessage] = useState('正在启动摄像头…')
  const [fatal, setFatal] = useState<string | null>(null)
  const [state, setState] = useState<ScanState>({ kind: 'idle' })
  const [loading, setLoading] = useState(true)
  /** 镜头选择：后置优先，失败时允许用户手动切换前置。 */
  const [facing, setFacing] = useState<'environment' | 'user'>('environment')
  /** 重新启动的触发器：切换镜头或重试时 +1。 */
  const [attempt, setAttempt] = useState(0)

  // 用 ref 保存回调与已扫列表：父组件重渲染会传入新的引用，
  // 若放进 effect 依赖数组会导致摄像头被反复关闭重开。
  const onDetectRef = useRef(onDetect)
  const scannedRef = useRef(scanned)
  useEffect(() => {
    onDetectRef.current = onDetect
    scannedRef.current = scanned
  }, [onDetect, scanned])

  // 最近一次成功识别：用于去重（镜头还对着同一个码时会反复识别）。
  const lastHitRef = useRef<{ imei: string; at: number } | null>(null)

  /** 处理一个识别到的原始码：规范化 → 校验 → 去重 → 回调。 */
  const handleCode = useCallback((raw: string) => {
    const trimmed = raw.trim()
    if (!trimmed) return

    // 先规范化再校验：扫码可能带空格、连字符、全角字符
    const checked = validateImei(trimmed)
    if (!checked.ok) {
      setState({ kind: 'invalid', raw: trimmed, reason: checked.error })
      return
    }
    const imei = checked.imei

    // 同一码在短时间窗口内重复识别：只是镜头还对着它，不算扫了第二台
    const last = lastHitRef.current
    if (last && last.imei === imei && Date.now() - last.at < DUPLICATE_WINDOW_MS) {
      return
    }
    lastHitRef.current = { imei, at: Date.now() }

    // 与本次会话已扫到的码重复：明确提示，避免同一台入库两次
    if (scannedRef.current.some((s) => normalizeImei(s) === imei)) {
      setState({ kind: 'duplicate', imei })
      return
    }

    setState({ kind: 'ok', imei })
    onDetectRef.current(imei)
  }, [])

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer: ReturnType<typeof setTimeout> | null = null
    let cancelled = false
    let reader: BrowserMultiFormatReader | null = null

    async function start() {
      setLoading(true)
      setFatal(null)
      setState({ kind: 'idle' })

      // 1) 环境是否支持摄像头
      if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
        const origin = typeof window === 'undefined' ? '' : window.location.origin
        if (typeof window !== 'undefined' && !window.isSecureContext) {
          setFatal(
            `当前访问地址 ${origin} 不是安全上下文，浏览器禁止调用摄像头。\n` +
              '解决办法：在门店主机上改用 http://localhost:3000 打开；或在 Chrome / Edge 打开 ' +
              'chrome://flags/#unsafely-treat-insecure-origin-as-secure，把该地址加入白名单后重启浏览器。\n' +
              '也可以继续使用扫码枪或手动输入。',
          )
        } else {
          setFatal('当前环境无法调用摄像头：需要通过 HTTPS 或 localhost 访问。请改用扫码枪或手动输入。')
        }
        setLoading(false)
        return
      }

      // 2) 打开摄像头
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            facingMode: { ideal: facing },
            // 条码通常很细，优先要高分辨率；设备不支持时会自动降级
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        })
      } catch (err) {
        const name = err instanceof Error ? err.name : ''
        if (name === 'NotAllowedError') {
          setFatal('摄像头未授权：请在浏览器地址栏左侧的权限设置里允许摄像头，然后点「重试」。')
        } else if (name === 'NotFoundError') {
          setFatal('没有找到摄像头设备。请改用扫码枪或手动输入。')
        } else if (name === 'NotReadableError') {
          setFatal('摄像头被其他应用占用。请关闭其他拍照/扫码应用后点「重试」。')
        } else {
          setFatal('摄像头打开失败：可能未授权、被占用，或设备没有摄像头。')
        }
        setLoading(false)
        return
      }

      if (cancelled) {
        stream.getTracks().forEach((t) => t.stop())
        return
      }

      const video = videoRef.current
      if (!video) return
      video.srcObject = stream
      try {
        await video.play()
      } catch (err) {
        // play() 失败必须让用户看见：静默吞掉的表现就是「纯黑屏 + 没报错」，
        // 根本无从排查。WebView 里常见原因是要求用户手势才能播放媒体。
        const name = err instanceof Error ? err.name : ''
        setFatal(
          `摄像头已授权但画面无法播放（${name || '未知错误'}）。\n` +
            '请点「重试」；若仍不行，请更新手机浏览器/WebView 内核后重试。',
        )
        setLoading(false)
        return
      }

      // 3) 动态加载解码库：只有真正开摄像头才付出这个体积
      try {
        const { BrowserMultiFormatReader } = await import('@zxing/browser')
        const { BarcodeFormat, DecodeHintType } = await import('@zxing/library')

        // 指定格式能提升识别速度与准确率；手机盒 IMEI 多为 Code128 / EAN
        const hints = new Map()
        hints.set(DecodeHintType.POSSIBLE_FORMATS, [
          BarcodeFormat.CODE_128,
          BarcodeFormat.CODE_39,
          BarcodeFormat.EAN_13,
          BarcodeFormat.EAN_8,
          BarcodeFormat.UPC_A,
          BarcodeFormat.UPC_E,
          BarcodeFormat.ITF,
          BarcodeFormat.CODABAR,
          BarcodeFormat.QR_CODE,
        ])
        // TRY_HARDER：条码倾斜、模糊时多试几种解码路径
        hints.set(DecodeHintType.TRY_HARDER, true)

        reader = new BrowserMultiFormatReader(hints)
      } catch {
        setFatal('扫码组件加载失败，请检查网络后点「重试」。也可以改用扫码枪或手动输入。')
        setLoading(false)
        return
      }

      if (cancelled) return

      setLoading(false)
      setMessage('请将条码对准画面，识别成功会自动填入。')

      // 4) 逐帧解码
      const tick = () => {
        if (cancelled || !reader) return
        try {
          // decode 直接接受 video 元素，内部自己取帧，不用手动画 canvas
          const result = reader.decode(video)
          const text = result?.getText()?.trim()
          if (text) handleCode(text)
        } catch {
          // 单帧识别失败不影响继续扫描：条码没入镜时必然抛错
        }
        timer = setTimeout(tick, DETECT_INTERVAL_MS)
      }

      timer = setTimeout(tick, DETECT_INTERVAL_MS)
    }

    void start()

    return () => {
      cancelled = true
      if (timer) clearTimeout(timer)
      // 逐帧解码走的是我们自己的 timer，没有用 reader.scan()，
      // 所以只需停掉摄像头轨道即可让解码循环自然停下。
      stream?.getTracks().forEach((t) => t.stop())
    }
  }, [facing, attempt, handleCode])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div className="w-full max-w-md space-y-3 rounded-lg bg-background p-4 shadow-lg">
        <div className="flex items-center justify-between">
          <p className="text-sm font-medium">摄像头扫码</p>
          <Button type="button" variant="ghost" size="sm" onClick={onClose}>
            <X className="h-4 w-4" />
            关闭
          </Button>
        </div>

        {fatal ? (
          <div className="space-y-3">
            <p className="text-sm leading-relaxed whitespace-pre-line text-destructive">{fatal}</p>
            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setAttempt((a) => a + 1)}
            >
              <RefreshCw className="h-4 w-4" />
              重试
            </Button>
          </div>
        ) : (
          <>
            <div className="relative">
              <video
                ref={videoRef}
                className="h-64 w-full rounded-md bg-black object-cover"
                playsInline
                muted
                autoPlay
              />
              {/* 取景框：告诉用户条码该放哪 */}
              <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                <div className="h-28 w-4/5 rounded-lg border-2 border-white/70 shadow-[0_0_0_9999px_rgba(0,0,0,0.35)]" />
              </div>
              {loading && (
                <div className="absolute inset-0 flex items-center justify-center rounded-md bg-black/40">
                  <Loader2 className="h-6 w-6 animate-spin text-white" />
                </div>
              )}
            </div>

            <p className="text-xs text-muted-foreground">{message}</p>

            {/* 识别反馈：扫对了 / 格式不对 / 重复扫，状态一眼可见 */}
            {state.kind === 'ok' && (
              <div className="flex items-start gap-2 rounded-lg bg-success-soft px-3 py-2 text-xs text-success">
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-all">
                  已识别 {state.imei}
                  {state.note ? ` · ${state.note}` : ''}
                </span>
              </div>
            )}
            {state.kind === 'invalid' && (
              <div className="flex items-start gap-2 rounded-lg bg-danger-soft px-3 py-2 text-xs text-danger">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-all">
                  扫到的不是有效 IMEI：{state.reason}
                </span>
              </div>
            )}
            {state.kind === 'duplicate' && (
              <div className="flex items-start gap-2 rounded-lg bg-warning-soft px-3 py-2 text-xs text-warning">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span className="min-w-0 break-all">
                  {state.imei} 已经扫过了，无需重复添加
                </span>
              </div>
            )}

            <Button
              type="button"
              variant="outline"
              className="w-full"
              onClick={() => setFacing((f) => (f === 'environment' ? 'user' : 'environment'))}
            >
              <RefreshCw className="h-4 w-4" />
              {facing === 'environment' ? '切换到前置摄像头' : '切换到后置摄像头'}
            </Button>
          </>
        )}
      </div>
    </div>
  )
}
