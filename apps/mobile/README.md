# LesDesk 移动端

移动端使用 uni-app x 和 TypeScript，微信小程序、Android 和 iOS 共用页面及业务代码。桌面工作台在 `apps/web`。

| 路径 | 职责 |
| --- | --- |
| `src/pages` | 登录、今天、案件、审批、日程、我的及下级页面 |
| `src/platform` | 请求、会话、选取文件、上传及预览 |
| `src/platform/wechat` | 微信小程序的环境配置 |
| `src/platform/android` | Android 专用能力与打包说明 |
| `src/platform/ios` | iOS 专用能力与打包说明 |
| `dist/build/mp-weixin` | 微信开发者工具导入目录，由编译生成 |

## 浏览器预览

移动端与网页共用本机 5177 的 OA 后端。在仓库根目录执行以下命令，再访问 [移动端预览](http://127.0.0.1:5180/)。

```powershell
npm.cmd --prefix apps/mobile ci
npm.cmd --prefix apps/mobile run dev
```

使用现有律所账号登录。浏览器通过 Vite 的 `/api` 代理访问 `http://127.0.0.1:5177`。

## 微信开发者工具

```powershell
npm.cmd --prefix apps/mobile run build:mp-weixin
```

在微信开发者工具选择「导入项目」，目录选 `apps/mobile/dist/build/mp-weixin`。没有 AppID 时可用测试号在模拟器本地调试。本机 API 地址为 `http://127.0.0.1:5177`。模拟器调试本机 API 时，在该项目的「详情 → 本地设置」勾选「不校验合法域名、web-view（业务域名）、TLS 版本以及 HTTPS 证书」。

手机扫码时，将实际微信小程序 AppID 填入 `src/manifest.json` 的 `mp-weixin.appid`，为小程序配置可由手机访问的 HTTPS API 域名，并将该域名配置为微信后台的 request、uploadFile、downloadFile 合法域名。编译前设置 `VITE_LEXDESK_API` 为该 HTTPS 地址，然后重新构建并在开发者工具中选择「预览」。手机上的 `127.0.0.1` 指向手机自身。

手机网页版、Android 和微信小程序均可在个人设备上勾选「记住密码」。输入密码并成功登录后，设备保留服务端签发的登录凭据，有效期最多 30 天。下次出现登录页时，核对账号后点击「登录」即可。使用凭据登录不会延长有效期。旧版「记住账号」只回填一次账号，需要重新输入密码并主动勾选。

小程序的会话仅保留在内存中，设备只持久化受保护的登录凭据，不保存明文密码。普通「退出本机」会保留已记住的凭据，在登录页取消勾选可撤销。改密或「退出所有设备」后，原凭据失效。审批、案件和附件仍由服务端核验权限，办理结果可在桌面工作台同步查看。

工作台按权限提供案件、审批、日程、文档、工时、客户、开票和考勤申请快捷入口。“我的”可以进入项目协作、财务查询和其他已授权业务，编辑姓名、办公电话和与网页端同步的个人主题。安全中心支持修改密码和退出所有设备。

案件可以按办理状态或待开庭筛选。审批支持通过、驳回和退回补正。日程默认选中手机当地的今天，左右滑动或使用日期旁的箭头可逐日浏览。点月份打开月历，左右翻月后点日期可查看当天安排。周历和月历均展示周一至周日、农历和节气。点选日期可以查看当天的日程、时间重叠和关联案件。周历的「休」「班」目前使用中国内地 2026、2027 年公布的放假调休安排，年度数据位于 `src/chineseCalendar.ts`。工时记在当前账号承办或复核的项目任务上。未填完的申请可以保存为当前账号的本机草稿。前台自动更新，列表可下拉刷新。

### 日程提醒

微信版新增或修改日程时可以在地图上选点，带有效地图坐标的日程会显示“导航”。手工填写的地点支持复制。使用地图选点前，在小程序管理后台开通对应位置接口并填写隐私保护指引。

工作台和消息中心显示站内日程。真机外部提醒由用户在日程详情逐次订阅，时间按律所时区计算。服务端配置前缀为 `MobileReminders`，`TimeZone` 默认 `Asia/Hong_Kong`。

- 微信配置 `Wechat:AppId`、`Wechat:Secret`、`Wechat:TemplateId`。将 `Wechat:TitleField` 和 `Wechat:TimeField` 对应到获批模板的事项及时间字段，默认 `thing1` 和 `time2`。
- Android 和 iOS 使用启用 UniPush 的应用包，服务端配置 `Getui:AppId`、`Getui:AppKey`、`Getui:MasterSecret`。离线通知还需要为各平台配置厂商通道和签名。
- 上述配置通过服务端环境变量或密钥管理注入。环境变量使用双下划线分隔，例如 `MobileReminders__Wechat__TemplateId`。渠道配置完成后，支持该渠道的客户端才显示订阅入口。
