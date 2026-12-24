# OfferPilot — 开源、本地优先的求职 Agent

[English](README.en.md) · [快速开始](#快速开始) · [用户指南](docs/product-manual/README.md) · [界面截图](#真实界面) · [MCP 接入](#mcp) · [Agent 检索](#agent)

OfferPilot 把岗位描述（JD）、简历版本、面试日程和 Offer 放在同一个本地工作区。记录投递无需配置 AI。

内置 Pilot 可以查询进度、起草材料和安排面试。修改关键记录默认需要用户确认。OfferPilot 不自动向招聘方投递或发送消息。[隐私与费用](#隐私费用与使用限制)

## 快速开始

任选一种方式启动，再按你现在想做的事开始：

- **有岗位要跟进：**打开「投递 → 添加投递」，填入公司、岗位和 JD。需要 AI 辅助时，在「设置 → AI 与模型」[配置模型服务](docs/product-manual/产品说明书.md#start)。
- **只想先练一题：**从「面试 → 自主练习」打开[专项学习：幂等与重试](docs/product-manual/产品说明书.md#standalone-learning)。无需岗位、简历或模型配置。

| 启动方式 | 准备条件 | 默认数据位置 |
|---|---|---|
| [Windows x64](#windows-x64) | 未签名测试版，先用测试数据 | `%APPDATA%\OfferPilot Desktop\data` |
| [Docker](#docker) | Git、Docker | `offerpilot-data` 卷，挂载到 `/data` |
| [从源码启动](#从源码启动) | Git、uv、Python 3.11+、Node.js 和 npm | `~/.offerpilot`，可用 `OFFERPILOT_DATA` 更改 |

### Windows x64

[下载实验性预发行版 v0.1.0-desktop.2](https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2)。在 Assets 中下载安装器和同名 `.sha256` 文件。安装前请核对来源和校验值。若系统或浏览器拦截，请停止并[反馈问题](https://github.com/offercontext/offerPilot/issues)，不要绕过安全提示。

<details>
<summary>展开查看 PowerShell 校验命令、安装和备份步骤</summary>

```powershell
Get-FileHash .\OfferPilot-Desktop-0.1.0-desktop.2-win-x64-setup.exe -Algorithm SHA256
```

将结果与 Release 和 `.sha256` 中的摘要核对。哈希只能校验文件完整性，不能替代发布者签名。核对后运行安装器，从桌面快捷方式启动，无需另装运行环境。

测试版未启用应用内更新。换版本前请完全退出，备份 `%APPDATA%\OfferPilot Desktop\`，再从 Releases 手动下载。卸载默认保留数据。桌面工作区与源码版独立，不自动迁移，升级或降级兼容性尚无保证。[桌面验证](docs/architecture/desktop-validation.md) · [更新说明](docs/architecture/desktop-updates.md)

</details>

### Docker

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
docker build -t offerpilot .
docker run --rm -p 127.0.0.1:8080:8080 -v offerpilot-data:/data offerpilot
```

### 从源码启动

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
uv sync
npm --prefix web ci
npm --prefix web run build
uv run oc start
```

Docker 和源码版启动后，访问 [http://localhost:8080](http://localhost:8080)。如已更改端口，以终端显示的地址为准。[常见问题](docs/product-manual/产品说明书.md#常见情况怎么处理)

## 功能与操作指南

以下以当前源码版为准，Windows 测试版的功能可能有所不同。

| 功能 | 从这里开始 |
|---|---|
| 投递管理 | [记录岗位和 JD](docs/product-manual/产品说明书.md#s03)，跟进[面试日程](docs/product-manual/产品说明书.md#s05)与[求职邮件](docs/product-manual/产品说明书.md#job-mail) |
| 岗位匹配图谱 | 在「投递详情 → 与你的匹配情况」选择简历，对照 JD、经历与记忆画像，查看匹配依据和缺口 |
| 简历与材料准备 | [导入简历](docs/product-manual/产品说明书.md#s02)，[为岗位生成新版本](docs/product-manual/产品说明书.md#s04)，保留原简历 |
| 面试准备与模拟 | [按岗位练习问答](docs/product-manual/产品说明书.md#s06)，也可以直接开始快速模拟 |
| 自主专项学习 | [练习幂等与重试](docs/product-manual/产品说明书.md#standalone-learning)，无需岗位、简历或模型 |
| 面试复盘 | [记录问题与反馈](docs/product-manual/产品说明书.md#s07)，选出下一轮的练习重点 |
| Offer 对比与谈薪 | [比较薪酬、福利和答复期限](docs/product-manual/产品说明书.md#s10)，准备谈薪提纲 |
| Pilot 求职 Agent | [核对、确认或拒绝写入建议](docs/product-manual/产品说明书.md#s11)，回到业务页查看结果 |

## 真实界面

<details>
<summary>查看投递、简历、Pilot、模拟面试与 Offer 对比的 5 张截图（2026 年 9 月开发版）</summary>

![投递看板按公司、岗位和阶段展示进度](docs/product-manual/screenshots/R03-05-page-create-saved.png)

![在投递材料中对照岗位与简历审阅改写建议](docs/product-manual/screenshots/04-03-material-generated.png)

![Pilot 对话中的新建投递确认卡与参考资料](docs/product-manual/screenshots/R03-02-pilot-create-confirm.png)

![文字模拟面试中的提问依据和作答区](docs/product-manual/screenshots/R08-studio-evidence.png)

![Offer 对比中的薪酬、福利和答复期限](docs/product-manual/screenshots/R08-offer-comparison-polished.png)

</details>

<a id="mcp"></a>

## 本地 Agent 接入（MCP）

源码版支持 DSH、Claude Code 等 stdio MCP 客户端。默认仅读取所选投递和事件，简历库与 Knowledge 分别需要全局读取授权。写入提案由你在独立可信终端确认，Agent 不能自行批准。

用 `uv run oc mcp --help` 查看命令，按[接入指南](docs/architecture/external-agent-mcp.md)配置或撤销授权。DSH 用户可选[插件](plugins/dsh-offerpilot/README.md)或配置文件，勿同时启用。

<a id="agent"></a>

## Agent 检索入口

修改代码前先读 [AGENTS.md](AGENTS.md)。按功能或症状查[业务代码地图](docs/architecture/code-map/README.md)，再核对当前实现与对应测试。

| 查找目标 | 直接入口 |
|---|---|
| 页面、API、CLI | [React 页面](web/src/layout/AppShell.tsx) · [路由归属](docs/architecture/code-map/route-coverage.md) · [FastAPI](src/offerpilot/api.py) · [oc 命令](src/offerpilot/cli.py) |
| 记忆画像、岗位匹配 | [Memory 与 Knowledge](docs/architecture/code-map/knowledge-memory.md) · [岗位匹配图谱](docs/architecture/code-map/opportunity-offers.md#11-个性化岗位决策) |
| Pilot 工具调用、确认与恢复 | [对话运行流程](docs/architecture/code-map/pilot-runtime.md) · [写入与恢复契约](contracts/recovery-policy.v1.json) |
| 测试与贡献 | [开发与测试命令](CONTRIBUTING.md#quality-gates) · [增量选测](scripts/select_tests.py) · [Harness 评估 `oc eval`](docs/architecture/harness-core-operations.md) · [发布检查](docs/p0-release-checklist.md) |

想[了解 Agent 如何工作](docs/learn/README.md)，可以从[一场面试如何写入日历](docs/learn/01-record-an-interview.md)开始，试试[无需模型密钥的 Python 实验](docs/learn/examples/README.md)，再看[源码导读](docs/learn/advanced/README.md)。

## 隐私、费用与使用限制

- 使用 AI 时，相关资料会发送给你配置的模型服务。外部 Agent 使用自己的模型。两种方式都可能让资料离开设备并产生费用。请核对生成的经历、数字和日期。是否投递、接受 Offer 或谈薪，仍由你决定。
- 标准面试语音在浏览器内处理，不上传录音。[离线 Whisper](web/public/offline-whisper-NOTICE.md) 按需下载到浏览器缓存。[实时语音](voice-runtime/README.md) 需单独授权，音频送往运行 OfferPilot 的设备或服务器上的语音进程，不保存原始录音。
- [offerContext Hub](https://hub.offercontext.cn) 是独立的在线服务，功能与数据处理方式以站内说明为准。

## 许可证

项目采用 [AGPLv3](LICENSE)。

### 第三方角色与运行时

宽屏界面的可选角色 Haru 可在设置中隐藏。Haru 受付版、模型数据和 Cubism Core 归 Live2D Inc. 所有，不包含在项目的 AGPLv3 授权中。请遵守 [Live2D 样例模型条款](https://www.live2d.com/eula/live2d-sample-model-terms_en.html) 与 [Live2D SDK 许可](https://www.live2d.com/en/sdk/license/)。

> This content uses sample data owned and copyrighted by Live2D Inc. The sample data are utilized in accordance with terms and conditions set by Live2D Inc. This content itself is created at the author’s sole discretion.
