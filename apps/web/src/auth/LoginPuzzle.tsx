import { useEffect, useRef, useState } from 'react'
import { CheckCircleFilled, CloseCircleFilled, ReloadOutlined } from '@ant-design/icons'
import { Button, Modal, Spin } from 'antd'
import { postAuth } from './postAuth'

type Challenge = {
  challengeId: string; width: number; height: number; pieceSize: number; y: number
  background: string; piece: string
}
type Phase = 'loading' | 'ready' | 'checking' | 'success' | 'unavailable'

export function LoginPuzzle({ username, onVerified, onCancel }: {
  username: string; onVerified: (ticket: string) => void; onCancel: () => void
}) {
  const [challenge, setChallenge] = useState<Challenge | null>(null)
  const [version, setVersion] = useState(0)
  const [phase, setPhase] = useState<Phase>('loading')
  const [x, setX] = useState(0)
  const [feedback, setFeedback] = useState('')
  const request = useRef<AbortController | null>(null)
  const submitted = useRef(false)
  const slider = useRef<HTMLInputElement>(null)
  const continueTimer = useRef<number | undefined>(undefined)

  useEffect(() => {
    const controller = new AbortController()
    request.current = controller
    async function load() {
      try {
        const response = await postAuth('puzzle', { username }, controller.signal)
        if (!response.ok) throw new Error(response.status === 429 ? '换图次数过多，请稍后重试。' : '拼图加载失败，请换一张重试。')
        const data: Challenge = await response.json()
        if (controller.signal.aborted) return
        setChallenge(data)
        setPhase('ready')
        submitted.current = false
      } catch (err) {
        if (controller.signal.aborted) return
        setPhase('unavailable')
        setFeedback(err instanceof Error && !(err instanceof TypeError) ? err.message : '无法加载拼图，请检查网络后换一张。')
      }
    }
    void load()
    return () => { controller.abort(); window.clearTimeout(continueTimer.current) }
  }, [username, version])

  useEffect(() => { if (phase === 'ready') slider.current?.focus() }, [phase])

  function refresh(message = '') {
    setX(0)
    setFeedback(message)
    setPhase('loading')
    setVersion(v => v + 1)
  }

  async function verify(position: number) {
    const signal = request.current?.signal
    if (!challenge || phase !== 'ready' || submitted.current || !signal || signal.aborted) return
    submitted.current = true
    setFeedback('')
    setPhase('checking')
    try {
      const response = await postAuth('puzzle/verify', { username, challengeId: challenge.challengeId, x: position }, signal)
      if (signal.aborted) return
      if (response.status === 403) {
        refresh('验证失败，拼图未对准或已过期。请重新拖动。')
        return
      }
      if (!response.ok) throw new Error(response.status === 429 ? '验证次数过多，请稍后换一张重试。' : '暂时无法验证，请换一张重试。')
      const { puzzleTicket } = await response.json()
      if (signal.aborted) return
      if (!puzzleTicket) throw new Error('暂时无法验证，请换一张重试。')
      setPhase('success')
      continueTimer.current = window.setTimeout(() => onVerified(puzzleTicket), 900)
    } catch (err) {
      if (signal.aborted) return
      setPhase('unavailable')
      setFeedback(err instanceof Error && !(err instanceof TypeError) ? err.message : '验证未完成，请检查网络后换一张。')
    }
  }

  return <Modal open centered title="拼图验证" width={400} footer={null} onCancel={onCancel}
    className="lex-login-puzzle" afterOpenChange={open => { if (open) slider.current?.focus() }}>
    <div className="lex-puzzle-heading">
      <label htmlFor="lex-puzzle-position">拖动滑块，将拼图对准缺口</label>
      <Button type="link" htmlType="button" icon={<ReloadOutlined />} onClick={() => refresh()}
        disabled={phase !== 'ready' && phase !== 'unavailable'}>换一张</Button>
    </div>
    <div className="lex-puzzle-picture" style={{ aspectRatio: challenge ? challenge.width + ' / ' + challenge.height : '320 / 136' }}>
      {challenge && <>
        <img src={challenge.background} alt="带缺口的拼图背景" draggable={false} />
        <img src={challenge.piece} alt="" draggable={false} style={{
          width: (challenge.pieceSize / challenge.width * 100) + '%',
          left: (x / challenge.width * 100) + '%', top: (challenge.y / challenge.height * 100) + '%',
        }} />
      </>}
      {phase === 'loading' && <div className="lex-puzzle-loading"><Spin /></div>}
    </div>
    <input id="lex-puzzle-position" ref={slider} type="range" min={0}
      max={challenge ? challenge.width - challenge.pieceSize : 1} value={x} disabled={phase !== 'ready'}
      aria-describedby="lex-puzzle-status" onChange={event => { setX(event.currentTarget.valueAsNumber); setFeedback('') }}
      onPointerDown={event => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerUp={event => { if (event.isPrimary && event.button === 0) void verify(event.currentTarget.valueAsNumber) }}
      onKeyDown={event => {
        if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); void verify(event.currentTarget.valueAsNumber) }
      }} />
    <div id="lex-puzzle-status" role="status" aria-live="polite" aria-atomic="true"
      className="lex-puzzle-status" data-tone={feedback ? 'error' : phase}>
      {feedback ? <><CloseCircleFilled />{feedback}</> :
        phase === 'success' ? <><CheckCircleFilled />验证成功，正在登录…</> :
        phase === 'checking' ? '正在验证…' : phase === 'loading' ? '正在加载拼图…' :
        '松开滑块即可验证。键盘可用方向键微调，回车验证。'}
    </div>
  </Modal>
}
