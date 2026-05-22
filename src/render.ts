import { ExperimentReport } from "./schema.js";

function linesForList(items: string[], emptyText: string): string[] {
  if (!items.length) return [emptyText];
  return items.map((item) => `- ${item}`);
}

function linesForCommands(commands: string[]): string[] {
  if (!commands.length) return ["未记录。"];
  return commands.flatMap((command) => ["```bash", command, "```", ""]);
}

function linesForFiles(files: string[]): string[] {
  if (!files.length) return ["未记录。"];
  return files.map((file) => `- \`${file.replaceAll("`", "\\`")}\``);
}

export function renderReport(report: ExperimentReport): string {
  const lines = [
    `# 实验：${report.title}`,
    "",
    `项目 ID：${report.project_id}`,
    "",
    "## 本次任务",
    "",
    report.task_summary,
    "",
    "## 本次目的",
    "",
    report.goal,
    "",
    "## 代码与实现概要",
    "",
    report.code_summary,
    "",
    "## 做了什么",
    "",
    ...linesForList(report.what_changed, "未记录。"),
    "",
    "## 运行命令",
    "",
    ...linesForCommands(report.commands),
    "## 结果文件",
    "",
    ...linesForFiles(report.result_files),
    "",
    "## 结果",
    "",
    report.results,
    "",
    "## 初步结论",
    "",
    report.conclusion,
    "",
    "## 不确定性",
    "",
    ...linesForList(report.uncertainties, "未记录。"),
    "",
    "## 下一步计划",
    "",
    ...linesForList(report.next_actions, "未记录。"),
    ""
  ];
  return lines.join("\n").replace(/\n{4,}/g, "\n\n\n");
}
