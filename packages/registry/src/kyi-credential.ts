import {
  type ChainId,
  type CheckResult,
  CheckTrail,
  type ClaimCheck,
  type KyiAuthority,
  type KyiChainChecker,
  type KyiCredentialRecord,
  type KyiEvidence,
  type KyiRegistries,
  type KyiToken,
  type KyiVerification,
  type KyiVerificationMethod,
  kyiChainFunctions,
} from "@bluprynt/sdk-core";
import { fetchDocument, isCid } from "./documents.js";
import { didWebHost } from "./status.js";
import { BLUPRYNT_ISSUER, checkCredential, resolveDidWeb } from "./vc.js";

export interface VerifyKyiCredentialOptions {
  /** Chain checkers, e.g. `evmKyi`; the token's chain needs one that reads KYI credentials. */
  chains: KyiChainChecker[];
  /** Bluprynt's on-chain registries: the `data` of `client.listRegistries()`. */
  registries: KyiRegistries;
  /** RPC endpoints keyed by CAIP-2. */
  rpcUrls?: Record<ChainId, string>;
  /** The only issuer to accept, a `did:web` DID; defaults to Bluprynt's. */
  issuer?: string;
  /** Returns the DID document, or null when it can't be resolved; defaults to `did:web` over HTTPS. */
  resolveDid?: (did: string) => Promise<unknown>;
  /** Fetches documents and status lists. */
  fetch?: typeof fetch;
}

export interface KyiCredentialReport {
  caip19: string;
  /** The token's on-chain identity. */
  ccid: string;
  evidence: KyiEvidence;
  /** The KYI credential, on-chain and as published. */
  credential: CheckResult;
  /** The identity it's about, and the token's place in it. */
  identity: CheckResult;
  /** Wallets published as controlling the token. */
  controllers: ClaimCheck[];
}

type Json = Record<string, unknown>;

interface Deployment {
  id: string;
  registry: string;
  account: string;
  addressKind: "account" | "wallet";
  document?: string;
  status: string;
}

interface WalletEvidence {
  verified_at: string;
  expires_at?: string | null;
  authority?: Partial<KyiAuthority> & { token?: string };
  method: KyiVerificationMethod;
}

const CAIP19 = /^(([^:/]+):[^:/]+)\/[^:/]+:([^:/]+)$/;

/** Traces a token's on-chain KYI credential to the signed documents behind it and the wallet that controls the token; undefined when the token has no KYI credential on-chain. */
export async function verifyKyiCredential(
  caip19: string,
  {
    chains,
    registries,
    rpcUrls,
    issuer = BLUPRYNT_ISSUER,
    resolveDid = resolveDidWeb,
    fetch = globalThis.fetch,
  }: VerifyKyiCredentialOptions,
): Promise<KyiCredentialReport | undefined> {
  const [, caip2, namespace, address] = CAIP19.exec(caip19) ?? [];
  if (!caip2 || !address) throw new Error(`Not a CAIP-19 token: ${caip19}`);
  const host = didWebHost(issuer);
  if (!host) throw new Error(`Not a did:web issuer: ${issuer}`);
  const checker = chains.find((c) => c.namespace === namespace);
  if (!checker) throw new Error(`No KYI checker for namespace ${namespace}`);
  if (!checker.readKyiCredentials) {
    throw new Error(`${namespace} checker can't read KYI credentials`);
  }

  const token: KyiToken = {
    caip19,
    caip2,
    chain_slug: null,
    address,
    standard: null,
    decimals: null,
    verified_at: null,
  };
  const onchain = await checker.readKyiCredentials(token, registries, {
    rpcUrls,
  });
  if (!onchain?.credentials.length) return undefined;

  const { ccid } = onchain;
  const identityDid = `${issuer}:identities:${ccid}`;
  const { sameAddress = (a: string, b: string) => a === b } = checker;
  const sameId = (a: string, b: string) => {
    const [endA, endB] = [a.lastIndexOf(":"), b.lastIndexOf(":")];
    try {
      return (
        a.slice(0, endA) === b.slice(0, endB) &&
        sameAddress(a.slice(endA + 1), b.slice(endB + 1))
      );
    } catch {
      return false;
    }
  };

  const servicesOf = async (
    t: CheckTrail,
    did: string,
  ): Promise<Json[] | undefined> => {
    t.via = "web";
    const document = (await resolveDid(did).catch(() => null)) as {
      id?: string;
      service?: unknown;
    } | null;
    if (document?.id === did) {
      return Array.isArray(document.service) ? document.service : [];
    }
    t.skip(`could not resolve ${did}`);
  };

  const readDocument = async (
    t: CheckTrail,
    uri: unknown,
  ): Promise<Json | undefined> => {
    if (typeof uri !== "string") return void t.skip("no document published");
    if (!isCid(uri)) return void t.skip(`not a CID: ${uri}`);
    const document = await fetchDocument(uri, {
      baseUrl: `https://${host}`,
      fetch,
    });
    if (!document) return void t.skip(`document ${uri} not found`);
    if (!document.proof) return void t.skip("document is unsigned");
    t.via = "offline";
    await checkCredential(t, document, {
      issuers: [issuer],
      resolveDid,
      fetch,
    });
    return document;
  };

  const checkType = (t: CheckTrail, { type }: Json, expected: string) =>
    t.check(
      `document is a ${expected}`,
      [type].flat().includes(expected),
      expected,
      type,
    );

  const checkRecord = async ({ registry, live, did }: KyiCredentialRecord) => {
    const t = new CheckTrail(sameAddress);
    t.position = onchain.position;
    t.via = "rpc";
    if (live === null) {
      t.skip("could not read the registry");
      return t.result();
    }
    if (!t.check("credential is live on-chain", live, true, live)) {
      return t.result();
    }
    if (!did) {
      t.skip("no document linked on-chain");
      return t.result();
    }
    const [credentialDid = did, linked = ""] = did.split("/registries/");
    if (
      !t.check(
        "on-chain link is the issuer's",
        credentialDid.startsWith(`${issuer}:`),
        issuer,
        did,
      ) ||
      !t.check(
        "on-chain link names this registry",
        linked !== "" && sameId(linked, registry),
        registry,
        linked,
      )
    ) {
      return t.result();
    }

    const services = await servicesOf(t, credentialDid);
    const document = services && (await readDocument(t, linkedVc(services)));
    if (document) {
      const { id } = subjectOf(document);
      checkType(t, document, "KyiCredential");
      t.check(
        "document is the linked credential",
        document.id === credentialDid,
        credentialDid,
        document.id,
      );
      t.check(
        "credential is about this identity",
        id === identityDid,
        identityDid,
        id,
      );
    }
    return t.result();
  };

  const readDeployment = async (t: CheckTrail, deployment: Deployment) => {
    const document = await readDocument(t, deployment.document);
    if (!document) return undefined;
    const { id, registry, account, addressKind } = deployment;
    const expected = { id, ccid, registry, account, addressKind };
    const subject = subjectOf(document);
    checkType(t, document, "IdentityDeploymentCredential");
    t.check(
      "document is about this address",
      Object.entries(expected).every(([key, value]) => subject[key] === value),
      expected,
      subject,
    );
    return document;
  };

  const checkIdentity = async (
    t: CheckTrail,
    services: Json[],
    deployments: Deployment[],
  ) => {
    const document = await readDocument(t, linkedVc(services));
    if (document) {
      const subject = subjectOf(document);
      checkType(t, document, "IdentityCredential");
      t.check(
        "document is about this identity",
        subject.id === identityDid && subject.ccid === ccid,
        { id: identityDid, ccid },
        subject,
      );
    }
    const account = `${caip2}:${address}`;
    const entries = deployments.filter((d) => sameId(d.account, account));
    if (!entries.length) return t.skip("token is not listed in the identity");
    const listed = entries.find(
      (d) => d.addressKind === "account" && d.status !== "removed",
    );
    t.via = "web";
    t.check(
      "token is an account of the identity",
      !!listed,
      "account",
      entries.map(({ addressKind, status }) => ({ addressKind, status })),
    );
    if (listed) await readDeployment(t, listed);
  };

  const checkEvidence = async (
    wallet: string,
    evidence: WalletEvidence,
  ): Promise<ClaimCheck> => {
    const { checkKyiVerification } = kyiChainFunctions(checker);
    let verification: KyiVerification;
    try {
      verification = toVerification(wallet, evidence);
      await checkKyiVerification(verification, token);
    } catch {
      const t = new CheckTrail();
      t.skip("evidence is malformed");
      return {
        kind: "verification",
        subject: wallet,
        method: "document",
        at: { now: t.result() },
      };
    }
    const check = await checkKyiVerification(verification, token, {
      rpcUrls,
      at: ["now"],
    });
    if (
      verification.method.type !== "transfer" ||
      check.proof?.status === "invalid" ||
      check.at.now?.status !== "invalid"
    ) {
      return check;
    }
    const transfer = await checker.checkVerificationAt(
      verification,
      token,
      { label: "now", time: "now" },
      { rpcUrls },
    );
    return transfer.status === "invalid"
      ? { ...check, proof: transfer }
      : check;
  };

  const checkWallet = async (deployment: Deployment): Promise<ClaimCheck[]> => {
    const wallet = deployment.account.slice(
      deployment.account.lastIndexOf(":") + 1,
    );
    const t = new CheckTrail(sameAddress);
    const document = await readDeployment(t, deployment);
    const now = t.result();
    if (!document || now.status !== "valid") {
      return [
        {
          kind: "verification",
          subject: wallet,
          method: "document",
          at: { now },
        },
      ];
    }
    const evidence = [document.evidence ?? []].flat() as WalletEvidence[];
    return Promise.all(
      evidence
        .filter((e) => {
          const listed = e?.authority?.token;
          return typeof listed === "string" && sameId(listed, caip19);
        })
        .map((e) => checkEvidence(wallet, e)),
    );
  };

  const identityTrail = new CheckTrail(sameAddress);
  const [records, services] = await Promise.all([
    Promise.all(onchain.credentials.map(checkRecord)),
    servicesOf(identityTrail, identityDid),
  ]);
  const deployments = deploymentsIn(services ?? []).filter((d) =>
    sameId(d.registry, onchain.registry),
  );
  const [controllers] = await Promise.all([
    Promise.all(
      deployments
        .filter((d) => d.addressKind === "wallet" && d.status === "published")
        .map(checkWallet),
    ),
    services && checkIdentity(identityTrail, services, deployments),
  ]);

  const credential = best(records);
  const identity = identityTrail.result();
  return {
    caip19,
    ccid,
    evidence: evidenceOf(credential, identity, controllers.flat()),
    credential,
    identity,
    controllers: controllers.flat(),
  };
}

const linkedVc = (services: Json[]) =>
  services.find((s) => s?.type === "VerifiableCredentialService")
    ?.serviceEndpoint;

const deploymentsIn = (services: Json[]) =>
  services
    .filter((s) => s?.type === "IdentityDeployments")
    .flatMap((s) => s.serviceEndpoint as Deployment[])
    .filter(
      (d) => typeof d?.registry === "string" && typeof d.account === "string",
    );

const subjectOf = (document: Json) =>
  (document.credentialSubject ?? {}) as Json;

function toVerification(
  wallet_address: string,
  { verified_at, expires_at = null, authority, method }: WalletEvidence,
): KyiVerification {
  return {
    verified_at,
    expires_at,
    wallet_address,
    authority: {
      threshold: null,
      observed_at: null,
      ...authority,
    } as KyiAuthority,
    method:
      method.type === "signature"
        ? { ...method, scheme: method.scheme ?? null }
        : method,
  };
}

const best = (results: CheckResult[]) =>
  (["valid", "unverifiable", "invalid"] as const)
    .map((status) => results.find((r) => r.status === status))
    .find((r) => r !== undefined) as CheckResult;

function evidenceOf(
  credential: CheckResult,
  identity: CheckResult,
  controllers: ClaimCheck[],
): KyiEvidence {
  const results = [
    credential,
    identity,
    ...controllers.map((c) => c.proof ?? c.at.now),
  ];
  if (results.some((r) => r?.status === "invalid")) return "contradicted";
  return credential.status === "valid" &&
    identity.status === "valid" &&
    controllers.some((c) => c.at.now?.status === "valid")
    ? "confirmed"
    : "inconclusive";
}
