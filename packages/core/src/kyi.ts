// KYI token lookup record as served by the Bluprynt public API (`GET /kyi/v1/tokens`).
//
// @experimental — hand-written; will drift until generated from OpenAPI.

export interface KyiSignatureMethod {
  type: "signature";
  scheme:
    | "eip191"
    | "eip712"
    | "solana_raw"
    | "solana_offchain_v0"
    | "solana_offchain_v0_signers"
    | "xrpl"
    | null;
  /** Exact signed string. */
  message: string | null;
  signature: string | null;
  /** Key that produced the signature; required for XRPL. */
  signer_public_key: string | null;
}

export interface KyiContractSignatureMethod {
  type: "contract_signature";
  scheme: "eip1271";
  inner_scheme: "eip191" | "eip712";
  message: string;
  signature: string;
  caip2: string;
  block_number: number;
}

export interface KyiAmountTransferMethod {
  type: "transfer";
  kind: "amount";
  caip2: string | null;
  transaction_hash: string | null;
  sender: string;
  recipient: string | null;
  /** CAIP-19 of the transferred asset, e.g. "eip155:1/slip44:60". */
  asset: string | null;
  /** Amount in base units of `asset`. */
  amount: string | null;
}

export interface KyiMemoTransferMethod {
  type: "transfer";
  kind: "memo";
  caip2: string | null;
  transaction_hash: string;
  sender: string;
  recipient: string | null;
  memo: string;
}

export interface KyiAdminManualMethod {
  type: "admin_manual";
}

export type KyiVerificationMethod =
  | KyiSignatureMethod
  | KyiContractSignatureMethod
  | KyiAmountTransferMethod
  | KyiMemoTransferMethod
  | KyiAdminManualMethod;

export interface KyiAuthority {
  /** Open set, e.g. "owner". */
  type: string;
  address: string;
  account_type: "regular" | "multisig";
  signers: string[];
  threshold: number | null;
  observed_at: string | null;
}

export interface KyiVerification {
  verified_at: string;
  expires_at: string | null;
  /** Wallet whose proof backs the verification. */
  wallet_address: string;
  authority: KyiAuthority;
  method: KyiVerificationMethod;
}

export interface KyiToken {
  caip19: string;
  caip2: string;
  chain_slug: string | null;
  address: string;
  standard: string | null;
  decimals: number | null;
  verified_at: string | null;
}

export interface KyiAsset {
  slug: string | null;
  name: string | null;
  symbol: string | null;
  description: string | null;
  website_url: string | null;
  whitepaper_url: string | null;
}

export interface KyiIssuer {
  name: string | null;
  kyb_verified: boolean;
}

export interface KyiTokenLookupItem {
  kyi_verified: boolean;
  token: KyiToken;
  asset: KyiAsset;
  issuer: KyiIssuer | null;
  authorities: KyiAuthority[];
  verifications: KyiVerification[];
}

export interface KyiTokenLookup {
  kyi_verified: boolean;
  data: KyiTokenLookupItem[];
}

/** One comparison performed while re-checking a claim. */
export interface CheckStep {
  check: string;
  via: "offline" | "rpc" | "web";
  ok: boolean;
  expected?: unknown;
  actual?: unknown;
}

/**
 * A point in time to check chain state at: each record's own moment
 * (`verified_at` / `observed_at`), the latest state, or a chosen instant.
 */
export type KyiMoment = "verified" | "now" | Date;

/** Chain position a result was read at. */
export interface KyiPosition {
  block?: string;
  slot?: string;
  ledger?: number;
  time?: string;
}

export interface KyiRegistryDeployment {
  protocol: string;
  caip2: string;
  caip10: string;
  identity_types?: string[];
}

/** Bluprynt's on-chain registries; the `data` of `client.listRegistries()` fits. */
export interface KyiRegistries {
  identities: { deployments: KyiRegistryDeployment[] }[];
  credentials: { deployments: KyiRegistryDeployment[] }[];
}

/** A KYI credential as one on-chain registry holds it. */
export interface KyiCredentialRecord {
  /** CAIP-10 of the credential registry. */
  registry: string;
  /** Whether the registry itself currently validates the credential; null when it couldn't be read. */
  live: boolean | null;
  /** DID of this deployment of the credential; null when the registry holds none. */
  did: string | null;
}

/** The identity a token is registered to on-chain, with its KYI credentials. */
export interface KyiOnchainIdentity {
  ccid: string;
  /** CAIP-10 of the identity registry. */
  registry: string;
  credentials: KyiCredentialRecord[];
  position: KyiPosition;
}

export interface CheckResult {
  status: "valid" | "invalid" | "unverifiable";
  reason?: string;
  steps: CheckStep[];
  position?: KyiPosition;
}

/** Outcome of independently re-checking one KYI claim. */
export interface ClaimCheck {
  kind: "verification" | "authority";
  /** Wallet (verification) or authority address being checked. */
  subject: string;
  /** How the claim was established, e.g. "signature:eip191", "transfer:amount", "owner". */
  method: string;
  /** Timeless facts (verifications only). */
  proof?: CheckResult;
  /** Chain state at each requested moment, keyed by "verified", "now" or the instant's ISO string. */
  at: Record<string, CheckResult>;
}

/**
 * confirmed    — at least one verification re-checked valid and nothing contradicted the record.
 * contradicted — some claim was checked and did not hold.
 * inconclusive — nothing contradicted, but nothing could be independently confirmed either.
 */
export type KyiEvidence = "confirmed" | "contradicted" | "inconclusive";

export interface KyiSummary {
  evidence: KyiEvidence;
  /** Whether the re-checked evidence lets us consider the asset verified. */
  verified: boolean;
  /** null when the record claims verification but the evidence can neither confirm nor refute it. */
  matchesClaim: boolean | null;
}

/** Top-level summary is from timeless proofs only; `at` summarises each requested moment. */
export interface KyiTokenReport extends KyiSummary {
  caip19: string;
  /** What Bluprynt says (`kyi_verified`). */
  claimed: boolean;
  checks: ClaimCheck[];
  at: Record<string, KyiSummary>;
}

export interface KyiReport extends KyiSummary {
  /** Response-level `kyi_verified`: true if any token is claimed verified. */
  claimed: boolean;
  tokens: KyiTokenReport[];
  at: Record<string, KyiSummary>;
}
