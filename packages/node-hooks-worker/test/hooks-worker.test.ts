import { describe, it, after } from "node:test";
import assert from "node:assert/strict";
import {
  mkdtempSync,
  writeFileSync,
  mkdirSync,
  existsSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { startHooksWorker } from "../src/index.ts";

// A package folder with a loader (as a file and as an installed package)
// and a target whose top level would leave a trace if it ran
let dir = mkdtempSync(path.join(tmpdir(), "node-hooks-worker-"));
after(() => rmSync(dir, { recursive: true, force: true }));

let loader = `
import { registerHooks } from "node:module"
registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === "virtual:answer") return { url: "virtual:answer", shortCircuit: true }
    return nextResolve(specifier, context)
  },
  load(url, context, nextLoad) {
    if (url === "virtual:answer") return { format: "module", source: "export default 42", shortCircuit: true }
    let result = nextLoad(url, context)
    if (!url.endsWith(".ts")) return result
    return { ...result, source: String(result.source).replace("MARKER", "hooked") }
  },
})
`;
writeFileSync(path.join(dir, "register.mjs"), loader);
mkdirSync(path.join(dir, "node_modules/marker-loader"), { recursive: true });
writeFileSync(
  path.join(dir, "node_modules/marker-loader/package.json"),
  JSON.stringify({
    name: "marker-loader",
    type: "module",
    exports: "./register.mjs",
  }),
);
writeFileSync(
  path.join(dir, "node_modules/marker-loader/register.mjs"),
  loader,
);
writeFileSync(
  path.join(dir, "target.ts"),
  `import { writeFileSync } from "node:fs"\nwriteFileSync(${JSON.stringify(path.join(dir, "ran"))}, "")\nexport const where: string = "MARKER"\n`,
);

let parentURL = pathToFileURL(dir + path.sep).href;
let targetURL = pathToFileURL(path.join(dir, "target.ts")).href;

describe("startHooksWorker", () => {
  it("loads through the hooks without running the module", async () => {
    let worker = await startHooksWorker({
      kind: "import",
      specifiers: ["./register.mjs"],
      parentURL,
    });
    let answer = await worker.load(targetURL, {});
    await worker.close();

    assert.ok(answer.ok);
    assert.equal(answer.format, "module-typescript");
    assert.match(answer.source ?? "", /export const where: string = "hooked"/);
    assert.equal(
      existsSync(path.join(dir, "ran")),
      false,
      "the target must not run",
    );
  });

  it("resolves through the hooks", async () => {
    let worker = await startHooksWorker({
      kind: "import",
      specifiers: ["./register.mjs"],
      parentURL,
    });
    let resolved = await worker.resolve("virtual:answer", targetURL, {});
    let loaded = await worker.load("virtual:answer", {});
    await worker.close();

    assert.deepEqual(resolved, {
      ok: true,
      url: "virtual:answer",
      importAttributes: {},
    });
    assert.ok(loaded.ok);
    assert.equal(loaded.source, "export default 42");
  });

  it("takes an --import given as a package name, resolved from parentURL", async () => {
    let worker = await startHooksWorker({
      kind: "import",
      specifiers: ["marker-loader"],
      parentURL,
    });
    let answer = await worker.load(targetURL, {});
    await worker.close();

    assert.ok(answer.ok);
    assert.match(answer.source ?? "", /"hooked"/);
  });

  it("answers as plain Node without hooks", async () => {
    let worker = await startHooksWorker({ kind: "none" });
    let answer = await worker.load(targetURL, {});
    let virtual = await worker.load("virtual:answer", {});
    await worker.close();

    assert.ok(answer.ok);
    assert.match(answer.source ?? "", /"MARKER"/);
    assert.equal(virtual.ok, false);
  });

  it("answers a resolve with its url and a load with its source", async () => {
    let worker = await startHooksWorker({
      kind: "import",
      specifiers: ["./register.mjs"],
      parentURL,
    });
    let resolved = await worker.resolve("./target.ts", parentURL, {});
    let loaded = await worker.load(targetURL, {});
    await worker.close();

    assert.ok(resolved.ok);
    assert.ok(loaded.ok);
    // Types: a successful resolve always has a url, a successful load always
    // has a source (null when Node reads the file itself)
    let url: string = resolved.url;
    let source: string | null = loaded.source;
    assert.equal(url, targetURL);
    assert.ok("source" in loaded);
    assert.match(source ?? "", /"hooked"/);
  });

  it("rejects a setup that is not a hooks setup", async () => {
    // JSON.parse: a setup the types would refuse, as from untyped code
    await assert.rejects(
      startHooksWorker(JSON.parse('{"kind":"bogus"}')),
      /hooks setup/i,
    );
    await assert.rejects(
      startHooksWorker(
        JSON.parse(
          '{"kind":"import","specifiers":"./register.mjs","parentURL":"file:///"}',
        ),
      ),
      /hooks setup/i,
    );
  });
});

describe("hooks-worker.ts", () => {
  it("refuses to run outside a worker thread", async () => {
    await assert.rejects(import("../src/hooks-worker.ts"), /worker/i);
  });
});
