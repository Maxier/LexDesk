/// <reference types="vite/client" />
/// <reference types="@dcloudio/types" />

declare module '*.uvue' {
  import type { DefineComponent } from 'vue'
  const component: DefineComponent
  export default component
}
