import { type CheckResult, CheckTrail } from "@bluprynt/sdk-core";
import { contexts as credentialsContexts } from "@digitalbazaar/credentials-context";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import { contexts as dataIntegrityContexts } from "@digitalbazaar/data-integrity-context";
import { createVerifyCryptosuite } from "@digitalbazaar/ecdsa-jcs-2019-cryptosuite";
import { contexts as multikeyContexts } from "@digitalbazaar/multikey-context";
import * as vc from "@digitalbazaar/vc";
import { Resolver } from "did-resolver";
import { getResolver } from "web-did-resolver";
import { bitAt, didWebHost } from "./status.js";

export const BLUPRYNT_ISSUER = "did:web:registry.bluprynt.com";

export interface VerifyCredentialOptions {
  /** Issuer DIDs to accept; defaults to Bluprynt's. */
  issuers?: string[];
  /** Returns the DID document, or null when it can't be resolved; defaults to `did:web` over HTTPS. */
  resolveDid?: (did: string) => Promise<unknown>;
  /** Moment `validFrom` / `validUntil` are checked against; defaults to now. */
  now?: Date;
  /** Fetches the status lists named in `credentialStatus`. */
  fetch?: typeof fetch;
}

interface VerificationMethod {
  id: string;
  revoked?: string;
}

interface DidDocument {
  verificationMethod?: VerificationMethod[];
}

interface StatusEntry {
  type?: unknown;
  statusPurpose?: unknown;
  statusListIndex?: unknown;
  statusListCredential?: unknown;
}

const STATUS_CHECKS = new Map<unknown, string>([
  ["revocation", "credential is not revoked"],
  ["suspension", "credential is not suspended"],
]);

const CLOCK_SKEW_MS = 5 * 60_000;

const contexts = new Map<string, unknown>([
  ...credentialsContexts,
  ...dataIntegrityContexts,
  ...multikeyContexts,
]);

const loaded = (url: string, document: unknown) => ({
  contextUrl: null,
  documentUrl: url,
  document,
});

/** Serves bundled JSON-LD contexts only, so verifying never fetches a context. */
export const documentLoader = async (url: string) => {
  if (!contexts.has(url)) throw new Error(`Refusing to load ${url}`);
  return loaded(url, contexts.get(url));
};

const webResolver = new Resolver(getResolver());

async function resolveDidWeb(did: string): Promise<unknown> {
  const { didDocument } = await webResolver.resolve(did);
  return didDocument;
}

function didLoader(
  resolveDid: (did: string) => Promise<unknown>,
  onKey: (method: VerificationMethod) => void,
) {
  return async (url: string) => {
    if (!url.startsWith("did:")) return documentLoader(url);
    const [did = url] = url.split("#");
    const document = (await resolveDid(did)) as DidDocument | null;
    if (!document) throw new Error(`Could not resolve ${did}`);
    if (did === url) return loaded(url, document);
    const method = document.verificationMethod?.find((m) => m.id === url);
    if (!method) throw new Error(`${did} has no verification method ${url}`);
    onKey(method);
    return loaded(url, {
      "@context": "https://w3id.org/security/multikey/v1",
      ...method,
    });
  };
}

const issuerOf = (credential: Record<string, unknown>) => {
  const { issuer } = credential;
  return typeof issuer === "object" && issuer !== null
    ? (issuer as { id?: unknown }).id
    : issuer;
};

async function readStatus(
  entry: StatusEntry,
  issuer: string,
  resolveDid: (did: string) => Promise<unknown>,
  fetch: typeof globalThis.fetch,
): Promise<boolean> {
  const url = String(entry.statusListCredential);
  const index = String(entry.statusListIndex);
  if (!/^\d+$/.test(index)) throw new Error(`Bad status index ${index}`);
  const { protocol, host } = new URL(url);
  if (protocol !== "https:" || host !== didWebHost(issuer)) {
    throw new Error(`${url} is not on the issuer's host`);
  }

  const response = await fetch(url);
  if (!response.ok) throw new Error(`${url} responded ${response.status}`);
  const list = (await response.json()) as Record<string, unknown>;
  if (list.credentialStatus) throw new Error(`${url} has a status of its own`);

  const t = new CheckTrail();
  await checkCredential(t, list, {
    issuers: [issuer],
    resolveDid,
    now: new Date(Date.now() + CLOCK_SKEW_MS),
  });
  const { status, reason } = t.result();
  if (status !== "valid") throw new Error(`${url}: ${reason}`);

  const subject = list.credentialSubject as {
    statusPurpose?: unknown;
    encodedList?: unknown;
  };
  if (
    list.id !== url ||
    ![list.type].flat().includes("BitstringStatusListCredential") ||
    ![subject.statusPurpose].flat().includes(entry.statusPurpose)
  ) {
    throw new Error(`${url} is not the ${entry.statusPurpose} list`);
  }
  return bitAt(String(subject.encodedList), Number(index));
}

/** Runs `verifyCredential`'s checks on an existing trail. */
export async function checkCredential(
  t: CheckTrail,
  credential: Record<string, unknown>,
  {
    issuers = [BLUPRYNT_ISSUER],
    resolveDid = resolveDidWeb,
    now = new Date(),
    fetch = globalThis.fetch,
  }: VerifyCredentialOptions = {},
): Promise<void> {
  let shapeError: unknown;
  try {
    vc._checkCredential({ credential, now });
  } catch (error) {
    shapeError = error;
  }
  if (
    !t.check(
      "credential is well-formed",
      !shapeError,
      undefined,
      shapeError instanceof Error ? shapeError.message : undefined,
    )
  ) {
    return;
  }

  const issuer = issuerOf(credential);
  const accepted = typeof issuer === "string" && issuers.includes(issuer);
  if (!t.check("issuer is accepted", accepted, issuers, issuer) || !accepted) {
    return;
  }

  t.via = "web";
  let unresolved: string | undefined;
  let keyRevoked = false;
  const resolved = new Map<string, Promise<unknown>>();
  const resolveOnce = async (did: string) => {
    if (!resolved.has(did)) {
      resolved.set(
        did,
        resolveDid(did).catch(() => null),
      );
    }
    return resolved.get(did);
  };
  const { verified, error } = await vc.verifyCredential({
    credential,
    suite: new DataIntegrityProof({ cryptosuite: createVerifyCryptosuite() }),
    documentLoader: didLoader(
      async (did) => {
        const document = await resolveOnce(did);
        if (!document) unresolved = did;
        return document;
      },
      (method) => {
        if (method.revoked) keyRevoked = true;
      },
    ),
    now,
    checkStatus: async () => ({ verified: true }),
  });
  if (unresolved) return t.skip(`could not resolve ${unresolved}`);
  if (
    !t.check(
      "proof verifies",
      verified,
      undefined,
      error instanceof Error ? error.message : undefined,
    )
  ) {
    return;
  }
  if (keyRevoked) return t.skip("signing key is revoked");

  const entries = [credential.credentialStatus ?? []].flat() as StatusEntry[];
  for (const entry of entries) {
    const check = STATUS_CHECKS.get(entry.statusPurpose);
    if (entry.type !== "BitstringStatusListEntry" || !check) {
      t.skip("credentialStatus not supported");
      continue;
    }
    try {
      t.check(check, !(await readStatus(entry, issuer, resolveOnce, fetch)));
    } catch {
      t.skip(`could not read status list ${entry.statusListCredential}`);
    }
  }
}

/** Whether a VC from IPFS was really published by an accepted issuer and still holds: well-formed, signed by that issuer's assertion key, and neither revoked nor suspended. */
export async function verifyCredential(
  credential: Record<string, unknown>,
  options?: VerifyCredentialOptions,
): Promise<CheckResult> {
  const t = new CheckTrail();
  await checkCredential(t, credential, options);
  return t.result();
}
