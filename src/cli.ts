#!/usr/bin/env node
import { existsSync } from "node:fs";
import { copyFile, mkdir, readFile, readdir, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { REPORT_SCHEMA } from "./schema.js";
import { validateReport } from "./validation.js";
import { renderReport } from "./render.js";
import { readJson, writeText } from "./io.js";
import { defaultConfigPath, KrisConfig, readConfig, resolveSettings, writeConfig } from "./config.js";
import { createSendPayload, inferSourceAgent } from "./payload.js";
import { endpointFor, fetchProjects, KrisProject, sendPayload } from "./client.js";
import { listSpool, removeSpoolRecord, saveFailedPayload, updateSpoolRecord } from "./spool.js";

interface ParsedArgs {
  command: string;
  values: Map<string, string>;
  flags: Set<string>;
}

type SkillInstallTarget = "codex" | "claude-code" | "both" | "none";

interface SkillInstallResult {
  target: SkillInstallTarget;
  installed: {
    codex?: { path: string };
    claude_code?: { path: string };
  };
  skipped: boolean;
}

function parseArgs(argv: string[]): ParsedArgs {
  let command = argv[0] || "help";
  let start = 1;
  if (argv[0] === "help" && argv[1] && !argv[1].startsWith("--")) {
    const parts = ["help"];
    let index = 1;
    while (argv[index] && !argv[index].startsWith("--")) {
      parts.push(argv[index]);
      index += 1;
    }
    command = parts.join(":");
    start = index;
  } else if (argv[1] && !argv[1].startsWith("--")) {
    command = `${command}:${argv[1]}`;
    start = 2;
  }
  const rest = argv.slice(start);
  const values = new Map<string, string>();
  const flags = new Set<string>();
  for (let index = 0; index < rest.length; index += 1) {
    const arg = rest[index];
    if (!arg.startsWith("--")) {
      throw new Error(`Unexpected argument: ${arg}`);
    }
    const eq = arg.indexOf("=");
    if (eq !== -1) {
      values.set(arg.slice(2, eq), arg.slice(eq + 1));
      continue;
    }
    const name = arg.slice(2);
    const next = rest[index + 1];
    if (next && !next.startsWith("--")) {
      values.set(name, next);
      index += 1;
    } else {
      flags.add(name);
    }
  }
  return { command, values, flags };
}

function option(args: ParsedArgs, name: string): string | undefined {
  return args.values.get(name);
}

function flag(args: ParsedArgs, name: string): boolean {
  return args.flags.has(name);
}

function requireOption(args: ParsedArgs, name: string): string {
  const value = option(args, name);
  if (!value) throw new Error(`Missing required option --${name}`);
  return value;
}

function printJson(value: unknown): void {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

function printHelp(): void {
  process.stdout.write(`kris-agent

Validate, render, and send structured experiment reports to a KRIS / research-intelligence server.

Common flow:
  kris-agent init
  kris-agent project switch
  kris-agent validate --json report.json
  kris-agent send --json report.json --source-agent codex

Commands:
  version           Print the installed kris-agent version.
  init              Configure server URL, tokens, default project, and optional agent skills.
  project list      List KRIS projects available through the configured server.
  project current   Show the currently selected default project.
  project switch    Select or change the default project interactively or by --project-id.
  skill install     Install Codex and/or Claude Code skill instructions; interactive by default.
  skill status      Show where skills are installed and how to repair missing installs.
  schema            Print the report JSON schema.
  validate          Validate report.json and fill configured default project_id when omitted.
  render            Render validated report JSON into the fixed Markdown template.
  send              Render and POST a report to KRIS; failed sends are spooled locally.
  retry             Retry locally spooled failed sends.

Usage:
  kris-agent version
  kris-agent --version
  kris-agent init [--base-url URL] [--agent-token TOKEN] [--cf-client-id ID] [--cf-client-secret SECRET] [--project-id ID] [--force] [--non-interactive] [--skip-project] [--install-skill codex|claude-code|both|none] [--skip-skill]
  kris-agent project list
  kris-agent project current
  kris-agent project switch [--project-id ID] [--non-interactive]
  kris-agent skill install [--target codex|claude-code|both|none] [--project-dir DIR] [--codex-home DIR]
  kris-agent skill status [--project-dir DIR] [--codex-home DIR]
  kris-agent schema
  kris-agent validate --json report.json
  kris-agent render --json report.json [--out report.md]
  kris-agent send --json report.json [--source-agent codex|claude-code|manual] [--dry-run]
  kris-agent retry [--dry-run]

Options:
  --json -              Read JSON from stdin.
  --base-url URL        Override KRIS_BASE_URL.
  --agent-token TOKEN   Override KRIS_AGENT_TOKEN.
  --cf-client-id ID     Override CF_ACCESS_CLIENT_ID.
  --cf-client-secret S  Override CF_ACCESS_CLIENT_SECRET.
  --project-id ID       KRIS project id for init/project switch, or report project override.
  --project-dir DIR     Project directory for Claude Code skill install/status.
  --codex-home DIR      Codex home directory; defaults to CODEX_HOME or ~/.codex.

Detailed help:
  kris-agent init --help
  kris-agent skill install --help
  kris-agent project switch --help
  kris-agent send --help
`);
}

function printCommandHelp(command: string): void {
  switch (command) {
    case "version":
      process.stdout.write(`kris-agent version

Print the installed package version from package.json.

Usage:
  kris-agent version
  kris-agent --version
  kris-agent -v
`);
      return;
    case "init":
      process.stdout.write(`kris-agent init

Configure kris-agent for a KRIS server. Interactive mode asks for server URL, agent token,
optional Cloudflare Access service token fields, default project selection, and skill install target.

Usage:
  kris-agent init
  kris-agent init --non-interactive --base-url URL --agent-token TOKEN [--project-id ID]

Options:
  --base-url URL                         KRIS server base URL.
  --agent-token TOKEN                    Token sent as X-Experiment-Agent-Token.
  --cf-client-id ID                      Optional Cloudflare Access service token id.
  --cf-client-secret SECRET              Optional Cloudflare Access service token secret.
  --project-id ID                        Select this KRIS project during init.
  --skip-project                         Do not select a default project now.
  --install-skill codex|claude-code|both|none
                                         Scripted skill install choice.
  --skip-skill                           Do not install skills during init.
  --force                                Overwrite existing config values without the existing-config notice.
  --non-interactive                      Require values from flags/env and print JSON only.

Recovery:
  kris-agent skill install
  kris-agent project switch
`);
      return;
    case "project":
      process.stdout.write(`kris-agent project

Manage the default KRIS project used when a report JSON omits project_id.

Usage:
  kris-agent project list
  kris-agent project current
  kris-agent project switch [--project-id ID] [--non-interactive]

Notes:
  These commands call GET {KRIS_BASE_URL}/api/projects using the configured agent token
  and optional Cloudflare Access headers.
`);
      return;
    case "project:list":
      process.stdout.write(`kris-agent project list

List projects returned by KRIS /api/projects and show the current default project.

Usage:
  kris-agent project list
`);
      return;
    case "project:current":
      process.stdout.write(`kris-agent project current

Show the default project saved in the local kris-agent config.

Usage:
  kris-agent project current
`);
      return;
    case "project:switch":
      process.stdout.write(`kris-agent project switch

Select the default project. Interactive mode lists projects and prompts for a number or id.

Usage:
  kris-agent project switch
  kris-agent project switch --non-interactive --project-id 3

Options:
  --project-id ID       Project id to save as the default.
  --non-interactive     Do not prompt; requires --project-id.
`);
      return;
    case "skill":
      process.stdout.write(`kris-agent skill

Install or inspect agent skill instructions. Skills teach Codex and Claude Code to produce
schema-first report JSON, run validation, and avoid sending free-form Markdown.

Usage:
  kris-agent skill install
  kris-agent skill status
`);
      return;
    case "skill:install":
      process.stdout.write(`kris-agent skill install

Install Codex and/or Claude Code skill instructions. Without --target this command is interactive
and asks where to install. This is the recommended recovery command after skipping skills in init.

Usage:
  kris-agent skill install
  kris-agent skill install --target codex
  kris-agent skill install --target claude-code --project-dir DIR
  kris-agent skill install --target both --project-dir DIR

Options:
  --target codex|claude-code|both|none   Skill target. Omit for interactive selection.
  --project-dir DIR                      Project directory for Claude Code project skill.
  --codex-home DIR                       Codex home directory; defaults to CODEX_HOME or ~/.codex.

Installed paths:
  Codex:       CODEX_HOME/skills/kris-experiment-report
  Claude Code: <project>/.claude/skills/kris-report
`);
      return;
    case "skill:status":
      process.stdout.write(`kris-agent skill status

Show whether Codex and Claude Code skills are installed and print interactive repair commands.

Usage:
  kris-agent skill status
  kris-agent skill status --project-dir DIR

Options:
  --project-dir DIR     Project directory to inspect for Claude Code skill.
  --codex-home DIR      Codex home directory to inspect.
`);
      return;
    case "schema":
      process.stdout.write(`kris-agent schema

Print the JSON schema agents and humans must follow when writing report.json.

Usage:
  kris-agent schema
`);
      return;
    case "validate":
      process.stdout.write(`kris-agent validate

Validate a structured report JSON. If report.project_id is omitted and a default project is configured,
validation fills it in for downstream render/send.

Usage:
  kris-agent validate --json report.json
  kris-agent validate --json - < report.json

Options:
  --json PATH|-
  --project-id ID       Override configured default project for this validation.
`);
      return;
    case "render":
      process.stdout.write(`kris-agent render

Validate report JSON and render the fixed Markdown sections used by KRIS, UI, Obsidian, and knowledge chunks.

Usage:
  kris-agent render --json report.json
  kris-agent render --json report.json --out report.md

Options:
  --json PATH|-
  --out PATH            Write Markdown to a file. Omit to print to stdout.
  --project-id ID       Override configured default project for this render.
`);
      return;
    case "send":
      process.stdout.write(`kris-agent send

Validate, render, and POST the report to KRIS /api/experiments/reports. Failed requests are saved
to the local spool and can be retried later.

Usage:
  kris-agent send --json report.json --source-agent codex
  kris-agent send --json report.json --source-agent claude-code
  kris-agent send --json report.json --dry-run

Options:
  --json PATH|-
  --source-agent codex|claude-code|manual
  --dry-run             Print endpoint and payload without sending.
  --project-id ID       Override configured default project for this send.
`);
      return;
    case "retry":
      process.stdout.write(`kris-agent retry

Retry reports saved after failed send attempts. Successful records are removed from the spool.

Usage:
  kris-agent retry
  kris-agent retry --dry-run
`);
      return;
    default:
      printHelp();
      return;
  }
}

async function packageVersion(): Promise<string> {
  try {
    const pkg = JSON.parse(await readFile(join(packageRoot(), "package.json"), "utf8")) as { version?: unknown };
    return String(pkg.version || "0.0.0");
  } catch {
    return "0.0.0";
  }
}

async function printVersion(): Promise<void> {
  process.stdout.write(`${await packageVersion()}\n`);
}

function maskSecret(value: string | undefined): string {
  if (!value) return "";
  if (value.length <= 6) return "*".repeat(value.length);
  return `${value.slice(0, 3)}${"*".repeat(Math.min(12, value.length - 6))}${value.slice(-3)}`;
}

async function askText(
  rl: ReturnType<typeof createInterface>,
  label: string,
  currentValue = "",
  required = false
): Promise<string> {
  const suffix = currentValue ? ` [${currentValue}]` : "";
  while (true) {
    const answer = (await rl.question(`${label}${suffix}: `)).trim();
    const value = answer || currentValue;
    if (value || !required) return value;
    process.stdout.write("This value is required.\n");
  }
}

async function askYesNo(rl: ReturnType<typeof createInterface>, label: string, defaultValue = true): Promise<boolean> {
  const suffix = defaultValue ? " [Y/n]" : " [y/N]";
  const answer = (await rl.question(`${label}${suffix}: `)).trim().toLowerCase();
  if (!answer) return defaultValue;
  return ["y", "yes"].includes(answer);
}

function packageRoot(): string {
  return dirname(dirname(fileURLToPath(import.meta.url)));
}

function skillSourceDir(target: "codex" | "claude-code"): string {
  return target === "codex"
    ? join(packageRoot(), "skills", "codex", "kris-experiment-report")
    : join(packageRoot(), ".claude", "skills", "kris-report");
}

function codexSkillDir(codexHome?: string): string {
  const root = codexHome || process.env.CODEX_HOME || join(homedir(), ".codex");
  return join(root, "skills", "kris-experiment-report");
}

function claudeSkillDir(projectDir?: string): string {
  return join(resolve(projectDir || process.cwd()), ".claude", "skills", "kris-report");
}

async function copyDirectoryContents(source: string, target: string): Promise<void> {
  if (!existsSync(source)) {
    throw new Error(`Skill source directory is missing: ${source}`);
  }
  await mkdir(target, { recursive: true });
  for (const entry of await readdir(source)) {
    const sourcePath = join(source, entry);
    const targetPath = join(target, entry);
    const info = await stat(sourcePath);
    if (info.isDirectory()) {
      await copyDirectoryContents(sourcePath, targetPath);
      continue;
    }
    if (info.isFile()) {
      await mkdir(dirname(targetPath), { recursive: true });
      await copyFile(sourcePath, targetPath);
    }
  }
}

function parseSkillTarget(raw: string | undefined, fallback?: SkillInstallTarget): SkillInstallTarget | undefined {
  if (!raw) return fallback;
  const normalized = raw.trim().toLowerCase();
  if (["codex", "claude-code", "both", "none"].includes(normalized)) {
    return normalized as SkillInstallTarget;
  }
  if (normalized === "claude") return "claude-code";
  if (["skip", "no", "false"].includes(normalized)) return "none";
  throw new Error("--target/--install-skill must be one of: codex, claude-code, both, none");
}

function skillTargetNeedsClaude(target: SkillInstallTarget): boolean {
  return target === "claude-code" || target === "both";
}

async function installSkills(target: SkillInstallTarget, args: ParsedArgs): Promise<SkillInstallResult> {
  const installed: SkillInstallResult["installed"] = {};
  if (target === "none") {
    return { target, installed, skipped: true };
  }
  if (target === "codex" || target === "both") {
    const destination = codexSkillDir(option(args, "codex-home"));
    await copyDirectoryContents(skillSourceDir("codex"), destination);
    installed.codex = { path: destination };
  }
  if (target === "claude-code" || target === "both") {
    const destination = claudeSkillDir(option(args, "project-dir"));
    await copyDirectoryContents(skillSourceDir("claude-code"), destination);
    installed.claude_code = { path: destination };
  }
  return { target, installed, skipped: false };
}

function printSkillSkipWarning(): void {
  process.stdout.write(`
Agent skills are optional, but they are the guardrail that tells Codex/Claude Code to:
  - generate report.json from the shared schema instead of free-form Markdown;
  - run kris-agent validate before sending;
  - only send when the user explicitly asks.
Skipping skills means the CLI still works, but agents are more likely to omit validation or drift from the required report format.
`);
}

function printSkillRecoveryCommands(projectDir = "<project-dir>"): void {
  process.stdout.write(`
Interactive recovery:
  kris-agent skill install
  kris-agent skill status
  kris-agent project switch

Scripted alternatives:
  kris-agent skill install --target codex
  kris-agent skill install --target claude-code --project-dir ${projectDir}
  kris-agent skill install --target both --project-dir ${projectDir}
`);
}

async function askSkillTarget(rl: ReturnType<typeof createInterface>): Promise<SkillInstallTarget> {
  process.stdout.write(`
Install agent skill instructions?
  1. Codex user skill (${codexSkillDir()})
  2. Claude Code project skill (${claudeSkillDir()})
  3. Both
  4. Do not install now
`);
  while (true) {
    const answer = (await rl.question("Select skill install target [1]: ")).trim().toLowerCase();
    if (!answer || answer === "1" || answer === "codex") return "codex";
    if (answer === "2" || answer === "claude" || answer === "claude-code") return "claude-code";
    if (answer === "3" || answer === "both") return "both";
    if (answer === "4" || ["none", "skip", "no", "n"].includes(answer)) return "none";
    process.stdout.write("Enter 1, 2, 3, or 4.\n");
  }
}

async function installSkillsInteractively(args: ParsedArgs): Promise<SkillInstallResult> {
  printSkillSkipWarning();
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  let target: SkillInstallTarget;
  try {
    target = await askSkillTarget(rl);
    if (skillTargetNeedsClaude(target) && !option(args, "project-dir")) {
      const projectDir = await askText(rl, "Claude Code project directory", process.cwd(), true);
      args.values.set("project-dir", projectDir);
    }
  } finally {
    rl.close();
  }

  if (target === "none") {
    printSkillRecoveryCommands();
    return { target, installed: {}, skipped: true };
  }
  const result = await installSkills(target, args);
  process.stdout.write("\nInstalled skills:\n");
  if (result.installed.codex) process.stdout.write(`  Codex: ${result.installed.codex.path}\n`);
  if (result.installed.claude_code) process.stdout.write(`  Claude Code: ${result.installed.claude_code.path}\n`);
  printSkillRecoveryCommands(option(args, "project-dir") || "<project-dir>");
  return result;
}

async function skillStatus(args: ParsedArgs): Promise<void> {
  const codexPath = codexSkillDir(option(args, "codex-home"));
  const claudePath = claudeSkillDir(option(args, "project-dir"));
  printJson({
    ok: true,
    codex: {
      installed: existsSync(join(codexPath, "SKILL.md")),
      path: codexPath
    },
    claude_code: {
      installed: existsSync(join(claudePath, "SKILL.md")),
      path: claudePath
    },
    remediation: {
      interactive: {
        skill_install: "kris-agent skill install",
        skill_status: "kris-agent skill status",
        project_switch: "kris-agent project switch"
      },
      scripted: {
        codex: "kris-agent skill install --target codex",
        claude_code: `kris-agent skill install --target claude-code --project-dir ${resolve(option(args, "project-dir") || process.cwd())}`,
        both: `kris-agent skill install --target both --project-dir ${resolve(option(args, "project-dir") || process.cwd())}`
      }
    }
  });
}

async function askSecret(label: string, currentValue = "", required = false): Promise<string> {
  const stdin = process.stdin;
  const stdout = process.stdout;
  const suffix = currentValue ? ` [${maskSecret(currentValue)}]` : "";

  if (!stdin.isTTY || !stdout.isTTY || typeof stdin.setRawMode !== "function") {
    const rl = createInterface({ input: stdin, output: stdout });
    try {
      return askText(rl, label, currentValue, required);
    } finally {
      rl.close();
    }
  }

  while (true) {
    stdout.write(`${label}${suffix}: `);
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    let value = "";
    try {
      await new Promise<void>((resolvePromise, reject) => {
        const onData = (chunk: string) => {
          if (chunk === "\u0003") {
            cleanup();
            reject(new Error("Interrupted"));
            return;
          }
          if (chunk === "\r" || chunk === "\n") {
            cleanup();
            resolvePromise();
            return;
          }
          if (chunk === "\u007f" || chunk === "\b") {
            value = value.slice(0, -1);
            return;
          }
          value += chunk;
        };
        const cleanup = () => {
          stdin.off("data", onData);
          stdin.setRawMode(false);
          stdout.write("\n");
        };
        stdin.on("data", onData);
      });
    } finally {
      if (stdin.isRaw) stdin.setRawMode(false);
    }
    const finalValue = value.trim() || currentValue;
    if (finalValue || !required) return finalValue;
    stdout.write("This value is required.\n");
  }
}

async function normalizedReportFromJson(path: string, args?: ParsedArgs) {
  const settings = args ? await settingsFromArgs(args) : await resolveSettings();
  const projectOverride = Number(option(args || { command: "", values: new Map(), flags: new Set() }, "project-id"));
  const defaultProjectId = Number.isInteger(projectOverride) && projectOverride > 0
    ? projectOverride
    : settings.defaultProjectId;
  const result = validateReport(await readJson(path), { defaultProjectId });
  if (!result.ok || !result.report) {
    printJson({ ok: false, errors: result.errors });
    process.exitCode = 1;
    return null;
  }
  return result.report;
}

function projectLabel(project: KrisProject): string {
  const status = project.status ? ` · ${project.status}` : "";
  return `#${project.id} ${project.name}${status}`;
}

function projectIdFromArgs(args: ParsedArgs): number | undefined {
  const raw = option(args, "project-id") || option(args, "id");
  if (!raw) return undefined;
  const projectId = Number(raw);
  if (!Number.isInteger(projectId) || projectId < 1) {
    throw new Error("--project-id must be a positive integer");
  }
  return projectId;
}

function findProject(projects: KrisProject[], projectId: number): KrisProject {
  const project = projects.find((item) => item.id === projectId);
  if (!project) {
    throw new Error(`Project #${projectId} was not returned by KRIS /api/projects.`);
  }
  return project;
}

async function chooseProjectInteractively(
  projects: KrisProject[],
  currentProjectId?: number
): Promise<KrisProject | null> {
  if (!projects.length) {
    throw new Error("KRIS returned no projects.");
  }
  process.stdout.write("\nAvailable KRIS projects:\n");
  projects.forEach((project, index) => {
    const marker = currentProjectId === project.id ? " *" : "";
    process.stdout.write(`  ${index + 1}. ${projectLabel(project)}${marker}\n`);
  });
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    while (true) {
      const answer = (await rl.question("Select project by number or id (blank to skip): ")).trim();
      if (!answer) return null;
      const parsed = Number(answer);
      if (!Number.isInteger(parsed) || parsed < 1) {
        process.stdout.write("Enter a project number or id.\n");
        continue;
      }
      const byIndex = projects[parsed - 1];
      const byId = projects.find((project) => project.id === parsed);
      return byIndex || byId || null;
    }
  } finally {
    rl.close();
  }
}

async function saveDefaultProject(project: KrisProject): Promise<void> {
  const current = await readConfig(defaultConfigPath());
  const next: KrisConfig = {
    ...current,
    default_project_id: project.id,
    default_project_name: project.name
  };
  await writeConfig(next);
}

async function selectProject(
  args: ParsedArgs,
  options: { allowInteractive: boolean }
): Promise<KrisProject | null> {
  const settings = await settingsFromArgs(args);
  const projects = await fetchProjects(settings);
  const explicitProjectId = projectIdFromArgs(args);
  if (explicitProjectId) {
    return findProject(projects, explicitProjectId);
  }
  if (!options.allowInteractive) {
    throw new Error("Missing --project-id for non-interactive project selection.");
  }
  return chooseProjectInteractively(projects, settings.defaultProjectId);
}

async function commandInit(args: ParsedArgs): Promise<void> {
  const path = defaultConfigPath();
  const current = await readConfig(path);
  const nonInteractive = flag(args, "non-interactive") || !process.stdin.isTTY;
  if (existsSync(path) && !flag(args, "force") && !nonInteractive) {
    process.stdout.write(`Config already exists at ${path}. Press Enter to keep current values.\n`);
  }
  const configured = {
    base_url: option(args, "base-url") || process.env.KRIS_BASE_URL || current.base_url || "",
    agent_token: option(args, "agent-token") || process.env.KRIS_AGENT_TOKEN || current.agent_token || "",
    cf_access_client_id: option(args, "cf-client-id") || process.env.CF_ACCESS_CLIENT_ID || current.cf_access_client_id || "",
    cf_access_client_secret: option(args, "cf-client-secret") || process.env.CF_ACCESS_CLIENT_SECRET || current.cf_access_client_secret || "",
    default_project_id: current.default_project_id,
    default_project_name: current.default_project_name
  };

  if (nonInteractive) {
    if (!configured.base_url || !configured.agent_token) {
      throw new Error("Non-interactive init requires --base-url and --agent-token, or KRIS_BASE_URL and KRIS_AGENT_TOKEN.");
    }
    await writeConfig(configured);
    let selectedProject: KrisProject | null = null;
    if (projectIdFromArgs(args)) {
      selectedProject = await selectProject(args, { allowInteractive: false });
      if (!selectedProject) throw new Error("Project selection failed.");
      await saveDefaultProject(selectedProject);
    }
    const skillTarget = flag(args, "skip-skill")
      ? "none"
      : parseSkillTarget(option(args, "install-skill"));
    const skillInstall = skillTarget ? await installSkills(skillTarget, args) : null;
    printJson({ ok: true, config_path: path, default_project: selectedProject, skill_install: skillInstall });
    return;
  }

  process.stdout.write("Configure kris-agent. Cloudflare Access fields are optional; press Enter to skip or keep existing values.\n");
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    configured.base_url = await askText(rl, "KRIS base URL", configured.base_url, true);
  } finally {
    rl.close();
  }
  configured.agent_token = await askSecret("KRIS agent token", configured.agent_token, true);
  const rl2 = createInterface({ input: process.stdin, output: process.stdout });
  try {
    configured.cf_access_client_id = await askText(rl2, "Cloudflare Access client id", configured.cf_access_client_id, false);
  } finally {
    rl2.close();
  }
  configured.cf_access_client_secret = await askSecret("Cloudflare Access client secret", configured.cf_access_client_secret, false);

  await writeConfig({
    base_url: configured.base_url,
    agent_token: configured.agent_token,
    cf_access_client_id: configured.cf_access_client_id,
    cf_access_client_secret: configured.cf_access_client_secret,
    default_project_id: configured.default_project_id,
    default_project_name: configured.default_project_name
  });
  let selectedProject: KrisProject | null = null;
  if (!flag(args, "skip-project")) {
    const askRl = createInterface({ input: process.stdin, output: process.stdout });
    let shouldSelect = false;
    try {
      shouldSelect = await askYesNo(askRl, "Select default KRIS project now", true);
    } finally {
      askRl.close();
    }
    if (shouldSelect) {
      selectedProject = await selectProject(args, { allowInteractive: true });
      if (selectedProject) await saveDefaultProject(selectedProject);
    }
  }
  let skillInstall: SkillInstallResult | null = null;
  if (flag(args, "skip-skill")) {
    printSkillSkipWarning();
    printSkillRecoveryCommands();
    skillInstall = { target: "none", installed: {}, skipped: true };
  } else {
    const requestedSkillTarget = parseSkillTarget(option(args, "install-skill"));
    if (requestedSkillTarget) {
      if (skillTargetNeedsClaude(requestedSkillTarget) && !option(args, "project-dir")) {
        const rl3 = createInterface({ input: process.stdin, output: process.stdout });
        try {
          args.values.set("project-dir", await askText(rl3, "Claude Code project directory", process.cwd(), true));
        } finally {
          rl3.close();
        }
      }
      skillInstall = await installSkills(requestedSkillTarget, args);
      if (requestedSkillTarget === "none") {
        printSkillSkipWarning();
      } else {
        process.stdout.write("\nInstalled skills:\n");
        if (skillInstall.installed.codex) process.stdout.write(`  Codex: ${skillInstall.installed.codex.path}\n`);
        if (skillInstall.installed.claude_code) process.stdout.write(`  Claude Code: ${skillInstall.installed.claude_code.path}\n`);
      }
      printSkillRecoveryCommands(option(args, "project-dir") || "<project-dir>");
    } else {
      skillInstall = await installSkillsInteractively(args);
    }
  }
  printJson({ ok: true, config_path: path, default_project: selectedProject, skill_install: skillInstall });
}

async function commandValidate(args: ParsedArgs): Promise<void> {
  const report = await normalizedReportFromJson(requireOption(args, "json"), args);
  if (!report) return;
  printJson({ ok: true, report });
}

async function commandRender(args: ParsedArgs): Promise<void> {
  const report = await normalizedReportFromJson(requireOption(args, "json"), args);
  if (!report) return;
  const markdown = renderReport(report);
  const out = option(args, "out");
  await writeText(out, markdown);
  if (out && out !== "-") printJson({ ok: true, out });
}

async function createPayloadFromArgs(args: ParsedArgs) {
  const report = await normalizedReportFromJson(requireOption(args, "json"), args);
  if (!report) return null;
  const sourceAgent = inferSourceAgent(option(args, "source-agent"));
  const markdown = renderReport(report);
  return createSendPayload(report, markdown, sourceAgent);
}

async function commandProjectList(args: ParsedArgs): Promise<void> {
  const settings = await settingsFromArgs(args);
  const projects = await fetchProjects(settings);
  printJson({
    ok: true,
    current_project: settings.defaultProjectId
      ? { id: settings.defaultProjectId, name: settings.defaultProjectName || "" }
      : null,
    items: projects
  });
}

async function commandProjectCurrent(args: ParsedArgs): Promise<void> {
  const settings = await settingsFromArgs(args);
  printJson({
    ok: true,
    current_project: settings.defaultProjectId
      ? { id: settings.defaultProjectId, name: settings.defaultProjectName || "" }
      : null,
    config_path: settings.configPath
  });
}

async function commandProjectSwitch(args: ParsedArgs): Promise<void> {
  const nonInteractive = flag(args, "non-interactive") || !process.stdin.isTTY;
  const project = await selectProject(args, { allowInteractive: !nonInteractive });
  if (!project) {
    printJson({ ok: false, skipped: true });
    process.exitCode = 1;
    return;
  }
  await saveDefaultProject(project);
  printJson({ ok: true, current_project: project, config_path: defaultConfigPath() });
}

async function commandSkillInstall(args: ParsedArgs): Promise<void> {
  const target = parseSkillTarget(option(args, "target"));
  if (!target) {
    if (!process.stdin.isTTY) {
      throw new Error("Missing --target for non-interactive skill install.");
    }
    printJson(await installSkillsInteractively(args));
    return;
  }
  const result = await installSkills(target, args);
  printJson({ ok: true, ...result });
}

async function settingsFromArgs(args: ParsedArgs) {
  return resolveSettings({
    baseUrl: option(args, "base-url"),
    agentToken: option(args, "agent-token"),
    cfAccessClientId: option(args, "cf-client-id"),
    cfAccessClientSecret: option(args, "cf-client-secret")
  });
}

async function commandSend(args: ParsedArgs): Promise<void> {
  const payload = await createPayloadFromArgs(args);
  if (!payload) return;
  const settings = await settingsFromArgs(args);
  if (flag(args, "dry-run")) {
    printJson({
      ok: true,
      dry_run: true,
      endpoint: settings.baseUrl ? endpointFor(settings) : "",
      payload
    });
    return;
  }
  try {
    const response = await sendPayload(settings, payload);
    printJson({ ok: true, response });
  } catch (error) {
    const path = await saveFailedPayload(settings.configDir, payload, error);
    printJson({
      ok: false,
      spooled: true,
      spool_path: path,
      error: error instanceof Error ? error.message : String(error)
    });
    process.exitCode = 1;
  }
}

async function commandRetry(args: ParsedArgs): Promise<void> {
  const settings = await settingsFromArgs(args);
  const records = await listSpool(settings.configDir);
  if (flag(args, "dry-run")) {
    printJson({ ok: true, dry_run: true, count: records.length, items: records.map((record) => record.entry) });
    return;
  }
  let sent = 0;
  let failed = 0;
  for (const record of records) {
    try {
      await sendPayload(settings, record.entry.payload);
      await removeSpoolRecord(record);
      sent += 1;
    } catch (error) {
      await updateSpoolRecord(record, error);
      failed += 1;
    }
  }
  printJson({ ok: failed === 0, sent, failed, remaining: failed });
  if (failed) process.exitCode = 1;
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.command.startsWith("help:")) {
    printCommandHelp(args.command.slice("help:".length));
    return;
  }
  if (flag(args, "help") || flag(args, "h")) {
    printCommandHelp(args.command);
    return;
  }
  switch (args.command) {
    case "help":
    case "--help":
    case "-h":
      printHelp();
      return;
    case "version":
    case "--version":
    case "-v":
      await printVersion();
      return;
    case "init":
      await commandInit(args);
      return;
    case "project:list":
      await commandProjectList(args);
      return;
    case "project:current":
      await commandProjectCurrent(args);
      return;
    case "project:switch":
      await commandProjectSwitch(args);
      return;
    case "skill:install":
      await commandSkillInstall(args);
      return;
    case "skill:status":
      await skillStatus(args);
      return;
    case "schema":
      printJson(REPORT_SCHEMA);
      return;
    case "validate":
      await commandValidate(args);
      return;
    case "render":
      await commandRender(args);
      return;
    case "send":
      await commandSend(args);
      return;
    case "retry":
      await commandRetry(args);
      return;
    default:
      throw new Error(`Unknown command: ${args.command}`);
  }
}

main().catch((error) => {
  printJson({ ok: false, error: error instanceof Error ? error.message : String(error) });
  process.exitCode = 1;
});
