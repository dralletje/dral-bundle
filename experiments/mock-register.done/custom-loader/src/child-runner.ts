/**
 * Child process script that gets fork()'d by intercept-register.ts.
 * 
 * It receives the target module path from process.argv[2],
 * dynamically imports it (which triggers the preload spy),
 * then signals completion over IPC.
 */

const targetModulePath = process.argv[2];

if (!targetModulePath) {
  console.error("[child-runner] No target module path provided");
  process.exit(1);
}

try {
  await import(targetModulePath);
} catch (error) {
  if (process.send) {
    process.send({ type: "error", message: String(error) });
  }
  process.exit(1);
}

if (process.send) {
  process.send({ type: "done" });
}
