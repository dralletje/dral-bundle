/**
 * The shapes the host and the hooks worker exchange. Each is a valibot
 * schema, so both sides check what arrives instead of trusting it.
 */

import * as v from "valibot";

const Attributes = v.record(v.string(), v.string());

export const HooksSetupSchema = v.variant("kind", [
  v.object({
    kind: v.literal("import"),
    /**
     * `--import` specifiers, in Node's order, resolved as Node resolves them:
     * from `parentURL` (the working directory, ending in "/"). A path
     * ("./register.ts") or a package name ("tsx") alike.
     */
    specifiers: v.array(v.string()),
    parentURL: v.string(),
  }),
  v.object({ kind: v.literal("none") }),
]);
export type HooksSetup = v.InferOutput<typeof HooksSetupSchema>;

export const HooksRequestSchema = v.variant("type", [
  v.object({
    id: v.number(),
    type: v.literal("resolve"),
    specifier: v.string(),
    parentURL: v.optional(v.string()),
    attributes: Attributes,
  }),
  v.object({
    id: v.number(),
    type: v.literal("load"),
    url: v.string(),
    attributes: Attributes,
  }),
]);
export type HooksRequest = v.InferOutput<typeof HooksRequestSchema>;

const ErrorAnswer = v.object({
  ok: v.literal(false),
  error: v.string(),
  code: v.optional(v.string()),
});

export const ResolveAnswerSchema = v.variant("ok", [
  v.object({
    ok: v.literal(true),
    url: v.string(),
    importAttributes: v.optional(Attributes),
  }),
  ErrorAnswer,
]);
export type ResolveAnswer = v.InferOutput<typeof ResolveAnswerSchema>;

export const LoadAnswerSchema = v.variant("ok", [
  v.object({
    ok: v.literal(true),
    format: v.optional(v.string()),
    source: v.nullable(v.string()),
  }),
  ErrorAnswer,
]);
export type LoadAnswer = v.InferOutput<typeof LoadAnswerSchema>;

/** What the host first checks of a worker message: ready, or something with an id. */
export const WorkerMessageSchema = v.union([
  v.object({ ready: v.literal(true) }),
  v.looseObject({ id: v.number() }),
]);

/** A message with an id, nothing more known: to answer even a request that does not parse. */
export const IdentifiedSchema = v.looseObject({ id: v.number() });
