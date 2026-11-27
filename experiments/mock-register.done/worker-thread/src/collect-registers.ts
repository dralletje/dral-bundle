import { Worker } from "node:worker_threads"
import path from "node:path"
import { fileURLToPath } from "node:url"

export interface RegisterCall {
  specifier: string;
  parentURL: string;
  data?: unknown;
}

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const workerRunnerPath = path.resolve(__dirname, "worker-runner.ts")

export async function collect_registers(filePath: string): Promise<RegisterCall[]> {
  const targetPath = path.resolve(process.cwd(), filePath)

  return new Promise((resolve, reject) => {
    const calls: RegisterCall[] = []
    const worker = new Worker(workerRunnerPath, {
      workerData: { targetPath },
    })

    const timeout = setTimeout(() => {
      worker.terminate()
      reject(new Error(`Timed out collecting registers from ${filePath}`))
    }, 30_000)

    worker.on("message", (msg: { type: string; args?: unknown[]; message?: string }) => {
      if (msg.type === "register-call" && msg.args) {
        const [specifier, secondArg] = msg.args
        // Normalize: handle both register(specifier, parentURL_string) 
        // and register(specifier, { parentURL, data }) calling conventions
        let parentURL: string
        let data: unknown = undefined

        if (typeof secondArg === "string") {
          parentURL = secondArg
        } else if (typeof secondArg === "object" && secondArg !== null) {
          const opts = secondArg as { parentURL?: string; data?: unknown }
          parentURL = opts.parentURL ?? ""
          data = opts.data
        } else {
          parentURL = ""
        }

        const call: RegisterCall = { specifier: String(specifier), parentURL }
        if (data !== undefined) {
          call.data = data
        }
        calls.push(call)
      } else if (msg.type === "error") {
        clearTimeout(timeout)
        reject(new Error(`Worker error: ${msg.message}`))
      }
    })

    worker.on("error", (err) => {
      clearTimeout(timeout)
      reject(err)
    })

    worker.on("exit", (code) => {
      clearTimeout(timeout)
      if (code !== 0 && calls.length === 0) {
        reject(new Error(`Worker exited with code ${code}`))
      } else {
        resolve(calls)
      }
    })
  })
}
