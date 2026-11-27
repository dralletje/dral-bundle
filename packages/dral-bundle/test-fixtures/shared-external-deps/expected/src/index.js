import { helper } from "../vendor/lib/src/index.js";
import lodash from "lodash";
function run() {
  return lodash.merge({}, helper());
}
export {
  run
};
