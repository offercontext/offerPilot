# Architecture Decision Records

> 本目录存放所有架构决策记录(ADR)。每条 ADR 编号 `00NN-<slug>.md`,slug 为动词性短描述。
> 模板与字段要求见 [`../documentation-rules.md`](../documentation-rules.md) §4。

## 当前记录

### 面试语音

- [ADR-0020: 用受限会话接入实时面试语音](./0020-scope-realtime-interview-voice.md) — Accepted（实验功能）

### 简历与材料

- [ADR-0024 分开保存岗位简历选择与实际投递档案](0024-bind-reviewed-resumes-to-applications.md) — Implementation candidate
- [ADR-0023 用户逐条核对岗位简历并原子另存](0023-tailor-resumes-from-reviewed-evidence.md) — Implementation candidate
- [ADR-0018: 导出已保存的简历文档](0018-export-saved-resume-documents.md) — Implementation candidate

### 面试训练证据

- [ADR-0017: 将训练证据限定在用户选择的练习计划](0017-bound-interview-training-evidence.md) — Implementation candidate

### 外部 Agent 接入

- [ADR-0016: 以受限 MCP 提案连接外部 Agent](./0016-expose-scoped-external-agent-mcp.md) — Accepted for implementation

### 产品入口与草稿

- [ADR-0015: 精简入口并保留领域草稿所有权](./0015-simplify-product-entry-and-draft-ownership.md) — Accepted

### 陪伴日常

- [ADR-0016: 隔离且有界的陪伴日常](./0016-bound-companion-life.md) — Implemented on feature branch; real-dialogue acceptance pending

### 界面语言

- [ADR-0014: 在展示边界切换中英文界面](./0014-localize-authored-interface-copy.md) — Implemented on feature branch; pending acceptance


### 投递录入

- [ADR-0006: 单条岗位录入的原子创建与恢复](./0006-reliable-single-application-intake.md) — Accepted

### Knowledge 系统

- [ADR-0001: 采用 SQLite 作为 Knowledge 运行时唯一事实源](./0001-sqlite-as-knowledge-ssot.md) — Accepted
- [ADR-0002: Knowledge V1 发布范围为 Source/Evidence 工作台](./0002-knowledge-v1-source-evidence-scope.md) — Accepted
- [ADR-0003: V1 暂缓自动 Brief 并保留代码基础设施](./0003-defer-automatic-brief-keep-infrastructure.md) — Accepted
- [ADR-0004: Evidence 确定性过滤与 provenance 契约](./0004-evidence-deterministic-filter-and-provenance.md) — Accepted
- [ADR-0005: Knowledge 一次性破坏性 reset 为 CLI-only](./0005-knowledge-one-time-destructive-reset.md) — Accepted

Knowledge 长期领域模型与数据流见 [Knowledge 系统主文档](../knowledge-system.md)。

### Pilot 确认与交付

- [ADR-0006: 修改确认成功后使用确定性回执](./0006-edited-confirmation-receipts.md) — Accepted
- [ADR-0007: 从业务事实投影共享动作展示](./0007-project-action-presentation.md) — Accepted
- [ADR-0008: 持久化 Pilot 请求身份与增量时间线](./0008-persist-pilot-turns-and-timeline.md) — Accepted
- [ADR-0009: 持久化执行权限并围栏化 Pilot 停止操作](./0009-fence-pilot-execution-control.md) — Accepted
- [ADR-0010: 由 Runtime 持有 Pilot 执行，客户端只订阅进度](./0010-own-pilot-execution-in-runtime.md) — Accepted
- [ADR-0011: 按确认、范围和预算装配可选上下文](./0011-bound-optional-context-sources.md) — Accepted
- [ADR-0012: 持久化有界的本地主动任务](./0012-bound-local-proactive-jobs.md) — Accepted
- [ADR-0020: 持久化受当前模型能力约束的原生图片消息](./0013-persist-native-image-messages.md) — Accepted

- [ADR-0019: 版本化个人记忆分类与显式有效期](./0019-version-memory-metadata.md) — Proposed（实现验证中）
- [ADR-0021: 按当前问题召回个人记忆并为回复保存引用](./0021-recall-confirmed-memory.md) — Accepted
- [ADR-0022: 个人记忆的整理、消息来源与图谱关联](./0022-memory-review-and-origins.md) — Accepted

### 决策链

```
ADR-0001 SQLite SSOT
    └─ ADR-0002 V1 范围（Source/Evidence 工作台）
           ├─ ADR-0003 Brief 暂缓（自动链路断 + 手动基础设施保留）
           ├─ ADR-0004 Evidence 过滤与 provenance（KBR-02/03）
           └─ ADR-0005 一次性 reset（KBR-07，CLI-only）
```

## 命名约定

- 文件名:`00NN-<kebab-case-slug>.md`,如 `0001-sqlite-as-knowledge-ssot.md`
- 标题:`# ADR-00NN: 标题(动词性)`,如 `# ADR-0001: 采用 SQLite 作为 Knowledge 运行时唯一事实源`

## 何时写 ADR

- 新增/修改接口、模块、协议、跨包约定、依赖方向
- 领域红线落地(application_events、context_type/ref、auth gate 等)
- 完成迭代功能后,把 `docs/superpowers/specs|plans/` 浓缩为 ADR

## 必填段

Context / Decision / Consequences / Alternatives Considered。
**Alternatives 不得少于 2 个备选方案**,且每个都要写"为什么没选"。

## 历史决策

- 旧自动 Wiki 方向的 ADR 已删除，调研结论、否决理由和决策过程保留在 [Knowledge 主文档](../knowledge-system.md) §3、§4、§15 和 §19
- Brief supported-only 状态机的详细设计（原 ADR-0008 + 2026-07-18 brief-mvp spec）在 KV1-01 关闭自动 Brief 后退出 V1 核心链路，已 stash 备查；恢复路径见 ADR-0003
- 本次整顿前 ADR 曾使用 0007-0010 编号，2026-07-19 重新编号为 0001-0005（内容浓缩 + 结合代码现状修订）
