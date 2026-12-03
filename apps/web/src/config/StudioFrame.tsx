import { useEffect, useRef, type RefObject } from 'react'
import vue from 'vue/dist/vue.global.prod.js?url'
import day from 'dayjs/dayjs.min.js?url'
import antd from 'ant-design-vue/dist/antd.min.js?url'
import form from '@form-create/ant-design-vue/dist/form-create.min.js?url'
import studio from '@form-create/antd-designer/dist/index.umd.js?url'
import setup from './formStudio.js?raw'
import reset from 'ant-design-vue/dist/reset.css?raw'
import theme from './formStudio.css?raw'
import appearanceStyles from '../appearance.css?raw'
import { useAppearance } from '../Appearance'
import type { FormComponent } from './formCreateModel'
import type { NativeDesign, Answers } from '../domain/applicationForm'
import { downloadFile, uploadFile } from '../demo/live'

const plugins = import.meta.glob('/node_modules/dayjs/plugin/{advancedFormat,customParseFormat,localeData,quarterOfYear,weekOfYear,weekYear,weekday}.js',{eager:true,query:'?url',import:'default'})
const scripts = [vue,day,...Object.values(plugins),antd,form,studio].map(src => '<script src="'+new URL(String(src),document.baseURI).href+'"></script>').join('')
// FormCreate stores the AI panel's conversation in localStorage. Give each opaque frame its own memory store.
const storage = "const items=new Map();Object.defineProperty(window,'localStorage',{value:{getItem:k=>items.get(k)??null,setItem:(k,v)=>items.set(k,String(v)),removeItem:k=>items.delete(k),clear:()=>items.clear()}});"
const html = '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><style>'+reset+'</style><body><div id="studio"></div><script>'+storage+'</script>'+scripts+'<style>'+appearanceStyles+theme+'</style><script>'+setup+'</script></body></html>'

export interface StudioApi {
  read: () => Promise<NativeDesign>
  validate: () => Promise<Answers>
  set: (value:Answers) => void
  focusSection: (index:number) => void
}
export interface FormSection { title: string; top: number }
interface Props {
  api: RefObject<StudioApi | null>
  mode: 'editor' | 'form'
  design: NativeDesign
  components?: FormComponent[]
  value?: Answers
  readonly?: boolean
  onReady?: () => void
  onChanged?: () => void
  onValues?: (value:Answers) => void
  onSections?: (sections:FormSection[]) => void
  onError: (message:string) => void
}
export function StudioFrame(props:Props) {
  const { dark, material } = useAppearance()
  const themePort = useRef<MessagePort | null>(null)
  useEffect(() => { themePort.current?.postMessage({ type: 'theme', dark, material }) }, [dark, material])
  const frame = useRef<HTMLIFrameElement>(null)
  const latest = useRef(props)
  latest.current = props
  const dispose = useRef<() => void>(() => {})
  useEffect(() => () => dispose.current(), [])
  const connected = useRef(false)
  function connect() {
    if (connected.current) return
    connected.current = true
    const {port1,port2} = new MessageChannel()
    themePort.current = port1
    let seq = 0
    const pending = new Map<number,{resolve:(v:any)=>void;reject:(e:Error)=>void}>()
    const request = (type:string) => new Promise<any>((resolve,reject) => {
      const id = ++seq
      pending.set(id,{resolve,reject})
      port1.postMessage({type,id})
    })
    dispose.current = () => {
      themePort.current = null
      port1.close()
      for (const p of pending.values()) p.reject(Error('表单已关闭'))
      pending.clear()
      props.api.current = null
    }
    port1.onmessage = async ({data}) => {
      if (data.type === 'attachment' && props.mode === 'form') {
        try {
          let value: string | undefined
          if (data.operation === 'upload' && !latest.current.readonly && data.value instanceof File) {
            value = await uploadFile(data.value)
          } else if (data.operation === 'download' && typeof data.value === 'string' && /^.+~[\da-f-]{36}$/i.test(data.value)) {
            const url = URL.createObjectURL(await downloadFile(data.value))
            const link = document.createElement('a')
            link.href = url
            link.download = data.value.slice(0,data.value.lastIndexOf('~'))
            link.click()
            setTimeout(() => URL.revokeObjectURL(url), 30_000)
          } else throw Error('附件操作无效')
          port1.postMessage({type:'attachmentResult',fileId:data.fileId,value})
        } catch (error) {
          port1.postMessage({type:'attachmentResult',fileId:data.fileId,error:error instanceof Error ? error.message : '附件操作失败'})
        }
      } else if (data.id) {
        const p = pending.get(data.id)
        if (data.error) p?.reject(Error(data.error))
        else p?.resolve(data.value)
        pending.delete(data.id)
      } else if (data.type === 'ready') {
        props.api.current = {read:()=>request('read'),validate:()=>request('validate'),set:value=>port1.postMessage({type:'set',value}),
          focusSection:index=>port1.postMessage({type:'focusSection',index})}
        latest.current.onReady?.()
      } else if (data.type === 'changed') latest.current.onChanged?.()
      else if (data.type === 'values') latest.current.onValues?.(data.data)
      else if (data.type === 'layout' && props.mode === 'form' && frame.current) {
        frame.current.style.height = Math.max(100,Math.min(data.height,12000))+'px'
        if (data.sections) latest.current.onSections?.(data.sections)
      }
      else if (data.type === 'error') latest.current.onError(data.data)
    }
    const {mode,design,components,value,readonly} = latest.current
    frame.current!.contentWindow!.postMessage({mode,design,components,value,readonly,dark,material},'*',[port2])
  }
  return <iframe ref={frame} sandbox="allow-scripts allow-downloads allow-modals allow-forms" title={props.mode==='editor'?'表单设计画布':'申请表单内容'}
    className={props.mode==='editor'?'form-design-frame':'form-fill-frame'} srcDoc={html} onLoad={connect} />
}
