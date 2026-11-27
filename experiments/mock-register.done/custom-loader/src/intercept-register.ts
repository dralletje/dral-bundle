/**
 * Main API for intercepting `node:module` register() calls.
 * 
 * Spawns a child process with the preload spy installed,
 * imports the target module in the child, and collects
 * intercepted register() calls via IPC.
 */

import { fork } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

const PRELOAD_PATH = path.resolve(__dirname, "preload-register-spy.ts");
const CHILD_RUNNER_PATH = path.resolve(__dirname, "child-runner.ts");

export interface RegisterCall {
  specifier: string;
  parentURL: string;
  data?: unknown;
}

/**
 * Normalize raw register() arguments into a consistent shape.
 * 
 * `register()` can be called as:
 *   - register(specifier, parentURL_string)
 *   - register(specifier, { parentURL, data?, transferList? })
 */
function normalizeRegisterArgs(args: any[]): RegisterCall {
  const [specifier, second] = args;

  if (typeof second === "string") {
    return { specifier, parentURL: second };
  }

  if (second && typeof second === "object") {
    return {
      specifier,
      parentURL: second.parentURL,
      ...(second.data !== undefined ? { data: second.data } : {}),
    };
  }

  return { specifier, parentURL: "" };
}

/**
 * Collect all `register()` calls made when importing the target module.
 * 
 * @param targetModulePath - Path to the module that calls `register()`.
 *   Can be relative (resolved from the caller's working directory) or absolute.
 * @returns Array of normalized register() calls.
 */
export async function collect_registers(
  targetModulePath: string,
): Promise<RegisterCall[]> {
  // Resolve the target to an absolute file URL
  const absoluteTarget = path.isAbsolute(targetModulePath)
    ? targetModulePath
    : path.resolve(process.cwd(), targetModulePath);

  const targetFileURL = `file://${absoluteTarget}`;

  return new Promise<RegisterCall[]>((resolve, reject) => {
    const calls: RegisterCall[] = [];

    const child = fork(CHILD_RUNNER_PATH, [targetFileURL], {
      execArgv: ["--import", PRELOAD_PATH],
      stdio: ["pipe", "pipe", "pipe", "ipc"],
    });

    child.on("message", (message: any) => {
      if (message.type === "register-call") {
        calls.push(normalizeRegisterArgs(message.args));
      } else if (message.type === "done") {
        // Child finished importing, we can resolve
        // (the child will exit on its own)
      } else if (message.type === "error") {
        reject(new Error(`Child process error: ${message.message}`));
      }
    });

    child.on("error", (error) => {
      reject(new Error(`Failed to spawn child process: ${error.message}`));
    });

    child.on("exit", (code) => {
      if (code !== 0 && calls.length === 0) {
        reject(new Error(`Child process exited with code ${code}`));
      } else {
        resolve(calls);
      }
    });

    // Timeout after 10 seconds
    setTimeout(() => {
      child.kill();
      reject(new Error("Timeout: child process did not complete within 10 seconds"));
    }, 10_000);
  });
}
