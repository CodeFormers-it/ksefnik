import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join, parse, relative, resolve, sep } from 'node:path'
import { KsefnikError } from '@ksefnik/shared'

const MAX_READ_BYTES = 20 * 1024 * 1024

function denied(message: string): KsefnikError {
  return new KsefnikError('FILE_ACCESS', message)
}

/** Resolves symlinks also when the last parts of the path do not exist yet. */
function realPath(path: string): string {
  let existing = resolve(path)
  const missing: string[] = []
  while (!existsSync(existing)) {
    missing.unshift(basename(existing))
    existing = dirname(existing)
  }
  return join(realpathSync(existing), ...missing)
}

function isWithin(dir: string, path: string): boolean {
  return path === dir || path.startsWith(dir + sep)
}

/**
 * File access limited to configured directories. The model chooses the paths, so
 * every path is resolved through symlinks before it is compared. Hidden files
 * are out of reach even there: they hold settings, secrets and shell profiles.
 */
export class FileAccess {
  private readonly roots: string[]
  private readonly closed: string[]

  /** `closed` lists files and directories that stay closed wherever they are. */
  constructor(allowedDirs: string[], closed: string[] = [], cwd: string = process.cwd()) {
    const dirs = allowedDirs.length > 0 ? allowedDirs : [cwd]
    this.roots = dirs
      .map((dir) => {
        if (!existsSync(dir)) throw denied(`Directory from KSEFNIK_DIRS does not exist: ${dir}`)
        return realpathSync(dir)
      })
      // Desktop clients start servers in "/" or in the home directory; that must not
      // open the whole disk.
      .filter((dir) => dir !== parse(dir).root)
      .filter((dir) => allowedDirs.length > 0 || dir !== realpathSync(homedir()))
    this.closed = closed.map(realPath)
  }

  private resolve(path: string): string {
    const real = realPath(path)
    const root = this.roots.find((dir) => isWithin(dir, real))
    if (!root) {
      throw denied(
        `Path is outside the allowed directories: ${path}. ` +
          'Add its directory to KSEFNIK_DIRS in the server configuration.',
      )
    }
    const hidden = relative(root, real)
      .split(sep)
      .some((part) => part.startsWith('.'))
    if (hidden || this.closed.some((entry) => isWithin(entry, real))) {
      throw denied(`Hidden and private files are never read or written: ${path}`)
    }
    return real
  }

  read(path: string): Uint8Array {
    const real = this.resolve(path)
    const stat = statSync(real, { throwIfNoEntry: false })
    if (!stat?.isFile()) throw denied(`File not found: ${path}`)
    if (stat.size > MAX_READ_BYTES) throw denied(`File is larger than 20 MB: ${path}`)
    return readFileSync(real)
  }

  /** Writes a new file. Returns false when the same content is already there. */
  writeNew(path: string, content: string | Uint8Array): boolean {
    const real = this.resolve(path)
    const bytes = Buffer.from(content as Uint8Array)
    mkdirSync(dirname(real), { recursive: true })
    try {
      // `wx` never follows a link or replaces a file.
      writeFileSync(real, bytes, { flag: 'wx', mode: 0o600 })
      return true
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      if (readFileSync(real).equals(bytes)) return false
      throw denied(`File exists with different content, not overwritten: ${path}`)
    }
  }

  exists(path: string): boolean {
    return existsSync(this.resolve(path))
  }
}
