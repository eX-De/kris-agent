import { ResolvedSettings } from "./config.js";
import { SendPayload } from "./payload.js";

export interface KrisProject {
  id: number;
  name: string;
  status?: string;
  updated_at?: string;
  [key: string]: unknown;
}

export class SendError extends Error {
  status?: number;
  responseBody?: string;

  constructor(message: string, options: { status?: number; responseBody?: string } = {}) {
    super(message);
    this.name = "SendError";
    this.status = options.status;
    this.responseBody = options.responseBody;
  }
}

export function endpointFor(settings: ResolvedSettings): string {
  if (!settings.baseUrl) {
    throw new SendError("KRIS base URL is not configured. Run `kris-agent init` or set KRIS_BASE_URL.");
  }
  return `${settings.baseUrl}/api/experiments/reports`;
}

export function projectsEndpointFor(settings: ResolvedSettings): string {
  if (!settings.baseUrl) {
    throw new SendError("KRIS base URL is not configured. Run `kris-agent init` or set KRIS_BASE_URL.");
  }
  return `${settings.baseUrl}/api/projects`;
}

export function headersFor(settings: ResolvedSettings): Record<string, string> {
  if (!settings.agentToken) {
    throw new SendError("KRIS agent token is not configured. Run `kris-agent init` or set KRIS_AGENT_TOKEN.");
  }
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "X-Experiment-Agent-Token": settings.agentToken
  };
  if (settings.cfAccessClientId) {
    headers["CF-Access-Client-Id"] = settings.cfAccessClientId;
  }
  if (settings.cfAccessClientSecret) {
    headers["CF-Access-Client-Secret"] = settings.cfAccessClientSecret;
  }
  return headers;
}

export async function sendPayload(settings: ResolvedSettings, payload: SendPayload): Promise<unknown> {
  const endpoint = endpointFor(settings);
  const response = await fetch(endpoint, {
    method: "POST",
    headers: headersFor(settings),
    body: JSON.stringify(payload)
  });
  const responseBody = await response.text();
  if (!response.ok) {
    throw new SendError(`KRIS server returned ${response.status}`, {
      status: response.status,
      responseBody
    });
  }
  if (!responseBody.trim()) return { ok: true };
  try {
    return JSON.parse(responseBody);
  } catch {
    return { ok: true, body: responseBody };
  }
}

function normalizeProjectsResponse(value: unknown): KrisProject[] {
  const items = Array.isArray(value)
    ? value
    : value && typeof value === "object" && Array.isArray((value as { items?: unknown }).items)
      ? (value as { items: unknown[] }).items
      : [];
  return items.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const record = item as Record<string, unknown>;
    const id = Number(record.id);
    const name = String(record.name || "").trim();
    if (!Number.isInteger(id) || id < 1 || !name) return [];
    return [{
      ...record,
      id,
      name,
      status: record.status === undefined ? undefined : String(record.status),
      updated_at: record.updated_at === undefined ? undefined : String(record.updated_at)
    }];
  });
}

export async function fetchProjects(settings: ResolvedSettings): Promise<KrisProject[]> {
  const endpoint = projectsEndpointFor(settings);
  const response = await fetch(endpoint, {
    method: "GET",
    headers: headersFor(settings)
  });
  const responseBody = await response.text();
  if (!response.ok) {
    throw new SendError(`KRIS projects API returned ${response.status}`, {
      status: response.status,
      responseBody
    });
  }
  let body: unknown;
  try {
    body = JSON.parse(responseBody || "{}");
  } catch {
    throw new SendError("KRIS projects API returned invalid JSON", { responseBody });
  }
  return normalizeProjectsResponse(body);
}
