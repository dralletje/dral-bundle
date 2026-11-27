import { Worker } from "node:worker_threads";
import path from "node:path";

export interface RegisterCall {
  specifier: string;
  parentURL: string;
  data?: unknown;
}

export async function collect_registers(filePath: string): Promise<RegisterCall[]> {
  const targetPath = path.isAbsolute(filePath)
    ? filePath
    : path.resolve(process.cwd(), filePath);

  return new Promise((resolve, reject) => {
    const calls: RegisterCall[] = [];
    // new URL straight inside new Worker: dral-build sees it as code and
    // points it at the compiled worker-runner.js in built output
    const worker = new Worker(new URL("./worker-runner.ts", import.meta.url), {
      workerData: { targetPath },
    });

    const timeout = setTimeout(() => {
      worker.terminate();
      reject(new Error(`Timed out collecting registers from ${filePath}`));
    }, 10_000);

    worker.on("message", (msg: { type: string; args?: unknown[]; message?: string; name?: string }) => {
      if (msg.type === "register-call" && msg.args) {
        const [specifier, secondArg] = msg.args;

        let parentURL: string;
        let data: unknown = undefined;

        if (typeof secondArg === "string") {
          parentURL = secondArg;
        } else if (typeof secondArg === "object" && secondArg !== null) {
          const opts = secondArg as { parentURL?: string; data?: unknown };
          parentURL = opts.parentURL ?? "";
          data = opts.data;
        } else {
          parentURL = "";
        }

        const call: RegisterCall = { specifier: String(specifier), parentURL };
        if (data !== undefined) {
          call.data = data;
        }
        calls.push(call);
      } else if (msg.type === "unsupported") {
        clearTimeout(timeout);
        worker.terminate();
        reject(new Error(`${filePath} calls ${msg.name}, which collect-registers cannot collect yet (only module.register())`));
      } else if (msg.type === "error") {
        clearTimeout(timeout);
        reject(new Error(`Worker error: ${msg.message}`));
      }
    });

    worker.on("error", (err) => {
      clearTimeout(timeout);
      reject(err);
    });

    worker.on("exit", (code) => {
      clearTimeout(timeout);
      if (code !== 0 && calls.length === 0) {
        reject(new Error(`Worker exited with code ${code}`));
      } else {
        resolve(calls);
      }
    });
  });
}
