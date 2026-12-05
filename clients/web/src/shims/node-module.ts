// Browser stand-in for node:module. The Graftcode package only reaches for
// createRequire on Node-specific code paths; in the browser it must never run.
export function createRequire(_url?: string | URL): (id: string) => never {
  return (id: string): never => {
    throw new Error(`require('${id}') is not available in the browser`)
  }
}

export const builtinModules: string[] = []
export default { createRequire, builtinModules }
