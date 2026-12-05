// Browser stand-in for node:path (posix semantics, minimal).
export const sep = '/'
export const delimiter = ':'

function normalizeParts(parts: string[], absolute: boolean): string[] {
  const out: string[] = []
  for (const part of parts) {
    if (!part || part === '.') continue
    if (part === '..') {
      if (out.length && out[out.length - 1] !== '..') out.pop()
      else if (!absolute) out.push('..')
    } else out.push(part)
  }
  return out
}

export function join(...segments: string[]): string {
  const joined = segments.filter(Boolean).join('/')
  if (!joined) return '.'
  const absolute = joined.startsWith('/')
  const body = normalizeParts(joined.split('/'), absolute).join('/')
  return (absolute ? '/' : '') + body || (absolute ? '/' : '.')
}

export function resolve(...segments: string[]): string {
  let acc = ''
  for (let i = segments.length - 1; i >= 0 && !acc.startsWith('/'); i--) {
    if (segments[i]) acc = acc ? `${segments[i]}/${acc}` : segments[i]
  }
  if (!acc.startsWith('/')) acc = `/${acc}`
  return `/${normalizeParts(acc.split('/'), true).join('/')}`
}

export function dirname(path: string): string {
  const trimmed = path.replace(/\/+$/, '')
  const idx = trimmed.lastIndexOf('/')
  if (idx === -1) return '.'
  if (idx === 0) return '/'
  return trimmed.slice(0, idx)
}

export function basename(path: string, ext?: string): string {
  const base = path.replace(/\/+$/, '').split('/').pop() ?? ''
  return ext && base.endsWith(ext) ? base.slice(0, -ext.length) : base
}

export function extname(path: string): string {
  const base = basename(path)
  const idx = base.lastIndexOf('.')
  return idx > 0 ? base.slice(idx) : ''
}

export function isAbsolute(path: string): boolean {
  return path.startsWith('/')
}

export const posix = { sep, delimiter, join, resolve, dirname, basename, extname, isAbsolute }
export default posix
