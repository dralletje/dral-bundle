/**
 * Main-thread side of hooks-worker.ts: start a worker with a hooks setup
 * and ask it to resolve and load.
 */

import * as v from "valibot";
import { Worker } from "node:worker_threads";
import {
  LoadAnswerSchema,
  ResolveAnswerSchema,
  WorkerMessageSchema,
  type HooksSetup,
  type LoadAnswer,
  type ResolveAnswer,
} from "./messages.ts";

type Request =
  | {
      type: "resolve";
      specifier: string;
      parentURL?: string;
      attributes: Record<string, string>;
    }
  | { type: "load"; url: string; attributes: Record<string, string> };

export interface HooksWorker {
  resolve(
    specifier: string,
    parentURL: string | undefined,
    attributes: Record<string, string>,
  ): Promise<ResolveAnswer>;
  load(url: string, attributes: Record<string, string>): Promise<LoadAnswer>;
  close(): Promise<void>;
  /** The same as close(), for `await using`. */
  [Symbol.asyncDispose](): Promise<void>;
}

/** A request waiting for its answer. */
interface Pending {
  /** Checks and delivers what the worker sent; false when it is not a valid answer. */
  accept(message: unknown): boolean;
  fail(error: Error): void;
}

const failedAnswer = (error: string) => ({ ok: false, error }) as const;

export async function startHooksWorker(
  setup: HooksSetup,
): Promise<HooksWorker> {
  // new URL straight inside new Worker: dral-build sees it as code and
  // points it at the compiled hooks-worker.js in built output
  let worker = new Worker(new URL("./hooks-worker.ts", import.meta.url), {
    workerData: setup,
    // Not the parent's flags: the worker installs exactly the hooks asked for
    execArgv: [],
  });

  let pending = new Map<number, Pending>();
  let nextId = 0;
  let failure: Error | null = null;

  const failAll = (error: Error) => {
    failure = error;
    for (let request of pending.values()) request.fail(error);
    pending.clear();
  };

  let ready = Promise.withResolvers<void>();
  worker.on("message", (message: unknown) => {
    const parsed = v.safeParse(WorkerMessageSchema, message);
    if (!parsed.success) {
      failAll(
        new Error(
          `Invalid message from the hooks worker: ${v.summarize(parsed.issues)}`,
        ),
      );
      return;
    }
    if ("ready" in parsed.output) {
      ready.resolve();
      return;
    }
    let request = pending.get(parsed.output.id);
    if (request === undefined) return;
    pending.delete(parsed.output.id);
    if (pending.size === 0) worker.unref();
    if (!request.accept(message)) {
      failAll(
        new Error(
          `Invalid answer from the hooks worker to request ${parsed.output.id}`,
        ),
      );
    }
  });
  worker.on("error", (thrown: unknown) => {
    const error = thrown instanceof Error ? thrown : new Error(String(thrown));
    failAll(error);
    ready.reject(error);
  });
  worker.on("exit", (code) => {
    const error = new Error(`Hooks worker exited with code ${code}`);
    failAll(error);
    ready.reject(error);
  });
  await ready.promise;

  // A build that never closes the worker can still exit: the worker only
  // keeps the process alive while a request waits for its answer
  worker.unref();

  const ask = <Answer>(
    request: Request,
    schema: v.GenericSchema<unknown, Answer>,
    failed: (error: string) => Answer,
  ): Promise<Answer> => {
    if (failure) return Promise.resolve(failed(failure.message));
    const id = nextId++;
    let answer = Promise.withResolvers<Answer>();
    if (pending.size === 0) worker.ref();
    pending.set(id, {
      accept(message) {
        const parsed = v.safeParse(schema, message);
        if (parsed.success) answer.resolve(parsed.output);
        return parsed.success;
      },
      fail: (error) => answer.resolve(failed(error.message)),
    });
    worker.postMessage({ id, ...request });
    return answer.promise;
  };

  const close = async () => {
    await worker.terminate();
  };

  return {
    resolve: (specifier, parentURL, attributes) =>
      ask(
        { type: "resolve", specifier, parentURL, attributes },
        ResolveAnswerSchema,
        failedAnswer,
      ),
    load: (url, attributes) =>
      ask({ type: "load", url, attributes }, LoadAnswerSchema, failedAnswer),
    close,
    [Symbol.asyncDispose]: close,
  };
}
