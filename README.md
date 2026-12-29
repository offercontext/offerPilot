# OfferPilot · Personal Job Agent

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/2026-12/hero-zh-dark.webp">
    <img width="100%" src="docs/assets/readme/2026-12/hero-zh-light.webp" alt="OfferPilot：从找工作，到成为更好的自己。开源、本地优先的个人求职 Agent">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2"><img width="31%" src="docs/assets/readme/2026-12/nav-zh-download.svg" alt="Windows 实验性预发行版下载"></a>
  <a href="#快速开始"><img width="31%" src="docs/assets/readme/2026-12/nav-zh-start.svg" alt="快速开始"></a>
  <a href="docs/product-manual/README.md"><img width="31%" src="docs/assets/readme/2026-12/nav-zh-guide.svg" alt="用户指南"></a>
</p>

<p align="center"><sub>Windows v0.1.0-desktop.2 为未签名实验性预发行版；源码版功能可能不同。</sub></p>

<p align="center"><a href="README.en.md">English</a> · <a href="#真实界面">真实界面</a> · <a href="#mcp">MCP 接入</a><br>
  <a href="docs/learn/README.md"><strong>Agent 十课 · 无需安装</strong></a> · <a href="#agent">开发者索引</a></p>

**不只是帮你准备一份简历，而是把每次投递、面试和反馈串起来。** OfferPilot 是开源、本地优先的个人求职 Agent，贯穿求职流程和持续学习。无需 AI 即可管理投递或自主学习；内置 Pilot 求职 Agent 辅助分析、起草材料和安排面试，写入默认需要用户确认，不自动向招聘方投递或发送消息。

## 两条主线，一个逐渐懂你的伙伴

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/2026-12/loops-zh-dark.svg">
    <img width="100%" src="docs/assets/readme/2026-12/loops-zh-light.svg" alt="求职闭环：岗位决策、简历定制、投递归档、面试准备、复盘反馈。成长闭环：练习作答、定位短板、专项学习、换题复测、反馈对照。">
  </picture>
</p>

- **求职闭环：** [岗位与投递管理、匹配依据](docs/product-manual/产品说明书.md#s03) → [简历定制与材料准备](docs/product-manual/产品说明书.md#s04) → 投递归档 → [面试准备与模拟](docs/product-manual/产品说明书.md#s06) → [面试复盘](docs/product-manual/产品说明书.md#s07) → [Offer 对比与谈薪准备](docs/product-manual/产品说明书.md#s10)。
- **成长闭环：** 练习、记录反馈、核对短板，再进行[自主专项学习](docs/product-manual/产品说明书.md#standalone-learning)，换一个场景复测。没有岗位或简历也能开始。

## 真实界面

以下为当前源码版的真实组件截图（虚构示例、合成数据，不代表实际求职结果）。Windows 预发行版功能可能不同。

| 先判断，再决定投不投 | 围绕投递经历连续追问 | 把一次练习变成下一步 |
| --- | --- | --- |
| [![岗位匹配图谱：对照技能、任职条件、个人偏好与简历证据](docs/assets/readme/2026-12/fit.webp)](docs/assets/readme/2026-12/fit.webp) | [![投递版模拟面试：当前追问、已归档经历与岗位要求](docs/assets/readme/2026-12/practice.webp)](docs/assets/readme/2026-12/practice.webp) | [![自主专项学习：对照两次首答与所选方案](docs/assets/readme/2026-12/study.webp)](docs/assets/readme/2026-12/study.webp) |
| 查看岗位原文、经历依据与待核对项。 | 保留实际投递版本，围绕具体贡献与结果练习。 | 对比两次首答，学习下一步，不把回答当成能力评分。 |

[更多操作场景与历史截图](docs/product-manual/README.md) · [Pilot 确认与拒绝写入](docs/product-manual/产品说明书.md#s11)

## 快速开始

任选一种启动方式。有岗位要跟进：进入「投递 → 添加投递」；想先练一题：进入「面试 → 自主练习 → 专项学习：幂等与重试」，无需岗位、简历或模型。需要 AI 时，[配置模型服务](docs/product-manual/产品说明书.md#start)。

### Windows x64

[下载 v0.1.0-desktop.2 实验性预发行版](https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2)（未签名测试版，请先用测试数据）。下载安装器及同名 `.sha256`，核对来源和校验值；若系统或浏览器拦截，请停止并[反馈问题](https://github.com/offercontext/offerPilot/issues)，不要绕过安全提示。

<details>
<summary>校验、安装与备份</summary>

```powershell
Get-FileHash .\OfferPilot-Desktop-0.1.0-desktop.2-win-x64-setup.exe -Algorithm SHA256
```

核对 Release 与 `.sha256`；哈希只能校验完整性，不能替代发布者签名。核对后运行安装器，无需另装运行环境。测试版不支持应用内更新；换版本前完全退出并备份 `%APPDATA%\OfferPilot Desktop\`，再手动下载。卸载默认保留数据；桌面工作区与源码版独立，不自动迁移，升级或降级兼容性尚无保证。[桌面验证](docs/architecture/desktop-validation.md) · [更新说明](docs/architecture/desktop-updates.md)

</details>

### Docker

<details>
<summary>使用 Git 与 Docker 启动（数据保存在 offerpilot-data 卷）</summary>

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
docker build -t offerpilot .
docker run --rm -p 127.0.0.1:8080:8080 -v offerpilot-data:/data offerpilot
```

</details>

### 从源码启动

<details>
<summary>使用 Git、uv、Python 3.11+、Node.js 与 npm 启动（默认数据目录 ~/.offerpilot）</summary>

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
uv sync
npm --prefix web ci
npm --prefix web run build
uv run op start
```

可用 `OFFERPILOT_DATA` 更改数据目录。

</details>

Docker 和源码版启动后访问 [http://localhost:8080](http://localhost:8080)，更改端口时以终端显示为准。[常见问题](docs/product-manual/产品说明书.md#常见情况怎么处理)

<a id="mcp"></a>
## 接入自己的 Agent（MCP）

源码版支持 DSH、Claude Code 等 stdio MCP 客户端。默认仅读取所选投递与事件，简历库和 Knowledge 分别需全局读取授权；写入提案由你在独立可信终端确认，Agent 不能自行批准。运行 `uv run op mcp --help`，见[接入与授权指南](docs/architecture/external-agent-mcp.md)或 [DSH 插件](plugins/dsh-offerpilot/README.md)（插件与配置文件二选一）。

<a id="agent"></a>
## 不仅能用，也能学习 Agent Harness

[从零看懂 Agent（学习入口，无需安装）](docs/learn/README.md)：用一场面试看懂模型、工具与 Harness，再按需进入[Python 小实验](docs/learn/examples/README.md)与[源码导读](docs/learn/advanced/README.md)。

<details>
<summary>开发者与 Agent 检索入口：代码、契约、测试、Eval</summary>

修改前读 [AGENTS.md](AGENTS.md) 与[业务代码地图](docs/architecture/code-map/README.md)。
- [React 入口](web/src/layout/AppShell.tsx) · [路由归属](docs/architecture/code-map/route-coverage.md) · [FastAPI](src/offerpilot/api.py) · [CLI](src/offerpilot/cli.py)
- [Memory / Knowledge](docs/architecture/code-map/knowledge-memory.md) · [岗位决策](docs/architecture/code-map/opportunity-offers.md#11-个性化岗位决策)
- [Pilot 运行时](docs/architecture/code-map/pilot-runtime.md) · [写入与恢复契约](contracts/recovery-policy.v1.json)
- [贡献与测试](CONTRIBUTING.md#quality-gates) · [增量选测](scripts/select_tests.py) · [Harness Eval](docs/architecture/harness-core-operations.md) · [发布检查](docs/p0-release-checklist.md)

</details>

## 隐私、费用与使用限制

数据保存在本地工作区；AI 会将相关资料发送给你配置的模型服务并可能产生费用，外部 Agent 使用自己的模型。请自行核对经历、数字和日期，投递、接受 Offer 或谈薪的决定由你做。标准面试语音在浏览器处理，[离线 Whisper](web/public/offline-whisper-NOTICE.md) 按需下载；[实时语音](voice-runtime/README.md) 属可选实验，需单独授权，音频送往运行 OfferPilot 的设备或服务器语音进程，不保存原始录音。 [offerContext Hub](https://hub.offercontext.cn) 是独立在线服务。

## 许可证

[AGPLv3](LICENSE)。封面为原创概念领航员插画，不代表已实装的角色。

### 第三方角色与运行时

可选 Haru 受付版、模型数据与 Cubism Core 为 Live2D Inc. 所有，不包含在 AGPLv3 授权中；请遵守 [Live2D 样例条款](https://www.live2d.com/eula/live2d-sample-model-terms_en.html)及 [SDK 许可](https://www.live2d.com/en/sdk/license/)。


> This content uses sample data owned and copyrighted by Live2D Inc. The sample data are utilized in accordance with terms and conditions set by Live2D Inc. This content itself is created at the author’s sole discretion.
