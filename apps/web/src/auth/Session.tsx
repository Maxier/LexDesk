import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Alert, Button, Checkbox, Form, Input, Spin } from 'antd'
import { BankOutlined } from '@ant-design/icons'
import { ThemeMenu, useAppearance } from '../Appearance'
import { LoginPuzzle } from './LoginPuzzle'
import { postAuth } from './postAuth'
import './login.css'

export type Profile = { id: string; displayName: string; firmId: string; teams: string[]; permissions: string[]; appearance?: string | null }
type LoginFields = { username: string; password?: string }
type Credentials = LoginFields & { rememberPassword: boolean; useRememberedPassword: boolean }

async function currentUser(): Promise<Profile | null> {
  const response = await fetch('/api/auth/me', { cache: 'no-store' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('暂时无法读取当前账号，请重试。')
  return response.json()
}

async function rememberedUsername(): Promise<string> {
  const response = await fetch('/api/auth/login/remembered', { cache: 'no-store' })
  return response.ok ? (await response.json()).username ?? '' : ''
}

export function Session({ children }: { children: (profile: Profile, logout: (allDevices?:boolean) => Promise<void>, busy: boolean) => ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [needsPuzzle, setNeedsPuzzle] = useState(false)
  const [pendingLogin, setPendingLogin] = useState<Credentials | null>(null)
  const [savedUsername, setSavedUsername] = useState('')
  const [passwordMode, setPasswordMode] = useState<'manual' | 'save' | 'saved'>('manual')
  const usingSaved = passwordMode === 'saved'
  const submitButton = useRef<HTMLButtonElement>(null)
  const { bindAccount, material } = useAppearance()
  useEffect(() => {
    bindAccount(user?.id || null, user?.appearance)
    if (!user) return
    let active = true
    const sync = () => { void currentUser().then(profile => {
      if (active && profile?.id === user.id) bindAccount(user.id, profile.appearance)
    }).catch(() => {}) }
    window.addEventListener('focus', sync)
    return () => { active = false; window.removeEventListener('focus', sync); bindAccount(null) }
  }, [user, bindAccount])
  async function showLogin() {
    const username = await rememberedUsername().catch(() => '')
    setSavedUsername(username)
    setPasswordMode(username ? 'saved' : 'manual')
    setUser(null)
  }

  useEffect(() => {
    currentUser().then(profile => profile ? setUser(profile) : showLogin())
      .catch(() => setError('应用服务暂时不可用。')).finally(() => setLoading(false))
  }, [])

  async function changeRemember(checked: boolean) {
    setError('')
    setPasswordMode(checked ? 'save' : 'manual')
    if (checked || !savedUsername) return
    setBusy(true)
    try {
      const response = await postAuth('login/forget')
      if (!response.ok) throw new Error()
      setSavedUsername('')
    } catch {
      setPasswordMode(passwordMode)
      setError('清除已记住的密码失败，请重试。')
    }
    finally { setBusy(false) }
  }

  async function login(values: Credentials, puzzleTicket?: string) {
    setBusy(true)
    setError('')
    try {
      const response = await postAuth('login', { ...values, puzzleTicket })
      if (response.status === 401 || response.status === 403) {
        const result = await response.json().catch(() => ({}))
        if (result.code === 'puzzle_required' || result.code === 'puzzle_invalid') {
          setNeedsPuzzle(true)
          setPendingLogin(values)
          return
        }
        setNeedsPuzzle(!!result.puzzleRequired)
        if (result.code === 'remembered_expired') {
          setSavedUsername('')
          setPasswordMode('manual')
          throw new Error('登录凭据已失效，请重新输入密码。')
        }
        if (result.puzzleRequired) throw new Error('账号或密码不正确，或账号已停用。核对后再登录时需完成拼图验证。')
        throw new Error('账号或密码不正确，或账号已停用。')
      }
      if (response.status === 429) throw new Error('尝试次数过多，请稍后再试。')
      if (!response.ok) throw new Error('登录失败，请重试。')
      const profile = await currentUser()
      if (!profile) throw new Error('会话未建立，请重试。')
      setNeedsPuzzle(false)
      setUser(profile)
    } catch (err) { setError(err instanceof Error ? err.message : '登录失败，请重试。') }
    finally { setBusy(false) }
  }

  async function logout(allDevices=false) {
    setBusy(true)
    setError('')
    try {
      const response = await postAuth(allDevices?'logout?allDevices=true':'logout')
      if (response.ok || response.status === 401) await showLogin()
      else throw new Error()
    } catch { setError('退出未完成，请重试。') }
    finally { setBusy(false) }
  }

  if (loading) return <div className="login-loading"><Spin aria-label="正在读取账号" /></div>
  const alert = error && <Alert type="error" showIcon title={error} />
  if (user) return <>{alert}{children(user, logout, busy)}</>
  return (
    <main className="lex-login" aria-labelledby="lex-login-heading">
      <a className="lex-login-skip" href="#workspace-login_username" onClick={event => {
        event.preventDefault()
        document.getElementById('workspace-login_username')?.focus()
      }}>跳到账号输入框</a>
      <div className="lex-login-appearance"><ThemeMenu /></div>
      {material === 'horizon' && <div className="hz-login-art">
        <div><span className="hz-mark" aria-hidden="true" />LesDesk</div>
        <strong>律所工作台</strong>
      </div>}
      <div className="lex-login-content">
        <header className="lex-login-title">
          {material === 'horizon' ? <h1 id="lex-login-heading">账号登录</h1> : <>
            <span className="lex-login-mark" aria-hidden="true"><BankOutlined /></span>
            <h1 id="lex-login-heading">欢迎使用 <strong lang="en">LesDesk</strong></h1>
          </>}
        </header>
        {alert}
        <Form name="workspace-login" aria-label="账号登录" layout="vertical" disabled={busy}
          initialValues={{ username: savedUsername }}
          onFinish={(fields: LoginFields) => {
            const values = {
              ...fields,
              rememberPassword: passwordMode !== 'manual',
              useRememberedPassword: usingSaved && !fields.password && fields.username === savedUsername,
            }
            if (needsPuzzle) { setError(''); setPendingLogin(values) }
            else void login(values)
          }}
          onValuesChange={changed => {
            if ('username' in changed) {
              setNeedsPuzzle(false)
              if (usingSaved) setPasswordMode('manual')
            } else if ('password' in changed && usingSaved) setPasswordMode('save')
            setError('')
          }} requiredMark={false} scrollToFirstError={{ focus: true }}>
          <Form.Item label="账号" name="username" rules={[{ required: true, message: '请输入账号' }]}>
            <Input autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} />
          </Form.Item>
          <Form.Item label="密码" name="password" rules={[{ required: !usingSaved, message: '请输入密码' }]}>
            <Input.Password autoComplete="current-password" maxLength={1024}
              placeholder={usingSaved ? '••••••••' : undefined} visibilityToggle={!usingSaved} />
          </Form.Item>
          <div className="lex-login-remember">
            <Checkbox checked={passwordMode !== 'manual'} onChange={event => void changeRemember(event.target.checked)}>
              记住密码
            </Checkbox>
            <span>仅限个人设备，保留 30 天</span>
          </div>
          <Button ref={submitButton} className="lex-login-submit" type="primary" htmlType="submit" block
            loading={busy} autoInsertSpace={false}>登录</Button>
        </Form>
        <p className="lex-login-help">开通账号或重置密码，请联系律所管理员。</p>
      </div>
      {pendingLogin && <LoginPuzzle username={pendingLogin.username} onCancel={() => {
        setPendingLogin(null)
        requestAnimationFrame(() => submitButton.current?.focus())
      }} onVerified={ticket => {
        setPendingLogin(null)
        void login(pendingLogin, ticket)
      }} />}
    </main>
  )
}
