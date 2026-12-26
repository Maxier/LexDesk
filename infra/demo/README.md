# LexDesk 通用版测试与腾讯云发布

## 日常操作

在 `main` 提交需要发布的文件，运行 `pwsh -NoProfile -File scripts/publish-main.ps1`。需要 PowerShell 7.2 以上、Git、Python 3.11 以上、Node.js 24、npm 和 global.json 指定的 .NET SDK。加 `-CheckOnly` 只进行本地检查。脚本从提交导出副本、验证发布脚本、安装锁定依赖、检查 domain.js、跑单元测试和各端构建，最后按完整提交号推送。未提交的文件不参与。

[Actions](https://github.com/Maxier/LexDesk/actions/workflows/ci.yml) 会在推送 main、提交目标为 main 的 PR 或手动运行 main 时启动。查看各阶段的耗时、通过数和失败日志。Linux 使用 glibc，更新手机端依赖锁时保留 UTS 的 glibc 平台标记。测试用对象存储从固定的 MinIO 和 mc 源码构建，缓存仅包含测试镜像。

通过后在运行页面下载 `release-提交号`。内含 Linux x64 应用包、Web、手机 H5、微信小程序和 SHA256SUMS。程序包不含服务器的部署配置、数据、TLS 证书或运行时镜像。小程序只打包。PR 不发布。客户分支不触发这条流水线。

## 工作台实时通知

- Web 和手机 H5 登录后在同源 `/api/realtime/workspace` 建立一条 SignalR 连接。登录会话决定律所和账号，客户端不能加入其他分组。代理需保留外部 Host 和端口。支持 WebSocket 的代理应转发 Upgrade 与 Connection，否则客户端可回退到 SSE 或长轮询。对 SSE 关闭响应缓冲。
- 业务通知沿用现有 RabbitMQ 队列。服务先提交收件箱，再向相关账号发送无业务内容的 `WorkspaceChanged`。页面从带权限校验的接口取最新待办、审批和未读状态。已读操作也会通知同一账号的其他在线页面。启用前按原发布流程执行数据库迁移至 050，配置原 RabbitMQ 连接。当前是单个 API 实例，多副本需为 SignalR 增加跨实例消息转发。
- 发布流程给 Web 和 H5 的首页及 `/version.json` 写入同一个提交号。发布会重建 API，SignalR 在首次连接和重连时发出 `ReleaseChanged` 和 `WorkspaceChanged`。收到版本信号的页面对比本页和服务器版本，有变化就提示刷新。没有定时版本查询。仅替换静态文件且不重建 API 时，现有连接不会自动收到版本信号。
- 用户可以选择稍后刷新。同一页面对同一版本只提醒一次。首次接入时，旧页面需要手动刷新一次。随安装包分发的静态资源由客户端升级，网页刷新不会替换本地安装包。

首页和版本文件应允许重新验证缓存，`/version.json` 应返回 `application/json`。发布包禁用本地样本身份入口。公网访问时仍需使用已开通的账号登录。

## Web 与 H5 静态文件缓存

腾讯云站点的 `site.conf` 由主机管理，发布应用包不会替换它。首次启用时，复制 [离线站点配置](../offline/web.conf) 中的 `map $uri $lexdesk_asset_lifetime` 整段到站点的第一个 `server` 块之前，在 HTTPS 的 `server` 块内加入 `expires $lexdesk_asset_lifetime;`。保留原有证书、接口代理、压缩和 Web、H5 根目录。为 `/assets/` 和 `/mobile/assets/` 分别使用对应根目录及 `try_files $uri =404;`，避免把首页当成脚本返回。

先用 `nginx -t` 校验，通过后重载。检查 Web 与 H5 的带内容哈希的脚本是否返回 `Cache-Control: max-age=31536000`，首页和版本文件是否返回 `no-cache`，不存在的脚本是否返回 404。接口响应不采用这套静态文件缓存规则。

## 腾讯云主机一次性配置

新版接收程序适用于 Ubuntu 24.04 上的 `lexdesk` 项目，Compose 目录为 `/opt/lexdesk`，已有 .env、HTTPS、数据库、对象存储和运行时镜像。接收程序固定项目名，上传包无法变更部署路径。

**旧主机先迁移再替换接收程序。** 当前仍使用 `lexdesk-demo` 的主机可继续用原接收程序接收应用包。GitHub 环境、变量和内部归档文件名沿用原配置，防止已授权的自动发布通道中断。推送应用代码不会重命名主机上的项目。

1. 等待发布完成，确认无人写入后再安排停服。记录运行版本、容器挂载、证书续期任务与备份路径。保存原 Compose、覆盖配置、接收程序、环境文件，并备份三个数据库、对象存储、队列和数据保护密钥。
2. 切换时先停止旧服务。核对 PostgreSQL、对象存储、队列及数据保护密钥的原卷名，在新 Compose 中逐个引用已有外部卷，保留原队列主机名。不要让 Compose 自动建立空卷，不能同时启动两组写入服务。
3. 更新项目名、目录、当前版本的只读挂载路径及续期、备份任务。新版 `compose.override.yaml` 首行应为 `# Managed by lexdesk-deploy`。核对 `docker compose --project-name lexdesk config --quiet`、现有数据、附件、版本和 HTTPS。确认新服务可用后再恢复自动发布。若切换失败，先停新服务，再恢复旧配置和原服务。

## 安装受限发布命令

1. 在服务器核验审核通过的 `receive.py` 文件校验值，将它作为 root 拥有且只有 root 可写的可执行文件安装到 `/usr/local/sbin/lexdesk-deploy`。安装时使用 LF 换行。该程序不会用上传包中的脚本替换自己。运行时、分库或初始化文件变化时需复核兼容性并手动更新主机和接收程序。
2. GitHub 仓库创建环境 `tencent-demo`，只允许分支 `main` 部署。环境变量 `DEMO_HOST` 为腾讯云主机主机名或 IP。环境 Secret `DEMO_KNOWN_HOSTS` 存储经过独立核对的 OpenSSH 主机公钥记录，`DEMO_SSH_KEY` 存放仅用于此腾讯云主机的私钥。不要将密码或密钥提交到仓库。
3. 在已有 sudo 权限的 ubuntu 账号上仅授权这一把专用公钥使用下方固定命令。保留现有登录方式。该授权可以替换工作台应用和触发迁移，需严格限制 main 的写入权限。
4. 在仓库级 Actions 变量中设置 `DEMO_AUTODEPLOY=true`。在 main 手动运行一次，确认 HTTPS 首页、手机端、接口就绪状态和 /version.json 中的提交号。关闭自动发布时将变量改为 `false`，正在切换的版本应等它完成。移除专用公钥可撤销后续访问。

```text
restrict,command="sudo -n /usr/local/sbin/lexdesk-deploy \"$SSH_ORIGINAL_COMMAND\"" ssh-ed25519 <专用公钥> lexdesk
```

## 发布包传输

更新旧版接收程序时，先按上面的步骤核验并安装新版 `receive.py`，再运行新版发布任务。SSH 仍只允许固定部署命令。GitHub 从本次运行中选择唯一未过期的发布包，经 SSH 标准输入发送临时下载链接、大小和 SHA-256。腾讯云主机仅通过 HTTPS 从 GitHub 的指定 Azure 存储域名分段下载，最多并行 8 段，失败时单独重试，不跟随重定向。不要记录或转发临时链接。GitHub 令牌不发给服务器。

下载限时 9 分钟。先核验整个 ZIP，再读取唯一的 Linux 应用包并核验其摘要、提交号和运行时。下载或校验失败时保持现有服务运行。重新运行失败的发布任务会获取新链接。

## 失败处理

- 测试、打包或归档校验失败时不会进入发布。修正后重新推送。临时故障可重跑当前 main 的任务，旧提交无法通过部署前的分支检查。
- 发布按顺序执行。校验上传包后才短暂停止写入，备份三个 PostgreSQL 库并验证备份目录，再迁移、切换只读挂载、启动服务和检查健康状态。原应用、对象存储、证书与密钥卷保留。首次升级后需核对律所名称、编号和业务模板。
- 服务器切换或内部健康检查失败时，尝试恢复前一份挂载配置并启动原应用。外部网络检查异常时先核对服务器上的实际版本和健康状态。应用回退不会撤销数据库迁移。需要恢复数据时先停止写入并校验备份，避免覆盖新业务。
- 发布目录在服务器 `/var/lib/lexdesk-deploy/<提交号>-<随机串>/` 下，含 deploy.log、backup、app，验证通过后有 ok 标记。安排定期备份和空间检查，保留在用版本及可回退版本。剩余空间低于 3 GiB 时会中止。不要将这些文件上传到公开仓库。
- 运行 `python -B infra/demo/test_receive.py -v` 检查发布命令、归档校验与失败恢复逻辑。
