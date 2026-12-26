import { computed, onMounted, onUnmounted, ref } from 'vue'

function measureWindow() {
  // #ifdef MP-WEIXIN
  const info = uni.getWindowInfo()
  const menu = uni.getMenuButtonBoundingClientRect()
  const appInfo = uni.getAppBaseInfo() as ReturnType<typeof uni.getAppBaseInfo> & { fontSizeSetting?:number }
  return {
    width: info.windowWidth, top: info.statusBarHeight || 0,
    right: info.windowWidth - menu.left + 8,
    size: appInfo.fontSizeSetting || appInfo.hostFontSizeSetting || 16,
  }
  // #endif
  // #ifdef H5
  // The framework scales the root rem with viewport width. Measure the system body font separately.
  const sample = document.createElement('span')
  sample.style.fontSize = 'medium'
  sample.style.setProperty('font', '-apple-system-body')
  document.body.appendChild(sample)
  const size = parseFloat(getComputedStyle(sample).fontSize) || 16
  sample.remove()
  return { width: window.innerWidth, top: 0, right: 16, size }
  // #endif
  // #ifndef H5 || MP-WEIXIN
  const system = uni.getSystemInfoSync()
  return { width:system.windowWidth, top:system.statusBarHeight || 0, right:16, size:system.fontSizeSetting || 16 }
  // #endif
}

export function useDisplay() {
  const insets = ref(measureWindow())
  const actualSize = ref(0)
  const largeText = computed(() => {
    const { size, width } = insets.value
    return Math.max(size, actualSize.value) >= (width < 360 ? 19 : 21)
  })
  function refreshDisplay() { insets.value = measureWindow() }

  // #ifdef H5
  // WebView can zoom text independently of the viewport. Observe a single rendered line.
  let observer: ResizeObserver | undefined
  onMounted(() => {
    const probe = document.querySelector('.reader-probe')
    if (!probe || typeof ResizeObserver === 'undefined') return
    observer = new ResizeObserver(([entry]) => { actualSize.value = entry.contentRect.height })
    observer.observe(probe)
  })
  onUnmounted(() => observer?.disconnect())
  // #endif
  onMounted(() => uni.onWindowResize(refreshDisplay))
  onUnmounted(() => uni.offWindowResize(refreshDisplay))
  return { systemInsets:insets, largeText, refreshDisplay }
}
