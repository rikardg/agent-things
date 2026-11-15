import { spawn } from "node:child_process";
import { isAbsolute, resolve } from "node:path";

export interface WsResult { code: number; stdout: string; stderr: string }
export type RunWs = (args: string[]) => Promise<WsResult>;
export function runWsWithBin(binPath: string): RunWs {
  return (args) => new Promise((done) => {
    const child = spawn(binPath, args, { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => { stdout += chunk; });
    child.stderr.on("data", (chunk) => { stderr += chunk; });
    child.on("error", (err) => { done({ code: 1, stdout, stderr: stderr || String(err) }); });
    child.on("close", (code) => { done({ code: code ?? 1, stdout, stderr }); });
  });
}
export interface CheckInfo { workspace: string; path: string; state: "held" | "adopted" | "reassigned"; message?: string }
export interface StateInfo { workspace: string; path: string; state: "held" | "free" | "other" | "gone" | "outside"; message?: string }
function parseJsonLine<T>(stdout: string): T | null {
  for (const line of stdout.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      return JSON.parse(trimmed) as T;
    } catch {
      continue;
    }
  }
  return null;
}
export function parseCheck(stdout: string): CheckInfo | null {
  return parseJsonLine<CheckInfo>(stdout);
}
export function parseState(stdout: string): StateInfo | null {
  return parseJsonLine<StateInfo>(stdout);
}
export function resolvePath(cwd: string, p: string): string {
  return isAbsolute(p) ? p : resolve(cwd, p);
}
