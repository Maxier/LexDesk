# LexDesk 律所 OA

默认首页为登录后的律所工作台，按账号权限显示各业务模块。「统计报表」提供经营分析和律师个人分析，以及业务、财务台账汇总。原有业务范围见[功能清单](docs/律所OA前端功能清单.md)。业务数据保存在 PostgreSQL。当前账号所属的律所、角色、团队和事项关系决定可见记录。

## 本地检查与演示发布

在 `main` 提交后运行 `pwsh -NoProfile -File scripts/publish-main.ps1`。脚本在隔离目录检查该提交，通过后推送。只检查时加 `-CheckOnly`。直接运行 `git push` 会跳过本地脚本，GitHub 仍会执行全量回归。演示环境的开关、备份、校验和回退见[发布说明](infra/demo/README.md)。

## 律所基础信息

具有 `roles.manage` 权限的管理员可在网页「系统设置 → 律所基础信息」维护本所资料。首次启用或从旧版升级后，请在办理新业务前核对律所全称和编号前缀。资料与模板一起保存，同时编辑时系统会提示后保存的人重新核对。

管理员从工作台点击「开始设置」或「继续设置」，也可以进入「律所基础信息 → 首次使用引导」。进度根据已保存的资料、已生效的全所规则、模板、人员和流程自动计算。印章单独列为可选项。内置模板可以直接使用，新装时这项已就绪。至少两个启用账号须各有有效角色，且受案、开函、用章须有全所流程，人员与审批项才会显示就绪。上线前仍需核实各节点的实际审批人。

- **律所资料**　全称用于工作台和公函抬头、落款，简称用于网页导航栏和手机工作台。默认占位名「律所」不能用于提交模板开函，可以保留草稿或上传已有原件。送达地址和法律帮助默认法院可留空。切换函类、格式或改为上传原件时会清除不再适用的自动收件单位，保留手动修改的收件单位。
- **编号与收费**　在同名页签选择业务类型，设置前缀、业务代字、年份格式、流水号位数、起始值和重置周期。点击字段按钮可插入或选中对应的占位符。保存后点击「发布版本」，到生效日才会使用。分类规则和历史版本可在「业务规则与模板」维护。
- **首函押金**　输入非负金额，最多两位小数。免收请填 0。「收费标准」单独填写受案时带入的收费依据或指引名称。
- **公函模板**　民事、刑事、法律帮助三种格式都可下载范本、替换和恢复内置模板。每份限 5 MB 以内的 `.docx`。保留范本正文中的必填占位符，送达地址和第二位律师电话各自独立成段，留空时整段省略。自定义版式及缺少历史抬头记录的公函请下载生成时的 Word 原件查看和打印。
- **普通函件与线下用印**　提交时保存本轮抬头和正文，律所更名不会改动已保存的内容。手机与网页提交的普通模板函件由审批服务在终审时统一生成 Word，登记签发时取号。已上传的原件保持不变。历史补录会检查终审已预留、尚未签发的公函编号。
- **办案计算标准**　默认按省市匹配，湖北启用工伤和交通赔偿参数，宜昌还启用本地仲裁费参数。其他地区采用通用工具，可通过「业务规则与模板」配置地方项目。管理员也可以手动选择适用标准。

### 编号示例与取号时点

例如将前缀设为「明律」、业务代字设为「民代」、流水号设为 3 位并从 1 开始。格式 `（{年份}）{律所前缀}{业务代字}字第{流水号}号` 在 2026 年预览为「（2026）明律民代字第001号」。预览采用起始号，不占用号码。正式取号沿用已有进度，自动跳过全所已占用的号码。流水号超过设定位数后会自动增加位数。

| 类型 | 取号时点 | 规则 |
| --- | --- | --- |
| 民事、刑事、行政受案 | 首次保存对应案类时 | 各自独立取号，审批通过后沿用为案号。草稿改案类时保留旧号的占用记录 |
| 其他案件 | 审批通过时 | 使用提交时的全所案号规则 |
| 模板公函 | 终审生成 Word 时 | 民事独立，刑事与法律帮助共用一个号段。登记签发沿用原号 |
| 普通函件与用印 | 登记签发时 | 优先使用对应函类规则，未配置时使用全所函号。介绍信、调查专用证明和合同审查意见书仍有独立编号 |
| 档号 | 归档审批完成或档案核验通过时 | 使用提交时的档号规则，财务完结沿用已分配的档号 |

受案和模板公函未单独发布规则时，使用「律所资料与模板」里的默认前缀。每年重置的规则必须含年份，跨年连续可省略年份。改前缀不会重置同一号段的流水。历史补录中的案件、公函、用印和档案也会跨类别查重。

升级时须运行 `049_visual_numbering.sql` 迁移并同步更新 Web、API 和 `intake-flow`。迁移登记已有号码，保留历史单据与原件。即使旧数据里已有跨类别重号，也不会自动重编号。

## 合同审查意见书

升级时同步更新 API、文档转换服务和前端，运行数据库迁移 `037_contract_opinions.sql`。已有的用章申请权限会复制到独立的意见书页面，之后可以分别调整。

1. 在「系统设置 → 角色管理 → 业务权限角色」中编辑「合同审查意见书审核人」，选择授权成员。初始成员为空，申请人须回避。多名审核人中任一人通过即可签发。
2. 在「函件与用印 → 印章维护」中，选择一枚启用的印章并点击「设为意见书用章」。每所只能指定一枚。
3. 律师在网页「函件与用印 → 合同审查意见书」或移动端「审查意见书」上传一份 PDF、DOC 或 DOCX，预览默认显示末页。选页、定位并确认后提交。
4. 审核人在「待我审批」查看原件和位置。通过后自动生成带印章图片的 PDF，律师可在「我发起的」下载。退补或拒绝不会生成盖章件。印章版本或所选页版面变更后需要退补重提。

运行 `./scripts/test-config.ps1 -Opinions` 可以在隔离数据库中验证意见书审批和盖章。

## 工作台入口

| 入口 | 用途 |
| --- | --- |
| [业务工作台](http://127.0.0.1:5178/) | 登录后办理受案、审批、财务、档案及行政事项。下方开发脚本启动所需服务 |
| [项目管理](http://127.0.0.1:5178/#/projects/projects) | 从已立案案件或独立委托建项目，在详情中管理成员、阶段、任务、材料版本、收支和归档。审批图在「系统设置 → 流程配置 → 项目审批」维护 |
| [Mock 演示](http://127.0.0.1:5178/?mode=demo) | 切换虚构岗位、使用业务演练和重置样本。账本保存在浏览器本地 |
| [原配置工作台](http://127.0.0.1:5178/?mode=connected) | 维护登录账号授权和原有流程图设计。业务审批使用业务工作台「系统设置 → 流程配置」中发布的模板 |

独立运行 Mock 演示可执行下列命令，然后选择上表的 Mock 入口。

```powershell
npm.cmd --prefix apps/web ci
npm.cmd --prefix apps/web run dev
```

## 后端解决方案

用 Visual Studio 打开 [server/LexDesk.sln](server/LexDesk.sln)，将 `LexDesk.Api` 设为启动项目。单独调试 API 时需为启动进程配置 `ConnectionStrings__LexDesk`。同时运行前端和后端可使用下方的开发脚本。

| 项目 | 职责 |
|---|---|
| `LexDesk.Api` | `Controllers` 下的 HTTP 路由、Cookie 会话、CSRF、错误响应和依赖注入入口 |
| `LexDesk.Services` | 会话、身份授权、业务命令、数据范围、审批、报表和附件授权 |
| `LexDesk.Services.Abstractions` | Controller 注入的服务接口 |
| `LexDesk.Repositories.Abstractions` | 业务、身份、配置、缓存和发件箱的仓储接口 |
| `LexDesk.Contracts` | 服务边界的请求、响应和持久化传输模型 |
| `LexDesk.Entities` | 账号、角色、流程图和审批候选人等领域模型 |
| `LexDesk.Repositories` | SqlSugar 与 Npgsql、数据查询、事务、审计、迁移和开发数据初始化 |
| `LexDesk.Common` | 应用错误和共用 JSON 配置 |

每个业务模块在 `server/LexDesk.Api/Controllers/Business` 有对应的 Controller。`GET /api/oa/{module}/pages/{page}` 查询列表或报表，`POST /api/oa/{module}/commands` 提交表单和办理动作。写请求携带唯一请求号以及 CSRF 凭据。新建无需全所版本号。编辑时传入打开表单时的 `original` 和改动字段，服务端合并不同字段的修改。审批已经入队且尚未办完时返回 202，使用 `GET /api/oa/{module}/commands/{requestId}` 查询进度。业务规则源文件在 `apps/web/src/domain`，.NET Service 使用 Jint 执行随程序集嵌入的规则。修改规则后运行 `node scripts/build-domain.mjs` 更新后端嵌入文件。

在「函件与用印 → 印章维护」录入印章名称、类别，上传 PNG 或 JPG 章图（最大 2 MB）并启用。主任和行政经办默认可以维护印章，其他岗位可在角色管理中授权。章图存入本所的私有 MinIO。

在「用章申请」选择「图片盖章」，提交 PDF 或 DOCX 合同（最大 128 MB）。审批通过后，行政经办在「签发与用印台账 → 待盖章」打开「合同盖章」，选择符合申请类别的启用印章，在合同页上拖动定位、调整大小并签发。申请类别选「签发时选择」时可使用任一启用印章。详情保留签发时的实际印章名称、合同原件及盖章 PDF。后续换图、改名或停用印章均保留历史盖章件。MinIO 的本地 S3 地址为 `http://127.0.0.1:19000`，业务文件通过已登录的 OA 工作台访问。

「系统设置 → 业务规则与模板」可以按案件类型或案由关键词配置风险代理准入、按案件类型配置笔录与签约日期的最大间隔、按文书用途维护模板。介绍信与调查专用证明按年分别编号。首次启动开发试点时会补齐未绑定的标准审批流程和缺员的试点岗位，试点凭据由 Windows 加密保存在 `.local/pilot.*.xml`。

业务提交只需发送 `requestId` 和 `command`。服务端在事务内读取最新记录，核对权限和业务状态，使用请求编号防止重复提交。查询先从 PostgreSQL 读取数据，再按律所、账号、数据内容、权限与查询条件复用 Redis 缓存结果。升级前备份三个数据库及存储卷，停旧 API 和审批进程后依次应用迁移至 048。040 删除 `oa_workspace.revision`，042 增加个人已读、业务编号和审批重试，043 增加单设备退出记录，048 增加律所资料、公函模板和可配置的受案编号。同步更新审批进程、API、网页和手机端，旧客户端缺少 `original` 时必须升级后重新打开记录。待办、复核结果、公告和日程的消息随业务单据一起写入事务发件箱。后台服务经 RabbitMQ 发布确认后标记已发送，消费者在收件箱事务完成后确认消费，重复投递按事件去重。附件由 API 授权上传和下载。受案材料、电子卷宗、导入原件、转换结果与合同盖章件存入私有 MinIO，PostgreSQL 保存索引与业务关联。普通附件单个上限 512 MB，支持多选。启动迁移会校验已有文件的 SHA-256 再清除数据库中的旧文件内容。

## 历史台账与 Excel

在「系统设置 → 历史台账补录」下载模板，可导入案件、合同、公函、押金期初和档案。上传一个普通 `.xlsx` 工作表，每批最多 500 行、5 MB。原编号保留前导零，合同和押金期初须填写已立案的案件编号。原账金额为可选核对列。预览按 Excel 行号显示重复编号、公式、金额差异和案件映射错误。整批通过后加入待核列表，业务经办人逐条确认或退回。押金在确认后才纳入余额。

API 在 `/api/oa/settings/import-batches` 接收文件，`GET /{id}` 读取本人的批次，`POST /{id}/confirm` 提交已保存的解析结果。批次、原行与待核记录在 PostgreSQL 中关联。台账的 `/pages/{page}/list` 和 `/pages/{page}/export` 接收相同的筛选条件，Excel 导出另行核验岗位权限。

| 可核查的业务 | PostgreSQL 表 |
| --- | --- |
| 案件、当事人、客户 | `oa_case`、`oa_case_party`、`oa_client` |
| 审批任务、办理节点与记录 | `oa_approval_task`、`oa_approval_stage`、`oa_document_history` |
| 合同应收、到账、律师费与押金分摊 | `oa_contract_installment`、`oa_receipt`、`oa_receipt_allocation` |
| 案卷、材料、归档和借阅 | `oa_case_file`、`oa_record_attachment`、`oa_archive_request`、`oa_archive_loan` |
| Excel 批次、来源行和待核台账 | `oa_import_batch`、`oa_import_batch_row`、`oa_historical_entry` |

升级会保留旧单据原文，并从业务表重新生成工作区视图。表间关联包含律所标识。电子阅卷按借阅人、审批状态、到期日及归档材料逐次校验下载。

## Web 与小程序的登录拼图

两个客户端使用同一套 LexDesk API。每次匿名登录先请求 `GET /api/auth/csrf`，保存响应 Cookie，并在后续 POST 请求中携带该 Cookie 和响应里的 `token`（请求头 `X-CSRF-TOKEN`）。小程序需自行保存并回传 Cookie，登录成功后同样保存会话 Cookie。

1. 向 `POST /api/auth/login` 发送 `{ "username": "账号", "password": "密码" }`。登录成功返回 204。五分钟内同一账号连续输错三次，401 响应带有 `puzzleRequired: true`。已触发验证的账号直接登录会收到 403 和 `code: "puzzle_required"`。
2. 用相同账号向 `POST /api/auth/puzzle` 发送 `{ "username": "账号" }`。响应含 `challengeId`、背景和拼块的 PNG Data URL（`background`、`piece`），以及原图像素尺寸 `width`、`height`、`pieceSize` 和拼块顶部位置 `y`。
3. 用户松手时，将拼块左边缘相对背景左边缘的距离换算成原图像素，取整为 `x`。向 `POST /api/auth/puzzle/verify` 发送 `{ "username": "账号", "challengeId": "服务端返回的 ID", "x": 156 }`（数值仅为示例）。收到 403 和 `puzzle_invalid` 时显示验证失败并换图，429 表示稍后重试。
4. 收到 200 和 `puzzleTicket` 时显示验证成功，再把 `puzzleTicket` 与账号、密码一起提交给 `POST /api/auth/login`。凭据与账号绑定，两分钟内可使用一次。密码错误由登录表单单独提示。已接入旧版的客户端仍可在登录请求中直接提交 `puzzle: { challengeId, x }`。

每张图有效两分钟，提交一次即作废。拼图和尝试计数保存在单个 API 实例的内存中，服务重启会清空。

## Windows 本地启动

需要 Node.js 22.12+ 或 24、npm、Docker Compose 和 global.json 指定的 .NET 10 稳定 SDK。脚本优先使用项目本地的 .dotnet/dotnet.exe，也可使用已安装的匹配版本。

在项目根目录运行：

```powershell
.\scripts\dev.ps1
```

打开 http://127.0.0.1:5178/ 。本机只运行一个 OA 后端，端口固定为 5177。网页和移动 H5 的 Vite 均把 /api 转发至 127.0.0.1:5177。本机 PostgreSQL、Redis、RabbitMQ 分别监听 15439、16389、15689 端口，均绑定回环地址。首次启动会在 .local/postgres.env 生成开发库密码，请保留该文件以便重连现有卷。Ctrl+C 停止前后端，数据库可用下述命令单独停止并保留数据。

```powershell
docker compose --env-file .local/postgres.env -f infra/compose.yaml stop
```

## 本地试用账号

本地启动时会执行版本化迁移，创建两个独立的试用账号 admin（民商事团队）、lawyer.b（刑事团队）。重复启动保留已有账号及密码。开发密码由 Windows 当前用户加密保存在 .local 中；在项目根目录运行下述命令可将管理员密码复制到剪贴板，在登录页粘贴。将文件名换为 lawyer.b.xml 即可试用乙账号。退出本机只注销本机会话。选择退出所有设备或修改密码后，该账号的所有旧会话失效。

```powershell
(Import-Clixml .local/admin.xml).GetNetworkCredential().Password | Set-Clipboard
```

部署时用受限运行身份连接数据库，迁移身份单独执行 `dotnet LexDesk.Api.dll migrate`。生产使用 HTTPS；会话密钥环的托管、备份和账户管理随试点部署配置。开发账号初始化命令仅对 Development 环境开放。

## 验证

开发种子为 admin 首次授予可编辑的配置管理员角色，lawyer.b 首次加入受案审查员角色。角色名称与成员都可调整；后续启动不会重新授予已经撤销的权限。

- 在「系统设置」下维护人员账号和角色。人员支持新增、编辑、删除和按部门查询，角色支持新增、编辑、删除及成员授权。部门与权限页面可查看现有条目。人员和角色删除保留后台记录，系统会保护最后一名可管理角色的账号，并阻止删除仍被流程引用的角色。
- 角色可配置本人、所在团队、指定团队或全所的成员目录范围。「管理人员、角色与授权」权限包含全所的账号维护和授权能力。
- 在「流程配置」新建任一业务流程时，可从「单级审批」或「按金额分级审批」开始。用「设计流程」拖动端口或在属性面板选择目标。人工审批支持多个候选角色、同团队筛选、发起人回避、任一人或全员通过，以及独立的通过和驳回去向。
- 各业务的「详情」可查看版本、节点规则和流转去向，有生效版本时默认展示生效配置。设计器的「模拟审批路径」以当前账号、所填条件和模拟审批结果计算路径及候选人数。保存草稿后可校验并发布，实际办理记录在业务单据和审批中心查看。

更新本机后端时先构建，确认原进程退出后再在 5177 启动。开发 API 可保留在 `127.0.0.1:5177`。集成测试使用 `127.0.0.2` 至 `127.0.0.7` 的 5177 端口，并在测试前核对监听进程。若已有进程监听所有网卡的 5177，脚本会中止并报告冲突。

在「系统设置 → 表单设计器」保存字段草稿并发布表单。在流程设置中选择表单版本，再保存、发布流程。「审批中心 → 发起申请」按角色和团队显示可用入口。自定义申请按已发布的设计器表单填写。系统申请只使用内置表单，新申请须匹配已发布流程，缺少适用流程时先保存草稿。已提交的申请保留流程版本、表单版本和当次填写值，退补后沿用该版本。

按本文完成开发环境初始化后，用 PowerShell 7 执行 `pwsh -NoProfile -File ./scripts/test-all.ps1`。脚本构建 Web、H5、微信小程序，运行前后端和文档转换测试，并用 Chrome 验收 52 个页面。默认构建 Docker 镜像，本地已有与源码一致的镜像时可追加 `-UseBuiltImages`。日志和结果写入 `.local/test-runs/<时间>/`。详见[系统测试用例](docs/系统测试用例.md)。

单独执行 `./scripts/test-config.ps1 -Business` 可验证旧台账升级、52 个页面的接口、双账号审批、跨模块资金与档案流转、500 行 Excel 导入、并发重试及消息投递。Excel 测试用 Python 3 标准库填写 API 提供的模板。追加 `-BrowserExecutable "C:\Program Files\Google\Chrome\Application\chrome.exe"` 可逐页打开工作台、保存客户、上传 Excel 并刷新核对。

执行 `.\scripts\test-config.ps1` 可在独立的临时 PostgreSQL 数据库中验证配置权限、范围、草稿和版本，测试结束自动清理该测试库。

```powershell
npm.cmd --prefix apps/web run build
node --test tests/health.test.mjs
node --test tests/auth.test.mjs
```

单独执行 `./scripts/test-config.ps1 -System` 可验证登录、受案、公函转换及健康检查。脚本让临时 API 分别使用正常和不可达的数据库地址，验证 `/api/health/live` 保持 200，`/api/health/ready` 分别返回 200 和 503。开发库全程保持运行。

单独执行 `./scripts/test-config.ps1 -Concurrency` 可复测十人并发。测试在独立库创建十个经办账号，分别登录后同时发起操作。日志中每行 `BATCH` 包含发起时间差、完成状态分布、成功数和耗时。末尾还会在 PostgreSQL 中核对签署人、盖章件、付款合计和工作流实例。场景及判定见[流程与十人并发测试报告](docs/流程与十人并发测试报告.md)。

已构建本次版本的 `.local/qa-h5`、`.local/qa-web` 并准备好镜像后，用 `./scripts/test-config.ps1 -Mobile -UseBuiltImages -BrowserExecutable "C:\Program Files\Google\Chrome\Application\chrome.exe"` 单独复测手机流程。Chrome 触屏模式与桌面浏览器分别登录隔离律所，实际上传、提交、审批并检查生成文件。并发日志以 `MOBILE` 开头。详见[手机端流程与并发测试报告](docs/手机端流程与并发测试报告.md)。

设置进程级 LEXDESK_TEST_PASSWORD 后身份测试还会验证真实登录、团队归属及退出后的旧票据。默认账号为 admin，可通过 LEXDESK_TEST_USER 和 LEXDESK_TEST_TEAM 切换用户和预期团队。

## 目录

- apps/web 包含正式工作台及开发代理。
- server 包含后端解决方案及分层项目。
- infra 包含开发用数据库配置。
- demos/workbench 包含前期工作台样式原型。
- docs 包含项目建设和开发计划。

## 业务审批流程设计

运行 `scripts/dev.ps1` 会启动独立的 Java 17 审批容器 `intake-flow`。OA 使用 .NET API 校验登录、业务权限和附件，审批容器用 Flowable 7.2.0 部署 BPMN、启动实例并办理任务。OA 将审批命令持久化，审批服务在引擎库的同一事务内推进实例并登记命令结果。业务库提交失败时，服务按命令 ID 重放结果，更新当前节点、办理历史和通知发件箱。通知通过 RabbitMQ 投递。

本地开发的三个 PostgreSQL 数据库共用 `127.0.0.1:15439` 实例。开发账号为 `lexdesk`，连接密码取自 `.local/postgres.env` 的 `LEXDESK_DB_PASSWORD`。

| 数据库 | 数据归属 |
| --- | --- |
| `lexdesk` | 律所业务、流程设计与角色绑定、申请记录及已绑定表单版本的快照。视图 `oa_form_submission` 可查询业务单据绑定的表单版本、字段和填写值。页面查询当前节点、待办和办理历史时读取这里的审批视图。 |
| `lexdesk_workflow` | Flowable 部署、运行实例、待办、候选人、历史轨迹，以及防止重复推进的命令记录。 |
| `lexdesk_forms` | 表单设计服务保存固定组件目录 `wf_form_component`、草稿 `wf_form`、发布版本 `wf_form_version` 和写入命令记录 `form_command`。视图 `wf_form_field` 按行列出每个草稿或发布版本的字段。 |

React 和 Ant Design Pro 承载页面，画板使用 FormCreate Designer 的 Ant Design Vue 版。官方四组共 39 个可拖入组件，另有流程金额和流程类别。草稿、发布版本与申请快照的 designer 保存原生 rule 和 options，填写与详情由 FormCreate 渲染。基础组件中的「附件上传」默认使用 OA 附件库，支持多选，单个文件上限为 512 MB。提交后，有权查看申请的人员可在详情中点击文件名下载。远程数据源和 AI 服务按需配置。Node.js 服务 `form-designer` 的就绪检查为 `http://127.0.0.1:15178/ready`。浏览器通过 OA 的 `/api/config/forms` 接口沿用登录态、权限和审计。流程发布时复制所选表单版本，后续提交和办理可以独立于设计服务运行。

首次拆库时停止旧版 API 和审批服务，再运行 `scripts/dev.ps1`。启动脚本迁移旧数据并核对各表行数。旧引擎表和有数据的旧草稿表会移入业务库的 `legacy_service_storage` 模式，供升级后核对。拆库完成时，业务库的 `public.ld_service_split` 记录两个目标库名。备份并核对后即可清理归档模式。后续启动根据这条记录校验两个服务库，发现库缺失或来源不符时会中止。

1. 在“系统设置 → 角色管理 → 审批角色与成员”分配实际账号。
2. 打开“系统设置 → 流程配置”，在受案、开函、用章、开票、退押、归档、报销、借阅或日常申请所在行点击“设计流程”。已有业务模板会按原审批顺序、岗位、金额条件和会签规则生成起始图。可拖动节点和连线，设置候选及备选角色、审批方式和适用团队。保存草稿后，点击当前业务的发布按钮。
3. 从相应业务页面提交单据。团队专用流程优先于全所流程。首次发布图形版本前，已有模板继续办理，新提交的单据从发布时起使用匹配的流程。补正后重新提交会创建新的引擎实例，沿用原版本。候选人在进入节点时确定，实际办理时再次校验角色、账号状态、团队和受案回避条件。
4. 经办人在“审批中心 → 待我审批”办理。Web 和手机端的“流程记录”只展示当前申请的审批过程，可查看提交和重提轮次、审批意见、当前节点及待审核人。
5. 在“案件时间线”查看有权访问的审批及业务事项，点击节点可打开对应详情。例如，首函押金核验属于开函审批，实际收押和签发各自记录在案件时间线上。要查新建、保存和修改记录，在“办理历程”右侧选择“表单操作”。

在 PostgreSQL 中，`wf_node`、`wf_edge`、`wf_node_role` 保留各发布版本的设计。以下查询覆盖全部九类业务，分别查看实例、实际执行路径和人工办理记录。退补重提后可按 `instance_id` 区分同一受案的多次提交。

```sql
SELECT business, source_id, title, version, instance_id, current_node, pending_people, state
FROM wf_approval_current ORDER BY business, source_id, instance_id;

SELECT business, source_id, instance_id, seq, node_name, node_type, started_at, finished_at
FROM wf_approval_path ORDER BY source_id, instance_id, seq;

SELECT business, source_id, instance_id, node_name, actor_name, action, note, recorded_at
FROM wf_approval_history ORDER BY source_id, recorded_at;
```

流程设计器由 LexDesk 使用 React Flow、Ant Design 和 Pro Components 实现。Flowable 开源引擎采用 Apache-2.0，React Flow 和 Pro Components 采用 MIT。上述组件允许依照各自许可商用。分发时应随交付物保留适用的许可证、版权和 NOTICE 声明。[Flowable 许可](https://github.com/flowable/flowable-engine/blob/flowable-7.2.0/LICENSE) · [React Flow](https://github.com/xyflow/xyflow) · [Pro Components](https://github.com/ant-design/pro-components)

