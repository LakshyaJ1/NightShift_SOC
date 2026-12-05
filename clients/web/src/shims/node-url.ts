// Browser stand-in for node:url.
export function fileURLToPath(url: string | URL): string {
  const text = typeof url === 'string' ? url : url.href
  return text.replace(/^file:\/\//, '')
}

export function pathToFileURL(path: string): URL {
  return new URL(`file://${path.startsWith('/') ? '' : '/'}${path}`)
}

const URLCtor = URL
const URLSearchParamsCtor = URLSearchParams
export { URLCtor as URL, URLSearchParamsCtor as URLSearchParams }
export default { fileURLToPath, pathToFileURL, URL: URLCtor, URLSearchParams: URLSearchParamsCtor }
