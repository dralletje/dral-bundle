# workspace-plan

What publishing a package out of a pnpm workspace takes. Reads package.json files and `pnpm-workspace.yaml`; writes nothing.

```ts
import { planWorkspace } from "workspace-plan";

const plan = await planWorkspace("/path/to/workspace/packages/app");
// { kind: 'standalone' }: no workspace: or catalog: in dependencies, peerDependencies or optionalDependencies
// { kind: 'workspace', workspaceRoot, vendored, dependencies,
//   peerDependencies, peerDependenciesMeta, optionalDependencies }
```

- `vendored`: the private workspace packages the package reaches through `dependencies` (not `devDependencies`), transitively through private packages, as `{ dir, name, packageJson }`. A public workspace package is installed from the registry: what it depends on is not followed
- `dependencies`: what the published package.json depends on instead of its own `dependencies`: those of the package and its vendored packages, merged to the narrowest range, sorted by name. Public workspace packages as pnpm publishes them (`workspace:*` the exact version, `workspace:^` / `workspace:~` as `^<version>` / `~<version>`, `workspace:<range>` the range); `catalog:` as the range in pnpm-workspace.yaml (`catalog` or `catalogs.<name>`)
- `peerDependencies`, `optionalDependencies`: the same; a `workspace:` one must be a public package
- `peerDependenciesMeta`: `{ optional: true }` for a peer that every package listing it marks optional

Merging takes, for each dependency, the range that is within all the others listed for it (the same text, for one that is not semver). There may be none: ranges that do not overlap, overlap only in part, or are different non-semver specifiers. That throws, rather than publish a range one of the packages was not written for.

Also throws when the package has `workspace:` or `catalog:` dependencies but no workspace, is not a member of it, depends on a workspace package that is not there, depends on a public workspace package without a `version` or with a `workspace:` spec that is not a range, has a private workspace package as a peer or optional dependency (it would have to be installed next to the bundle), or names a catalog entry that does not exist. A member with an invalid package.json, or two members with one name, throw too; a matched folder without a package.json is not a member.
