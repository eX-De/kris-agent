import { readFile, writeFile } from "node:fs/promises";

export async function readText(pathOrDash: string): Promise<string> {
  if (pathOrDash === "-") {
    const chunks: Buffer[] = [];
    for await (const chunk of process.stdin) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString("utf8");
  }
  return readFile(pathOrDash, "utf8");
}

export async function readJson(pathOrDash: string): Promise<unknown> {
  return JSON.parse(await readText(pathOrDash));
}

export async function writeText(path: string | undefined, text: string): Promise<void> {
  if (!path || path === "-") {
    process.stdout.write(text);
    if (!text.endsWith("\n")) process.stdout.write("\n");
    return;
  }
  await writeFile(path, text, "utf8");
}
