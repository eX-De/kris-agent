import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

function parseFrontmatter(text) {
  assert.equal(text.startsWith("---\n"), true);
  const end = text.indexOf("\n---", 4);
  assert.notEqual(end, -1);
  const raw = text.slice(4, end).trim();
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const [key, ...parts] = line.split(":");
    values[key.trim()] = parts.join(":").trim();
  }
  return values;
}

test("Codex skill has required frontmatter and workflow guardrails", async () => {
  const text = await readFile("skills/codex/kris-experiment-report/SKILL.md", "utf8");
  const frontmatter = parseFrontmatter(text);
  assert.equal(frontmatter.name, "kris-experiment-report");
  assert.match(frontmatter.description, /structured experiment reports/);
  assert.match(text, /kris-agent validate/);
  assert.match(text, /Do not send free-form Markdown directly/);
});

test("Claude Code skill is manually invocable for side-effectful sending", async () => {
  const text = await readFile(".claude/skills/kris-report/SKILL.md", "utf8");
  const frontmatter = parseFrontmatter(text);
  assert.equal(frontmatter.name, "kris-report");
  assert.equal(frontmatter["disable-model-invocation"], "true");
  assert.match(text, /kris-agent send --json <file> --source-agent claude-code/);
  assert.match(text, /Never send free-form Markdown directly/);
});
