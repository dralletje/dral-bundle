// node snapshot.mjs <file.js>...  -> JSON of what each module exports and does.
// Zero-argument functions are called (awaited); classes are instantiated
// when they take no arguments; console output during import is recorded.
import { pathToFileURL } from 'node:url';

const logs = [];
for (const level of ['log', 'info', 'warn', 'error']) {
  console[level] = (...args) => logs.push(`${level}: ${args.map((a) => (typeof a === 'string' ? a : safe(a))).join(' ')}`);
}

function safe(value, depth = 0) {
  if (depth > 3) return '[deep]';
  if (typeof value === 'function') return `[${/^class[\s{]/.test(Function.prototype.toString.call(value)) ? 'class' : 'function'} ${value.name}]`;
  if (typeof value === 'symbol') return value.toString();
  if (typeof value === 'bigint') return `${value}n`;
  if (value && typeof value === 'object') {
    if (value.$$typeof) return { reactElement: String(value.type?.name ?? value.type?.toString?.() ?? value.type), props: safe(value.props, depth + 1), key: value.key };
    if (Array.isArray(value)) return value.map((v) => safe(v, depth + 1));
    const out = {};
    for (const key of Reflect.ownKeys(value)) {
      try { out[String(key)] = safe(value[key], depth + 1); } catch (e) { out[String(key)] = `[throws ${e.message}]`; }
    }
    const proto = Object.getPrototypeOf(value);
    if (proto && proto !== Object.prototype && proto.constructor) out['[[class]]'] = proto.constructor.name;
    return out;
  }
  return value;
}

async function probe(value) {
  if (typeof value !== 'function') return safe(value);
  const isClass = /^class[\s{]/.test(Function.prototype.toString.call(value));
  try {
    if (isClass) return { class: value.name, instance: value.length === 0 ? safe(new value()) : '[needs args]', statics: safe(Object.fromEntries(Object.getOwnPropertyNames(value).filter((k) => !['length', 'name', 'prototype'].includes(k)).map((k) => [k, value[k]]))) };
    if (value.length > 0) return `[function ${value.name}/${value.length}]`;
    return { called: safe(await value()) };
  } catch (error) {
    return { throws: String(error?.message ?? error) };
  }
}

const result = {};
for (const file of process.argv.slice(2)) {
  logs.length = 0;
  try {
    const module = await import(pathToFileURL(file).href);
    const exports = {};
    for (const key of Object.keys(module).sort()) exports[key] = await probe(module[key]);
    result[file] = { exports, logs: [...logs] };
  } catch (error) {
    result[file] = { importError: String(error?.message ?? error).split('\n')[0], logs: [...logs] };
  }
}
process.stdout.write(JSON.stringify(result));
process.exit(0);
