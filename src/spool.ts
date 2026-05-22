import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { SendPayload } from "./payload.js";

export interface SpoolEntry {
  id: string;
  created_at: string;
  next_retry_at: string;
  attempts: number;
  last_error: string;
  payload: SendPayload;
}

export interface SpoolRecord {
  path: string;
  entry: SpoolEntry;
}

function spoolDir(configDir: string): string {
  return join(configDir, "spool");
}

function retryTime(): string {
  return new Date(Date.now() + 5 * 60 * 1000).toISOString();
}

function safeName(value: string): string {
  return value.replace(/[^a-zA-Z0-9_.-]/g, "_").slice(0, 80);
}

export async function saveFailedPayload(
  configDir: string,
  payload: SendPayload,
  error: unknown
): Promise<string> {
  const dir = spoolDir(configDir);
  await mkdir(dir, { recursive: true });
  const now = new Date().toISOString();
  const entry: SpoolEntry = {
    id: payload.idempotency_key,
    created_at: now,
    next_retry_at: retryTime(),
    attempts: 0,
    last_error: error instanceof Error ? error.message : String(error),
    payload
  };
  const path = join(dir, `${now.replace(/[:.]/g, "-")}-${safeName(entry.id)}.json`);
  await writeFile(path, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
  return path;
}

export async function listSpool(configDir: string): Promise<SpoolRecord[]> {
  const dir = spoolDir(configDir);
  let names: string[] = [];
  try {
    names = await readdir(dir);
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return [];
    throw error;
  }
  const records: SpoolRecord[] = [];
  for (const name of names.filter((item) => item.endsWith(".json")).sort()) {
    const path = join(dir, name);
    records.push({ path, entry: JSON.parse(await readFile(path, "utf8")) as SpoolEntry });
  }
  return records;
}

export async function updateSpoolRecord(record: SpoolRecord, error: unknown): Promise<void> {
  const entry: SpoolEntry = {
    ...record.entry,
    attempts: record.entry.attempts + 1,
    next_retry_at: retryTime(),
    last_error: error instanceof Error ? error.message : String(error)
  };
  await writeFile(record.path, `${JSON.stringify(entry, null, 2)}\n`, "utf8");
}

export async function removeSpoolRecord(record: SpoolRecord): Promise<void> {
  await rm(record.path, { force: true });
}
