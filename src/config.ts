import { mkdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { homedir, platform } from "node:os";

export interface KrisConfig {
  base_url?: string;
  agent_token?: string;
  cf_access_client_id?: string;
  cf_access_client_secret?: string;
  default_project_id?: number;
  default_project_name?: string;
}

export interface ResolvedSettings {
  configDir: string;
  configPath: string;
  baseUrl: string;
  agentToken: string;
  cfAccessClientId: string;
  cfAccessClientSecret: string;
  defaultProjectId?: number;
  defaultProjectName: string;
}

export interface ConfigOverrides {
  baseUrl?: string;
  agentToken?: string;
  cfAccessClientId?: string;
  cfAccessClientSecret?: string;
}

export function defaultConfigDir(): string {
  if (process.env.KRIS_CONFIG_DIR) return process.env.KRIS_CONFIG_DIR;
  if (platform() === "win32") {
    return join(process.env.APPDATA || join(homedir(), "AppData", "Roaming"), "kris-agent");
  }
  return join(process.env.XDG_CONFIG_HOME || join(homedir(), ".config"), "kris-agent");
}

export function defaultConfigPath(): string {
  return join(defaultConfigDir(), "config.json");
}

export async function readConfig(path = defaultConfigPath()): Promise<KrisConfig> {
  try {
    return JSON.parse(await readFile(path, "utf8")) as KrisConfig;
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT") return {};
    throw error;
  }
}

export async function writeConfig(config: KrisConfig, path = defaultConfigPath()): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${JSON.stringify(config, null, 2)}\n`, "utf8");
}

export async function resolveSettings(overrides: ConfigOverrides = {}): Promise<ResolvedSettings> {
  const configDir = defaultConfigDir();
  const configPath = defaultConfigPath();
  const config = await readConfig(configPath);
  const rawDefaultProjectId = process.env.KRIS_PROJECT_ID || config.default_project_id || "";
  const defaultProjectId = Number(rawDefaultProjectId);
  return {
    configDir,
    configPath,
    baseUrl: (overrides.baseUrl || process.env.KRIS_BASE_URL || config.base_url || "").trim().replace(/\/+$/, ""),
    agentToken: (overrides.agentToken || process.env.KRIS_AGENT_TOKEN || config.agent_token || "").trim(),
    cfAccessClientId: (
      overrides.cfAccessClientId ||
      process.env.CF_ACCESS_CLIENT_ID ||
      config.cf_access_client_id ||
      ""
    ).trim(),
    cfAccessClientSecret: (
      overrides.cfAccessClientSecret ||
      process.env.CF_ACCESS_CLIENT_SECRET ||
      config.cf_access_client_secret ||
      ""
    ).trim(),
    defaultProjectId: Number.isInteger(defaultProjectId) && defaultProjectId > 0 ? defaultProjectId : undefined,
    defaultProjectName: (process.env.KRIS_PROJECT_NAME || config.default_project_name || "").trim()
  };
}
