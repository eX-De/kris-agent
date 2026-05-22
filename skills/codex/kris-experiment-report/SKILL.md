---
name: kris-experiment-report
description: Generate and optionally send structured experiment reports through the kris-agent CLI. Use when Codex is asked to record an experiment, summarize recent experiment progress, create an experiment report, or send a KRIS/research-intelligence experiment report.
---

# KRIS Experiment Report

Use `kris-agent` as the source of truth for schema, validation, rendering, and sending.

## Workflow

1. Run `kris-agent project current`.
2. If there is no current project, or the user asks to use another project, run `kris-agent project switch` and let the user choose. For a known project id, use `kris-agent project switch --project-id <id> --non-interactive`.
3. Run `kris-agent schema` and follow the returned JSON schema.
4. Inspect the experiment context needed to answer the user:
   - User-provided task description, files, folders, notes, or result paths.
   - Current workspace `git status --short` and relevant `git diff` / `git diff --stat` when it is a git repo.
   - Relevant scripts, configs, prompts, command lines, logs, and result files.
   - Recent modified files only when they appear related to this experiment.
5. Create a report JSON file with the required fields. Omit `project_id` when the selected default project should be used; include it only when the user explicitly names a different project id.
   - `task_summary` must briefly say what this experiment run was trying to do.
   - `code_summary` must briefly summarize relevant code/config/prompt/script changes. If no code change is visible, say that explicitly instead of inventing one.
   - `results` must not be the only substantive section.
6. Run `kris-agent validate --json <file>`.
7. If validation fails, fix the JSON and validate again.
8. If the user asked to preview, run `kris-agent render --json <file>`.
9. Send only when the user explicitly asks to send or report back to KRIS:
   `kris-agent send --json <file> --source-agent codex`.

Do not send free-form Markdown directly. The final Markdown must be rendered by `kris-agent`.
Do not include secrets, `.env` values, access tokens, or large raw logs in the report.
