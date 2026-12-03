import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { Alert, Button, Form, Input, Spin } from 'antd'
import { ThemeMenu } from '../Appearance'
import './login.css'

export type Profile = { id: string; displayName: string; firmId: string; teams: string[]; permissions: string[] }
type Credentials = { username: string; password: string }

async function currentUser(): Promise<Profile | null> {
  const response = await fetch('/api/auth/me', { cache: 'no-store' })
  if (response.status === 401) return null
  if (!response.ok) throw new Error('暂时无法读取当前账号，请重试。')
  return response.json()
}

async function submit(path: 'login' | 'logout', credentials?: Credentials) {
  const csrf = await fetch('/api/auth/csrf', { cache: 'no-store' })
  if (!csrf.ok) throw new Error('获取登录凭据失败，请重试。')
  const { token } = await csrf.json()
  return fetch('/api/auth/' + path, {
    method: 'POST',
    headers: { 'X-CSRF-TOKEN': token, 'Content-Type': 'application/json' },
    body: credentials && JSON.stringify(credentials),
  })
}

export function Session({ children }: { children: (profile: Profile, logout: () => Promise<void>, busy: boolean) => ReactNode }) {
  const [user, setUser] = useState<Profile | null>(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  useEffect(() => {
    currentUser().then(setUser).catch(() => setError('应用服务暂时不可用。')).finally(() => setLoading(false))
  }, [])

  async function login(values: Credentials) {
    setBusy(true)
    setError('')
    try {
      const response = await submit('login', values)
      if (response.status === 401) throw new Error('账号或密码不正确，或账号已停用。')
      if (response.status === 429) throw new Error('尝试次数过多，请稍后再试。')
      if (!response.ok) throw new Error('登录失败，请重试。')
      const profile = await currentUser()
      if (!profile) throw new Error('会话未建立，请重试。')
      setUser(profile)
    } catch (err) { setError(err instanceof Error ? err.message : '登录失败，请重试。') }
    finally { setBusy(false) }
  }

  async function logout() {
    setBusy(true)
    setError('')
    try {
      const response = await submit('logout')
      if (response.ok || response.status === 401) setUser(null)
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
      <div className="lex-login-content">
        <header className="lex-login-title">
          <h1 id="lex-login-heading">欢迎使用 <strong lang="en">LexDesk</strong></h1>
        </header>
        {alert}
        <Form name="workspace-login" aria-label="账号登录" layout="vertical" onFinish={login} requiredMark={false} scrollToFirstError={{ focus: true }}>
          <Form.Item label="账号" name="username" rules={[{ required: true, message: '请输入账号' }]}>
            <Input autoComplete="username" autoCapitalize="none" spellCheck={false} maxLength={128} />
          </Form.Item>
          <Form.Item label="密码" name="password" rules={[{ required: true, message: '请输入密码' }]}>
            <Input.Password autoComplete="current-password" maxLength={1024} />
          </Form.Item>
          <Button className="lex-login-submit" type="primary" htmlType="submit" block loading={busy} autoInsertSpace={false}>登录</Button>
        </Form>
        <p className="lex-login-help">开通账号或重置密码，请联系律所管理员。</p>
      </div>
    </main>
  )
}
