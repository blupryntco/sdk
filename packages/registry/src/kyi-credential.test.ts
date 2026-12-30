import { gzipSync } from "node:zlib";
import type {
  CheckResult,
  KyiChainChecker,
  KyiOnchainIdentity,
} from "@bluprynt/sdk-core";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import { createSignCryptosuite } from "@digitalbazaar/ecdsa-jcs-2019-cryptosuite";
import * as EcdsaMultikey from "@digitalbazaar/ecdsa-multikey";
import * as vc from "@digitalbazaar/vc";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { verifyKyiCredential } from "./kyi-credential.js";
import { documentLoader } from "./vc.js";

type Json = Record<string, unknown>;

const HOST = "https://registry.bluprynt.com";
const ISSUER = "did:web:registry.bluprynt.com";
const caip2 = "eip155:1";
const address = (n: number) => `0x${n.toString(16).padStart(40, "a")}`;
const TOKEN = address(0xf1);
const caip19 = `${caip2}/erc20:${TOKEN}`;
const WALLET = address(2);
const IDENTITY_REGISTRY = `${caip2}:${address(3)}`;
const CREDENTIAL_REGISTRY = `${caip2}:${address(4)}`;
const ccid = `0x${"5e".repeat(32)}`;
const identityDid = `${ISSUER}:identities:${ccid}`;
const credentialDid = `${ISSUER}:credentials:01JE2B9TWN4R`;
const uri = (name: string) => `ipfs://b${name.padEnd(58, "a")}`;

const DOCS = {
  credential: uri("credential"),
  identity: uri("identity"),
  account: uri("account"),
  wallet: uri("wallet"),
};
const BITS = { credential: 1, identity: 2, account: 3, wallet: 4 };

const status = (purpose: string, index: number) => ({
  type: "BitstringStatusListEntry",
  statusPurpose: purpose,
  statusListIndex: String(index),
  statusListCredential: `${HOST}/status/${purpose}-1`,
});

const deployment = (
  addressKind: "account" | "wallet",
  account: string,
  registry = IDENTITY_REGISTRY,
) => ({
  id: `${identityDid}/registries/${registry}/accounts/${account}`,
  registry,
  account,
  addressKind,
});

const evidence = (overrides: Json = {}) => ({
  type: ["WalletControlEvidence"],
  verified_at: "2026-07-01T00:00:00Z",
  expires_at: null,
  authority: {
    token: caip19,
    type: "owner",
    address: WALLET,
    account_type: "regular",
    signers: [],
  },
  method: { type: "signature", message: "hello", signature: "0x1234" },
  ...overrides,
});

const valid: CheckResult = {
  status: "valid",
  steps: [{ check: "stub", via: "rpc", ok: true }],
};
const unverifiable: CheckResult = {
  status: "unverifiable",
  reason: "stub",
  steps: [],
};
const invalid: CheckResult = {
  status: "invalid",
  reason: "stub failed",
  steps: [],
};

/** Everything Bluprynt publishes about one token, before signing. */
const world = () => ({
  onchain: {
    ccid,
    registry: IDENTITY_REGISTRY,
    credentials: [
      {
        registry: CREDENTIAL_REGISTRY,
        live: true,
        did: `${credentialDid}/registries/${CREDENTIAL_REGISTRY}`,
      },
    ],
    position: { block: "16" },
  } as KyiOnchainIdentity | undefined,
  dids: {
    [credentialDid]: {
      id: credentialDid,
      service: [
        {
          type: "VerifiableCredentialService",
          serviceEndpoint: DOCS.credential,
        },
      ],
    },
    [identityDid]: {
      id: identityDid,
      service: [
        { type: "VerifiableCredentialService", serviceEndpoint: DOCS.identity },
        {
          type: "IdentityDeployments",
          serviceEndpoint: [
            {
              ...deployment("account", `${caip2}:${TOKEN}`),
              document: DOCS.account,
              status: "published",
            },
            {
              ...deployment("wallet", `${caip2}:${WALLET}`),
              document: DOCS.wallet,
              status: "published",
            },
          ],
        },
      ],
    },
  } as Record<string, { id: string; service: Json[] }>,
  documents: {
    [DOCS.credential]: {
      id: credentialDid,
      type: ["VerifiableCredential", "KyiCredential"],
      credentialSubject: { id: identityDid, credentialType: "KYI" },
      credentialStatus: [
        status("suspension", BITS.credential),
        status("revocation", BITS.credential),
      ],
    },
    [DOCS.identity]: {
      type: ["VerifiableCredential", "IdentityCredential"],
      credentialSubject: { id: identityDid, ccid, identityType: "asset" },
      credentialStatus: status("suspension", BITS.identity),
    },
    [DOCS.account]: {
      type: ["VerifiableCredential", "IdentityDeploymentCredential"],
      credentialSubject: {
        ...deployment("account", `${caip2}:${TOKEN}`),
        ccid,
      },
      credentialStatus: status("revocation", BITS.account),
    },
    [DOCS.wallet]: {
      type: ["VerifiableCredential", "IdentityDeploymentCredential"],
      credentialSubject: {
        ...deployment("wallet", `${caip2}:${WALLET}`),
        ccid,
      },
      credentialStatus: status("revocation", BITS.wallet),
      evidence: [evidence()],
    },
  } as Record<string, Json>,
  unsigned: [] as string[],
  revoked: [] as number[],
  suspended: [] as number[],
  proof: valid,
  proofError: undefined as Error | undefined,
  control: valid,
  controlError: undefined as Error | undefined,
  authority: valid,
  formerAuthority: undefined as string | undefined,
  input: caip19,
});

type World = ReturnType<typeof world>;

let key: EcdsaMultikey.KeyPair;

beforeAll(async () => {
  key = await EcdsaMultikey.generate({
    curve: "P-256",
    id: `${ISSUER}#key-1`,
    controller: ISSUER,
  });
});

const sign = (document: Json) =>
  vc.issue({
    credential: {
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      issuer: ISSUER,
      validFrom: "2026-07-01T00:00:00Z",
      ...document,
    },
    suite: new DataIntegrityProof({
      signer: key.signer(),
      cryptosuite: createSignCryptosuite(),
    }),
    documentLoader,
  });

const statusList = (purpose: string, set: number[]) => {
  const bytes = new Uint8Array(131_072 / 8);
  for (const index of set) bytes[index >> 3] = 0x80 >> (index & 7);
  const id = `${HOST}/status/${purpose}-1`;
  return sign({
    id,
    type: ["VerifiableCredential", "BitstringStatusListCredential"],
    credentialSubject: {
      id: `${id}#list`,
      type: "BitstringStatusList",
      statusPurpose: purpose,
      encodedList: `u${gzipSync(bytes).toString("base64url")}`,
    },
  });
};

async function verify(change: (w: World) => void = () => {}) {
  const w = world();
  change(w);

  const served: Json = {
    [`${HOST}/status/revocation-1`]: await statusList("revocation", w.revoked),
    [`${HOST}/status/suspension-1`]: await statusList(
      "suspension",
      w.suspended,
    ),
  };
  for (const [name, document] of Object.entries(w.documents)) {
    served[name.replace("ipfs://", `${HOST}/documents/`)] = w.unsigned.includes(
      name,
    )
      ? document
      : await sign(document);
  }
  const fetch = vi.fn(async (url: unknown) =>
    String(url) in served
      ? Response.json(served[String(url)])
      : new Response("{}", { status: 404 }),
  );
  const resolveDid = vi.fn(async (did: string) =>
    did === ISSUER
      ? {
          "@context": ["https://www.w3.org/ns/did/v1"],
          id: ISSUER,
          verificationMethod: [
            {
              id: key.id,
              type: "Multikey",
              controller: ISSUER,
              publicKeyMultibase: key.publicKeyMultibase,
            },
          ],
          assertionMethod: [key.id],
        }
      : (w.dids[did] ?? null),
  );
  const checkProof = vi.fn(async () => {
    if (w.proofError) throw w.proofError;
    return w.proof;
  });
  const checker: KyiChainChecker = {
    namespace: "eip155",
    sameAddress: (a, b) => {
      if (![a, b].every((x) => /^0x[0-9a-f]{40}$/i.test(x))) {
        throw new Error("Invalid address");
      }
      return a.toLowerCase() === b.toLowerCase();
    },
    readKyiCredentials: async () => w.onchain,
    checkProof,
    checkVerificationAt: async () => {
      if (w.controlError) throw w.controlError;
      return w.control;
    },
    checkAuthorityAt: async (a) =>
      a.address === w.formerAuthority ? invalid : w.authority,
  };
  const report = await verifyKyiCredential(w.input, {
    chains: [checker],
    registries: { identities: [], credentials: [] },
    fetch,
    resolveDid,
  });
  return { report, fetch, resolveDid, checkProof };
}

const reportFor = async (change?: (w: World) => void) =>
  (await verify(change)).report;

const deployments = (w: World) =>
  w.dids[identityDid]?.service[1]?.serviceEndpoint as Json[];

const record = (w: World) => {
  const [first] = w.onchain?.credentials ?? [];
  if (!first) throw new Error("no record");
  return first;
};

const edit = (w: World, name: string, changes: Json) => {
  w.documents[name] = { ...w.documents[name], ...changes };
};

describe("verifyKyiCredential", () => {
  it("confirms a token from its credential to its controlling wallet", async () => {
    const report = await reportFor();

    expect(report).toMatchObject({
      caip19,
      ccid,
      evidence: "confirmed",
      credential: { status: "valid", position: { block: "16" } },
      identity: { status: "valid" },
    });
    expect(report?.controllers).toMatchObject([
      { subject: WALLET, proof: { status: "valid" } },
    ]);
    expect(report?.controllers[0]?.at.now?.status).toBe("valid");
  });

  it.each<[string, (w: World) => void]>([
    [
      "has no on-chain identity",
      (w) => {
        w.onchain = undefined;
      },
    ],
    [
      "has an identity without a KYI credential",
      (w) => {
        if (w.onchain) w.onchain.credentials = [];
      },
    ],
  ])("gives undefined when the token %s", async (_, change) => {
    expect(await reportFor(change)).toBeUndefined();
  });

  it("matches addresses whatever their case", async () => {
    const report = await reportFor((w) => {
      w.input = `${caip2}/erc20:0x${TOKEN.slice(2).toUpperCase()}`;
      if (w.onchain) {
        w.onchain.registry = IDENTITY_REGISTRY.replace("aaaa", "AAAA");
      }
      record(w).registry = CREDENTIAL_REGISTRY.replace("aaaa", "AAAA");
    });

    expect(report?.evidence).toBe("confirmed");
  });

  it("fills in evidence fields the document leaves out", async () => {
    const { report, checkProof } = await verify((w) =>
      edit(w, DOCS.wallet, { evidence: [evidence({ expires_at: undefined })] }),
    );

    expect(report?.evidence).toBe("confirmed");
    expect(checkProof).toHaveBeenCalledWith(
      expect.objectContaining({
        wallet_address: WALLET,
        expires_at: null,
        method: expect.objectContaining({ scheme: null }),
        authority: expect.objectContaining({
          threshold: null,
          observed_at: null,
        }),
      }),
      expect.objectContaining({ caip19, caip2, address: TOKEN }),
    );
  });
});

describe("the credential", () => {
  it.each<[string, string, (w: World) => void]>([
    [
      "isn't live on-chain",
      "credential is live on-chain failed",
      (w) => {
        record(w).live = false;
      },
    ],
    [
      "was revoked",
      "credential is not revoked failed",
      (w) => {
        w.revoked = [BITS.credential];
      },
    ],
    [
      "was suspended",
      "credential is not suspended failed",
      (w) => {
        w.suspended = [BITS.credential];
      },
    ],
    [
      "is about another identity",
      "credential is about this identity failed",
      (w) =>
        edit(w, DOCS.credential, {
          credentialSubject: { id: `${ISSUER}:identities:0x01` },
        }),
    ],
    [
      "isn't a KYI credential",
      "document is a KyiCredential failed",
      (w) =>
        edit(w, DOCS.credential, {
          type: ["VerifiableCredential", "DisclosureCredential"],
        }),
    ],
    [
      "has another id",
      "document is the linked credential failed",
      (w) => edit(w, DOCS.credential, { id: `${credentialDid}X` }),
    ],
    [
      "is linked from another registry",
      "on-chain link names this registry failed",
      (w) => {
        record(w).did = `${credentialDid}/registries/${caip2}:${address(0x99)}`;
      },
    ],
    [
      "is linked by its root DID",
      "on-chain link names this registry failed",
      (w) => {
        record(w).did = credentialDid;
      },
    ],
  ])("contradicts when it %s", async (_, reason, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "contradicted",
      credential: { status: "invalid", reason },
    });
  });

  it("contradicts, without a request, when linked to another issuer", async () => {
    const sandbox = "did:web:registry-sandbox.bluprynt.com:credentials:01J";
    const { report, resolveDid } = await verify((w) => {
      record(w).did = `${sandbox}/registries/${CREDENTIAL_REGISTRY}`;
    });

    expect(report).toMatchObject({
      evidence: "contradicted",
      credential: { reason: "on-chain link is the issuer's failed" },
    });
    expect(resolveDid).not.toHaveBeenCalledWith(sandbox);
  });

  it.each<[string, string, (w: World) => void]>([
    [
      "no document is linked on-chain",
      "no document linked on-chain",
      (w) => {
        record(w).did = null;
      },
    ],
    [
      "its DID doesn't resolve",
      `could not resolve ${credentialDid}`,
      (w) => {
        delete w.dids[credentialDid];
      },
    ],
    [
      "its document is missing",
      `document ${DOCS.credential} not found`,
      (w) => {
        delete w.documents[DOCS.credential];
      },
    ],
    [
      "its document is unsigned",
      "document is unsigned",
      (w) => {
        w.unsigned = [DOCS.credential];
      },
    ],
  ])("is inconclusive when %s", async (_, reason, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "inconclusive",
      credential: { status: "unverifiable", reason },
    });
  });

  it("counts when another registry's copy is bad", async () => {
    const report = await reportFor((w) => {
      w.onchain?.credentials.unshift({
        registry: `${caip2}:${address(0x99)}`,
        live: false,
        did: null,
      });
    });

    expect(report?.evidence).toBe("confirmed");
  });
});

describe("the identity", () => {
  it.each<[string, string, (w: World) => void]>([
    [
      "was suspended",
      "credential is not suspended failed",
      (w) => {
        w.suspended = [BITS.identity];
      },
    ],
    [
      "lists the token only as a wallet",
      "token is an account of the identity failed",
      (w) => {
        Object.assign(deployments(w)[0] ?? {}, { addressKind: "wallet" });
      },
    ],
    [
      "no longer lists the token",
      "token is an account of the identity failed",
      (w) => {
        Object.assign(deployments(w)[0] ?? {}, { status: "removed" });
      },
    ],
    [
      "has the token's link revoked",
      "credential is not revoked failed",
      (w) => {
        w.revoked = [BITS.account];
      },
    ],
    [
      "document is about another identity",
      "document is about this identity failed",
      (w) =>
        edit(w, DOCS.identity, {
          credentialSubject: { id: identityDid, ccid: "0x01" },
        }),
    ],
  ])("contradicts when it %s", async (_, reason, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "contradicted",
      identity: { status: "invalid", reason },
    });
  });

  it.each<[string, string, (w: World) => void]>([
    [
      "its DID doesn't resolve",
      `could not resolve ${identityDid}`,
      (w) => {
        delete w.dids[identityDid];
      },
    ],
    [
      "its document is unsigned",
      "document is unsigned",
      (w) => {
        w.unsigned = [DOCS.identity];
      },
    ],
    [
      "it publishes nothing yet",
      "token is not listed in the identity",
      (w) => {
        w.dids[identityDid] = { id: identityDid, service: [] };
      },
    ],
    [
      "it doesn't list the token",
      "token is not listed in the identity",
      (w) => deployments(w).shift(),
    ],
    [
      "the token's link isn't published yet",
      "no document published",
      (w) => {
        Object.assign(deployments(w)[0] ?? {}, {
          status: "pending",
          document: undefined,
        });
      },
    ],
    [
      "the token's document is unsigned",
      "document is unsigned",
      (w) => {
        w.unsigned = [DOCS.account];
      },
    ],
  ])("is inconclusive when %s", async (_, reason, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "inconclusive",
      identity: { status: "unverifiable", reason },
    });
  });
});

describe("the controlling wallet", () => {
  it.each<[string, (w: World) => void]>([
    ["no wallet is listed", (w) => deployments(w).pop()],
    [
      "its link was removed",
      (w) => {
        Object.assign(deployments(w)[1] ?? {}, { status: "removed" });
      },
    ],
    [
      "it's listed only in another registry",
      (w) => {
        Object.assign(deployments(w)[1] ?? {}, {
          registry: `eip155:8453:${address(3)}`,
        });
      },
    ],
    [
      "it proves control of another token",
      (w) => {
        const [proof] = [evidence()];
        proof.authority.token = `${caip2}/erc20:${address(0x77)}`;
        edit(w, DOCS.wallet, { evidence: [proof] });
      },
    ],
    [
      "it proves control of the same address on another chain",
      (w) => {
        const [proof] = [evidence()];
        proof.authority.token = `eip155:8453/erc20:${TOKEN}`;
        edit(w, DOCS.wallet, { evidence: [proof] });
      },
    ],
    [
      "its evidence names no token",
      (w) =>
        edit(w, DOCS.wallet, {
          evidence: [evidence({ authority: undefined })],
        }),
    ],
  ])("leaves the report inconclusive when %s", async (_, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "inconclusive",
      controllers: [],
    });
  });

  it("is inconclusive when its document is unsigned", async () => {
    const report = await reportFor((w) => {
      w.unsigned = [DOCS.wallet];
    });

    expect(report?.evidence).toBe("inconclusive");
    expect(report?.controllers[0]?.at.now?.reason).toBe("document is unsigned");
  });

  it("is inconclusive when its document is missing", async () => {
    const report = await reportFor((w) => {
      delete w.documents[DOCS.wallet];
    });

    expect(report?.evidence).toBe("inconclusive");
    expect(report?.controllers).toHaveLength(1);
  });

  it("contradicts when its document names another identity", async () => {
    const report = await reportFor((w) =>
      edit(w, DOCS.wallet, {
        credentialSubject: {
          ...deployment("wallet", `${caip2}:${WALLET}`),
          ccid: "0x01",
        },
      }),
    );

    expect(report?.evidence).toBe("contradicted");
    expect(report?.controllers).toMatchObject([
      { subject: WALLET, method: "document" },
    ]);
  });

  it("is inconclusive, and shown as invalid, when it no longer controls the token", async () => {
    const report = await reportFor((w) => {
      w.authority = invalid;
    });

    expect(report?.evidence).toBe("inconclusive");
    expect(report?.controllers).toMatchObject([
      { proof: { status: "valid" }, at: { now: { status: "invalid" } } },
    ]);
  });

  it("confirms when an outdated authority is listed next to a current one", async () => {
    const former = address(0x55);
    const report = await reportFor((w) => {
      w.formerAuthority = former;
      const outdated = evidence();
      Object.assign(outdated.authority, { address: former, signers: [WALLET] });
      edit(w, DOCS.wallet, { evidence: [outdated, evidence()] });
    });

    expect(report?.evidence).toBe("confirmed");
    expect(report?.controllers.map((c) => c.at.now?.status)).toEqual([
      "invalid",
      "valid",
    ]);
  });

  it("contradicts when its transfer doesn't match the transaction", async () => {
    const report = await reportFor((w) => {
      w.proof = unverifiable;
      w.control = invalid;
      edit(w, DOCS.wallet, {
        evidence: [
          evidence({
            method: {
              type: "transfer",
              kind: "amount",
              transaction_hash: "0x12",
              sender: WALLET,
            },
          }),
        ],
      });
    });

    expect(report?.evidence).toBe("contradicted");
    expect(report?.controllers[0]?.proof?.reason).toBe("stub failed");
  });

  it("contradicts when its proof doesn't hold", async () => {
    const report = await reportFor((w) => {
      w.proof = invalid;
    });

    expect(report?.evidence).toBe("contradicted");
  });

  it("is inconclusive when its control can't be read", async () => {
    const report = await reportFor((w) => {
      w.authority = unverifiable;
    });

    expect(report?.evidence).toBe("inconclusive");
  });

  it("is inconclusive once its proof has expired", async () => {
    const report = await reportFor((w) =>
      edit(w, DOCS.wallet, {
        evidence: [evidence({ expires_at: "2026-08-01T00:00:00Z" })],
      }),
    );

    expect(report?.evidence).toBe("inconclusive");
  });
});

describe("malformed data", () => {
  it.each<[string, (w: World) => void]>([
    [
      "another registry links to a malformed registry",
      (w) => {
        w.onchain?.credentials.unshift({
          registry: `${caip2}:${address(0x99)}`,
          live: true,
          did: `${credentialDid}/registries/${caip2}:nope`,
        });
      },
    ],
    [
      "another registry can't be read",
      (w) => {
        w.onchain?.credentials.unshift({
          registry: `${caip2}:${address(0x99)}`,
          live: null,
          did: null,
        });
      },
    ],
    [
      "the identity lists a malformed deployment",
      (w) => deployments(w).push({}, null as unknown as Json),
    ],
    [
      "other evidence names a malformed token",
      (w) => {
        const other = evidence();
        other.authority.token = `${caip2}/erc20:nope`;
        edit(w, DOCS.wallet, { evidence: [other, evidence()] });
      },
    ],
  ])("still confirms when %s", async (_, change) => {
    expect((await reportFor(change))?.evidence).toBe("confirmed");
  });

  it.each<[string, string, (w: World) => void]>([
    [
      "the credential can't be read on-chain",
      "could not read the registry",
      (w) => {
        record(w).live = null;
      },
    ],
    [
      "the credential's link isn't a CID",
      "not a CID: https://example.com",
      (w) => {
        Object.assign(w.dids[credentialDid]?.service[0] ?? {}, {
          serviceEndpoint: "https://example.com",
        });
      },
    ],
    [
      "the DID document's services aren't a list",
      "no document published",
      (w) => {
        Object.assign(w.dids[credentialDid] ?? {}, { service: {} });
      },
    ],
  ])("is inconclusive when %s", async (_, reason, change) => {
    expect(await reportFor(change)).toMatchObject({
      evidence: "inconclusive",
      credential: { status: "unverifiable", reason },
    });
  });

  it.each<[string, (w: World) => void]>([
    [
      "has a bad date",
      (w) =>
        edit(w, DOCS.wallet, {
          evidence: [evidence({ verified_at: "yesterday" })],
        }),
    ],
    [
      "has no method",
      (w) =>
        edit(w, DOCS.wallet, { evidence: [evidence({ method: undefined })] }),
    ],
    [
      "can't be parsed by the checker",
      (w) => {
        w.proofError = new Error("bad signature");
      },
    ],
  ])("is inconclusive when the wallet's evidence %s", async (_, change) => {
    const report = await reportFor(change);

    expect(report?.evidence).toBe("inconclusive");
    expect(report?.controllers).toMatchObject([
      {
        subject: WALLET,
        at: {
          now: { status: "unverifiable", reason: "evidence is malformed" },
        },
      },
    ]);
  });

  it("throws when a request fails while the wallet is checked", async () => {
    await expect(
      reportFor((w) => {
        w.controlError = new Error("RPC down");
      }),
    ).rejects.toThrow("RPC down");
  });
});

describe("setup errors", () => {
  const options = {
    chains: [],
    registries: { identities: [], credentials: [] },
  };
  const checker = { namespace: "eip155" } as KyiChainChecker;

  it.each(["", TOKEN, caip2, `${caip2}:${TOKEN}`])(
    "throws on %j, which isn't a CAIP-19 token",
    async (input) => {
      await expect(verifyKyiCredential(input, options)).rejects.toThrow(
        "Not a CAIP-19 token",
      );
    },
  );

  it("throws without a checker for the chain", async () => {
    await expect(verifyKyiCredential(caip19, options)).rejects.toThrow(
      "No KYI checker for namespace eip155",
    );
  });

  it("throws when the checker can't read KYI credentials", async () => {
    await expect(
      verifyKyiCredential(caip19, { ...options, chains: [checker] }),
    ).rejects.toThrow("eip155 checker can't read KYI credentials");
  });

  it("throws on an issuer that isn't a did:web host", async () => {
    await expect(
      verifyKyiCredential(caip19, {
        ...options,
        chains: [checker],
        issuer: "registry.bluprynt.com",
      }),
    ).rejects.toThrow("Not a did:web issuer");
  });
});
