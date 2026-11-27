import { helper } from "#workspace/lib";
import lodash from "lodash";
function run() {
  return lodash.merge({}, helper());
}
export {
  run
};
