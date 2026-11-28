/**
 * Main-thread side of hooks-worker.ts: start a worker with a hooks setup
 * and ask it to resolve and load.
 */

import { Worker } from "node:worker_threads"
import type { HooksRequest, HooksResponse, HooksSetup } from "./hooks-worker.ts"

type Request =
  | { type: "resolve"; specifier: string; parentURL?: string; attributes: Record<string, string> }
  | { type: "load"; url: string; attributes: Record<string, string> }

export type HooksAnswer =
  | { ok: true; url?: string; importAttributes?: Record<string, string>; format?: string; source?: string | null }
  | { ok: false; error: string; code?: string }

export interface HooksWorker {
  resolve(specifier: string, parentURL: string | undefined, attributes: Record<string, string>): Promise<HooksAnswer>
  load(url: string, attributes: Record<string, string>): Promise<HooksAnswer>
  close(): Promise<void>
}

export async function startHooksWorker(setup: HooksSetup): Promise<HooksWorker> {
  // new URL straight inside new Worker: dral-build sees it as code and
  // points it at the compiled hooks-worker.js in built output
  const worker = new Worker(new URL("./hooks-worker.ts", import.meta.url), {
    workerData: setup,
    // Not the parent's flags: the worker installs exactly the hooks asked for
    execArgv: [],
  })

  const pending = new Map<number, (answer: HooksAnswer) => void>()
  let nextId = 0
  let failure: Error | null = null

  const failAll = (error: Error) => {
    failure = error
    for (const settle of pending.values()) settle({ ok: false, error: error.message })
    pending.clear()
  }

  await new Promise<void>((resolve, reject) => {
    worker.on("message", (message: HooksResponse | { ready: true }) => {
      if ("ready" in message) {
        resolve()
        return
      }
      const settle = pending.get(message.id)
      pending.delete(message.id)
      if (pending.size === 0) worker.unref()
      const { id: _id, ...answer } = message
      settle?.(answer)
    })
    worker.on("error", (thrown: unknown) => {
      const error = thrown instanceof Error ? thrown : new Error(String(thrown))
      failAll(error)
      reject(error)
    })
    worker.on("exit", (code) => {
      const error = new Error(`Hooks worker exited with code ${code}`)
      failAll(error)
      reject(error)
    })
  })

  // A build that never closes the worker can still exit: the worker only
  // keeps the process alive while a request waits for its answer
  worker.unref()

  const ask = (request: Request): Promise<HooksAnswer> => {
    if (failure) return Promise.resolve({ ok: false, error: failure.message })
    const id = nextId++
    return new Promise((settle) => {
      if (pending.size === 0) worker.ref()
      pending.set(id, settle)
      worker.postMessage({ id, ...request } satisfies HooksRequest)
    })
  }

  return {
    resolve: (specifier, parentURL, attributes) => ask({ type: "resolve", specifier, parentURL, attributes }),
    load: (url, attributes) => ask({ type: "load", url, attributes }),
    close: async () => {
      await worker.terminate()
    },
  }
}
