import { helper } from "./helpers.js";
import defaults from "./defaults.js";
import * as utils from "./utils.js";
import { helper as helper2 } from "./helpers.js";
export * from "./utils.js";
import { default as default2 } from "./defaults.js";
import "./side-effect.js";
async function loadLazy() {
  const mod = await import("./lazy.js");
  return mod.default;
}
function main() {
  return `${helper()} ${defaults} ${utils.format("test")}`;
}
export {
  default2 as defaults,
  helper2 as helper,
  loadLazy,
  main
};
