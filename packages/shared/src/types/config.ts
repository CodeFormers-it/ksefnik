export interface KsefnikConfig {
  nip: string
  environment: 'production' | 'demo' | 'test'
  reconciliation?: {
    /** Matches below this confidence stay unmatched. */
    minConfidence?: number
    /** Names of passes to run; all when omitted. */
    enabledPasses?: string[]
  }
}
