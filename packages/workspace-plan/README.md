# workspace-plan

What publishing a package out of a pnpm workspace takes. Reads package.json files and `pnpm-workspace.yaml`; writes nothing.

```ts
import { planWorkspace } from 'workspace-plan';

const plan = await planWorkspace('/path/to/workspace/packages/app');
// { kind: 'standalone' }: no workspace: in dependencies, peerDependencies or optionalDependencies
// { kind: 'workspace', workspaceRoot, vendored, dependencies,
//   peerDependencies, peerDependenciesMeta, optionalDependencies }
```

- `vendored`: the private workspace packages the package reaches through `dependencies` (not `devDependencies`), transitively, as `{ dir, packageJson }`
- `dependencies`: what the published package.json depends on instead of its own `dependencies`: every external dependency of the package and of the workspace packages it reaches, merged to the stricter range, plus public workspace packages as `^<version>`
- `peerDependencies`, `optionalDependencies`: those of the package and its vendored packages (what ends up inside the bundle), merged and checked the same way; a `workspace:` one must be a public package and becomes `^<version>`
- `peerDependenciesMeta`: `{ optional: true }` for a peer that every package listing it marks optional

Throws when the package has `workspace:` dependencies but no workspace, is not a member of it, depends on a workspace package that is not there, reaches external ranges that do not overlap, depends on a public workspace package without a `version`, or has a private workspace package as a peer or optional dependency (it would have to be installed next to the bundle).
