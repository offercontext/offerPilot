# 从零看懂 Agent 和 Harness

> 不用懂编程。先用一场面试，看懂 AI 是怎样办成一件事的，再慢慢拆开它背后的工程设计。

**[从第 1 课开始（无需安装） →](course/01-from-chat-to-agent.md)**

OfferPilot 是一个开源的个人求职 Agent。这门课借它的真实案例，带你从「AI 会聊天」走到「AI 能借助工具办事」，最后理解怎样让它可靠地运行。读完前三课，你就可以用自己的话解释 Agent、工具和 Harness 的关系。

<a id="第一次来先读四篇"></a>

## 第一阶段 · 先看懂（已上线）

- **[01 · 从聊天到行动](course/01-from-chat-to-agent.md)**：一句“帮我记面试”，怎样变成真的日程？
- **[02 · Agent 背后的四个角色](course/02-model-tools-harness.md)**：模型、工具、Harness 和你分别做什么？
- **[03 · Agent Loop](course/03-agent-loop.md)**：为什么查完一次资料，它还要判断下一步？

## 第二阶段 · 让它更有能力（已上线）

- **[04 · Prompt 和 Tool Calling](course/04-prompt-and-tool-calling.md)**：填对了字段，为什么不一定选对了目标？
- **[05 · 上下文、记忆与检索](course/05-context-memory-retrieval.md)**：保存了、找到了、送给模型了，有什么区别？
- **[06 · Workflow、Skills、MCP 和多 Agent](course/06-workflows-skills-mcp.md)**：缺的到底是连接、做法、顺序还是分工？

## 第三阶段 · 让它更可靠（已上线）

- **[07 · 权限与人工确认](course/07-permissions-and-approval.md)**：确认过的建议，为什么还要核对版本？
- **[08 · 状态、重试、停止与恢复](course/08-state-retry-recovery.md)**：断线后能直接再试一次吗？
- **[09 · 运行记录与 Eval](course/09-traces-and-eval.md)**：两句一样的“已经改期”，如何辨别对错？
- **[10 · 动手搭建最小 Harness](course/10-build-mini-harness.md)**：试一份无模型密钥的 Python 小实验。

十课完整上线，从第 1 课顺着读即可。第 10 课运行实验是可选项，不安装也能读完。

<a id="按问题继续查阅"></a>

## 想多了解一点，可以按需阅读

- [旧版 22 篇专题](legacy.md)：原有技术解释、反例、流程图、截图和练习全部保留，随时按问题查阅。旧编号不是新版学习顺序。
- [可选 Python 小实验](examples/README.md)：在理解确认和重试后，模拟同一个操作确认两次也只新增一条记录。只需 Python，无模型密钥；固定模拟模型并非真实模型推理。
- [六篇源码进阶](advanced/README.md)：适合有编程基础的读者，带着问题追踪实现、测试和边界。

<a id="你可以学到哪一层"></a>

## 怎么读这门课

每课只解决一个核心问题。先看案例和图，再记住一个术语，最后试着回答一道题。不用背图、不必一次学完。

图中标注**教学示意**的是为理解机制设计的合成情景；标注**历史实测**的截图来自 2026-10-08 隔离数据上的演示，不代表当前产品界面或全量功能验收。详见[历史素材与证据](images/runtime-20261008/README.md)。

[返回项目首页](../../README.md) · [开始第 1 课 →](course/01-from-chat-to-agent.md)
