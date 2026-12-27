// Sortable wraps each field in a full-width hit target. Give that target the same
// Ant grid span as its field, using the width of the selected canvas device.
function installCanvasColumns() {
  const breakpoints = [['', 0], ['xs-', 0], ['sm-', 576], ['md-', 768], ['lg-', 992], ['xl-', 1200], ['xxl-', 1600]]
  const sheet = document.createElement('style')
  const rules = breakpoints.map(([prefix, min]) => {
    const spans = Array.from({length: 25}, (_, span) =>
      `&:has(> ._fd-drag-tool > .fc-form-col.ant-col-${prefix}${span}) {
        --studio-column: ${span / 24 * 100}%; --studio-display: ${span ? 'block' : 'none'};
      }`
    ).join('\n')
    return min ? `@container studio-canvas (min-width: ${min}px) { ${spans} }` : spans
  })
  sheet.textContent = `._fc-m-drag > form > .fc-form-row > ._fd-draggable-drag > ._fc-draggable-item { ${rules.join('\n')} }`
  document.head.append(sheet)
}

// Runs in a sandboxed document. Only the opening frame receives the dedicated channel.
window.addEventListener('message', async function connect(event) {
  if (event.source !== parent || !event.ports[0]) return
  window.removeEventListener('message', connect)
  const port = event.ports[0]
  const emit = (type, data) => port.postMessage({type, data})
  try {
    if (!window.Vue || !window.antd || !window.formCreate || (document.body.hasAttribute('data-designer') && !window.FcDesigner))
      throw Error('表单组件加载失败，请检查网络后重试')
    const { createApp, ref, shallowRef, h, watch, nextTick } = Vue
    const Designer = window.FcDesigner?.default || window.FcDesigner
    const fc = Designer?.formCreate || window.formCreate?.default || window.formCreate
    const input = event.data
    const dark = ref(input.dark === true)
    const themeTokens = shallowRef({})
    function applyTheme({dark: isDark, material}) {
      const root = document.documentElement
      dark.value = isDark === true
      root.dataset.theme = dark.value ? 'dark' : 'light'
      root.dataset.material = material || 'default'
      const styles = getComputedStyle(root)
      const color = name => styles.getPropertyValue('--lex-' + name).trim()
      themeTokens.value = {
        fontFamily: 'var(--lex-font)',
        colorPrimary: color('accent'), colorText: color('text'), colorTextSecondary: color('secondary'),
        colorTextPlaceholder: color('secondary'),
        colorBgContainer: color('surface'), colorBgElevated: color('surface'), colorBorderSecondary: color('line'),
        borderRadius: 10, borderRadiusSM: 7, borderRadiusLG: 16, controlHeight: 34,
      }
    }
    applyTheme(input)
    function themedApp(render) {
      return createApp({setup: () => () => h(antd.ConfigProvider, {
        theme: {
          algorithm: dark.value ? antd.theme.darkAlgorithm : antd.theme.defaultAlgorithm,
          token: themeTokens.value,
          components: {
            Input: {colorBgContainer:'var(--glass-sheet)'}, Select: {colorBgContainer:'var(--glass-sheet)'},
            InputNumber: {colorBgContainer:'var(--glass-sheet)'}, DatePicker: {colorBgContainer:'var(--glass-sheet)'},
            Button: {fontWeight:500, defaultShadow:'none', primaryShadow:'none', dangerShadow:'none'},
          },
        },
      }, {default:render})})
    }
    const editor = ref()
    const api = shallowRef()
    const native = input.design
    let pendingUploads = 0
    const failedUploads = new Set()
    let fileSequence = 0
    const fileRequests = new Map()
    function requestFile(operation, value) {
      const fileId = ++fileSequence
      return new Promise((resolve,reject) => {
        fileRequests.set(fileId,{resolve,reject})
        port.postMessage({type:'attachment',fileId,operation,value})
      })
    }
    let read, validate, focusSection
    if (input.mode === 'editor') {
      const baseLocale = Designer.useLocale().locale.value
      const uploadLabel = input.components.find(c => c.code === 'fc:upload').label
      Designer.useLocale({...baseLocale,
        menu:{...baseLocale.menu, component:'组件库', tree:'表单大纲'},
        designer:{...baseLocale.designer, form:'表单设置', component:'字段属性'},
        com:{...baseLocale.com,upload:{...baseLocale.com.upload,name:uploadLabel}},
      })
      installCanvasColumns()
      let creditObserver
      function revealSelectedField() {
        requestAnimationFrame(() => {
          const canvas = document.querySelector('._fc-m-drag')
          const field = canvas?.querySelector('._fd-drag-tool.active')
          if (!field) return
          const bounds = canvas.getBoundingClientRect(), rect = field.getBoundingClientRect()
          if (rect.top >= bounds.top && rect.bottom <= bounds.bottom) return
          if (rect.top <= bounds.top && rect.bottom >= bounds.bottom) return
          const smooth = Math.abs(rect.top - bounds.top) < canvas.clientHeight && !matchMedia('(prefers-reduced-motion: reduce)').matches
          field.scrollIntoView({block:'nearest', inline:'nearest', behavior:smooth ? 'smooth' : 'instant'})
        })
      }
      const configureCanvasFooter = ({el}) => {
        const canvas = el.querySelector('._fc-m-con')
        if (!canvas) return
        const hideCredit = () => {
          const credit = canvas.querySelector(':scope > a[href="https://form-create.com/"]')
          credit?.style.setProperty('display', 'none', 'important')
        }
        hideCredit()
        // FormCreate replaces the footer link when a different field is selected.
        creditObserver = new MutationObserver(hideCredit)
        creditObserver.observe(canvas, {childList:true})
      }
      const app = themedApp(() => h(Designer, {
        ref: editor, height: '100dvh', config: {showSaveBtn:false, showPreviewBtn:false, showAi:false, autoActive:true},
        onActive:revealSelectedField,
        onVnodeMounted:configureCanvasFooter, onVnodeBeforeUnmount:() => creditObserver?.disconnect(),
      }, {
        handle: () => h(antd.Button, {
          type:'text', size:'small', onClick:() => {
            editor.value.openPreview()
            editor.value.previewStatus = 'component'
          },
        }, {default:() => '查看代码'}),
      }))
      app.use(antd).use(Designer).use(fc).mount('#studio')
      const d = editor.value
      // These are the designer's inspector controls, separate from the saved form rules.
      const sectionTitles = new Map([
        ['formCreateFormName', '基本信息'], ['layout', '字段排版'], ['scrollToFirstError', '提交设置'],
      ])
      const labels = new Map([
        ['formCreateFormName', '表单标识（选填）'], ['class', '样式类名'], ['labelAlign', '标签对齐'],
        ['hideRequiredMark', '隐藏必填标记'], ['scrollToFirstError', '校验失败时定位字段'],
        ['colon', '显示标签冒号'], ['_submitBtn>show', '显示提交按钮'], ['_resetBtn>show', '显示重置按钮'],
      ])
      d.form.rule = d.form.rule.flatMap(rule => {
        const title = sectionTitles.get(rule.field)
        if (labels.has(rule.field)) rule.title = labels.get(rule.field)
        if (rule.field === 'formCreateFormName') rule.props = {...rule.props, placeholder:'表单名称请在左上角填写'}
        return title ? [{type:'h3', native:true, class:'studio-inspector-section', children:[title]}, rule] : [rule]
      })
      const compact = window.matchMedia('(max-width: 1040px)')
      function sizePanels() {
        d.hiddenLeft = compact.matches
        d.hiddenRight = compact.matches
      }
      sizePanels()
      compact.addEventListener('change', sizePanels)
      watch(() => d.hiddenLeft, hidden => { if (compact.matches && !hidden) d.hiddenRight = true })
      watch(() => d.hiddenRight, hidden => { if (compact.matches && !hidden) d.hiddenLeft = true })
      const upload = d.dragRuleList.upload
      const newUpload = upload.rule
      upload.rule = ctx => {
        const rule = newUpload(ctx)
        Object.assign(rule.props,{action:'/api/oa/attachments',listType:'text',multiple:true})
        return rule
      }
      const catalog = new Map(input.components.map(c => [c.code,c]))
      for (const group of d.menuList) {
        const items = group.list.map(item => {
          const record = catalog.get('fc:' + item.name)
          if (!record) throw Error('组件目录缺少：' + item.name)
          return {...item, label:record.label}
        })
        d.setMenuItem(group.name,items)
      }
      d.addMenu({name:'routing',title:'流程字段',list:[]})
      for (const c of input.components.filter(c => c.paletteGroup === 'routing')) {
        const base = d.dragRuleList[c.code === 'amount' ? 'inputNumber' : 'select']
        d.addComponent({...base, name:'ld_' + c.code, menu:'routing', label:c.label,
          rule(ctx) {
            const rule = base.rule(ctx)
            rule.title = c.label
            rule.$required = c.defaultRequired
            if (c.defaultOptions.length) rule.options = c.defaultOptions.map(value => ({label:value,value}))
            return rule
          },
        })
      }
      d.setOptions(native.options)
      d.setRule(JSON.stringify(native.rule))
      read = () => ({rule:JSON.parse(d.getJson()), options:JSON.parse(d.getOptionsJson())})
      await nextTick()
      watch(() => JSON.stringify(read()), () => emit('changed'))
    } else {
      document.documentElement.classList.add('oa-form-document')
      const options = fc.parseJson(JSON.stringify(native.options))
      const rules = fc.parseJson(JSON.stringify(native.rule))
      const upload = fc.component('fcUpload')
      fc.component('ldFormUpload', {
        ...upload, name:'ldFormUpload',
        methods: {
          ...upload.methods,
          handlePreview(file) {
            const key = file.lexdeskAttachment || file.value?.lexdeskAttachment
            if (key) requestFile('download',key).catch(error => antd.message.error(error.message))
            else upload.methods.handlePreview.call(this,file)
          },
          handleChange(change) {
            if (change.fileList.some(file => file.status === 'error')) failedUploads.add(this)
            else failedUploads.delete(this)
            upload.methods.handleChange.call(this, change)
          },
          input() {
            // Publishing a partial value resets the official file list and loses in-flight siblings.
            if (this.uploadList.every(file => file.status === 'done' || file.is_string))
              upload.methods.input.call(this)
          },
        },
        beforeUnmount() { failedUploads.delete(this) },
      })
      // Apply the OA transport only to uploads using the built-in endpoint or the stock placeholder.
      function bindAttachments(value) {
        if (!value || typeof value !== 'object') return
        for (const child of Object.values(value)) bindAttachments(child)
        if (value.type !== 'upload' && value.type !== 'fcUpload') return
        const props = value.props ||= {}
        if (props.customRequest || (props.action && !['/','/api/oa/attachments'].includes(props.action))) return
        value.type = 'ldFormUpload'
        props.listType ||= 'text'
        props.customRequest = async ({file,onSuccess,onError}) => {
          pendingUploads++
          try { onSuccess({key:await requestFile('upload',file)}) }
          catch (error) { onError(error); antd.message.error(error.message) }
          finally { pendingUploads-- }
        }
        props.onSuccess = file => {
          const key = file.response.key
          file.value = {lexdeskAttachment:key,name:key.slice(0,key.lastIndexOf('~')),uid:file.uid,status:'done',url:'#attachment'}
          file.url = file.value.url
        }
      }
      bindAttachments(rules)
      // Submission and reset belong to the enclosing OA application drawer.
      const option = {...options, submitBtn:false, resetBtn:false, formData:{...options.formData,...input.value}}
      const app = themedApp(() => h(fc.$form(), {
        rule:rules, option, disabled:!!input.readonly,
        'onUpdate:api': value => { api.value = value },
        onChange: () => nextTick(() => { if (read) emit('values',read()) }),
      }))
      app.use(antd).use(fc).mount('#studio')
      await nextTick()
      if (input.value) api.value.setValue(input.value)
      read = () => JSON.parse(JSON.stringify(api.value.formData()))
      validate = async () => {
        if (pendingUploads) throw Error('请等待附件上传完成')
        if (failedUploads.size) throw Error('请移除上传失败的附件或重新上传')
        try { if (await api.value.validate() === false) throw Error() }
        catch { throw Error('请检查表单中标出的字段') }
        return read()
      }
      const root = document.querySelector('#studio')
      function sectionHeadings() {
        const form = root.querySelector('form')
        if (!form) return []
        return Array.from(form.querySelectorAll('._fc-title'))
          .filter(heading => heading.closest('form') === form && heading.offsetHeight && heading.textContent.trim())
      }
      focusSection = index => {
        const heading = sectionHeadings()[index]
        if (heading) {
          heading.tabIndex = -1
          heading.focus({preventScroll:true})
        }
      }
      let queued = false
      let previousLayout = ''
      function updateLayout() {
        if (queued) return
        queued = true
        requestAnimationFrame(() => {
          queued = false
          const bounds = root.getBoundingClientRect()
          const sections = sectionHeadings().map(heading => ({
            title:heading.textContent.trim(), top:heading.getBoundingClientRect().top-bounds.top,
          }))
          const layout = {type:'layout',height:Math.ceil(bounds.height),sections}
          const signature = JSON.stringify(layout)
          if (signature !== previousLayout) {
            previousLayout = signature
            port.postMessage(layout)
          }
        })
      }
      new ResizeObserver(updateLayout).observe(root)
      watch(() => JSON.stringify(read()), value => {
        emit('values',JSON.parse(value))
        updateLayout()
      },{immediate:true,flush:'post'})
    }
    port.onmessage = async ({data}) => {
      if (data.type === 'theme') {
        applyTheme(data)
        return
      }
      if (data.type === 'attachmentResult') {
        const pending = fileRequests.get(data.fileId)
        fileRequests.delete(data.fileId)
        if (data.error) pending?.reject(Error(data.error))
        else pending?.resolve(data.value)
        return
      }
      try {
        if (data.type === 'focusSection') { focusSection?.(data.index); return }
        if (data.type === 'set') { api.value?.coverValue(data.value); return }
        const value = data.type === 'validate' ? await validate() : read()
        port.postMessage({id:data.id, value})
      } catch (e) { port.postMessage({id:data.id,error:e.message || '表单校验未通过'}) }
    }
    emit('ready')
  } catch(e) { emit('error',e.message || '画板初始化失败') }
})
