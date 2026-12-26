// #ifdef MP-WEIXIN
import { wechatApiBase } from './wechat/config'
// #endif

let apiBase = ''
// #ifdef MP-WEIXIN
apiBase = wechatApiBase
// #endif
// #ifdef APP
apiBase = (import.meta.env.VITE_LEXDESK_API || '').replace(/\/+$/, '')
// #endif
export { apiBase }
