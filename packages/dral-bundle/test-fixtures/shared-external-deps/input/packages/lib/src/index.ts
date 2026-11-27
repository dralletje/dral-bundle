import lodash from 'lodash';

export function helper() {
  return lodash.defaults({}, { key: 'value' });
}
