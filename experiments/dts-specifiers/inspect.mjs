// Dump what oxc-parser reports for every specifier in an emitted .d.ts.
import { readFileSync } from 'node:fs';
import { parseSync, Visitor } from 'oxc-parser';

const file = process.argv[2];
const code = readFileSync(file, 'utf8');
const { program, module, errors } = parseSync(file, code, { lang: 'dts', sourceType: 'module' });
const show = (label, s) => console.log(label.padEnd(22), s.start, s.end, JSON.stringify(code.slice(s.start, s.end)));

console.log('errors:', errors.length);
for (const i of module.staticImports) show('staticImport', i.moduleRequest);
for (const e of module.staticExports) for (const entry of e.entries) if (entry.moduleRequest) show('staticExport', entry.moduleRequest);
for (const d of module.dynamicImports) show('dynamicImport', d.moduleRequest);

new Visitor({
  TSImportType(node) {
    console.log('TSImportType keys:', Object.keys(node).join(','));
    show('  TSImportType.source', node.source ?? node.argument.literal ?? node.argument);
  },
  TSModuleDeclaration(node) {
    show('TSModuleDeclaration.id', node.id);
  },
}).visit(program);
