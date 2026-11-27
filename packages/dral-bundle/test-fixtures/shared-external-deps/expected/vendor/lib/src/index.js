import lodash from "lodash";
function helper() {
  return lodash.defaults({}, { key: "value" });
}
export {
  helper
};
