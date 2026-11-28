import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import {
  access,
  mkdir,
  mkdtemp,
  readFile,
  realpath,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { bundle } from "../src/index.ts";

const execFileAsync = promisify(execFile);
const dralBundleDir = resolve(import.meta.dirname, "..");

/**
 * A package that uses @dral/bundle/jsx-loader as packages will: listed in
 * its node.config.json, @dral/bundle and react in its node_modules.
 */
describe("@dral/bundle/jsx-loader", () => {
  let packageDir: string;

  before(async () => {
    packageDir = await mkdtemp(join(tmpdir(), "dral-bundle-jsx-loader-"));
    const files: Record<string, string> = {
      "package.json": JSON.stringify({
        name: "jsx-loader-test",
        version: "1.0.0",
        type: "module",
        main: "src/index.ts",
        dependencies: { react: "^19.0.0" },
      }),
      "node.config.json": JSON.stringify({
        nodeOptions: { import: ["@dral/bundle/jsx-loader"] },
      }),
      "tsconfig.json": JSON.stringify({
        compilerOptions: {
          module: "nodenext",
          allowImportingTsExtensions: true,
          strict: true,
          jsx: "react-jsx",
          skipLibCheck: true,
        },
      }),
      "src/index.ts": "export { Greeting } from './greeting.tsx';\n",
      "src/greeting.tsx": [
        "type Props = { name: string };",
        "",
        "export function Greeting({ name }: Props) {",
        "  return <p title={name satisfies string}>Hello, {name}!</p>;",
        "}",
        "",
      ].join("\n"),
      "src/main.ts":
        "import { Greeting } from './greeting.tsx';\nconsole.log(JSON.stringify(Greeting({ name: 'Node' }).props));\n",
    };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(packageDir, path, ".."), { recursive: true });
      await writeFile(join(packageDir, path), content);
    }
    await mkdir(join(packageDir, "node_modules/@dral"), { recursive: true });
    await symlink(dralBundleDir, join(packageDir, "node_modules/@dral/bundle"));
    // react from the jsx-transform package, which has it as a dev dependency
    await symlink(
      await realpath(
        join(dralBundleDir, "../jsx-transform/node_modules/react"),
      ),
      join(packageDir, "node_modules/react"),
    );
  });

  after(async () => {
    await rm(packageDir, { recursive: true, force: true });
  });

  it("lets dral-bundle compile .tsx: JSX transformed, types stripped, declarations written", async () => {
    const outDir = join(packageDir, "out");
    await bundle({ packageDir, outDir });

    const code = await readFile(join(outDir, "src/greeting.tsx.js"), "utf-8");
    assert.match(code, /from "react\/jsx-runtime"/);
    assert.match(code, /_jsxs\("p", \{/);
    assert.doesNotMatch(code, /: string|Props|satisfies/);
    await access(join(outDir, "src/greeting.tsx.d.ts"));

    const { Greeting } = await import(
      pathToFileURL(join(outDir, "src/index.ts.js")).href
    );
    const element = Greeting({ name: "Ada" });
    assert.equal(element.type, "p");
    assert.deepEqual(element.props, {
      title: "Ada",
      children: ["Hello, ", "Ada", "!"],
    });
  });

  it("runs .tsx directly under node --import @dral/bundle/jsx-loader", async () => {
    const { stdout } = await execFileAsync(
      process.execPath,
      ["--import", "@dral/bundle/jsx-loader", "src/main.ts"],
      { cwd: packageDir },
    );
    assert.deepEqual(JSON.parse(stdout), {
      title: "Node",
      children: ["Hello, ", "Node", "!"],
    });
  });

  it("transforms the source the loaders registered before it return, not the file on disk", async () => {
    await writeFile(
      join(packageDir, "howdy.mjs"),
      [
        "import { registerHooks } from 'node:module';",
        "registerHooks({",
        "  load(url, context, nextLoad) {",
        "    const loaded = nextLoad(url, context);",
        "    if (!url.endsWith('.tsx')) return loaded;",
        "    return { ...loaded, source: String(loaded.source).replace('Hello', 'Howdy') };",
        "  },",
        "});",
        "",
      ].join("\n"),
    );
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        "--import",
        "./howdy.mjs",
        "--import",
        "@dral/bundle/jsx-loader",
        "src/main.ts",
      ],
      { cwd: packageDir },
    );
    assert.deepEqual(JSON.parse(stdout), {
      title: "Node",
      children: ["Howdy, ", "Node", "!"],
    });
  });
});
