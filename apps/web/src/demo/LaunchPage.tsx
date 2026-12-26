import { useState } from 'react'
import {
  Button,
  Card,
  Col,
  Empty,
  Form,
  Input,
  List,
  Row,
  Select,
  Space,
  Tag,
  Typography,
} from 'antd'
import {
  AccountBookOutlined, CalendarOutlined, ContainerOutlined, FileAddOutlined, FileDoneOutlined,
  FileProtectOutlined, FileTextOutlined, FolderOpenOutlined, MailOutlined, ReadOutlined,
  RightOutlined, SearchOutlined,
} from '@ant-design/icons'
import { useAppearance } from '../Appearance'
import { FormFields } from '../config/FormFields'
import { DesignedFormDrawer } from '../config/DesignedFormDrawer'
import { list, processNames, type Data, type Row as BusinessRow } from '../domain/catalog'
import { access, allowed, get, label, mayRemove, resumableStatus, resumableTask } from '../domain/model'
import type { LaunchDefinition, Submission, Answers } from '../domain/applicationForm'
import { useDemo } from './context'

type Entry = { key: string; kind?: string; name: string; description: string; start: () => void }
const entryIcons: Record<string, typeof FileTextOutlined> = {
  intake: FileAddOutlined, letters: MailOutlined, seals: FileProtectOutlined, opinions: FileDoneOutlined,
  invoices: AccountBookOutlined, archives: FolderOpenOutlined, expenses: ContainerOutlined,
  loans: ReadOutlined, office: CalendarOutlined,
}
type Application = { definition: LaunchDefinition; prior?: BusinessRow; initial: Answers }

function ApplicationDrawer({ application, close }: { application: Application; close: () => void }) {
  const { p, s, commit, go } = useDemo()
  const { definition: d, prior, initial } = application
  const [form] = Form.useForm()
  const [busy, setBusy] = useState(false)
  const teams = list(p.data.teams).filter((t) => d.teams.includes('') || d.teams.includes(t))
  const submit = async (values: Record<string, unknown>) => {
    setBusy(true)
    try {
      const ok = await commit(() => {}, '申请已提交', {
        type: 'launch',
        kind: d.releaseId,
        id: prior?.id,
        values: d.designer ? { $title: String(values.$title ?? ''), $team: String(values.$team ?? '') } : values as Data,
        form: d.designer ? { releaseId: d.releaseId, answers: (values.$native ?? {}) as Answers } : undefined,
      })
      if (ok) {
        close()
        if (access(s, p).menus.has('initiated')) go('initiated')
      }
    } finally {
      setBusy(false)
    }
  }
  return (
    <DesignedFormDrawer
      name={d.formName}
      version={d.formVersion}
      onClose={close}
      footer={
        <>
          <Button disabled={busy} onClick={close}>
            取消
          </Button>
          <Button type="primary" loading={busy} onClick={() => form.submit()}>
            提交申请
          </Button>
        </>
      }
    >
      <Form
        form={form}
        layout="vertical"
        initialValues={{
          ...(d.designer ? { $native: initial } : initial),
          $title: prior?.title ?? d.name,
          $team: prior?.team ?? teams[0] ?? '',
        }}
        onFinish={submit}
      >
        <Card
          size="small"
          title={d.name}
          className="application-routing-info"
          extra={<Tag color="blue">流程 V{d.flowVersion}</Tag>}
        >
          <Form.Item name="$title" label="申请标题" rules={[{ required: true, whitespace: true }]}>
            <Input maxLength={160} />
          </Form.Item>
          {teams.length > 0 && (
            <Form.Item name="$team" label="申请团队" rules={[{ required: true }]}>
              <Select
                disabled={!!prior}
                options={teams.map((value) => ({ value, label: label(s, value) }))}
              />
            </Form.Item>
          )}
        </Card>
        <section className={d.designer ? 'designed-form-sheet' : 'editor-section'}>
          <FormFields designer={d.designer} fields={d.fields} layout={d.layout} />
        </section>
      </Form>
    </DesignedFormDrawer>
  )
}

export default function LaunchPage() {
  const { s, p, edit, query, live, act, open } = useDemo()
  const horizon = useAppearance().material === 'horizon'
  const pending = s.rows.filter(
    (r) =>
      r.kind === 'tasks' &&
      r.owner === p.id &&
      r.data.process === '自定义申请' &&
      resumableStatus(r.status) && resumableTask(s,get(s,r.data.source))?.id===r.id,
  )
  function resume(task: BusinessRow): Application {
    const { definition, answers } = JSON.parse(task.data.snapshot) as Submission
    return { definition, prior: task, initial: answers }
  }
  const [application, setApplication] = useState<Application | undefined>(() => {
    const task = pending.find((t) => t.id === query.get('task'))
    return task && resume(task)
  })
  const [search, setSearch] = useState('')
  const custom: Entry[] = (s.launches || [])
    .filter((d) => d.business === '自定义申请')
    .map((d) => ({
      key: d.flowId,
      name: d.name,
      description: d.formName + ' · 表单 V' + d.formVersion + ' · 流程 V' + d.flowVersion,
      start: () => setApplication({ definition: d, initial: {} }),
    }))
  const builtins: Entry[] = []
  for (const [kind, business] of Object.entries(processNames)) {
    if (kind==='deposits' || !allowed(s, p, kind, '编辑')) continue
    const memberTeams = kind === 'intake' ? [] : list(p.data.teams)
    for (const team of memberTeams.length ? memberTeams : ['']) {
      const routes = (s.flowRoutes || []).filter((r) => r.business === business)
      const templates = s.rows.filter(
        (r) => r.kind === 'flows' && r.status === '已发布' && r.data.process === business,
      )
      const scoped = templates.find((r) => list(r.data.teams).includes(team))
      const route =
        routes.find((r) => r.team && r.team === team) || (scoped ? undefined : routes.find((r) => !r.team))
      const template = scoped || templates.find((r) => !r.data.teams)
      if (live && !route && !template) continue
      const key = kind + '-' + (route?.releaseId || template?.id || '')
      if (builtins.some((e) => e.key === key)) continue
      const binding = kind !== 'intake' && route && s.launches?.find((d) => d.releaseId === route.releaseId)
      const name = route?.name || template?.title || business + '申请'
      builtins.push({
        key,
        kind,
        name,
        description: [business, binding && binding.formName + ' V' + binding.formVersion, route && '流程 V' + route.version]
          .filter(Boolean)
          .join(' · '),
        start: () => edit(kind, undefined, kind==='closing'?{type:'解除委托'}:team ? { team } : {}),
      })
    }
  }
  const entries = [...custom, ...builtins].filter((e) => (e.name + e.description).includes(search.trim()))
  return (
    <Space orientation="vertical" size="middle" style={{ width: '100%' }}>
      {pending.length > 0 && (
        <Card title="可继续填写的申请" size="small">
          <List
            dataSource={pending}
            renderItem={(r) => (
              <List.Item
                actions={[
                  <Button key="resume" type="link" onClick={() => setApplication(resume(r))}>
                    继续填写
                  </Button>,
                  get(s,r.data.source) && mayRemove(s,p,get(s,r.data.source)!) &&
                    <Button key="delete" type="link" danger onClick={()=>act(r,'删除')}>删除</Button>,
                ]}
              >
                <button className="record-link" onClick={()=>open(r)}>{r.title}</button>
                <Tag>{r.status}</Tag>
              </List.Item>
            )}
          />
        </Card>
      )}
      <Card
        title="可发起的申请"
        extra={
          <Input
            aria-label="搜索申请"
            placeholder="搜索流程或表单"
            prefix={<SearchOutlined />}
            allowClear
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{ maxWidth: '38vw' }}
          />
        }
      >
        {entries.length && horizon ? (
          <div className="hz-application-list">
            {entries.map(entry => {
              const Icon = entryIcons[entry.kind || ''] || FileTextOutlined
              return <button type="button" key={entry.key} aria-label={'发起' + entry.name}
                onClick={entry.start} data-kind={entry.kind}>
                <Icon />
                <span><strong>{entry.name}</strong><small>{entry.description}</small></span>
                <RightOutlined />
              </button>
            })}
          </div>
        ) : entries.length ? (
          <Row gutter={[16, 16]}>
            {entries.map((e) => (
              <Col xs={24} md={12} xl={8} key={e.key}>
                <Card
                  size="small"
                  title={
                    <Space>
                      <FileTextOutlined style={{ color: '#1677ff' }} />
                      {e.name}
                    </Space>
                  }
                  actions={[
                    <Button key="start" type="link" aria-label={'发起' + e.name} onClick={e.start}>
                      发起申请
                    </Button>,
                  ]}
                >
                  <Typography.Text type="secondary">{e.description}</Typography.Text>
                </Card>
              </Col>
            ))}
          </Row>
        ) : (
          <Empty description="没有符合条件的申请" />
        )}
      </Card>
      {application && (
        <ApplicationDrawer
          key={application.prior?.id || application.definition.releaseId}
          application={application}
          close={() => setApplication(undefined)}
        />
      )}
    </Space>
  )
}
