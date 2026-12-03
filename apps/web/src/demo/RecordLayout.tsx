import { Anchor, Drawer, type DrawerProps } from 'antd'
import { useId, useRef, type ReactNode } from 'react'

export function RecordDrawer(props: Omit<DrawerProps, 'size' | 'className'>) {
  return <Drawer {...props} size="min(872px, 100vw)" className="record-drawer" />
}

export const recordTabClassNames = { header: 'record-tab-header', content: 'record-tab-content' }

export type RecordSection = { title: string; content: ReactNode }

/** Section links scroll the drawer body while every form control stays mounted. */
export function RecordSections({ sections, label = '分区导航' }: { sections: RecordSection[]; label?: string }) {
  const prefix = 'record-' + useId().replace(/[^a-zA-Z0-9_-]/g, '')
  const nav = useRef<HTMLElement>(null)
  const links = sections.map(({title}, i) => {
    const key = prefix + '-' + i
    return { key, href: '#' + key, title }
  })
  return <>
    {links.length > 1 && <nav ref={nav} className="record-section-nav" aria-label={label}>
      <Anchor direction="horizontal" affix={false} items={links} targetOffset={56}
        getContainer={() => nav.current?.closest<HTMLElement>('.lex-drawer-body') ?? window}
        onClick={event => event.preventDefault()} getCurrentAnchor={href => href || links[0].href} />
    </nav>}
    <div className="record-cards">{sections.map(({title,content}, i) =>
      <section className="drawer-section" key={title} id={links[i].key}>
        <h3>{title}</h3>{content}
      </section>)}</div>
  </>
}
