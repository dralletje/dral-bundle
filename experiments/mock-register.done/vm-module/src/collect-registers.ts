import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import { resolve } from "node:path"
import vm from "node:vm"

export interface RegisterCall {
  specifier: string;
  parentURL: string;
  data?: unknown;
}

export async function collect_registers(filePath: string): Promise<RegisterCall[]> {
  // Resolve relative paths against cwd
  const absolutePath = resolve(filePath)
  const source = readFileSync(absolutePath, "utf-8")
  const fileUrl = pathToFileURL(absolutePath).href
  const context = vm.createContext({})
  
  const calls: RegisterCall[] = []
  const moduleCache = new Map<string, vm.Module>()

  // Create a register function that normalizes both calling conventions:
  // - register(specifier, parentURL_string)
  // - register(specifier, { parentURL, data })
  function registerFn(specifier: string, second: string | { parentURL: string; data?: unknown }) {
    if (typeof second === "string") {
      calls.push({ specifier, parentURL: second })
    } else {
      // JSON round-trip to handle VM context prototype mismatch
      const normalized = JSON.parse(JSON.stringify(second))
      const entry: RegisterCall = { specifier, parentURL: normalized.parentURL }
      if (normalized.data !== undefined) {
        entry.data = normalized.data
      }
      calls.push(entry)
    }
  }

  // @ts-expect-error - SourceTextModule is experimental
  const mod = new vm.SourceTextModule(source, {
    context,
    identifier: fileUrl,
    initializeImportMeta(meta: any) {
      meta.url = fileUrl
    },
  })

  async function linker(specifier: string, referencingModule: vm.Module): Promise<vm.Module> {
    if (moduleCache.has(specifier)) {
      return moduleCache.get(specifier)!
    }

    let linked: vm.Module

    if (specifier === "node:module") {
      // @ts-expect-error - SyntheticModule is experimental
      linked = new vm.SyntheticModule(
        ["register"],
        function (this: any) {
          this.setExport("register", registerFn)
        },
        { context, identifier: "node:module" }
      )
    } else if (specifier.startsWith("node:")) {
      const realModule = await import(specifier)
      const exportNames = Object.keys(realModule)
      // @ts-expect-error - SyntheticModule is experimental
      linked = new vm.SyntheticModule(
        exportNames,
        function (this: any) {
          for (const name of exportNames) {
            this.setExport(name, realModule[name])
          }
        },
        { context, identifier: specifier }
      )
    } else {
      throw new Error(`Unexpected import specifier: ${specifier}`)
    }

    moduleCache.set(specifier, linked)
    return linked
  }

  await mod.link(linker)
  await mod.evaluate()

  return calls
}
