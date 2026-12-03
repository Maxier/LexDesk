import { useEffect } from 'react'

const reflectiveControls = '.metric, .tool-tile, .studio-toolbar, .flow-heading, .lex-login-content, .workspace-account'

export function GlassOptics() {
  useEffect(() => {
    const interactive = matchMedia('(hover: hover) and (pointer: fine) and (prefers-reduced-motion: no-preference) and (prefers-reduced-transparency: no-preference) and (prefers-contrast: no-preference) and (forced-colors: none)')
    let target: HTMLElement | null = null
    let frame = 0
    let x = 0
    let y = 0

    function clear() {
      cancelAnimationFrame(frame)
      frame = 0
      target?.style.removeProperty('--shine-x')
      target?.style.removeProperty('--shine-y')
      target = null
    }
    function reflect(event: PointerEvent) {
      const next = event.target instanceof Element ? event.target.closest<HTMLElement>(reflectiveControls) : null
      if (next !== target) clear()
      if (!next || event.pointerType === 'touch') return
      target = next
      x = event.clientX
      y = event.clientY
      if (!frame) frame = requestAnimationFrame(() => {
        frame = 0
        const bounds = next.getBoundingClientRect()
        next.style.setProperty('--shine-x', `${x - bounds.left}px`)
        next.style.setProperty('--shine-y', `${y - bounds.top}px`)
      })
    }
    function sync() {
      clear()
      document.removeEventListener('pointermove', reflect)
      if (interactive.matches) document.addEventListener('pointermove', reflect, { passive: true })
    }
    sync()
    interactive.addEventListener('change', sync)
    document.documentElement.addEventListener('pointerleave', clear)
    return () => {
      clear()
      interactive.removeEventListener('change', sync)
      document.removeEventListener('pointermove', reflect)
      document.documentElement.removeEventListener('pointerleave', clear)
    }
  }, [])

  return <svg className="glass-optics" width="0" height="0" aria-hidden="true" focusable="false">
    <defs>
      {/* Neutral RG leaves the middle untouched. Opposed rim colours pull the backdrop inward. */}
      <filter id="lex-glass-lens" primitiveUnits="objectBoundingBox" x="0%" y="0%" width="100%" height="100%" colorInterpolationFilters="sRGB">
        <feFlood floodColor="#808000" result="flat" />
        <feFlood x="0%" width="3%" floodColor="#ef8000" result="left" />
        <feFlood x="97%" width="3%" floodColor="#108000" result="right" />
        <feFlood y="0%" height="6%" floodColor="#80ef00" result="top" />
        <feFlood y="94%" height="6%" floodColor="#801000" result="bottom" />
        <feMerge>
          <feMergeNode in="flat" /><feMergeNode in="left" /><feMergeNode in="right" />
          <feMergeNode in="top" /><feMergeNode in="bottom" />
        </feMerge>
        <feGaussianBlur stdDeviation=".006 .015" edgeMode="duplicate" result="rim" />
        <feDisplacementMap in="SourceGraphic" in2="rim" scale=".032" xChannelSelector="R" yChannelSelector="G" />
      </filter>
    </defs>
  </svg>
}
