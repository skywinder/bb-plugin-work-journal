import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { z } from "zod";

export const connection = z.enum(["codex", "claude", "api"]);
export const options = z.object({
  provider: connection,
  mode: z.enum(["standard", "final", "progress"]),
  excluded: z.array(z.string().min(1).max(256)).max(10000),
});
export type Options = z.infer<typeof options>;
export type Credentials = { endpoint: string; model: string; apiKey?: string };
export type Send = (prompt: string, signal: AbortSignal) => Promise<string>;
const limit = 256 * 1024;

function cli(provider: "codex" | "claude", model: string) {
  const select = model ? ["--model", model] : [];
  return provider === "codex"
    ? [
        "exec",
        "--ephemeral",
        "--skip-git-repo-check",
        "--ignore-user-config",
        "--ignore-rules",
        "--sandbox",
        "read-only",
        "--no-subagents",
        "--web-search",
        "disabled",
        "--disable",
        "shell_tool",
        "--disable",
        "apps",
        "--disable",
        "memories",
        "-c",
        "project_doc_max_bytes=0",
        ...select,
        "-",
      ]
    : [
        "--print",
        "--safe-mode",
        "--tools",
        "",
        "--strict-mcp-config",
        "--mcp-config",
        '{"mcpServers":{}}',
        "--no-session-persistence",
        "--disable-slash-commands",
        "--permission-mode",
        "dontAsk",
        "--output-format",
        "text",
        ...select,
      ];
}
async function execute(
  provider: "codex" | "claude",
  model: string,
  prompt: string,
  signal: AbortSignal,
) {
  const cwd = await mkdtemp(join(tmpdir(), "work-journal-"));
  try {
    const allow = [
      "PATH",
      "HOME",
      "USER",
      "TMPDIR",
      "LANG",
      "SystemRoot",
      "LOCALAPPDATA",
      "APPDATA",
      "USERPROFILE",
      ...(provider === "codex" ? ["CODEX_HOME"] : ["CLAUDE_CONFIG_DIR"]),
    ];
    const env = Object.fromEntries(allow.map((k) => [k, process.env[k]]));
    return await new Promise<string>((resolve, reject) => {
      signal.throwIfAborted();
      const child = spawn(provider, cli(provider, model), {
        cwd,
        env,
        stdio: ["pipe", "pipe", "ignore"],
        windowsHide: true,
      });
      const stop = () => {
        child.kill("SIGKILL");
      };
      signal.addEventListener("abort", stop, { once: true });
      let output = "";
      child.stdin.on("error", stop);
      child.on("error", () => reject(Error("Cannot start CLI")));
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (part: string) => {
        if (output.length + part.length > limit) stop();
        else output += part;
      });
      child.on("close", (code) => {
        signal.removeEventListener("abort", stop);
        if (code !== 0 || signal.aborted) reject(Error("CLI analysis failed"));
        else resolve(output.trim());
      });
      child.stdin.end(prompt);
    });
  } finally {
    await rm(cwd, { recursive: true, force: true });
  }
}

export function apiUrl(endpoint: string) {
  const url = new URL(endpoint);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    !(url.protocol === "https:" || (local && url.protocol === "http:"))
  )
    throw Error(
      "Use an HTTPS endpoint or a loopback HTTP endpoint without credentials or query parameters",
    );
  return url;
}
export function connect(
  provider: Options["provider"],
  credentials: Credentials,
): Send {
  const { model, endpoint, apiKey } = credentials;
  return async (prompt, abort) => {
    const signal = AbortSignal.any([abort, AbortSignal.timeout(120000)]);
    if (provider !== "api") return execute(provider, model, prompt, signal);
    if (!model) throw Error("Select an API model");
    const response = await fetch(apiUrl(endpoint), {
      method: "POST",
      signal,
      redirect: "error",
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: "Bearer " + apiKey } : {}),
      },
      body: JSON.stringify({
        model,
        messages: [{ role: "user", content: prompt }],
      }),
    });
    if (!response.ok || !response.body) {
      await response.body?.cancel();
      throw Error("Endpoint rejected request");
    }
    const reader = response.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if ((size += value.length) > limit) {
        await reader.cancel();
        throw Error("Response too large");
      }
      chunks.push(value);
    }
    return z
      .string()
      .parse(
        JSON.parse(Buffer.concat(chunks).toString()).choices[0].message.content,
      );
  };
}
