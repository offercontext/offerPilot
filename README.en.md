# OfferPilot — An Open-source, Local-first Job-search Agent

[简体中文](README.md) · [Getting started](#getting-started) · [User guide](docs/product-manual/README.md) · [Screenshots](README.md#真实界面) · [MCP](#mcp) · [Agent index](#agent)

OfferPilot keeps each job description, resume version, interview and offer together. You can track applications without AI.

Pilot can look up records, draft materials and schedule interviews. Changes to important job-search records require confirmation by default. OfferPilot does not automatically submit applications or message recruiters. [Privacy and costs](#privacy-and-limitations)

## Getting started

Choose one way to launch the app, then start with what you want to do:

- **Track a role:** Add a company, role, and job description under Applications. See the [first-use guide](docs/product-manual/产品说明书.md#start) (Chinese).
- **Try a practice lesson:** Open the [idempotency and retries lesson](docs/product-manual/产品说明书.md#standalone-learning) from the interview area. No job description, résumé, or model setup required. The linked walkthrough is in Chinese.

See also the [troubleshooting guide](docs/product-manual/产品说明书.md#常见情况怎么处理) (Chinese).

| Option | Requirements | Default data location |
|---|---|---|
| [Windows x64](#windows-x64) | Unsigned test build. Start with test data. | `%APPDATA%\OfferPilot Desktop\data` |
| [Docker](#docker) | Git and Docker | `offerpilot-data` volume mounted at `/data` |
| [From source](#from-source) | Git, uv, Python 3.11+, Node.js and npm | `~/.offerpilot`, configurable via `OFFERPILOT_DATA` |

### Windows x64

[Download the experimental prerelease v0.1.0-desktop.2](https://github.com/offercontext/offerPilot/releases/tag/v0.1.0-desktop.2). Get the installer and matching `.sha256` file from Assets. Verify the source and checksum before installing. If your system or browser blocks it, stop and [report the issue](https://github.com/offercontext/offerPilot/issues). Keep security protections enabled.

<details>
<summary>Verify with PowerShell, install and back up</summary>

```powershell
Get-FileHash .\OfferPilot-Desktop-0.1.0-desktop.2-win-x64-setup.exe -Algorithm SHA256
```

Compare the hash with the release notes and checksum file. A matching hash checks file integrity only. The installer is unsigned. After verification, run the installer and launch the desktop shortcut. No separate runtime is required.

Updates are manual. Quit the app and back up `%APPDATA%\OfferPilot Desktop\` before changing versions. Uninstalling retains data by default. Desktop and source workspaces are separate. Data does not migrate automatically, and compatibility across versions is not guaranteed. [Desktop validation](docs/architecture/desktop-validation.md) · [Updates](docs/architecture/desktop-updates.md)

</details>

### Docker

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
docker build -t offerpilot .
docker run --rm -p 127.0.0.1:8080:8080 -v offerpilot-data:/data offerpilot
```

### From source

```bash
git clone https://github.com/offercontext/offerPilot.git offerpilot
cd offerpilot
uv sync
npm --prefix web ci
npm --prefix web run build
uv run oc start
```

For Docker or source, open [http://localhost:8080](http://localhost:8080). If you changed the port, use the address in the terminal.

## Features and guides

Features below describe the source edition. The Windows test build may differ. Most linked guides are in Chinese.

| Task | Start here |
|---|---|
| Application tracking | [Track roles and stages](docs/product-manual/产品说明书.md#s03), [interviews](docs/product-manual/产品说明书.md#s05) and [job email](docs/product-manual/产品说明书.md#job-mail) |
| Job fit map | Open an application and select a resume to compare its experience with the job description, your goals and preferences |
| Resume and material preparation | [Import a resume](docs/product-manual/产品说明书.md#s02) and [create a job-specific version](docs/product-manual/产品说明书.md#s04) while keeping the original |
| Mock interviews | [Practice for a role](docs/product-manual/产品说明书.md#s06) or start an AI mock interview with your own job description and résumé |
| Independent study | [Practice idempotency and retries](docs/product-manual/产品说明书.md#standalone-learning) without a role, résumé, or model setup |
| Interview reviews | [Record feedback](docs/product-manual/产品说明书.md#s07) and choose what to practice next |
| Offer comparison and negotiation preparation | [Compare pay, benefits and deadlines](docs/product-manual/产品说明书.md#s10) and draft talking points |
| Pilot agent | [Review, approve or reject a proposed change](docs/product-manual/产品说明书.md#s11) and check the saved record |

<a id="mcp"></a>

## Connect your own agent with MCP

The source edition supports local stdio MCP clients such as DSH and Claude Code. By default, reads cover only selected applications and events. The resume library and Knowledge each require a separate global read grant. You approve writes in a separate trusted terminal. The agent cannot approve its own proposals.

Run `uv run oc mcp --help` for commands. See [setup, grants and revocation](docs/architecture/external-agent-mcp.md). For DSH, use either the [plugin](plugins/dsh-offerpilot/README.md) or the configuration file.

<a id="agent"></a>

## Agent index

Before editing, read [AGENTS.md](AGENTS.md). Use the [code map](docs/architecture/code-map/README.md) to find the feature or symptom, then check the implementation and its tests.

| Search for | Entry points |
|---|---|
| UI, API, CLI | [React pages](web/src/layout/AppShell.tsx) · [Route owners](docs/architecture/code-map/route-coverage.md) · [FastAPI](src/offerpilot/api.py) · [oc commands](src/offerpilot/cli.py) |
| Memory and job fit | [Memory and Knowledge](docs/architecture/code-map/knowledge-memory.md) · [Fit map and rules](docs/architecture/code-map/opportunity-offers.md#11-个性化岗位决策) |
| Pilot tools, approvals and recovery | [Runtime](docs/architecture/code-map/pilot-runtime.md) · [Recovery policy](contracts/recovery-policy.v1.json) |
| Tests and contributions | [Development commands](CONTRIBUTING.md#quality-gates) · [Test selection](scripts/select_tests.py) · [Harness evaluation with `oc eval`](docs/architecture/harness-core-operations.md) · [Release checks](docs/p0-release-checklist.md) |

To [explore the agent](docs/learn/README.md), follow [an interview from request to calendar](docs/learn/01-record-an-interview.md), try [a Python experiment without an API key](docs/learn/examples/README.md) or read the [source walkthrough](docs/learn/advanced/README.md).

## Privacy and limitations

- Workspace data is stored locally. AI features send relevant materials to your configured model service and may incur provider fees. External agents use their own models and may also send data off-device. Check generated details, dates and numbers. Decisions about applications, offers and negotiation remain yours.
- Standard interview audio stays in the browser. [Offline Whisper](web/public/offline-whisper-NOTICE.md) downloads to the browser cache on request. [Real-time voice](voice-runtime/README.md) requires separate consent and sends audio to a speech process on the device or server running OfferPilot. It does not save raw recordings.
- [offerContext Hub](https://hub.offercontext.cn) is a separate online service with its own features and data practices.

## License

The project uses [AGPLv3](LICENSE). You can hide the optional Haru character in settings. Live2D Inc. owns the Haru sample, model data and Cubism Core. Their [separate terms](README.md#第三方角色与运行时) apply.
