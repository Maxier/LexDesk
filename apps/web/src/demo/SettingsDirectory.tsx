import { SearchOutlined } from '@ant-design/icons'
import { Card, Empty, Grid, Input, Tree, TreeSelect } from 'antd'
import { useState, type Key, type ReactNode } from 'react'

export interface DirectoryNode {
  key: string
  title: string
  icon?: ReactNode
  selectable?: boolean
  children?: DirectoryNode[]
}

function matchingNodes(nodes: DirectoryNode[], term: string): DirectoryNode[] {
  return nodes.flatMap((node) => {
    if (node.title.toLowerCase().includes(term)) return [node]
    const children = matchingNodes(node.children || [], term)
    return children.length ? [{ ...node, children }] : []
  })
}

function branches(nodes: DirectoryNode[]): string[] {
  return nodes.flatMap((node) => (node.children?.length ? [node.key, ...branches(node.children)] : []))
}

interface DirectoryProps {
  title: string
  placeholder: string
  nodes: DirectoryNode[]
  value: string
  onChange: (key: string) => void
  initialExpanded: string[]
}

export function SettingsDirectory({
  title,
  placeholder,
  nodes,
  value,
  onChange,
  initialExpanded,
}: DirectoryProps) {
  const screens = Grid.useBreakpoint()
  const [word, setWord] = useState('')
  const [expanded, setExpanded] = useState<Key[]>(initialExpanded)
  const term = word.trim().toLowerCase()
  const hits = term ? matchingNodes(nodes, term) : nodes

  if (screens.lg === false)
    return (
      <div className="settings-directory-select">
        <label htmlFor="settings-directory-picker">{title}</label>
        <TreeSelect
          id="settings-directory-picker"
          value={value}
          onChange={onChange}
          treeData={nodes}
          fieldNames={{ value: 'key', label: 'title', children: 'children' }}
          showSearch={{ treeNodeFilterProp: 'title' }}
          treeDefaultExpandedKeys={initialExpanded}
        />
      </div>
    )

  return (
    <Card title={title} className="settings-directory">
      <Input
        aria-label={placeholder}
        placeholder={placeholder}
        allowClear
        prefix={<SearchOutlined />}
        value={word}
        onChange={(e) => setWord(e.target.value)}
      />
      {hits.length ? (
        <Tree
          blockNode
          showIcon
          className="settings-tree"
          treeData={hits}
          titleRender={(node) =>
            node.selectable === false ? (
              <span className="settings-tree-group">{node.title}</span>
            ) : (
              node.title
            )
          }
          expandAction={nodes.some((node) => node.selectable === false) ? 'click' : false}
          expandedKeys={term ? branches(hits) : expanded}
          onExpand={(keys) => setExpanded(keys)}
          selectedKeys={[value]}
          onSelect={(_, info) => {
            if (info.node.selectable === false) return
            if (term) setExpanded((keys) => [...new Set([...keys, ...branches(hits)])])
            onChange(String(info.node.key))
          }}
        />
      ) : (
        <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description="没有匹配项" />
      )}
    </Card>
  )
}
