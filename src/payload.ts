import { createHash } from "node:crypto";
import { ExperimentReport, isSourceAgent, SOURCE_AGENTS, SourceAgent } from "./schema.js";

export interface SendPayload {
  project_id: number;
  title: string;
  markdown: string;
  report_json: ExperimentReport;
  source_agent: SourceAgent;
  idempotency_key: string;
  metadata: Record<string, unknown>;
}

export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) {
    return `[${value.map((item) => stableStringify(item)).join(",")}]`;
  }
  if (value && typeof value === "object") {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${stableStringify(record[key])}`).join(",")}}`;
  }
  return JSON.stringify(value);
}

export function createIdempotencyKey(report: ExperimentReport, markdown: string): string {
  return createHash("sha256")
    .update(stableStringify({ report, markdown }))
    .digest("hex")
    .slice(0, 32);
}

export function inferSourceAgent(value?: string): SourceAgent {
  const raw = (value || process.env.KRIS_SOURCE_AGENT || "").trim();
  if (value !== undefined && raw && !isSourceAgent(raw)) {
    throw new Error(`Invalid source agent: ${raw}. Expected one of: ${SOURCE_AGENTS.join(", ")}`);
  }
  if (isSourceAgent(raw)) return raw;
  if (process.env.CLAUDE_SESSION_ID || process.env.CLAUDE_CODE || process.env.CLAUDECODE) {
    return "claude-code";
  }
  if (process.env.CODEX_HOME || process.env.CODEX_SANDBOX || process.env.OPENAI_CODEX) {
    return "codex";
  }
  return "manual";
}

export function createSendPayload(
  report: ExperimentReport,
  markdown: string,
  sourceAgent: SourceAgent
): SendPayload {
  return {
    project_id: report.project_id,
    title: report.title,
    markdown,
    report_json: report,
    source_agent: sourceAgent,
    idempotency_key: createIdempotencyKey(report, markdown),
    metadata: report.metadata || {}
  };
}
