export const SOURCE_AGENTS = ["codex", "claude-code", "manual"] as const;

export type SourceAgent = (typeof SOURCE_AGENTS)[number];

export interface ExperimentReport {
  project_id: number;
  title: string;
  task_summary: string;
  goal: string;
  code_summary: string;
  what_changed: string[];
  commands: string[];
  result_files: string[];
  results: string;
  conclusion: string;
  uncertainties: string[];
  next_actions: string[];
  metadata: Record<string, unknown>;
}

export const REPORT_LIMITS = {
  title: 160,
  goal: 4000,
  item: 1200,
  command: 2000,
  path: 1000,
  results: 6000,
  conclusion: 4000,
  arrayItems: 50,
  requiredArrayItems: 30
} as const;

export const REPORT_SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  $id: "https://kris-agent.local/schemas/experiment-report.v1.schema.json",
  title: "KRIS Experiment Report",
  type: "object",
  additionalProperties: false,
  required: [
    "title",
    "task_summary",
    "goal",
    "code_summary",
    "what_changed",
    "results",
    "conclusion",
    "next_actions"
  ],
  properties: {
    project_id: {
      type: "integer",
      minimum: 1,
      description: "KRIS research project id. Optional when a default project has been configured with `kris-agent project switch`."
    },
    title: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.title
    },
    task_summary: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.goal,
      description: "A concise summary of the experiment task: what the user was trying to do in this run."
    },
    goal: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.goal
    },
    code_summary: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.goal,
      description: "A concise summary of relevant code, config, prompt, script, or implementation changes for this experiment. Use a clear note such as '未发现代码变更' only when appropriate."
    },
    what_changed: {
      type: "array",
      minItems: 1,
      maxItems: REPORT_LIMITS.requiredArrayItems,
      items: {
        type: "string",
        minLength: 1,
        maxLength: REPORT_LIMITS.item
      }
    },
    commands: {
      type: "array",
      maxItems: REPORT_LIMITS.arrayItems,
      items: {
        type: "string",
        minLength: 1,
        maxLength: REPORT_LIMITS.command
      },
      default: []
    },
    result_files: {
      type: "array",
      maxItems: REPORT_LIMITS.arrayItems,
      items: {
        type: "string",
        minLength: 1,
        maxLength: REPORT_LIMITS.path
      },
      default: []
    },
    results: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.results
    },
    conclusion: {
      type: "string",
      minLength: 1,
      maxLength: REPORT_LIMITS.conclusion
    },
    uncertainties: {
      type: "array",
      maxItems: REPORT_LIMITS.requiredArrayItems,
      items: {
        type: "string",
        minLength: 1,
        maxLength: REPORT_LIMITS.item
      },
      default: []
    },
    next_actions: {
      type: "array",
      minItems: 1,
      maxItems: REPORT_LIMITS.requiredArrayItems,
      items: {
        type: "string",
        minLength: 1,
        maxLength: REPORT_LIMITS.item
      }
    },
    metadata: {
      type: "object",
      additionalProperties: true,
      default: {}
    }
  }
} as const;

export function isSourceAgent(value: string): value is SourceAgent {
  return (SOURCE_AGENTS as readonly string[]).includes(value);
}
