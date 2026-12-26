# Windows .2 → .3 安装版验收（待独立审查的专项方案）

状态：仅准备了离线校验契约与执行清单，尚未触发 Windows 工作流、下载安装包或安装运行。不得据此发布 .3。此目录不是现有安装验收入口，不改变旧 `installed-ui/request.json`、发布门禁或生产代码。

## 固定输入

- 公开 [v0.1.0-desktop.2](https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2) 对应源码 `bcf357282a6d21dd67348aef40ec8682ffb6589a`。
- .3 候选 `98843a4d84ed279d2432016bdc7f49ed57298834`：[完整门禁 run 51800790788](https://github.com/offercontext/offerPilot/actions/runs/51800790788)，attempt 1；30/30 jobs、24/24 pytest 分片通过。安装包 artifact 17854983203，2027-01-08 14:57:03 UTC 到期；完整门禁证据 artifact 17865726841，2027-01-01 18:32:51 UTC 到期。不能替换为最新 master 安装包。
- 双方安装包及候选 ZIP 散列、候选 run/attempt/head/artifact 身份见 [contract.mjs](contract.mjs)。已于 2026-12-26 读回官方发布和运行元数据，符合契约；散列是发布/构建端记录，未独立下载验证文件。

离线执行：`node --test desktop/installed-upgrade-review/contract.test.mjs`。测试覆盖精确 pin、错误 attempt/失败门禁/过期/错包/字节改变、档案丢失/重复/改写等反例。不代表已使用实际安装器。

## 隔离及安全约束

1. 采用单次、独立的 hosted Windows runner，限 `windows-2022`、GitHub-hosted、全新测试用户工作区，无真实账号、模型 API key 或数据。与 [历史原生安装版验收](https://github.com/offercontext/offerPilot/actions/runs/43149744960) 类似，但旧 workflow 不复活；旧测试固定 .1 不可直接重用。若无合适独立环境或审查失败，停止。
2. 新 workflow 仅由精确测试分支和测试路径触发，无 PR、发布、部署、写令牌或 Secrets；仅 contents/actions read，checkout 不持久化 Git 凭据，固定经过审查的 actions 与现有 `installed-ui/package-lock.json`。不重建、全量门禁不重复运行。单 job 有限时长，不自动重试。必须先审查实际 workflow 和启动脚本再激活。
3. 先使用 pin 契约验证 run、artifact、release、精确 tag 指向，下载 ZIP 后校验字节散列，再提取匹配唯一名称的 EXE 并验证散列；.2 也先校验 EXE。不能使用第三方下载源、放宽散列检查或替换已过期包。
4. 执行前必须确认 runner 真正为一次性托管环境：当前用户真实 APPDATA 中不存在 OfferPilot Desktop，HKCU/HKLM 无注册安装，未有相关进程；拒绝已有安装。只创建 RUNNER_TEMP 下唯一安装目录，采用项目已有的签名状态不变的 current-user NSIS 安装方式；不关闭 UAC/SmartScreen、安全产品或 Electron sandbox，不写入 Windows 用户其他数据目录。出现安装冲突、失败或无法确认退出，停止；不清除现有用户配置、不用模糊名称强杀进程。
5. 先核对已安装 EXE 路径、包内 package.json 版本、main/preload 对应 pin 的源码，以及 Electron `app.isPackaged`、实际 `process.execPath`、真实 profile。Playwright debug-assisted 启动需 `chromiumSandbox:true, bypassCSP:false`；检查 owner renderer sandbox、contextIsolation、webSecurity、nodeIntegration false；不改 fuse、CSP 或 auth，不注入认证数据。启动失败就保留阶段结果。普通快捷方式启动、操作系统安全提示不因该方式验收。

## 必经的真实界面路径

以下定位基于两个固定源码快照核对，实际渲染与操作尚未验证。只写唯一虚构记录，不发送投递或调用模型。

| 阶段 | 界面、动作和断言 |
| --- | --- |
| A. .2 启动 | 真实安装、版本、路径和工作区身份通过；确认界面主导航出现。 |
| B. 建立简历 | 素材库 → 简历 → 新建空白简历；标题 `Upgrade QA Synthetic`，姓名使用虚构标记，技能填 `合成技能标记 20261226`，保存；记录真实返回的 resume ID。 |
| C. 建立投递 | 今日 → 概览 → 添加第一个投递；虚构公司/岗位，JD 原文选择现在填写／粘贴 JD，原文 `合成 JD 只读 20261226`；核对并检查重复 → 确认保存。核对真实 POST 响应、详情与唯一应用 ID；进入投递列表确认唯一行。 |
| D. 冻结 | 在应用详情的“本次投递材料”选定上一步真实简历：“选择简历” → “选择本次投递的简历” → “用于本次投递”；核对正文与 JD、确认勾选实际投递（仅测试标记）→ “确认已投递并归档”。等待服务端成功；与 UI 中“查看档案”打开的 `submission-archive-record` 对照，核对唯一档案 ID、原文和技能。 |
| D2. 区分当前版和归档（对照） | .2 保持相同简历 ID，通过正常简历编辑 UI 将唯一技能 `合成技能标记 20261226` 替换为 `合成技能更新后 20261226`，保存但不重新归档。重新打开当前简历核对仅新标记；在同一投递档案核对仅旧标记、档案 ID 与 D 的冻结字段一致。若此路径无法可靠执行，单独记录该对照未覆盖，不称已验证新旧版本区分。 |
| E. 退出和备份 | 从真实界面退出（不能仅关闭窗口留在托盘），核实已记录的 main/backend 进程与端口全部关闭。在唯一 synthetic profile 的离线副本保留备份，原 profile 不修改；记录文件存在和散列，不上传数据库或配置。 |
| F. 升级 .3 | 只在同一测试安装目录/同一 profile 安装精确候选；确认包内版本已变、实际路径/Profile 没有改变。进入投递列表搜索唯一记录，精确同一 ID；查看同一档案，完整 JD 与旧简历标记可见；如果 D2 成功，再打开当前简历验证相同简历 ID 仅包含新标记，归档仅包含旧标记。 |
| G. 再次打开 | 正常退出且进程已停，重启 .3，重复 F 的只读核对（包括已执行的 D2 新旧标记对照），不创建新记录。禁止旧 .2 重新打开已升级的数据。 |
| H. 新功能对照（独立新夹具） | 另建虚构岗位与简历，不修改升级档案；JD “另需 Kafka，熟悉 Java，或 Python 任意一种。”，Java 有实际经历、无 Kafka 证据时需核对唯一 Kafka 硬缺口；补充 Kafka 实际项目后不得保留缺口。只针对候选包含的修复，不将后续 master 的括号任选修复算入 .3。 |

源码参考：两个快照的 `web/src/components/AddApplicationForm.tsx`、`web/src/features/submissionPlan/SubmissionCard.tsx` / `PlanDialog.tsx` / `Checks.tsx`、`web/src/features/interviewReadiness/SavedSubmissionMaterials.tsx`；历史 `desktop/installed-ui/smoke.mjs` 的退出和列表定位、[历史原生导出测试](https://github.com/offercontext/offerPilot/blob/9d422d14c7722ca9b3d9186d0f3313bf392a4e30/desktop/resume-export-native/run.mjs) 的实际安装器与 UI 操作。

D/F/G 各自的 UI 档案打开后，通过相同已安装 renderer 的正常应用读取接口 `GET /api/applications/{id}/submission-snapshots` 核对原始成功响应（不打印响应正文、凭据、请求头）。调用 `frozenArchive` 只保留稳定字段，比较 D/F/G 必须全部相同，源材料的派生状态或 .3 新客户端 workspace 注解不参与冻结内容比较。D2 与其后的当前版/归档对照参考 [旧版归档回归测试](https://github.com/offercontext/offerPilot/blob/bcf357282a6d21dd67348aef40ec8682ffb6589a/tests/test_submission_plan.py#L82-L101)：源码测试编辑当前简历后历史快照仍保留原技能。仅证明源码测试的预期，不是安装迁移实测。不能用直接写 DB、mock HTTP、复制 .3 记录模拟 .2 升级或只检查文字截图代替。

## 分开记录验收结论

每个阶段独立记录通过/失败/未执行、包版本及已实际重算散列、debug-assisted 启动方式、单条虚构记录身份、UI 断言及 D/F/G 对照结果。仅上传白名单合成截图和去敏收据，不上传完整用户目录、后台日志、数据库、配置、WebSocket/debug token 或 API 内容。任一必经阶段失败就不宣称升级通过；如只能运行 .3 fresh install，单列其结果，升级仍未验收。实际普通用户的 SmartScreen、UAC、快捷方式正常启动、真实资料兼容与全部业务功能不在这次自动验收保证范围内。须另行对齐发布，保持当前下载入口 .2。
