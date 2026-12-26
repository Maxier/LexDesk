# 通用版测试与演示环境

## 日常操作

在 `main` 提交需要发布的文件，运行 `pwsh -NoProfile -File scripts/publish-main.ps1`。需要 PowerShell 7.2 以上、Git、Python 3.11 以上、Node.js 24、npm 和 global.json 指定的 .NET SDK。加 `-CheckOnly` 只进行本地检查。脚本从提交导出副本、验证发布脚本、安装锁定依赖、检查 domain.js、跑单元测试和各端构建，最后按完整提交号推送。未提交的文件不参与。

[Actions](https://github.com/Maxier/LexDesk/actions/workflows/ci.yml) 会在推送 main、提交目标为 main 的 PR 或手动运行 main 时启动。查看各阶段的耗时、通过数和失败日志。Linux 使用 glibc，更新手机端依赖锁时保留 UTS 的 glibc 平台标记。测试用对象存储从固定的 MinIO 和 mc 源码构建，缓存仅包含测试镜像。

通过后在运行页面下载 `release-提交号`。内含 Linux x64 应用包、Web、手机 H5、微信小程序和 SHA256SUMS。程序包不含服务器的部署配置、数据、TLS 证书或运行时镜像。小程序只打包。PR 不发布。客户分支不触发这条流水线。

## 演示机一次性配置

仅适用于现有 Ubuntu 24.04 的 lexdesk-demo 项目，Compose 目录为 `/opt/lexdesk-demo`，已有 .env、HTTPS、数据库、对象存储和运行时镜像。请先备份，核对目录、挂载和运行时。设置步骤如下。

1. 在服务器核验审核通过的 `receive.py` 文件校验值，将它作为 root 拥有且只有 root 可写的可执行文件安装到 `/usr/local/sbin/lexdesk-deploy`。安装时使用 LF 换行。该程序不会用上传包中的脚本替换自己。运行时、分库或初始化文件变化时需复核兼容性并手动更新主机和接收程序。
2. GitHub 仓库创建环境 `tencent-demo`，只允许分支 `main` 部署。环境变量 `DEMO_HOST` 为演示机主机名或 IP。环境 Secret `DEMO_KNOWN_HOSTS` 存储经过独立核对的 OpenSSH 主机公钥记录，`DEMO_SSH_KEY` 存放仅用于此演示机的私钥。不要将密码或密钥提交到仓库。
3. 在已有 sudo 权限的 ubuntu 账号上仅授权这一把专用公钥使用下方固定命令。保留现有登录方式。该授权可以替换演示应用和触发迁移，需严格限制 main 的写入权限。
4. 在仓库级 Actions 变量中设置 `DEMO_AUTODEPLOY=true`。在 main 手动运行一次，确认 HTTPS 首页、手机端、接口就绪状态和 /version.json 中的提交号。关闭自动发布时将变量改为 `false`，正在切换的版本应等它完成。移除专用公钥可撤销后续访问。

```text
restrict,command="sudo -n /usr/local/sbin/lexdesk-deploy \"$SSH_ORIGINAL_COMMAND\"" ssh-ed25519 <专用公钥> lexdesk-demo
```

## 发布包传输

更新旧版接收程序时，先按上面的步骤核验并安装新版 `receive.py`，再运行新版发布任务。SSH 仍只允许固定部署命令。GitHub 从本次运行中选择唯一未过期的发布包，经 SSH 标准输入发送临时下载链接、大小和 SHA-256。演示机仅通过 HTTPS 从 GitHub 的指定 Azure 存储域名分段下载，最多并行 8 段，失败时单独重试，不跟随重定向。不要记录或转发临时链接。GitHub 令牌不发给服务器。

下载限时 9 分钟。先核验整个 ZIP，再读取唯一的 Linux 应用包并核验其摘要、提交号和运行时。下载或校验失败时保持现有服务运行。重新运行失败的发布任务会获取新链接。

## 失败处理

- 测试、打包或归档校验失败时不会进入发布。修正后重新推送。临时故障可重跑当前 main 的任务，旧提交无法通过部署前的分支检查。
- 发布按顺序执行。校验上传包后才短暂停止写入，备份三个 PostgreSQL 库并验证备份目录，再迁移、切换只读挂载、启动服务和检查健康状态。原应用、对象存储、证书与密钥卷保留。首次升级后需核对律所名称、编号和业务模板。
- 服务器切换或内部健康检查失败时，尝试恢复前一份挂载配置并启动原应用。外部网络检查异常时先核对服务器上的实际版本和健康状态。应用回退不会撤销数据库迁移。需要恢复数据时先停止写入并校验备份，避免覆盖新业务。
- 发布目录在服务器 `/var/lib/lexdesk-demo-deploy/<提交号>-<随机串>/` 下，含 deploy.log、backup、app，验证通过后有 ok 标记。安排定期备份和空间检查，保留在用版本及可回退版本。剩余空间低于 3 GiB 时会中止。不要将这些文件上传到公开仓库。
- 运行 `python -B infra/demo/test_receive.py -v` 检查发布命令、归档校验与失败恢复逻辑。
