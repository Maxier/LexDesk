import { useEffect, useState } from 'react'
import { day } from '../domain/format'

function currentMinute() {
  const date = new Date()
  return { today: day(), hour: date.getHours(), now: date.toTimeString().slice(0, 5) }
}

export function useMinute(active = true) {
  const [clock, setClock] = useState(currentMinute)
  useEffect(() => {
    if (!active) return
    let timer: number
    const tick = () => {
      window.clearTimeout(timer)
      setClock(currentMinute())
      timer = window.setTimeout(tick, 60050 - Date.now() % 60000)
    }
    tick()
    window.addEventListener('focus', tick)
    document.addEventListener('visibilitychange', tick)
    return () => {
      window.clearTimeout(timer)
      window.removeEventListener('focus', tick)
      document.removeEventListener('visibilitychange', tick)
    }
  }, [active])
  return clock
}
