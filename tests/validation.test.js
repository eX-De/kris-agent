import test from "node:test";
import assert from "node:assert/strict";
import { validateReport } from "../dist/validation.js";
import { renderReport } from "../dist/render.js";
import { createIdempotencyKey, inferSourceAgent } from "../dist/payload.js";

const sample = {
  project_id: 3,
  title: "测试 reranker top-k",
  task_summary: "验证 reranker top-k 设置对召回质量和推理延迟的影响。",
  goal: "验证 top_k 从 20 调到 50 是否提升召回质量。",
  code_summary: "修改了 reranker eval 配置里的 top_k，复用现有评测脚本，未改动核心模型代码。",
  what_changed: ["将 top_k 从 20 改为 50"],
  commands: ["python eval.py --config configs/top50.yaml"],
  result_files: ["outputs/eval_top50.json"],
  results: "Recall@20 小幅提升，延迟增加明显。",
  conclusion: "top_k=50 有收益，但收益不足以抵消推理成本。",
  uncertainties: ["只跑了一组数据，稳定性未确认。"],
  next_actions: ["测试 top_k=35", "补充延迟分位数统计"],
  metadata: { cwd: "/runs/demo" }
};

test("validates a complete report", () => {
  const result = validateReport(sample);
  assert.equal(result.ok, true);
  assert.equal(result.report.project_id, 3);
  assert.deepEqual(result.report.commands, sample.commands);
});

test("returns fixable errors for invalid report", () => {
  const result = validateReport({ title: "missing fields", what_changed: "bad" });
  assert.equal(result.ok, false);
  assert.match(JSON.stringify(result.errors), /project_id/);
  assert.match(JSON.stringify(result.errors), /what_changed/);
});

test("renders the fixed markdown sections", () => {
  const result = validateReport(sample);
  const markdown = renderReport(result.report);
  assert.match(markdown, /^# 实验：测试 reranker top-k/);
  assert.match(markdown, /## 本次任务/);
  assert.match(markdown, /## 代码与实现概要/);
  assert.match(markdown, /## 本次目的/);
  assert.match(markdown, /## 下一步计划/);
});

test("idempotency key is stable", () => {
  const result = validateReport(sample);
  const markdown = renderReport(result.report);
  assert.equal(createIdempotencyKey(result.report, markdown), createIdempotencyKey(result.report, markdown));
});

test("explicit invalid source agent is rejected", () => {
  assert.throws(() => inferSourceAgent("other-agent"), /Invalid source agent/);
});
