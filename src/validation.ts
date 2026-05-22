import { ExperimentReport, REPORT_LIMITS } from "./schema.js";

export interface ValidationError {
  path: string;
  message: string;
}

export interface ValidationResult {
  ok: boolean;
  errors: ValidationError[];
  report?: ExperimentReport;
}

export interface ValidationOptions {
  defaultProjectId?: number;
}

const ALLOWED_KEYS = new Set([
  "project_id",
  "title",
  "task_summary",
  "goal",
  "code_summary",
  "what_changed",
  "commands",
  "result_files",
  "results",
  "conclusion",
  "uncertainties",
  "next_actions",
  "metadata"
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function add(errors: ValidationError[], path: string, message: string): void {
  errors.push({ path, message });
}

function normalizeText(
  value: unknown,
  path: string,
  maxLength: number,
  errors: ValidationError[],
  required = true
): string {
  if (value === undefined || value === null) {
    if (required) add(errors, path, "is required");
    return "";
  }
  if (typeof value !== "string") {
    add(errors, path, "must be a string");
    return "";
  }
  const text = value.trim();
  if (!text && required) add(errors, path, "must not be empty");
  if (text.length > maxLength) add(errors, path, `must be at most ${maxLength} characters`);
  return text;
}

function normalizeStringArray(
  value: unknown,
  path: string,
  errors: ValidationError[],
  options: {
    required: boolean;
    minItems?: number;
    maxItems: number;
    maxLength: number;
  }
): string[] {
  if (value === undefined || value === null) {
    if (options.required) add(errors, path, "is required");
    return [];
  }
  if (!Array.isArray(value)) {
    add(errors, path, "must be an array of strings");
    return [];
  }
  if (options.minItems !== undefined && value.length < options.minItems) {
    add(errors, path, `must contain at least ${options.minItems} item`);
  }
  if (value.length > options.maxItems) {
    add(errors, path, `must contain at most ${options.maxItems} items`);
  }
  return value.map((item, index) => normalizeText(
    item,
    `${path}[${index}]`,
    options.maxLength,
    errors,
    true
  ));
}

export function validateReport(input: unknown, options: ValidationOptions = {}): ValidationResult {
  const errors: ValidationError[] = [];
  if (!isRecord(input)) {
    return {
      ok: false,
      errors: [{ path: "$", message: "must be a JSON object" }]
    };
  }

  for (const key of Object.keys(input)) {
    if (!ALLOWED_KEYS.has(key)) {
      add(errors, key, "is not allowed");
    }
  }

  const rawProjectId = input.project_id;
  const hasProjectId = rawProjectId !== undefined && rawProjectId !== null && rawProjectId !== "";
  const fallbackProjectId = Number(options.defaultProjectId);
  const projectId = hasProjectId ? Number(rawProjectId) : fallbackProjectId;
  if (!Number.isInteger(projectId) || projectId < 1) {
    add(errors, "project_id", "must be a positive integer, or configure a default project with `kris-agent project switch`");
  }

  const report: ExperimentReport = {
    project_id: projectId,
    title: normalizeText(input.title, "title", REPORT_LIMITS.title, errors),
    task_summary: normalizeText(input.task_summary, "task_summary", REPORT_LIMITS.goal, errors),
    goal: normalizeText(input.goal, "goal", REPORT_LIMITS.goal, errors),
    code_summary: normalizeText(input.code_summary, "code_summary", REPORT_LIMITS.goal, errors),
    what_changed: normalizeStringArray(input.what_changed, "what_changed", errors, {
      required: true,
      minItems: 1,
      maxItems: REPORT_LIMITS.requiredArrayItems,
      maxLength: REPORT_LIMITS.item
    }),
    commands: normalizeStringArray(input.commands ?? [], "commands", errors, {
      required: false,
      maxItems: REPORT_LIMITS.arrayItems,
      maxLength: REPORT_LIMITS.command
    }),
    result_files: normalizeStringArray(input.result_files ?? [], "result_files", errors, {
      required: false,
      maxItems: REPORT_LIMITS.arrayItems,
      maxLength: REPORT_LIMITS.path
    }),
    results: normalizeText(input.results, "results", REPORT_LIMITS.results, errors),
    conclusion: normalizeText(input.conclusion, "conclusion", REPORT_LIMITS.conclusion, errors),
    uncertainties: normalizeStringArray(input.uncertainties ?? [], "uncertainties", errors, {
      required: false,
      maxItems: REPORT_LIMITS.requiredArrayItems,
      maxLength: REPORT_LIMITS.item
    }),
    next_actions: normalizeStringArray(input.next_actions, "next_actions", errors, {
      required: true,
      minItems: 1,
      maxItems: REPORT_LIMITS.requiredArrayItems,
      maxLength: REPORT_LIMITS.item
    }),
    metadata: {}
  };

  if (input.metadata === undefined || input.metadata === null) {
    report.metadata = {};
  } else if (!isRecord(input.metadata)) {
    add(errors, "metadata", "must be an object");
  } else {
    report.metadata = input.metadata;
  }

  return {
    ok: errors.length === 0,
    errors,
    report: errors.length === 0 ? report : undefined
  };
}
