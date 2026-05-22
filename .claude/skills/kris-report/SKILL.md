---
name: kris-report
description: Generate and send structured experiment reports through kris-agent. Use when the user explicitly invokes /kris-report to record an experiment or send a KRIS/research-intelligence report.
disable-model-invocation: true
---

# KRIS Experiment Report

Use this skill only after explicit user invocation. Sending a report is an external side effect.

## Workflow

1. Run `kris-agent project current`.
2. If there is no current project, or the user asks to switch projects, run `kris-agent project switch`. For a known project id, use `kris-agent project switch --project-id <id> --non-interactive`.
3. Run `kris-agent schema` and follow the returned JSON schema.
4. Inspect the current experiment context requested by the user:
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
8. If the user wants a preview, run `kris-agent render --json <file>`.
9. Send only when the user explicitly confirms sending:
   `kris-agent send --json <file> --source-agent claude-code`.

Never send free-form Markdown directly. Let `kris-agent` render the final Markdown.
Do not include secrets, `.env` values, access tokens, or large raw logs in the report.
