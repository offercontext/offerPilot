# OfferPilot · Personal Job Agent

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/2026-12/hero-en-dark.webp">
    <img width="100%" src="docs/assets/readme/2026-12/hero-en-light.webp" alt="OfferPilot — From finding a job to growing your career. An open-source, local-first Personal Job Agent">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2"><img width="31%" src="docs/assets/readme/2026-12/nav-en-download.svg" alt="Download experimental Windows prerelease"></a>
  <a href="#getting-started"><img width="31%" src="docs/assets/readme/2026-12/nav-en-start.svg" alt="Quick start"></a>
  <a href="docs/product-manual/README.md"><img width="31%" src="docs/assets/readme/2026-12/nav-en-guide.svg" alt="User guide"></a>
</p>

<p align="center"><sub>Windows v0.1.0-desktop.2 is an unsigned experimental prerelease; the source edition may differ.</sub></p>

<p align="center"><a href="README.md">简体中文</a> · <a href="#screenshots">Screenshots</a> · <a href="#mcp">MCP</a><br>
  <a href="docs/learn/README.md"><strong>Ten Agent lessons (Chinese; no install)</strong></a> · <a href="#agent">Developer index</a></p>

**Turn each application, interview, and piece of feedback into a useful next step.** OfferPilot is an open-source, local-first Personal Job Agent for job search and continuous learning. Track applications and study without AI. The built-in Pilot job search agent assists with analysis, drafting, and interview scheduling; writes require your confirmation by default. It does not automatically apply or message recruiters.

## Two loops, one personal agent

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/assets/readme/2026-12/loops-en-dark.svg">
    <img width="100%" src="docs/assets/readme/2026-12/loops-en-light.svg" alt="Job search loop: fit, tailor, archive, interview, review. Growth loop: practice, find gaps, study, retest, compare.">
  </picture>
</p>

- **Job search:** [Track applications and check fit](docs/product-manual/产品说明书.md#s03) → [tailor your resume and prepare materials](docs/product-manual/产品说明书.md#s04) → archive the submitted version → [prepare and practice mock interviews](docs/product-manual/产品说明书.md#s06) → [review interviews and feedback](docs/product-manual/产品说明书.md#s07) → [compare offers and prepare negotiations](docs/product-manual/产品说明书.md#s10).
- **Growth:** Practice, record feedback, identify gaps, and [study independently](docs/product-manual/产品说明书.md#standalone-learning) before trying another scenario. Start without a job description or resume.

## Screenshots

Real source-edition components with fictional fixtures (Chinese UI). These are demonstrations, not actual hiring outcomes. The Windows prerelease may differ.

| Decide with evidence | Practice from the submitted resume | Learn and retest |
| --- | --- | --- |
| [![Job fit map with qualifications and evidence](docs/assets/readme/2026-12/fit.webp)](docs/assets/readme/2026-12/fit.webp) | [![Submitted-version interview practice](docs/assets/readme/2026-12/practice.webp)](docs/assets/readme/2026-12/practice.webp) | [![Independent lesson comparing original answers](docs/assets/readme/2026-12/study.webp)](docs/assets/readme/2026-12/study.webp) |
| Compare the job description with experience and unresolved requirements. | Practice concrete contributions and results against the archived version. | Compare original answers; feedback on the selected approach is not a competency score. |

[More walkthroughs and historical screenshots](docs/product-manual/README.md) · [Review, approve or reject Pilot proposals](docs/product-manual/产品说明书.md#s11) (Chinese).

## Getting started

Launch one way below. To track a role, add it under Applications. To practice without a role, resume or model setup, open the [idempotency and retries lesson](docs/product-manual/产品说明书.md#standalone-learning) from the interview area. [Configure an AI provider](docs/product-manual/产品说明书.md#start) only if needed (Chinese walkthroughs).

### Windows x64

[Download experimental prerelease v0.1.0-desktop.2](https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2). It is unsigned; start with test data. Download the installer and matching `.sha256`, verify the source and integrity, and stop and [report issues](https://github.com/offercontext/offerPilot/issues) if the system or browser blocks it. Do not bypass security protections.

<details>
<summary>Verify, install and back up</summary>

```powershell
Get-FileHash .\OfferPilot-Desktop-0.1.0-desktop.2-win-x64-setup.exe -Algorithm SHA256
```

Compare with Release and the checksum file; the hash checks integrity only, not publisher identity. Run the verified installer, no separate runtime needed. Updates are manual. Quit and back up `%APPDATA%\OfferPilot Desktop\` before changing versions. Uninstalling retains data by default. Desktop and source workspaces are separate; no automatic migration or guaranteed cross-version compatibility. [Desktop validation](docs/architecture/desktop-validation.md) · [Updates](docs/architecture/desktop-updates.md)

</details>

### Docker

<details>
<summary>Git and Docker (data: offerpilot-data volume)</summary>

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
docker build -t offerpilot .
docker run --rm -p 127.0.0.1:8080:8080 -v offerpilot-data:/data offerpilot
```

</details>

### From source

<details>
<summary>Git, uv, Python 3.11+, Node.js and npm (data: ~/.offerpilot)</summary>

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
uv sync
npm --prefix web ci
npm --prefix web run build
uv run op start
```

Set `OFFERPILOT_DATA` to change the data directory.

</details>

Open [http://localhost:8080](http://localhost:8080) after Docker or source startup, or use the port shown in the terminal. [Troubleshooting](docs/product-manual/产品说明书.md#常见情况怎么处理) (Chinese).

<a id="mcp"></a>
## Connect your own agent with MCP

The source edition supports local stdio MCP clients such as DSH and Claude Code. Reads are limited to selected applications and events by default. Resume library and Knowledge require separate global read grants; approve writes in a separate trusted terminal, not through the agent itself. Run `uv run op mcp --help` and see [setup and grants](docs/architecture/external-agent-mcp.md). For DSH use either the [plugin](plugins/dsh-offerpilot/README.md) or configuration file.

<a id="agent"></a>
## Learn Agent Harness while building

[Start learning Agent Harness (Chinese; no installation required)](docs/learn/README.md) through one interview example. The [optional Python lab](docs/learn/examples/README.md) and [source walkthrough](docs/learn/advanced/README.md) are also in Chinese.

<details>
<summary>Agent and developer index: code, contracts, tests and evals</summary>

Read [AGENTS.md](AGENTS.md) and the [code map](docs/architecture/code-map/README.md) before editing.
- [React entry](web/src/layout/AppShell.tsx) · [Route owners](docs/architecture/code-map/route-coverage.md) · [FastAPI](src/offerpilot/api.py) · [CLI](src/offerpilot/cli.py)
- [Memory and Knowledge](docs/architecture/code-map/knowledge-memory.md) · [Job fit](docs/architecture/code-map/opportunity-offers.md#11-个性化岗位决策)
- [Pilot runtime](docs/architecture/code-map/pilot-runtime.md) · [Recovery policy](contracts/recovery-policy.v1.json)
- [Contributions and tests](CONTRIBUTING.md#quality-gates) · [Test selection](scripts/select_tests.py) · [Harness evaluation](docs/architecture/harness-core-operations.md) · [Release checks](docs/p0-release-checklist.md)

</details>

## Privacy and limitations

Local workspace storage; AI sends relevant materials to your configured model service and may incur fees. External agents use their own models. Verify generated details, dates and numbers; you decide whether to apply, accept or negotiate. Standard interview audio stays in the browser; [offline Whisper](web/public/offline-whisper-NOTICE.md) downloads on request. [Experimental real-time voice](voice-runtime/README.md) requires separate consent and sends audio to the speech process on the device or server running OfferPilot, without saving raw audio. [offerContext Hub](https://hub.offercontext.cn) is a separate online service.

## License

[AGPLv3](LICENSE). The header illustration is an original conceptual navigator, not an installed avatar. The optional Haru receptionist, model data and Cubism Core belong to Live2D Inc. and are governed by [separate terms](README.md#第三方角色与运行时), outside AGPLv3.
