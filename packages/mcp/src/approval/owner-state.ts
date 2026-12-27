import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import {
  appendFileSync,
  chmodSync,
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'
import { KsefnikError } from '@ksefnik/shared'

const MAX_FAILURES = 5
const FIRST_LOCK_MS = 15 * 60_000
const LONGEST_LOCK_MS = 24 * 60 * 60_000
const PIN_FILE_WAIT_MS = 5_000
const SCRYPT = { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }

interface PinRecord {
  salt: string
  hash: string
  failures: number
  /** Lockouts since the last correct PIN; each one lasts twice as long. */
  locks: number
  lockedUntil: number
}

export type PinCheck = 'ok' | 'wrong' | 'locked'

export interface AuditEvent {
  event:
    | 'requested'
    | 'approved'
    | 'rejected'
    | 'expired'
    | 'sent'
    | 'failed'
    | 'uncertain'
    | 'stop'
    | 'resume'
    | 'wrong-pin'
    | 'pin-locked'
    | 'pin-set'
  nip?: string
  approvalId?: string
  invoiceNumber?: string
  /** SHA-256 of the exact document the decision was about. */
  xmlSha256?: string
  detail?: string
}

/** `111111`, `123456`, `987654` and the like. */
function isTrivial(pin: string): boolean {
  const steps = new Set(
    [...pin].slice(1).map((digit, i) => (Number(digit) - Number(pin[i]) + 10) % 10),
  )
  return steps.size === 1
}

/**
 * What belongs to the owner and not to the agent: the PIN, the STOP switch and
 * the log. Shared by every ksefnik process of the user, so one STOP stops all.
 */
export class OwnerState {
  private readonly pinFile: string
  private readonly stopFile: string
  private readonly auditFile: string

  constructor(readonly home: string) {
    mkdirSync(home, { recursive: true, mode: 0o700 })
    chmodSync(home, 0o700)
    this.pinFile = join(home, 'pin.json')
    this.stopFile = join(home, 'STOP')
    this.auditFile = join(home, 'audit.jsonl')
  }

  hasPin(): boolean {
    return existsSync(this.pinFile)
  }

  setPin(pin: string): void {
    if (!/^\d{6,12}$/.test(pin)) {
      throw new KsefnikError('PIN', 'PIN must have 6 to 12 digits')
    }
    if (isTrivial(pin)) throw new KsefnikError('PIN', 'This PIN is too easy to guess')
    const salt = randomBytes(16)
    const hash = scryptSync(pin, salt, 32, SCRYPT).toString('hex')
    this.withPinFile(() => {
      this.writePin({ salt: salt.toString('hex'), hash, failures: 0, locks: 0, lockedUntil: 0 })
    })
    this.audit({ event: 'pin-set' })
  }

  /** Failures are kept on disk, so restarting a process gives no extra guesses. */
  checkPin(pin: string): PinCheck {
    if (!this.hasPin()) return 'wrong'
    const result = this.withPinFile(() => this.tryPin(pin))
    if (result !== 'ok') this.audit({ event: result === 'locked' ? 'pin-locked' : 'wrong-pin' })
    return result
  }

  private tryPin(pin: string): PinCheck {
    const record = JSON.parse(readFileSync(this.pinFile, 'utf8')) as PinRecord
    if (Date.now() < record.lockedUntil) return 'locked'

    // Counted before the check, so an interrupted guess is still a guess.
    const failures = record.failures + 1
    const locked = failures >= MAX_FAILURES
    this.writePin({
      ...record,
      failures: locked ? 0 : failures,
      locks: locked ? record.locks + 1 : record.locks,
      lockedUntil: locked
        ? Date.now() + Math.min(FIRST_LOCK_MS * 2 ** record.locks, LONGEST_LOCK_MS)
        : 0,
    })
    const hash = scryptSync(pin, Buffer.from(record.salt, 'hex'), 32, SCRYPT)
    if (!timingSafeEqual(hash, Buffer.from(record.hash, 'hex'))) return locked ? 'locked' : 'wrong'
    this.writePin({ ...record, failures: 0, locks: 0, lockedUntil: 0 })
    return 'ok'
  }

  private writePin(record: PinRecord): void {
    const temporary = `${this.pinFile}.${process.pid}`
    writeFileSync(temporary, JSON.stringify(record), { mode: 0o600 })
    renameSync(temporary, this.pinFile)
  }

  /** One process at a time, or parallel guesses would share a single count. */
  private withPinFile<T>(run: () => T): T {
    const lock = `${this.pinFile}.lock`
    const deadline = Date.now() + PIN_FILE_WAIT_MS
    for (;;) {
      try {
        closeSync(openSync(lock, 'wx', 0o600))
        break
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        const age = Date.now() - (statSync(lock, { throwIfNoEntry: false })?.mtimeMs ?? Date.now())
        if (age > PIN_FILE_WAIT_MS) {
          // Left behind by a process that was killed.
          rmSync(lock, { force: true })
        } else if (Date.now() > deadline) {
          throw new KsefnikError('PIN', 'Another ksefnik process is checking a PIN. Try again.')
        } else {
          Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 20)
        }
      }
    }
    try {
      return run()
    } finally {
      rmSync(lock, { force: true })
    }
  }

  isStopped(): boolean {
    return existsSync(this.stopFile)
  }

  stop(): void {
    if (this.isStopped()) return
    writeFileSync(this.stopFile, `${new Date().toISOString()}\n`, { mode: 0o600 })
    this.audit({ event: 'stop' })
  }

  resume(): void {
    if (!this.isStopped()) return
    rmSync(this.stopFile)
    this.audit({ event: 'resume' })
  }

  audit(event: AuditEvent): void {
    const line = JSON.stringify({ time: new Date().toISOString(), ...event })
    appendFileSync(this.auditFile, `${line}\n`, { mode: 0o600 })
  }
}
