# 06 · Workflow、Skills、MCP 和多 Agent：什么时候才有必要加它们？

[学习入口](../README.md) · 第 6 / 10 课 · [上一课](05-context-memory-retrieval.md)

**这节只学一件事：先找到缺少的能力，再选择合适的扩展，而不是先堆技术名词。**

## 还是那场面试，会遇到哪些不同的问题？

假设你请另一款 AI 助手帮助准备云岚数据的面试：查日程、整理准备清单、对照岗位要求和简历。它遇到的问题可能完全不同。

![教学示意：缺连接用 MCP，缺重复做法考虑 Skill，固定顺序用 Workflow，复杂独立任务才考虑多 Agent](images/06-choose-extension.svg)

| 缺少什么 | 可以考虑 |
| --- | --- |
| 外部助手查不到本地日程 | MCP：按共同协议接到已有工具与资源。 |
| 每次需要重新解释准备方法 | Skill：打包可按需加载的工作说明、示例与资料。 |
| 每次都要先查日程，再整理并展示 | Workflow：把有明确顺序的步骤组织起来，普通代码也能实现。 |
| 岗位和简历分析各自很复杂 | 多 Agent：必要时分给不同角色处理，再协调结果。 |

这些扩展回答的是连接、做法、顺序、分工四个不同的问题。下面的真实项目只实现其中的连接；其他三种是教学假设。

## 看一个真正的连接：OfferPilot 给外部助手提供日程工具

OfferPilot 的 DSH（DeepSeek Harness）连接插件是一个真实例子。插件加载用户配置好的本地连接，通过 **MCP（模型上下文协议，Model Context Protocol）**让 DSH 访问被授权的 OfferPilot 工具，例如列出面试。

这个插件不是另一位 Agent，也没有内置一套面试准备 Skill。它只是把已经存在的能力连接起来。

与之相对，假设你另写一份面试准备方法，规定先看真实投递材料、再检查岗位要求、最后整理待练问题，附上范例，这是一种 Skill（可复用的方法包）。把固定步骤做成程序内的顺序，则是 Workflow（工作流）。两者可以配合，也不一定需要多个模型。

## 什么时候才考虑多 Agent？

只有当子任务较复杂、有相对独立的目标，分工的收益大于交接和汇总成本时，才考虑多个 Agent。需要说清每个角色负责什么、能读取哪些信息、产出什么，以及怎样处理冲突。

查一条日程未必需要多 Agent。普通工具和一个明确的流程就够了。使用 SDK 或框架可以减少工程代码，但真正的 Harness 是围绕模型运行起来、承担实际职责的程序系统；接入框架不等于这些职责都已经满足。

## 一分钟小练习

外部助手连接了 OfferPilot，也加载了面试准备 Skill；你只授权它读取投递与日程。这时它还能根据清单直接创建一条新日程吗？

<details>
<summary>查看答案</summary>

不能。它可以读取已授权的资料，利用清单整理建议，但连接和方法都没有赋予新的写入权限。下一课再详细讨论授权、确认和程序检查。

</details>

<details>
<summary>可选深读与真实项目</summary>

- [OfferPilot 的 DSH 连接插件](../../../plugins/dsh-offerpilot/README.md)、[包清单](../../../plugins/dsh-offerpilot/package.json)与[入口](../../../plugins/dsh-offerpilot/index.js)：当前连接包不附带 Python 后端、Skill 或新的 Agent；本课只阅读源码，不要求安装，不代表某次真实调用已验收。
- [外部 Agent 的 MCP 连接与授权](../../architecture/external-agent-mcp.md)。
- [旧专题：一定要引入很多框架吗](../21-what-you-do-not-have-to-add.md)。
- [MCP 官方架构](https://modelcontextprotocol.io/docs/2026-07-28/learn/architecture)与 [Agent Skills 说明](https://agentskills.io/specification)。

</details>

## 到这里，你已经能解释 Agent 怎样获得能力

现在你不仅能解释 Agent Loop，还能判断工具请求、上下文和不同扩展各解决什么问题。第 7 课开始讨论可靠运行：什么情况可以执行写工具，获得确认后还要检查什么？

[下一课 · 权限与人工确认 →](07-permissions-and-approval.md)
