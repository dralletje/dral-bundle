import { helper } from 'lib';
import lodash from 'lodash';

export function run() {
  return lodash.merge({}, helper());
}
