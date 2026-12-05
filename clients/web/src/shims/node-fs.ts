// Browser stand-in for node:fs. Nothing here touches a disk.
export function existsSync(_path: string): boolean {
  return false
}

export function readFileSync(path: string): never {
  throw new Error(`fs.readFileSync('${path}') is not available in the browser`)
}

export function writeFileSync(path: string): never {
  throw new Error(`fs.writeFileSync('${path}') is not available in the browser`)
}

export const promises = {
  readFile: (path: string): Promise<never> =>
    Promise.reject(new Error(`fs.promises.readFile('${path}') is not available in the browser`)),
  writeFile: (path: string): Promise<never> =>
    Promise.reject(new Error(`fs.promises.writeFile('${path}') is not available in the browser`)),
}

export default { existsSync, readFileSync, writeFileSync, promises }
