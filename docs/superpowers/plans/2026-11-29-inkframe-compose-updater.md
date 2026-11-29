# Inkframe Docker Compose 自动检查与手动升级实施计划

> **For agentic workers:** Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**目标**：让 Inkframe 保持纯 Docker Compose 部署，支持可选的自动查版和预拉取、在 Admin 后台手动查版与确认升级，以及备份后的安全回滚。

**架构**：同一个 Compose 项目增加可选的 `updater` 容器。Admin 通过内部接口提交任务，更新容器通过 Docker socket 操作本项目；更新记录、维护标记、镜像覆盖配置和备份独立于应用容器保存。

**技术栈**：Node.js 22、Express、原生 Admin 页面、Docker Engine / Compose v2、Docker Hub、PostgreSQL 16、Docker 命名卷。

**需求依据**：本次对话已确认的纯 Docker 部署、定期预拉取、手动部署、升级前备份和失败回滚，见下方约束与行为表。

## 全局约束

- 适用于使用 `johnnyrong/inkframe` 的 Hub 部署。源码构建版保留原部署方式。已有实例先按原流程部署包含此功能的版本，再启用更新组件。
- Docker socket 只挂载到 `updater`。内部 API 不发布宿主机端口，应用使用独立共享密钥调用固定操作。Web 会话和同源验证是修改操作的前提。
- `updater` 通过独立 Compose 覆盖文件和 profile 启用。定期检查开关位于 Admin「系统更新」，首次启用 updater 时默认关闭。开关保存在 updater 的持久状态中，保存后立即生效。检查间隔默认 360 分钟，部署方可通过正整数 `UPDATE_CHECK_INTERVAL_MINUTES` 调整。
- 定期任务只查询版本和预拉取。Admin「检查更新」只查询。Admin「升级」确认后才开始部署；无需定时部署窗口。
- 自动发现目标为高于当前版本的最高正式 `vMAJOR.MINOR.PATCH`。忽略预发布、`latest`、SHA 标签及同版本重推。目标版本和摘要一起确认，升级全程按摘要操作。
- 只重建当前 Compose 项目的 `app`；PostgreSQL 和上传文件继续使用原命名卷。支持当前单机单应用写入的 Hub 部署，外部写入者须先停写。
- 备份可验证后才切换；维护窗口覆盖停写、备份、部署与验证。执行失败且可能写过数据时，恢复同一快照中的数据库和上传文件。恢复失败时保持维护状态并保留备份。
- 项目名、Compose 文件顺序、环境文件和镜像覆盖文件固定，供更新器与日常运维共用。数据库凭据、内部密钥、完整环境及原始命令输出不返回给网页。
- 实施与回滚演练使用独立 Compose 项目、独立卷和测试端口。生产更新由管理员通过后台明确触发。

## 行为表

| 操作 | 查询 Docker Hub | 拉取镜像 | 备份并部署 |
| --- | --- | --- | --- |
| 未启用 updater | — | — | 沿用现有 Compose 流程 |
| Admin 开启定期检查后 | 按配置间隔检查 | 有较新的正式版时预拉取 | — |
| Admin「检查更新」 | 是 | — | — |
| Admin 确认升级 | 刷新并核对所确认的版本与摘要 | 必要时补拉 | 是 |
| Admin 确认升级且迁移兼容性未知或存在不兼容 | 同上 | 同上 | 先显示风险并要求明确再次确认 |

## 文件与职责

| 文件 | 职责 |
| --- | --- |
| `docker-compose.hub.yml` | Hub 部署主体和镜像默认版本 |
| `docker-compose.updater.yml`、`docker/updater/Dockerfile` | 可选服务、数据挂载、内部网络与更新器镜像 |
| `.github/workflows/docker-publish.yml`、`Dockerfile` | 发布应用版本和更新器镜像；写入发布兼容性元数据 |
| `updater/releases.js`、`updater/docker.js` | 发现、固定和拉取镜像；以固定项目参数调用 Docker / Compose |
| `updater/state.js`、`updater/backup.js`、`updater/jobs.js`、`updater/server.js` | 状态持久化、备份恢复、升级事务及内部 API / 调度 |
| `src/updates/client.js`、`src/updates/maintenance.js`、`src/routes/updates.js`、`src/server.js` | Admin 接口、会话与同源校验、应用维护入口 |
| `public/admin/index.html`、`public/admin/admin.js`、`public/admin/admin.css` | 系统更新面板 |
| `.env.example`、`README.md` | 启用、运维、恢复、维护时间和备份清理说明 |
| `test/updater-*.test.js`、`test/fixtures/updater/` | 单元测试和独立 Compose 恢复演练 |

## 优先评审场景

1. 分页较旧、标签乱序、同版本被重推或确认后摘要变化。任务 1、4。
2. 应用镜像更新之后，管理员用相同 Compose 命令重启。任务 2、6。
3. 数据库已迁移、上传已部分恢复或磁盘写满。任务 3、6。
4. 更新器在切换、健康检查、恢复或解除维护中途重启。任务 4、6。
5. 管理员重复提交、CLI / MCP 令牌访问、跨站请求、后台在重启阶段暂时断线。任务 4、5。

## 任务 1：发现正式版本并固定目标镜像

**接口**：`findRelease({ currentVersion, platform }) -> Release | null`；`prepareRelease(release) -> PreparedRelease`。其中 `Release` 记录 `version`、`digest`、`publishedAt`，`PreparedRelease` 再记录 `imageId` 和 `compatibility`。

- [ ] 在 `test/updater-releases.test.js` 建立模拟分页。断言以数值比较版本、选中跨页最高正式版本、跳过预发布及同版本重推；Hub 超时或限流保留上次结果并报告检查失败，目标缺少部署平台镜像时报告不可部署。
- [ ] 运行 `node --test test/updater-releases.test.js`，确认新用例先失败。
- [ ] 实现 `updater/releases.js`。查询指定 Docker Hub 仓库；只跟随受信任的同源分页；通过 Registry 解析标签摘要，验证当前部署平台。版本来源以运行容器实际镜像的 OCI 标签为主，缺失时仅接受可核对的现有正式版本引用。无法识别时暂停升级并显示原因。
- [ ] 解析发布镜像的 OCI 兼容性标记。由发布方声明经过验证的来源版本范围，覆盖跳版本场景。缺失或不匹配时归为未知；已知不兼容可由发布方明确标记。此信息经固定摘要对应的镜像取得，Admin 风险确认绑定该摘要。
- [ ] 重跑测试，并用一个公开测试镜像核对标签解析、镜像平台和按摘要拉取；成功行为不得触发容器重建。

## 任务 2：组装可选 Compose 更新器

**接口**：`inspectDeployment() -> Deployment`、`setAppImage(imageRef)`、`stopApp()`、`recreateApp()`、`waitAppHealthy({ expectedImageId, timeoutMs })`。

- [ ] 在 `test/updater-docker.test.js` 固定项目名、Compose 文件顺序和作用范围。断言拒绝身份不符的容器、源构建模式、多副本和非本项目卷；镜像持久化后，全量 Compose 配置仍引用目标摘要。
- [ ] 运行 `node --test test/updater-docker.test.js`，确认新用例先失败。
- [ ] 新增 `docker-compose.updater.yml` 和 `docker/updater/Dockerfile`。发布独立多架构 updater 镜像，内含 Node、Docker CLI / Compose 插件和归档工具。复用现有 PostgreSQL 16 容器内的数据库客户端工具。为 updater 配置 Docker socket、只读基础部署文件、读写更新状态和备份卷、受控上传卷访问；app 只读挂载独立维护标记目录。备份和状态目录只交给 updater。
- [ ] 固定以基础 Hub 文件、更新器覆盖文件和持久化镜像覆盖文件的顺序运行 Compose。部署首次初始化一个空镜像覆盖文件；之后以原子替换写入应用摘要。更新器与管理员通过同一项目名、同一绝对部署目录及同一文件栈操作；写入镜像覆盖文件后先用 `compose config` 校验。使用固定参数调用 CLI，不拼接 shell 或接收用户提供的命令。
- [ ] 固定只对 `app` 执行 `up -d --no-deps --pull never app`。检查容器所属项目、服务名、镜像 ID 和健康状态；原容器和最终容器必须使用原上传卷。升级前保留可用的旧镜像，回滚时使用记录的旧摘要并核对镜像 ID。
- [ ] 修改发布工作流，保留既有应用标签发布，并在功能上线版本发布配套的 updater 镜像。通过 `docker compose config --quiet` 检查基础配置及启用 profile 的配置；重跑单元测试，在测试栈验证内网 API 无外部端口且 app 无 Docker socket。

## 任务 3：一致性备份与可重试恢复

**接口**：`createBackup({ jobId, deployment }) -> BackupManifest`；`verifyBackup(manifest)`；`restoreBackup(manifest)`。快照清单记录前后版本、旧镜像摘要与 ID、数据库和卷身份、时间、归档尺寸与 SHA-256。

- [ ] 在 `test/updater-backup.test.js` 加入截断、空间不足、清单摘要不一致及文件恢复中断场景。断言失败的快照始终不可用于切换；中断后可从完整快照重新恢复；新版才创建的数据库对象和上传文件能被清除。
- [ ] 运行 `node --test test/updater-backup.test.js`，确认新用例先失败。
- [ ] 实现应用维护标记。在 `src/updates/maintenance.js` 提供 `createMaintenanceMiddleware({ markerPath })`，在 `src/server.js` 将其放在业务路由和上传处理中间件之前。标记存在时，新业务请求返回 503。应用在 Docker 停止时停止接收新请求并给已进入的请求有限时间完成，更新器确认旧 app 已退出后再备份数据库和上传卷。验证新版启动期间同一标记继续封锁对外业务请求，`/api/health` 仍可检查数据库连接。若旧版不支持排空协议，由停止旧容器保证备份期间无应用写入。
- [ ] 实现 `updater/backup.js`。使用 PostgreSQL 16 的 `pg_dump -Fc`，保留上传卷的路径、权限和属主。先写临时备份目录；校验退出状态、归档可读和文件 SHA-256，全部成功后发布快照清单。备份保持在独立持久卷，记录可用空间与错误，避免写满后进入切换。
- [ ] 新版可能改写数据时，先停新版。用干净的数据库恢复目标替换受影响的应用数据库，执行 `pg_restore --exit-on-error --clean --if-exists --create --dbname postgres`；在恢复前核实数据库归属和范围，保留原数据库名、所有者与应用连接配置。恢复上传卷时按完整替换语义处理，保留原卷身份；对归档路径和符号链接作安全校验。从首次恢复写入起保留维护标记，直至数据库、上传卷和旧镜像都恢复并通过验证。
- [ ] 重跑单元测试。用 PostgreSQL 16、真实上传测试文件和实际备份工具在独立栈做往返验证，核对数据库记录、文件内容、属主和权限。备份说明明确验证归档和实际恢复演练的区别。

## 任务 4：持久化任务、定期预拉取和故障处理

**接口**：`check({ prefetch }) -> CheckResult`；`submitUpgrade({ version, digest, baseline, acknowledgeRisk, requestId }) -> { jobId }`；`getStatus() -> UpdateStatus`；`setCheckSettings({ scheduledCheckEnabled }) -> CheckSettings`；`resumePendingJob()`。状态与设置响应包含 `scheduledCheckEnabled` 和 `intervalMinutes`。

- [ ] 在 `test/updater-jobs.test.js` 模拟定期检查、手动检查、标签变动、双击、备份失败、健康超时及各阶段进程重启。断言开关默认关闭、启停无需重启且重启后保留、关闭后不再发起下次轮询且手动检查正常，定时任务永远不进入部署，重复请求返回原任务，备份失败不启动新版，解除维护前已持久化最终版本。
- [ ] 运行 `node --test test/updater-jobs.test.js`，确认新用例先失败。
- [ ] 实现 `updater/state.js` 和 `updater/jobs.js`。使用原子写入记录 `queued → preparing → maintenance → backup → switching → verifying → succeeded`，以及风险确认分支 `awaiting_confirmation`，以及 `rolling_back → rolled_back / recovery_required`。每项破坏性动作先持久化执行意图。更新、检查及恢复串行，运行中返回当前任务；同一个 `requestId` 重送时去重。
- [ ] 手动部署前匹配确认的 `version + digest`、当前基线及兼容性。标签变动、新版本替换候选或当前基线变化时请求重新确认。请求入队后在后台准备镜像和读取兼容性标记。未知或不兼容时，任务进入 `awaiting_confirmation`；同一任务、基线和目标摘要的再次确认带 `acknowledgeRisk: true` 才继续。
- [ ] 备份失败时直接启动并验证未被替换的旧版；启动新版之前记录可能写入数据的状态。验证新版时核对实际镜像 ID 和数据库健康；写入成功状态后解除维护。成功与解除维护之间发生重启时，仅恢复解封；切换或恢复中的状态不明确时按快照回滚。回滚失败时提供由宿主机执行的 `docker compose … exec updater node updater/server.js recover <jobId>` 重试入口，由 updater 内部 API 接管该任务；保持维护状态，禁止继续升级。
- [ ] 实现 `updater/server.js` 的内部状态、设置、检查、升级和恢复接口与定时任务。启动时读取持久开关。保存开启后按配置间隔调用 `check({ prefetch: true })`，保存关闭后取消后续轮询，正在执行的检查或预拉取允许完成。Admin 查版固定调用 `check({ prefetch: false })`。依赖异常时记录错误并延迟到下次检查。
- [ ] 重跑任务测试，验证状态写入、标记解除、恢复重试和镜像覆盖文件一致性。

## 任务 5：接入 Admin 更新面板

**接口**：`GET /api/admin/updates`、`PUT /api/admin/updates/settings`、`POST /api/admin/updates/check`、`POST /api/admin/updates/deploy`。设置提交 `{ scheduledCheckEnabled: boolean }`，保存成功后返回生效设置。部署提交 `version`、`digest`、`baseline`、`acknowledgeRisk`、`requestId`，成功返回 `202` 和 `jobId`。

- [ ] 在 `test/updater-admin.test.js` 加入未启用、无会话、CLI / MCP API 令牌、跨站请求、冲突候选和 updater 不可达用例。断言无效请求无法调用 Docker 操作，更新功能失败不会影响管理文章等既有 Admin 操作。
- [ ] 运行 `node --test test/updater-admin.test.js`，确认新用例先失败。
- [ ] 实现 `src/routes/updates.js` 与 `src/updates/client.js`，接入既有 Admin 会话校验。操作只允许登录后台的管理员；修改请求校验同源，利用应用的可信公开来源配置处理 Nginx 反代。内部接口用独立密钥鉴权，状态仅返回允许公开给管理员的字段。
- [ ] Admin 展示「定期检查更新」开关、检查间隔、当前版本、候选版本、是否已预拉取、最近检查和升级状态。开关以服务器保存结果为准，保存失败时显示原值和错误；关闭开关时「检查更新」仍可操作。升级前显示维护中断和备份说明；兼容性未知或不兼容时需要额外明确确认。动作提交后保留任务 ID，应用重启访问短暂失败时恢复后继续查询并显示升级、回滚或需人工恢复结果。
- [ ] 运行 `npm run check` 和相关测试。手动验证 Admin 在较窄屏幕、未启用更新器及重启恢复后的显示和按钮状态。

## 任务 6：整栈演练与交付说明

- [ ] 在 `test/fixtures/updater/` 准备隔离的 PostgreSQL 16、旧 app、健康新版和故意迁移后启动失败的新版。测试应用记录和一张图片使用固定内容；另准备稳定、预发布、同版本重推和不存在平台的镜像候选。
- [ ] 执行端到端演练：从 Admin 启闭定期检查，验证保存无需重启、重启后设置保留；定期预拉取后 app 容器 ID 保持，关闭后手动查版仍可用且不拉取，Admin 手动升级后 app 更新且 PostgreSQL 容器 ID 不变；用完整文件栈再次执行 Compose，确认升级仍生效。
- [ ] 注入备份失败、健康超时、迁移后失败、更新器在切换和恢复中重启。逐项检查旧版恢复、实际数据库行和上传文件字节一致、失败期间持续阻止新写入。故意令回滚失败一次，确认维护标记、备份和恢复任务都可用。
- [ ] 记录维护开始到重新开放的实测时间，分别包含一次正常升级和一次完整回滚；数值仅适用于演练环境。
- [ ] 更新 README 和 `.env.example`。提供存量升级后首次启用、完整 Compose 命令、在 Admin 开关定期检查、后台手动查版与升级、禁用 updater、备份导出和手动恢复示例。停留在恢复失败状态时，Admin 随站点一起保持维护，管理员通过 Compose 重试恢复。默认保留备份并公布实际目录及占用，说明管理员如何清理已完成任务的旧备份。
- [ ] 验收运行 `npm run check`、`node --test test/updater-*.test.js`、现有项目测试及所有独立 Compose 场景。测试退出后清理测试容器和测试卷；核对无生产状态变更。

## 实施参考

- [Docker Compose up](https://docs.docker.com/reference/cli/docker/compose/up/)
- [Docker daemon socket 访问控制](https://docs.docker.com/engine/security/protect-access/)
- [PostgreSQL 16 pg_dump](https://www.postgresql.org/docs/16/app-pgdump.html)
- [PostgreSQL 16 pg_restore](https://www.postgresql.org/docs/16/app-pgrestore.html)
