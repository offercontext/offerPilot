# 岗位匹配、Offer 比较与谈薪地图

[返回业务总图](README.md) · [投递和 JD](applications.md) · [简历与材料](materials.md) · [Pilot](pilot-runtime.md)

核对基线：2026-10-28，`454af3d7`。本页描述当前实现；需求来源沿用 [AGENTS §4](../../../AGENTS.md#4-事实源)。

## 1. 入口与对象

| 用户说法 | 实际入口 | 边界 |
|---|---|---|
| 与你的匹配情况、岗位匹配图谱、帮我问 HR | [投递概览](../../../web/src/components/ApplicationDetail.tsx)或本次初筛、深入分析 → [PersonalFitEntry](../../../web/src/features/personalFit/PersonalFitEntry.tsx) → [FitDialog](../../../web/src/features/personalFit/FitDialog.tsx) | 用户打开后在本页对照当前 JD、选定简历、有效目标与偏好。图谱不提交分析或保存建议 |
| 岗位初筛、值不值得继续、深入分析 | [OpportunityFitReviewDrawer](../../../web/src/components/OpportunityFitReviewDrawer.tsx)、[PilotOpportunityFitV2Card](../../../web/src/features/pilot/PilotOpportunityFitV2Card.tsx) → [opportunityFitReviews](../../../web/src/services/opportunityFitReviews.ts) | V2 review session + triage/deep_review stage；不要混用[简历匹配记录](materials.md) |
| Offer 卡片、薪酬、接受/拒绝 | [OfferCenterView](../../../web/src/components/OfferCenterView.tsx)、[offers service](../../../web/src/services/offers.ts) → [OffersRepository](../../../src/offerpilot/repositories/offers.py) | Offer 状态与 Application 状态分开；工具受限入口核对投递范围 |
| 比较多个 Offer、增加维度 | [OfferCompareDrawer](../../../web/src/components/OfferCompareDrawer.tsx)、[OfferComparisonDimensionPanel](../../../web/src/components/OfferComparisonDimensionPanel.tsx) → [OfferComparisonRepository](../../../src/offerpilot/repositories/offer_comparison.py) | 自定义维度和值；缺失信息显式列出，不猜测取值 |
| 谈薪建议、保存沟通提纲、继续聊 | [OfferNegotiationDrawer](../../../web/src/components/OfferNegotiationDrawer.tsx) → offers service → [OfferNegotiationRepository](../../../src/offerpilot/repositories/offer_negotiation.py) | Proposal 与确认后的 Brief 分开；没有向招聘方发送或自动改价的副作用 |

### 1.1 个性化岗位决策

2026-12-12 核对，基线 `49a922a3` 加本次图谱改动。

1. [FitDialog](../../../web/src/features/personalFit/FitDialog.tsx) 优先采用已关联简历。多份未关联时等待选择。当前评估入口只使用当次简历，历史、冲突和未完成的阶段不展示该入口。概览打开时单独读取最新阶段，不改变任务解析器的确认与恢复状态。2026-12-31 基于 2c3b442 核对：图谱显式打开 AI 初筛时只传选中简历 ID、JD 版本和工作区提示；仅新输入且当前岗位、版本、工作区核实、可见简历一致才预选（图谱本地重新对照简历内容和当前 JD，两端独立读取前后核对工作区，不是原子快照），已有草稿或原尝试优先，缺失来源不替换。点击开始判断才调用 V2 AI，现有冻结内容（完整选中简历、当前 JD、用户本次补充断言）与确认契约不变，图谱标记和记忆不随提示传给模型。
2. [comparePriorities](../../../web/src/features/personalFit/priorities.ts) 只用当前有效的已确认目标和偏好。设置关闭、用户临时跳过或读取失败时只对照岗位与简历。无法确定的条件保留待核对。记忆不进入模型、投递材料或 HR 话术原文。
3. [compareEvidence](../../../web/src/features/personalFit/evidence.ts) 用岗位原文与简历中的工作或项目片段核对技能。单独的技能列表只提示补充经历。V2 仅标注投递、JD 版本、简历均一致且当前原文可核对的 JD 引用，不把历史判断当成当前事实。
4. [analyzeFit 与 prepare](../../../web/src/features/personalFit/analysis.ts) 生成建议、简历改写提示、练习计划和沟通草稿。复制由用户触发，任务跳转仍走已有任务入口。回归见[判断规则](../../../web/src/features/personalFit/analysis.test.ts)和[图谱交互](../../../web/src/features/personalFit/FitDialog.test.tsx)。
5. [投递详情](../../../web/src/components/ApplicationDetail.tsx) 仅在恰有一场可准备的面试，且该场次没有草稿或待恢复请求时，按事件 ID 和选定简历打开面试准备。24 小时窗口只影响推荐排序。多场时可查看本地练习计划，需到面试页选择场次。见[跳转回归](../../../web/src/components/ApplicationDetail.opportunityFit.render.test.tsx)。

2026-12-13 以 `bffb14a6` 加本次定制改动核对。「优化这份简历」和「能力缺口」可进入[岗位简历定制](materials.md#22-岗位简历定制)。原文独有的经历标为待核对，已保存的补充信息也参与匹配。定制只接收本次投递、JD、简历身份与岗位标题原文，独立读取定制资料。偏好记忆、评估凭据及其他任务草稿不会传入。

### 1.2 任职条件与组合要求

2026-12-13 基于 `e4e0837a` 核对。图谱的[资格条件提取](../../../web/src/features/personalFit/qualifications.ts)按原文识别学历、专业、年限、行业经历、证书、届别与替代条件。工作起止日期仅供对照，不合计、推断具体技术使用年限或认定不符合。明确的学位记录可回应普通学历要求。复杂限制保留人工核实，识别范围以本地规则为限。

- [条件面板](../../../web/src/features/personalFit/Conditions.tsx)在本次对照允许撤销标记，切换岗位、版本、简历内容或关闭后重置。仅本次图谱建议及准备草稿使用标记。询问 HR 采用固定问句，不携带简历或记忆原话。
- [技能对照](../../../web/src/features/personalFit/evidence.ts)保留原标点，区分任选、并列与括号明确分组的组合。词表基于 JD 与主动选择的原文短语，不由简历标签增删岗位要求。未能解析完整的明确实践组选项保留原条款、待核对，而非断言缺经历；其他未识别的要求仍需读完整 JD。定制与投递前按本版材料重算，不使用图谱标记。 明确闭集两语言下限与已知的一项实践组单独记录最少数量及可导出经历中的明确使用依据，按不同技能计数；其他候选项可分别核对，不变成独立硬缺口。组摘要只读，独立要求仍按原句。开放语言示例兼容明确前置与已知语言列表后置「等至少一门/一种」；先选实际使用证据再折叠，上传原文仍待核，闭集数量组的可导出字段约束不变。 明确后置「等至少一种」的开放框架要求、独立的实际 Agent 应用开发经验保留为各自的原文待核对项，不根据框架示例、语言或技能标签自动推断实践；独立必需技能仍单独核对。简历取证由 `scanResume` 单独处理有限的否定与他人归属范围，仅在明确独立行动处重新取证，保留原片段及行定位；不改变 JD 原有要求解析。
- 回归见[条件与分组](../../../web/src/features/personalFit/qualifications.test.ts)、[切换与撤销](../../../web/src/features/personalFit/FitDialog.test.tsx)。

## 2. 岗位匹配 V2 执行与恢复

2026-12-12 入口补充。投递详情的任务快照在有可用简历时提供 `resume.availableCount`，多份简历进入选择界面前不绑定简历 ID。数量只控制能否打开界面，`OpportunityFitReviewDrawer.canSubmit` 仍要求明确选择简历和当前 JD 版本。相关回归见 [任务解析器](../../../web/src/features/applicationTasks/applicationTaskResolver.test.ts) 与 [Drawer 输入测试](../../../web/src/components/OpportunityFitReviewDrawer.test.tsx)。

HTTP 在 [api.py](../../../src/offerpilot/api.py)：`create_opportunity_fit_review` → [create_triage_v2](../../../src/offerpilot/repositories/opportunity_fit_reviews.py)；`confirm_opportunity_fit_triage` → `confirm_triage_v2`；`create_opportunity_fit_deep_review` → `create_deep_review_v2`。

1. 初筛先冻结来源、保存 session/stage 和生成资格，再调用模型。同 key 的请求要匹配原来源，活跃租约期间返回已有 stage；过期接管递增 generation 并换 provider token。
2. [AI 契约](../../../src/offerpilot/ai/opportunity_fit_reviews.py) `_validate_v2_stage` / `_validate_v2_refs` / `_generate` 校验结构和引用来源（原文子串不证明语义成立）；有真实条件依据但未发现具体风险时允许空风险列表。`_v2_prompt` 只向模型传岗位名称、JD、完整简历证据字段与用户补充及已确认初筛，省略内部标识、摘要哈希、简历标题与 JD 来源标签；不改冻结快照和引用路径，不承诺内容脱敏。provider 异常可能留下 unknown，不能一概当成“模型没有执行”。
3. 初筛结果通过当前 JD、有效期、签名和 generation 条件确认；确认凭据一次性消费，重复确认是 consumed 错误。
4. 深入分析必须引用同一 review 下已确认的 triage，继承父阶段冻结快照；不是用这次请求重新拼简历事实。生成前后检查 JD 和所有权，迟到结果不能替换新代。
5. 历史显示查 [opportunityFitHistory](../../../web/src/features/applicationTasks/opportunityFitHistory.ts)，草稿/会话交接查 [pilotOpportunityFitLifecycle](../../../web/src/features/pilot/pilotOpportunityFitLifecycle.ts)。历史旧 schema 与当前可继续操作资格分开。

依据：[岗位匹配设计](../../superpowers/specs/2026-07-21-opportunity-fit-review-design.md)、[Pilot 引导设计](../../superpowers/specs/2026-07-21-pilot-guided-opportunity-fit-design.md)；两者为历史设计记录，当前阶段与凭据以实现核对。

## 3. Offer 比较与谈薪

`structured_offer_comparison` → `OfferComparisonRepository.comparison_payload` 使用选中活跃维度，输出 `missing`。归档维度不能用于新增比较值，但 `clear_value` 仍允许清除历史值。

谈薪链：`preview_offer_negotiation` → `create_offer_negotiation_proposal` → `prepare_or_replay` → [ai/offer_negotiation.py](../../../src/offerpilot/ai/offer_negotiation.py) → `complete_ready` → 用户选块/编辑 → `confirm_offer_negotiation_proposal` → `confirm_proposal`。

- `prepare_or_replay` 保存 Offer、维度与用户诉求快照，并决定重放/等待/接管；模型在事务外执行。
- ready 写入受 revision 和 provider token 约束；最终确认还检查 Offer 来源。模型返回不自动构成用户确认。
- 每个 Proposal 最多一份 Brief。已有 Brief 直接返回；首次保存时验证选中块及编辑范围。
- [pilotHandoff](../../../web/src/features/offerNegotiation/pilotHandoff.ts) 负责继续讨论的上下文；[owner 草稿](../../../web/src/features/offerNegotiation/useOfferNegotiationOwnerDrafts.ts) 负责界面持有状态。不能用新会话覆盖仍待核对的原建议。

依据：[比较与谈薪设计](../../superpowers/specs/2026-08-01-offer-comparison-negotiation-design.md)、[Pilot 交接设计](../../superpowers/specs/2026-09-02-offer-negotiation-pilot-handoff-design.md)。

## 4. 症状、证据和测试

| 症状 | 先查 | 回归入口 |
|---|---|---|
| 初筛重复、确认过期/已消费 | review/stage ID、generation、key、JD 版本、凭据摘要和 expires_at | [匹配 API](../../../tests/test_opportunity_fit_reviews_api.py)、[AI 引用/修复](../../../tests/test_opportunity_fit_reviews_ai.py)、[前端请求](../../../web/src/services/opportunityFitReviews.test.ts) |
| 深入分析用了新简历或旧岗位 | 父 triage 的 snapshot/fingerprint、当前 JD、provider token | 同上；先确认父阶段继承关系 |
| 比较漏值或归档后异常 | Offer IDs、dimension IDs、missing、archived_at | [比较维度](../../../tests/test_offer_comparison_dimensions.py)、[比较 UI](../../../web/src/components/OfferCompareDrawer.test.tsx) |
| 谈薪卡在生成、结果未知、重复确认 | proposal ID、revision、attempt_status、租约、来源 fingerprint、Brief | [Repository](../../../tests/test_offer_negotiation_repository.py)、[API](../../../tests/test_offer_negotiation_api.py)、[安全构造](../../../tests/test_offer_negotiation_safe_construction.py)、[Drawer](../../../web/src/components/OfferNegotiationDrawer.test.tsx) |
| Offer 越权或所属不符 | 普通 HTTP 与 scoped 工具是否走了不同入口 | [Offer API](../../../tests/test_offers_api.py)、[工具管线](../../../tests/tool_pipeline/test_offers.py) |
