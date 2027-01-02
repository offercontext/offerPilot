# 投递、JD 与日程地图

[返回业务总图](README.md) · [材料与简历](materials.md) · [工作台与提醒](workbench-automation.md)

核对基线：2026-10-28，`454af3d7`。以下是源码导航与当前行为，不代表线上或发布验收。需求以 [AGENTS §4](../../../AGENTS.md#4-事实源) 为准。

## 1. 业务分流

| 用户说法 | 对象与边界 | 前端入口 |
|---|---|---|
| 新建投递、重复岗位、看板阶段 | `Application`；重复提示与创建幂等分开 | [AddApplicationForm](../../../web/src/components/AddApplicationForm.tsx)、[ApplicationDetail](../../../web/src/components/ApplicationDetail.tsx)、[applications service](../../../web/src/services/applications.ts) |
| 岗位描述变了、历史 JD | `ApplicationJDVersion`；追加版本，不覆盖历史 | [JD service](../../../web/src/services/applicationJdVersions.ts) |
| 笔试、测评、面试、截止、日历 | `ApplicationEvent`；`event_type + subtype + tags`，测评是 written_test 的 subtype | [events](../../../web/src/services/events.ts)、[calendar](../../../web/src/services/calendar.ts) |
| 当时投了哪份简历、反馈、结果 | `ApplicationSubmissionSnapshot` 与 `ApplicationOutcome`；不是实时简历或 Application 状态 | [ApplicationOutcomeDrawer](../../../web/src/components/ApplicationOutcomeDrawer.tsx)、[outcomes service](../../../web/src/services/applicationOutcomes.ts) |
| 跟进邮件、感谢信草稿 | 前端根据已选事实生成的可编辑文案；无发送接口 | [ApplicationCommunicationDraftPanel](../../../web/src/components/ApplicationCommunicationDraftPanel.tsx) |

## 2. 创建和版本链

2026-12-13 V9。新建表单可直接粘贴或读取单个 UTF-8 TXT / MD 文件（最多 60,000 字节）。[jobFields](../../../web/src/lib/jobIntake.ts) 仅建议有明确标签的公司、岗位和独立链接。用户改过的字段优先。岗位链接不会自动成为 JD 来源。识别在本地完成，导入和查重均不创建记录。见[录入回归](../../../web/src/components/AddApplicationForm.test.tsx)。

保存后打开概览。用户选择「保存并查看匹配」时，[AppShell](../../../web/src/layout/AppShell.tsx) 只把此次打开的投递和回执 JD 版本交给 [ApplicationDetail](../../../web/src/components/ApplicationDetail.tsx)。进入图谱前核对当前版本和可用简历。更换岗位、版本冲突或恢复未知请求时不自动打开图谱。看板从待投递移到已投递时，选择「仅更新进度」只走原状态更新，选择「先核对投递材料」只打开对应岗位，后续走[材料核对](materials.md#23-本次投递材料)，没有中间阶段写入。见[拖动与确认回归](../../../web/src/components/KanbanBoard/kanbanPilotDrop.test.tsx)。

1. `GET /api/applications/creation-context` 获取创建范围；`/duplicates` 只供用户判断。前端恢复见 [applicationCreationRecovery](../../../web/src/services/applicationCreationRecovery.ts)。
2. [api.py](../../../src/offerpilot/api.py) `create_application` → [ApplicationCreationService.create](../../../src/offerpilot/repositories/application_creation.py)：校验请求身份后，同事务保存投递、可选首版 JD 与创建回执。
3. 同 key 同请求恢复回执；不同输入不能复用旧 key。网络结果未知先查询/恢复原请求，不能靠重复点击换 key。
4. 后续 JD 通过 `create_application_jd_version` → [ApplicationJDService.create_version](../../../src/offerpilot/repositories/application_jd_versions.py) 追加；新请求携带 `expected_current_version_id`，旧指针冲突。
5. JD 分析、岗位匹配、准备建议和材料生成各自关联该版本；JD 更新后的来源失效要到消费方检查，见[材料](materials.md)、[岗位匹配](opportunity-offers.md)、[面试](interview.md)。投递概览的「与你的匹配情况」按当前已确认 JD 版本打开[个性化岗位图谱](opportunity-offers.md#11-个性化岗位决策)。

2026-10-29 外部 MCP 的投递维护经 [business.prepare/recheck/execute](../../../src/offerpilot/external_agents/business.py) → `ApplicationsRepository.bind(session)`。创建只接收基础信息，不含 initial JD/HTTP intake receipt/重复提示，外部请求表同事务提供幂等。关闭原因与不可重开规则保持；软删除预览关联表数量及摘要，确认前新增/修改关联记录即冲突。入口和验证见[接入说明](../external-agent-mcp.md)、[业务回归](../../../tests/test_external_agent_business.py)。

依据：[可靠单次录入 ADR](../decisions/0006-reliable-single-application-intake.md)、[JD 版本设计](../../superpowers/specs/2026-08-05-application-jd-versions-design.md)。设计文档保留历史状态，字段以当前代码和测试核对。

2026-12-12 界面优化补充。看板及岗位概览通过 [nextApplicationSchedule](../../../web/src/components/KanbanBoard/nextSchedule.ts) 读取所属投递的有效安排，忽略取消、完成及已结束的日程。概览区分正式面试和自定义事项。已投递的跟进按钮由 `ApplicationDetail.openScheduleForm` 向 `ScheduleEventForm` 传入 `initialType=custom`。笔试阶段优先展示已有笔试详情，调整时间编辑原日程，另建操作明确创建新笔试。保存与返回继续走原日程导航恢复链。

## 3. 生命周期与关联写入

[模型依赖清单](../../../src/offerpilot/models.py) `APPLICATION_FOREIGN_KEY_MODELS` 包含选用记录 `ApplicationSubmissionPlan`。[条件撤销](../../../src/offerpilot/repositories/applications.py)、[补偿检查](../../../src/offerpilot/pilot_runtime/compensation.py)和 [MCP 删除预览](../../../src/offerpilot/external_agents/business.py)共用此边界。见[外键穷举](../../../tests/test_conditional_delete_repositories.py)与[批准前后更新选用记录](../../../tests/test_external_agent_business.py)。

收录时间 `applied_at` 仍用于兼容 API 及新增岗位统计。首次标记已投递使用 `first_applied_at`，详情、日历、CLI、Pilot 证据卡和[工作台](workbench-automation.md)均不从收录时间推断。跳过该阶段时允许为空。已归档材料使用 `submitted_at`，补存档案不覆盖已有首次阶段时间。见[日历测试](../../../tests/test_calendar_api.py)。

| 动作 / 症状 | 调用位置 | 关键边界与观察点 |
|---|---|---|
| 关闭后改回阶段、阶段时间异常 | [ApplicationsRepository.update_full](../../../src/offerpilot/repositories/applications.py) | 当前 closed 是不可重开终态；首次关闭原因、首次阶段时间与后续编辑时间分开检查 |
| 删除后关联内容是否可见 | `ApplicationsRepository.delete` / `delete_if_matches` | 软删除父投递；撤销创建还检查原快照和新增关联业务，不能抹掉后续工作 |
| Agent 操作错投递 | `list_applications_scoped`、[ApplicationEventsRepository](../../../src/offerpilot/repositories/application_events.py) 的 scoped 方法 | 授权范围进入最终 SQL；请求的 application_id 不构成授权；参考[工具作用域](pilot-runtime.md) |
| 删除日程后笔记消失或仍绑定 | `ApplicationEventsRepository.delete_application_event_scoped` → `_delete_application_event_owned` | 同事务解绑笔记、增加修订号并删除事件；同一所有权条件覆盖两种修改 |
| 日历有事项，今日待办没有 | [api.py](../../../src/offerpilot/api.py) `get_calendar` 与 [提醒候选](../../../src/offerpilot/proactive/candidates.py) | 日历事件列表和具备时间/状态资格的候选不同，继续按[提醒地图](workbench-automation.md)查 |

事件基础接口为 `/api/application-events`，不是长期兼容 `/events`；面试问答的事件嵌套路由见[面试地图](interview.md)。

## 4. 归档、反馈与沟通草稿

2026-12-13 增量（`54318c53` 加本次改动）。[本次投递材料](materials.md#23-本次投递材料) 经 [SubmissionPlanRepository.write](../../../src/offerpilot/repositories/submission_plans.py) 显式确认后，复用下方 `create_snapshot(export_only=True)`。同时关联快照、写入带 `submission_snapshot` 标签的已完成事件，只将待投递推进到已投递。来源变化查 `_snapshot_view` 保存的标题与导出字段比较。已有手动归档和 Pilot 继续走原入口。多份简历或多条档案需显式选择，见[档案交互回归](../../../web/src/components/ApplicationOutcomeDrawer.test.tsx)。

`create_application_submission_snapshot` → [ApplicationOutcomesRepository.create_snapshot](../../../src/offerpilot/repositories/application_outcomes.py) 冻结简历/JD/可选材料包与正文摘要；后来改源不重写历史。`create_outcome` 要求快照和可选日程属于同一投递，只追加结果，不自动改变投递阶段。

2026-11-28 策略跟进增量：从一条真实初筛未通过结果出发，由 [ApplicationOutcomeDrawer](../../../web/src/components/ApplicationOutcomeDrawer.tsx) 的历史卡打开 [ApplicationStrategyPanel](../../../web/src/components/ApplicationStrategyPanel.tsx)，先确认一个改法，再确认其他投递所用的准确归档，最后显式选择同档案同阶段结果及保留/修改/放弃。[策略 API](../../../src/offerpilot/application_strategy/api.py) `register_application_strategy_routes` → [ApplicationStrategyRepository](../../../src/offerpilot/application_strategy/repository.py) → [证据归属](../../../src/offerpilot/repositories/application_strategy_evidence.py)。查询只返回结果事实和档案标签，不返回简历/JD/材料正文；写事务同时校验阶段和不可替换的来源，只保存改法、决定与哈希回执，不回写投递档案、不调用 Pilot、不推断拒绝原因。错档、其他阶段或未发生的记录不可作为证据；来源不可用时读/重放失败。档案及日程选项和历史展示精确 ID、按当地时区显示的时间及面试轮次，不按文本猜来源。验证入口：[真实 SQLite 与 HTTP](../../../tests/test_application_outcomes_repository.py)、[迁移](../../../tests/test_application_outcome_migrations.py)、[全局认证](../../../tests/test_auth_api.py)。

[buildApplicationCommunicationDraft](../../../web/src/lib/applicationCommunicationDraft.ts) 只用选中的档案、面试结果、可选日程和用户填写的亮点生成跟进/感谢文案。草稿和证据共用日期投影：投递档案、结果的旧无时区值按确认的 UTC 契约解析，关联日程必须有 RFC3339 时区；按浏览器命名时区在实际时间点取日历日期，不猜测无效值。复制到剪贴板不代表邮件发送，也不创建后台任务。来源失效后旧草稿的 UI 清理在 `ApplicationCommunicationDraftPanel`。

依据：[结果反馈设计](../../superpowers/specs/2026-08-12-application-outcome-feedback-design.md)、[沟通草稿设计](../../superpowers/specs/2026-08-12-application-communication-drafts-design.md)。

界面将保存档案、沟通草稿、记录结果、历史记录分成四个任务页。切换只控制已挂载内容的显示，仍由各自表单和原请求标识持有写入及恢复状态。

### 4.1 求职策略复盘

2026-12-13 基于 `3e7ca3ed` 加本次改动核对。今日 → 数据分析 → [StrategyReview](../../../web/src/features/strategyReview/StrategyReview.tsx) → [readStrategyReview](../../../web/src/services/strategyReview.ts) → [get_strategy_review](../../../src/offerpilot/application_strategy/api.py) → [read_review](../../../src/offerpilot/application_strategy/review.py)。这是跨岗位的只读复盘。已有单次初筛改法跟进继续通过上节的历史记录处理。

- `GET /api/application-strategy/review` 使用全局认证和策略接口的同源检查。按请求时点向前 30 天、90 天或全部时间读取，两条批量查询共享 SQLite 读事务。只取必要编号、日期、结果分类、反馈标签和关联标记，不回传简历、JD、反馈、笔记或复盘正文。
- 档案按实际投递时间计入。结果按发生时间计入，要求同投递同档案且不早于投递。早期投递本期有结果时保留来源，不增加本期投递数。结果为追加记录，未记录、暂无回复、主动退出和未通过分别展示。面试只计已到安排时间并标记完成的面试事件，笔记须同时匹配投递和事件，不根据时间猜测所用简历。
- [deriveReview](../../../web/src/features/strategyReview/review.ts) 仅使用当前可见岗位，按当前岗位名称筛选，切换时段保留已选岗位。重复主题须同阶段至少两个岗位的未通过记录有反馈原文及同一具体标签。同公司同岗位且填写了同一条有效岗位链接，只按一个岗位计；不同链接不归并，也不按标题猜测，不改变原始投递、档案和结果的条数。同一岗位同阶段有冲突记录时不计入重复主题。先按涉及的岗位数排序，并列时优先展示较新的反馈。标签仅供核对，不推断原因、录用概率或自动改状态。待跟进建议只取同一档案同一阶段最新的明确暂无回复记录（面试须为同一明确事件）；相同发生时刻只展示稳定代表，不将记录 ID 当成事件顺序；已被后续实际投递覆盖的不作为本次行动依据，但历史结果全部保留。
- [EvidenceDialog](../../../web/src/features/strategyReview/EvidenceDialog.tsx) 在用户点开后按所属投递读取档案或结果，核对原记录身份、已知面试事件和完整时间精度；切换或选中来源失效时取消请求，并不显示旧反馈。仅确认匹配的档案可进入[投递版模拟面试](interview.md#21-投递版模拟面试)。复盘手动刷新，不因重连卸载进行中的回答。 面试阶段的重复建议可显式进入档案选择，只展示支撑该建议的去重档案；点选后仍通过同一身份校验和既有练习入口，不把标签当成失利原因，不自动开始、写入或选最新档案。 技术深度和系统设计的面试复盘建议分别传入验证效果、关键路径与故障恢复的首问重点；用户在选中投递经历后可取消重点、恢复普通追问。系统设计问题要求区分亲历和假设，不假定发生过实际故障。无共同反馈时先选一份档案或回忆一道笔试题；仅在有记录时比较两次追问或应用原时间限制。

- 单条面试反馈可显式生成 AI 学习建议：原文核对后才允许请求，服务按投递、档案、简历/JD 版本、结果、事件、完整时间及原文再次核对，且生成后复核。只将被选反馈交给已配置模型，不发送其他结果、投递详情、简历、JD 或私人笔记；返回原文引句、目标、一道练习题及自我核对方法。建议只预览，不保存、不改变记录、不自动进入模拟面试，也不从单条反馈推断趋势。用户可显式开始专项练习草稿；再次读取同一反馈、档案身份及工作区后，保留原建议的目标、题目、自我核对标准供本地作答；草稿离开即清空，不保存、不评价、不计次数。来源失效时回到复盘重新核对，不发送另一条反馈。

回归入口为[接口和归属](../../../tests/test_application_strategy_review.py)、[响应校验](../../../web/src/services/strategyReview.test.ts)、[统计规则](../../../web/src/features/strategyReview/review.test.ts)、[弹窗与重连](../../../web/src/features/strategyReview/StrategyReview.test.tsx)。

## 5. 症状与回归入口

| 问题 | 最小定位证据 | 回归入口 |
|---|---|---|
| 重复创建 / 结果未知 | scope、idempotency_key、原请求指纹、回执、application_id | [创建事务](../../../tests/test_application_creation.py)、[创建前端](../../../web/src/services/applicationCreation.test.ts)、[恢复](../../../web/src/services/applicationCreationRecovery.test.ts)、[投递 API](../../../tests/test_applications_api.py) |
| JD 版本冲突 | expected/current version、消费方冻结版本 | [版本事务](../../../tests/test_application_jd_versions_repository.py)、[API](../../../tests/test_application_jd_versions_api.py)、[JD service 测试](../../../web/src/services/applicationJdVersions.test.ts) |
| 事件越权 / 删除解绑 | 父投递可见性、事件 ID、笔记 revision、事务结果 | [事件 API](../../../tests/test_events_api.py)、[工具写入范围](../../../tests/tool_authority/test_scoped_writes.py)、[日历](../../../tests/test_calendar_api.py) |
| 历史材料或结果不符 | snapshot ID、来源 ID/hash、outcome 所属关系 | [归档 Repository](../../../tests/test_application_outcomes_repository.py)、[API](../../../tests/test_application_outcomes_api.py) |
| 沟通文案不符 | 选中 snapshot/outcome/event 和用户输入 | [草稿规则](../../../web/src/lib/applicationCommunicationDraft.test.ts)、[页面交互](../../../web/src/components/ApplicationCommunicationDraftPanel.test.tsx) |
