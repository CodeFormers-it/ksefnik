import type { KsefClient, KsefClientConfig, KsefSessionState } from './types.js'

export interface SessionManagerOptions {
  renewThresholdMs?: number
}

const DEFAULT_RENEW_THRESHOLD_MS = 60_000

export class SessionManager {
  private session: KsefSessionState | null = null
  private pending: Promise<KsefSessionState> | null = null
  private readonly renewThresholdMs: number

  constructor(
    private readonly client: KsefClient,
    private readonly config: KsefClientConfig,
    opts?: SessionManagerOptions,
  ) {
    this.renewThresholdMs = opts?.renewThresholdMs ?? DEFAULT_RENEW_THRESHOLD_MS
  }

  /** Returns a usable session. Concurrent callers share one authentication. */
  async ensure(): Promise<KsefSessionState> {
    if (this.pending) return this.pending
    if (this.session && this.session.expiresAt.getTime() - Date.now() >= this.renewThresholdMs) {
      return this.session
    }

    this.session = null
    this.pending = this.client.initSession(this.config)
    try {
      this.session = await this.pending
      return this.session
    } finally {
      this.pending = null
    }
  }

  /** Forgets `rejected` after KSeF refused it, unless it was already replaced. */
  invalidate(rejected: KsefSessionState): void {
    if (this.session === rejected) this.session = null
  }

  async close(): Promise<void> {
    const session = this.session
    this.session = null
    if (session) await this.client.terminateSession(session.token)
  }

  get current(): KsefSessionState | null {
    return this.session
  }

  get isActive(): boolean {
    if (!this.session) return false
    return this.session.expiresAt.getTime() > Date.now()
  }
}
