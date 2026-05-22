import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFile } from "node:child_process";
import { createServer } from "node:http";

const cli = resolve("dist", "cli.js");

const report = {
  project_id: 7,
  title: "通用实验记录",
  task_summary: "记录本次实验做了什么，并判断是否进入下一轮。",
  goal: "记录本次实验做了什么。",
  code_summary: "更新了实验配置并复用现有评测脚本，未发现核心代码改动。",
  what_changed: ["更新配置", "运行评测"],
  results: "指标正常生成。",
  conclusion: "可以进入下一轮实验。",
  next_actions: ["补充对照实验"]
};

const reportWithoutProject = {
  title: "通用实验记录",
  task_summary: "记录本次实验做了什么，并判断是否进入下一轮。",
  goal: "记录本次实验做了什么。",
  code_summary: "更新了实验配置并复用现有评测脚本，未发现核心代码改动。",
  what_changed: ["更新配置", "运行评测"],
  results: "指标正常生成。",
  conclusion: "可以进入下一轮实验。",
  next_actions: ["补充对照实验"]
};

function runCli(args, options = {}) {
  return new Promise((resolvePromise) => {
    execFile(process.execPath, [cli, ...args], options, (error, stdout, stderr) => {
      resolvePromise({ error, stdout, stderr, code: error?.code ?? 0 });
    });
  });
}

test("schema command outputs JSON schema", async () => {
  const result = await runCli(["schema"]);
  assert.equal(result.code, 0);
  const schema = JSON.parse(result.stdout);
  assert.equal(schema.properties.project_id.type, "integer");
});

test("version command prints package version", async () => {
  const result = await runCli(["--version"]);
  assert.equal(result.code, 0);
  assert.equal(result.stdout.trim(), "0.1.0");

  const alias = await runCli(["version"]);
  assert.equal(alias.code, 0);
  assert.equal(alias.stdout.trim(), "0.1.0");
});

test("help output describes commands and detailed subcommand help", async () => {
  const general = await runCli(["--help"]);
  assert.equal(general.code, 0);
  assert.match(general.stdout, /Validate, render, and send structured experiment reports/);
  assert.match(general.stdout, /skill install\s+Install Codex and\/or Claude Code skill instructions/);

  const skillInstall = await runCli(["skill", "install", "--help"]);
  assert.equal(skillInstall.code, 0);
  assert.match(skillInstall.stdout, /Without --target this command is interactive/);
  assert.match(skillInstall.stdout, /Installed paths:/);

  const helpTopic = await runCli(["help", "project", "switch"]);
  assert.equal(helpTopic.code, 0);
  assert.match(helpTopic.stdout, /Select the default project/);
});

test("init non-interactive writes config", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const result = await runCli([
    "init",
    "--non-interactive",
    "--base-url",
    "https://kris.example.com",
    "--agent-token",
    "agent-token",
    "--cf-client-id",
    "cf-id",
    "--cf-client-secret",
    "cf-secret"
  ], {
    env: {
      ...process.env,
      KRIS_CONFIG_DIR: dir
    }
  });
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.ok, true);
  const config = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
  assert.equal(config.base_url, "https://kris.example.com");
  assert.equal(config.agent_token, "agent-token");
});

test("skill install can install Codex skill into CODEX_HOME", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const codexHome = join(dir, "codex-home");
  const result = await runCli(["skill", "install", "--target", "codex"], {
    env: {
      ...process.env,
      CODEX_HOME: codexHome
    }
  });
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.installed.codex.path, join(codexHome, "skills", "kris-experiment-report"));
  const skill = await readFile(join(codexHome, "skills", "kris-experiment-report", "SKILL.md"), "utf8");
  assert.match(skill, /kris-agent validate/);
});

test("skill install can install Claude Code skill into a project", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const result = await runCli(["skill", "install", "--target", "claude-code", "--project-dir", dir]);
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.installed.claude_code.path, join(dir, ".claude", "skills", "kris-report"));
  const skill = await readFile(join(dir, ".claude", "skills", "kris-report", "SKILL.md"), "utf8");
  assert.match(skill, /disable-model-invocation: true/);
});

test("skill status reports remediation commands", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const result = await runCli(["skill", "status", "--project-dir", dir], {
    env: {
      ...process.env,
      CODEX_HOME: join(dir, "codex-home")
    }
  });
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.codex.installed, false);
  assert.equal(body.claude_code.installed, false);
  assert.equal(body.remediation.interactive.skill_install, "kris-agent skill install");
  assert.equal(body.remediation.interactive.project_switch, "kris-agent project switch");
  assert.match(body.remediation.scripted.codex, /skill install --target codex/);
});

test("project switch non-interactive fetches KRIS projects and saves default", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  let received;
  const server = createServer((req, res) => {
    received = { url: req.url, headers: req.headers };
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({
      items: [
        { id: 3, name: "Alpha", status: "active" },
        { id: 9, name: "Beta", status: "paused" }
      ]
    }));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();
  try {
    const result = await runCli(["project", "switch", "--non-interactive", "--project-id", "9"], {
      env: {
        ...process.env,
        KRIS_CONFIG_DIR: dir,
        KRIS_BASE_URL: `http://127.0.0.1:${address.port}`,
        KRIS_AGENT_TOKEN: "agent-token"
      }
    });
    assert.equal(result.code, 0);
    const body = JSON.parse(result.stdout);
    assert.equal(body.current_project.id, 9);
    assert.equal(received.url, "/api/projects");
    assert.equal(received.headers["x-experiment-agent-token"], "agent-token");
    const config = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
    assert.equal(config.default_project_id, 9);
    assert.equal(config.default_project_name, "Beta");
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});

test("init non-interactive can select project by id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const server = createServer((req, res) => {
    assert.equal(req.url, "/api/projects");
    req.resume();
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ items: [{ id: 4, name: "Gamma" }] }));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();
  try {
    const result = await runCli([
      "init",
      "--non-interactive",
      "--base-url",
      `http://127.0.0.1:${address.port}`,
      "--agent-token",
      "agent-token",
      "--project-id",
      "4"
    ], {
      env: {
        ...process.env,
        KRIS_CONFIG_DIR: dir
      }
    });
    assert.equal(result.code, 0);
    const body = JSON.parse(result.stdout);
    assert.equal(body.default_project.id, 4);
    const config = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
    assert.equal(config.default_project_id, 4);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});

test("validate command rejects invalid JSON shape", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const file = join(dir, "bad.json");
  await writeFile(file, JSON.stringify({ title: "bad" }), "utf8");
  const result = await runCli(["validate", "--json", file]);
  assert.equal(result.code, 1);
  assert.equal(JSON.parse(result.stdout).ok, false);
});

test("render command writes markdown", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const input = join(dir, "report.json");
  const out = join(dir, "report.md");
  await writeFile(input, JSON.stringify(report), "utf8");
  const result = await runCli(["render", "--json", input, "--out", out]);
  assert.equal(result.code, 0);
  const markdown = await readFile(out, "utf8");
  assert.match(markdown, /## 做了什么/);
});

test("send dry-run prints payload without config", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const input = join(dir, "report.json");
  await writeFile(input, JSON.stringify(report), "utf8");
  const result = await runCli(["send", "--json", input, "--dry-run", "--source-agent", "codex"]);
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.payload.source_agent, "codex");
  assert.equal(body.payload.project_id, 7);
});

test("send dry-run uses configured default project when report omits project_id", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const input = join(dir, "report.json");
  await writeFile(input, JSON.stringify(reportWithoutProject), "utf8");
  await writeFile(join(dir, "config.json"), JSON.stringify({
    default_project_id: 42,
    default_project_name: "Default Project"
  }), "utf8");
  const result = await runCli(["send", "--json", input, "--dry-run"], {
    env: {
      ...process.env,
      KRIS_CONFIG_DIR: dir
    }
  });
  assert.equal(result.code, 0);
  const body = JSON.parse(result.stdout);
  assert.equal(body.payload.project_id, 42);
  assert.equal(body.payload.report_json.project_id, 42);
});

test("send posts expected headers and body", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const input = join(dir, "report.json");
  await writeFile(input, JSON.stringify(report), "utf8");

  let received;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      received = {
        url: req.url,
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString("utf8"))
      };
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: true, id: 123 }));
    });
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();
  try {
    const result = await runCli(["send", "--json", input, "--source-agent", "claude-code"], {
      env: {
        ...process.env,
        KRIS_BASE_URL: `http://127.0.0.1:${address.port}`,
        KRIS_AGENT_TOKEN: "agent-token",
        CF_ACCESS_CLIENT_ID: "cf-id",
        CF_ACCESS_CLIENT_SECRET: "cf-secret"
      }
    });
    assert.equal(result.code, 0);
    assert.equal(received.url, "/api/experiments/reports");
    assert.equal(received.headers["x-experiment-agent-token"], "agent-token");
    assert.equal(received.headers["cf-access-client-id"], "cf-id");
    assert.equal(received.body.source_agent, "claude-code");
    assert.equal(received.body.markdown.includes("## 初步结论"), true);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});

test("failed send spools and retry clears the queue", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kris-agent-"));
  const input = join(dir, "report.json");
  await writeFile(input, JSON.stringify(report), "utf8");

  let fail = true;
  const server = createServer((req, res) => {
    req.resume();
    if (fail) {
      res.writeHead(500, { "content-type": "application/json" });
      res.end(JSON.stringify({ ok: false }));
      return;
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ ok: true }));
  });
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  const address = server.address();
  const env = {
    ...process.env,
    KRIS_CONFIG_DIR: dir,
    KRIS_BASE_URL: `http://127.0.0.1:${address.port}`,
    KRIS_AGENT_TOKEN: "agent-token"
  };
  try {
    const failed = await runCli(["send", "--json", input], { env });
    assert.equal(failed.code, 1);
    assert.equal(JSON.parse(failed.stdout).spooled, true);

    const pending = await runCli(["retry", "--dry-run"], { env });
    assert.equal(JSON.parse(pending.stdout).count, 1);

    fail = false;
    const retried = await runCli(["retry"], { env });
    assert.equal(retried.code, 0);
    assert.equal(JSON.parse(retried.stdout).sent, 1);

    const empty = await runCli(["retry", "--dry-run"], { env });
    assert.equal(JSON.parse(empty.stdout).count, 0);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
});
