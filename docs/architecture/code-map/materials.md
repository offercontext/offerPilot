# 简历、JD 分析与投递材料地图

[返回业务总图](README.md) · [投递与 JD 版本](applications.md) · [岗位匹配](opportunity-offers.md)

核对基线：2026-10-28，`454af3d7`。此页记录实现入口；产品依据仍按 [AGENTS §4](../../../AGENTS.md#4-事实源) 读取。

## 1. 先区分材料对象

| 用户说法 | 对象与边界 | 页面 / 请求入口 |
|---|---|---|
| 主简历、复制、岗位版本 | `Resume`，通过 parent_resume_id 表示派生关系 | [ResumeLibraryView](../../../web/src/components/ResumeLibraryView.tsx)、[resumes service](../../../web/src/services/resumes.ts) |
| PDF/DOCX 导出 | 已保存结构化版本的本地文档，不是原件或投递 | [ResumeExportModal](../../../web/src/components/ResumeExportModal.tsx)、下文第 2.1 节 |
| PDF 导入、原文分类 | 上传与解析；可选模型结构化预览及用户确认是另外两步 | [ResumeUploadModal](../../../web/src/components/ResumeUploadModal.tsx)、[ResumeImportReview](../../../web/src/components/ResumeImportReview.tsx) |
| 简历体检、补充事实、版本对比 | 前端可观察事实检查、创建副本后写入、只读结构差异 | 下文第 3 节 |
| JD 分析、简历与 JD 匹配 | `JDAnalysis` / 简历匹配记录；不是岗位匹配 V2 的 triage/deep_review | [ai service](../../../web/src/services/ai.ts)、[ai/workflows.py](../../../src/offerpilot/ai/workflows.py) |
| 投递材料包、改写建议、确认已提交 | `MaterialKit`、`MaterialRevisionProposal`、`EvidenceBundle`；三个独立生命周期 | [MaterialKitDrawer](../../../web/src/components/MaterialKitDrawer.tsx)、[MaterialProposalReviewModal](../../../web/src/components/MaterialProposalReviewModal.tsx) |

## 2. 简历与分析执行链

HTTP 装配在 [api.py](../../../src/offerpilot/api.py)：`upload_resume` 负责 PDF 输入与保存，`preview_resume_structure` 读取原文并冻结指纹，调用 [AI 分类](../../../src/offerpilot/ai/resume_structured_import.py)；模型返回后再核对来源。`confirm_resume_structure` → [ResumesRepository.merge_structured_import](../../../src/offerpilot/repositories/resumes.py) → [apply_structured_fields](../../../src/offerpilot/resume_structured_import.py)，只填空字段/空集合，不覆盖已有用户结构内容。

`ResumesRepository.create/update/copy/delete` 管理主标记、软删除和派生关系；公开 HTTP `delete_resume` 还禁止删除非空主简历。不能仅凭 Repository 有接任逻辑，就认定 UI/API 允许删除所有主简历。

2026-10-29 外部 MCP：全局简历读取/维护须分别显式授权，入口 [business.prepare/execute](../../../src/offerpilot/external_agents/business.py) → 同事务绑定 `ResumesRepository`。共享[主简历删除规则](../../../src/offerpilot/resume_rules.py)，冻结集合与接任人；标题/结构化更新保留未改正文和解析状态。没有文件上传/下载或自动分类；测试见[外部业务回归](../../../tests/test_external_agent_business.py)，授权见[接入说明](../external-agent-mcp.md)。

`/api/jd/analyze`、`/api/resumes/{resume_id}/match` → [workflows](../../../src/offerpilot/ai/workflows.py) 的 `resolve_jd_input` / `analyze_jd` / `match_resume`。关联投递时使用 JD 版本；[JDAnalysesRepository.create_for_current](../../../src/offerpilot/repositories/jd.py) 在保存前复核当前版本。诊断分别保留原文版本、分析结果和匹配结果，不能互相当作事实源。

## 2.1. 已保存版本 PDF/DOCX 导出

2026-11-11 增量：[ResumeEditorDrawer](../../../web/src/components/ResumeEditorDrawer.tsx) → [ResumeExportModal](../../../web/src/components/ResumeExportModal.tsx) → [ResumePdfPreview](../../../web/src/components/ResumePdfPreview.tsx) / [resumeExport service](../../../web/src/services/resumeExport.ts) → [register_resume_export_routes](../../../src/offerpilot/resume_export_routes.py) → [snapshot / render_pdf / render_docx](../../../src/offerpilot/resume_export.py)。依据：[ADR-0018](../decisions/0018-export-saved-resume-documents.md)。

- `POST /api/resumes/{id}/export-preview` 生成实际 PDF 预览与来源指纹；`POST /api/resumes/{id}/export` 仅接受同一保存版本的指纹，渲染前后重新读取来源，变化返回 409。
- 白名单投影包含已保存结构字段和 `additional_text`。`raw_text`、`parsed_data`、原文件和导入元数据永不回填或输出；未知结构、超限、空内容、缺字明确失败。其他文本明确保存到 `additional_text`，历史原文只读保留。
- 草稿/保存中禁止导出，不隐式保存；预览核对后下载。HTTP 鉴权获取 Blob，关闭、版本/语言变化取消旧请求并销毁 PDF.js 文档/渲染任务；不使用含 token 的下载 URL。实际 PDF 在单页 Canvas 预览，不使用桌面 CSP 禁止的 iframe；只有页面渲染成功后可核对下载。
- PDF 使用随包中文字体，本地生成可选文字及分页；DOCX 使用同一内容投影，可编辑但本机字体和 Word 会影响分页。无 AI、外网转换、数据库写入、投递或已提交副作用。
- 回归：[后端导出](../../../tests/test_resume_export.py)、[前端状态/清理](../../../web/src/components/ResumeExportModal.test.tsx)、[服务鉴权/文件验证](../../../web/src/services/resumeExport.test.ts)、[真实桌面 CSP 的 PDF.js 渲染回归](../../../web/tests/resume-export/run.mjs)。

### 2.2 岗位简历定制

2026-12-13 基于 `e4e0837a` 补充[任职条件与组合要求](opportunity-offers.md#12-任职条件与组合要求)。定制编辑、预览、另存以及投递核对共用 [ConditionSummary](../../../web/src/features/personalFit/Conditions.tsx)，与技能经历计数分开，核对提醒不拦截保存或变更档案。

2026-12-13 核对，基线 `bffb14a6` 加本次改动。范围与取舍见 [ADR-0023](../decisions/0023-tailor-resumes-from-reviewed-evidence.md)。

1. [匹配图谱](opportunity-offers.md#11-个性化岗位决策) →「优化这份简历」或「能力缺口」→「定制岗位简历」。[TailoringHost](../../../web/src/features/personalFit/tailoring/TailoringHost.tsx) 在登录后持有会话，入口查询刷新或评估阶段切换不会销毁草稿与原重试请求。
2. [服务](../../../web/src/services/resumeTailoring.ts) → [注册入口](../../../src/offerpilot/resume_tailoring_routes.py) → [ResumeTailoringRepository.review](../../../src/offerpilot/repositories/resume_tailoring.py) 读取所选简历、当前岗位与历史线索。来源失效时查原简历指纹、当前 JD 版本、故事版本与 `derive_story_source_states`。不显示存档、来源缺失或已变的故事。
3. [compareRequirements / previewEdits](../../../web/src/features/personalFit/tailoring/comparison.ts) 区分可导出的经历、线索、仅提及和待补充。原文和其他版本不增加已回应计数。[Editor](../../../web/src/features/personalFit/tailoring/Editor.tsx) 逐条采纳。编辑后需要重新采纳。[Review](../../../web/src/features/personalFit/tailoring/Review.tsx) 展示原句、最终表述、依据和变化。
4. [Workspace.save](../../../web/src/features/personalFit/tailoring/Workspace.tsx) → 同一路径 POST → `ResumeTailoringRepository.save` → [make_child](../../../src/offerpilot/resume_tailoring.py)。按原始行定位，写事务内核对来源与可导出性，一并提交副本和回执。409 要重新核对，保存结果未知时只可重试原请求。保存后使用响应副本重新计算，并进入上节的导出流程。原简历与投递关联保持不变。

回归见[对照规则](../../../web/src/features/personalFit/tailoring/comparison.test.ts)、[交互与重试](../../../web/src/features/personalFit/tailoring/Workspace.test.tsx)、[并发与导出](../../../tests/test_resume_tailoring.py)、[备份升级](../../../tests/test_resume_tailoring_backup.py)。

### 2.3 本次投递材料

2026-12-13 V9。待投递岗位可从[匹配图谱](../../../web/src/features/personalFit/FitDialog.tsx)将正在对照的简历交给 [SubmissionCard](../../../web/src/features/submissionPlan/SubmissionCard.tsx)。仅打开核对窗口，不写入。排除上传原文和导入审阅内容后比较当前候选，版本不一致时须重新读取。看板的核对入口也走同一窗口。确认成功后刷新阶段、日程、档案与复盘查询。仅更新进度的岗位仍能在概览补存材料。

2026-12-13 以 `54318c53` 加本次改动核对。决策见 [ADR-0024](../decisions/0024-bind-reviewed-resumes-to-applications.md)。

1. [SavedHandoff](../../../web/src/features/submissionPlan/SavedHandoff.tsx) 单独核对定制副本、岗位和 JD 后选用。已有选择或需更换时进入 [PlanDialog](../../../web/src/features/submissionPlan/PlanDialog.tsx)。也可从岗位概览的 [SubmissionCard](../../../web/src/features/submissionPlan/SubmissionCard.tsx) 进入。
2. [useSubmissionPlan](../../../web/src/features/submissionPlan/useSubmissionPlan.ts) 仅把显式选用、仍匹配的版本提示给新打开的图谱和空白材料包，不替换已有草稿或明确指定的版本。[Checks](../../../web/src/features/submissionPlan/Checks.tsx) 调用 [reviewRows](../../../web/src/features/submissionPlan/review.ts) 对照岗位要求。材料包须同岗位、同简历、同版本和 JD 正文且状态为 `ready`。只有明确勾选才随档案冻结。上传原文、未采纳线索和练习内容不进入简历归档。
3. [服务](../../../web/src/services/submissionPlan.ts) → [路由](../../../src/offerpilot/submission_plan_routes.py) → [SubmissionPlanRepository](../../../src/offerpilot/repositories/submission_plans.py)。`_selection` 判断来源变化，`_candidate` 构造核对摘要，`write` 在同事务完成选用或[实际投递归档](applications.md#4-归档反馈与沟通草稿)。遇到 409 重新核对，结果不明查 [usePlanWriter](../../../web/src/features/submissionPlan/usePlanWriter.ts) 的原请求与回执。

4. 归档后从「查看档案」进入[投递版模拟面试](interview.md#21-投递版模拟面试)。只练已经选定的历史版本，未确认的核对页不提供入口。

回归见[身份校验](../../../web/src/features/submissionPlan/plan.test.ts)、[恢复与错配](../../../web/src/features/submissionPlan/PlanDialog.test.tsx)、[事务和认证](../../../tests/test_submission_plan.py)、[旧备份升级](../../../tests/test_submission_plan_backup.py)。

## 3. 不经过独立模型接口的前端业务

| 功能 | 关键符号 | 失败 / 恢复边界与测试 |
|---|---|---|
| 事实体检 | [auditResume](../../../web/src/lib/resumeEvidenceAudit.ts) → [ResumeEvidenceAuditPanel](../../../web/src/components/ResumeEvidenceAuditPanel.tsx) | present/review/unknown 是可观察字段判断，不评判真实性或 PDF 视觉版式；[规则测试](../../../web/src/lib/resumeEvidenceAudit.test.ts) |
| 用户补充事实 | [ResumeFactSupplementWorkspace.handleSubmit](../../../web/src/components/ResumeFactSupplementWorkspace.tsx) → `copyResume` → `updateResume`；[applyResumeFactSupplement](../../../web/src/lib/resumeFactSupplement.ts) | 先复制后写入；两个请求不构成一个事务。复制/保存未知时冻结，回库核对；来源不符不把旧文本写入副本；[交互测试](../../../web/src/components/ResumeFactSupplementWorkspace.test.tsx) |
| 简历版本比较 | [diffResumeContent](../../../web/src/lib/resumeVersionDiff.ts) → [ResumeVersionCompareDrawer](../../../web/src/components/ResumeVersionCompareDrawer.tsx) | 只读比较用户选定快照；不自动合并或评价优劣；[差异测试](../../../web/src/lib/resumeVersionDiff.test.ts)、[谱系](../../../web/src/features/materialSurfaces/resumeLineage.ts) |

依据：[简历事实工作台](../../superpowers/specs/2026-08-12-resume-fact-workspace-design.md)、[结构化导入设计](../../superpowers/specs/2026-09-07-resume-structured-import-design.md)、[版本比较设计](../../superpowers/specs/2026-08-06-resume-version-review-design.md)。

## 4. 材料包、改写和提交证据

| 阶段 | 前端 → HTTP → 业务实现 | 必须观察的边界 |
|---|---|---|
| 生成 / 编辑材料包 | [materialKits](../../../web/src/services/materialKits.ts) → `generate_application_material_kit` / `update_material_kit` → [MaterialKitsRepository](../../../src/offerpilot/repositories/material_kits.py) | 绑定的当前 JD 校验 `_require_current_jd`；保存包不等于发送材料 |
| 生成改写 | [materialRevisionProposals](../../../web/src/services/materialRevisionProposals.ts) → `create_material_revision_proposal` → [build_source_snapshot / create_generated](../../../src/offerpilot/repositories/material_revision_proposals.py) → [validate_material_proposal](../../../src/offerpilot/ai/material_proposals.py) | 冻结唯一材料包、关联简历、当前 JD、最新确认证据包；模型校验/有限修复与落库是不同结果 |
| 接受 / 拒绝 | `accept_material_revision_proposal` / `reject_material_revision_proposal` → Repository `accept` / `reject` | 接受只应用用户选中修改并重新检查来源；拒绝不删除原简历，也不能撤回已接受改写 |
| 用户确认已提交 | [evidenceBundles](../../../web/src/services/evidenceBundles.ts) → `preview_application_evidence_bundle` / `confirm_application_evidence_bundle` → [EvidenceBundlesRepository._confirm_once](../../../src/offerpilot/repositories/evidence_bundles.py) | 审阅的 bundle hash 要匹配；证据包、材料状态和 submission_confirmed 事件同事务；这是用户声明，不是系统发送证明 |

依据：[材料改写设计](../../superpowers/specs/2026-07-15-evidence-gated-material-proposal-design.md)、[提交证据包设计](../../superpowers/specs/2026-07-14-application-evidence-bundle-design.md)。归档当时材料另见[投递快照](applications.md#4-归档反馈与沟通草稿)。

## 5. 诊断与回归

先收集 resume/material_kit/proposal/bundle ID、JD 版本、来源指纹、幂等键、选中修改、HTTP error_code。区分模型生成失败、来源过期、写入冲突、提交后响应丢失。

测试入口：[简历 API](../../../tests/test_resumes_api.py)、[结构化导入](../../../tests/test_resume_structured_import.py)、[前端导入](../../../web/src/components/ResumeEditorDrawer.import.test.tsx)、[共享分析 workflow](../../../tests/test_module_workflows.py)、[改写 API](../../../tests/test_material_revision_proposals_api.py)、[改写事务](../../../tests/test_material_revision_proposals_repository.py)、[改写模型契约](../../../tests/test_material_revision_proposals_ai.py)、[证据包前端](../../../web/src/services/evidenceBundles.test.ts)、[材料包确认交互](../../../web/src/components/MaterialKitDrawer.evidenceBundles.test.tsx)。
