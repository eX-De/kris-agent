# kris-agent

`kris-agent` is a small npm CLI that validates structured experiment reports, renders them into a consistent Markdown format, and sends them to a KRIS/research-intelligence server.

It does not summarize experiments by itself. Codex, Claude Code, or a human fills the JSON report; `kris-agent` controls the schema, rendering, authentication headers, retry queue, and send contract.

## Install

```bash
npm install -g kris-agent
```

For local development:

```bash
npm install
npm run build
node dist/cli.js --help
```

## Configure

Interactive setup:

```bash
kris-agent init
```

For CI or scripted setup:

```bash
kris-agent init \
  --non-interactive \
  --base-url https://your-kris.example.com \
  --agent-token your-agent-token \
  --cf-client-id your-cloudflare-access-client-id \
  --cf-client-secret your-cloudflare-access-client-secret \
  --project-id 3 \
  --install-skill codex
```

Environment variables override config file values:

```text
KRIS_BASE_URL
KRIS_AGENT_TOKEN
CF_ACCESS_CLIENT_ID
CF_ACCESS_CLIENT_SECRET
KRIS_PROJECT_ID
KRIS_PROJECT_NAME
```

## Select a Project

`init` can select a default project interactively after it connects to KRIS. You can also switch later:

```bash
kris-agent project list
kris-agent project current
kris-agent project switch
```

Non-interactive project switch:

```bash
kris-agent project switch --non-interactive --project-id 3
```

Project commands call:

```text
GET {KRIS_BASE_URL}/api/projects
```

Reports may omit `project_id` when a default project is configured. A `project_id` in the report JSON still takes precedence.

Reports must also include brief task and code summaries:

```json
{
  "task_summary": "本次实验要验证 reranker top-k 对召回质量和延迟的影响。",
  "code_summary": "修改了 reranker 配置里的 top_k，并复用现有 eval 脚本；未改动核心模型代码。"
}
```

Agent skills should inspect user-provided folders/files and, when available, `git status` / `git diff` to summarize the relevant code, config, prompt, script, or implementation changes.

## Report Flow

```bash
kris-agent schema > experiment-report.schema.json
kris-agent validate --json report.json
kris-agent render --json report.json --out report.md
kris-agent send --json report.json --source-agent codex
```

Preview the outgoing payload without sending:

```bash
kris-agent send --json report.json --dry-run
```

Retry failed sends:

```bash
kris-agent retry
```

## Server Contract

`kris-agent send` posts to:

```text
POST {KRIS_BASE_URL}/api/experiments/reports
```

Headers:

```text
CF-Access-Client-Id: <optional Cloudflare Access service token id>
CF-Access-Client-Secret: <optional Cloudflare Access service token secret>
X-Experiment-Agent-Token: <required KRIS agent token>
Content-Type: application/json
```

Body:

```json
{
  "project_id": 1,
  "title": "experiment title",
  "markdown": "...rendered report...",
  "report_json": {},
  "source_agent": "codex",
  "idempotency_key": "...",
  "metadata": {}
}
```

## Agent Skills

- Codex skill: `skills/codex/kris-experiment-report/SKILL.md`
- Claude Code project skill: `.claude/skills/kris-report/SKILL.md`

Both skills require the agent to generate JSON, run `kris-agent validate`, and only send when explicitly asked.

Interactive `kris-agent init` asks where to install these skills:

- Codex user skill: `CODEX_HOME/skills/kris-experiment-report`, or `~/.codex/skills/kris-experiment-report`.
- Claude Code project skill: `<project>/.claude/skills/kris-report`.
- Both.
- Skip installation.

Skipping is allowed, but it removes the agent-side guardrail that keeps reports schema-first. Without a skill, Codex or Claude Code can still call `kris-agent`, but they are more likely to write free-form Markdown, forget `kris-agent validate`, or send only after an ambiguous instruction.

Interactive recovery and switching:

```bash
kris-agent skill install
kris-agent skill status
kris-agent project switch
```

Scripted installation is still available:

```bash
kris-agent skill install --target codex
kris-agent skill install --target claude-code --project-dir /path/to/project
kris-agent skill install --target both --project-dir /path/to/project
```
