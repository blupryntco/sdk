import { gzipSync } from "node:zlib";
import { DataIntegrityProof } from "@digitalbazaar/data-integrity";
import { createSignCryptosuite } from "@digitalbazaar/ecdsa-jcs-2019-cryptosuite";
import * as EcdsaMultikey from "@digitalbazaar/ecdsa-multikey";
import * as vc from "@digitalbazaar/vc";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { documentLoader, verifyCredential } from "./vc.js";

const ISSUER = "did:web:registry.bluprynt.com";
const KEY_ID = `${ISSUER}#key-1`;

const unsigned = {
  "@context": ["https://www.w3.org/ns/credentials/v2"],
  id: "did:web:registry.bluprynt.com:credentials:01JE2B9TWN4R",
  type: ["VerifiableCredential", "DisclosureCredential"],
  issuer: ISSUER,
  validFrom: "2026-07-01T00:00:00Z",
  credentialSubject: {
    id: "did:web:registry.bluprynt.com:identities:0xabc",
    regime: "MiCA",
    jurisdiction: "EU",
  },
};

function didDocument(
  did: string,
  key: EcdsaMultikey.KeyPair,
  { assert = true } = {},
) {
  return {
    "@context": [
      "https://www.w3.org/ns/did/v1",
      "https://w3id.org/security/multikey/v1",
    ],
    id: did,
    verificationMethod: [
      {
        id: key.id,
        type: "Multikey",
        controller: did,
        publicKeyMultibase: key.publicKeyMultibase,
      },
    ],
    assertionMethod: assert ? [key.id] : [],
  };
}

async function sign(
  key: EcdsaMultikey.KeyPair,
  credential: Record<string, unknown> = unsigned,
) {
  const suite = new DataIntegrityProof({
    signer: key.signer(),
    cryptosuite: createSignCryptosuite(),
  });
  return vc.issue({
    credential: structuredClone(credential),
    suite,
    documentLoader,
  });
}

const resolveFrom =
  (documents: Record<string, unknown>) => async (did: string) =>
    documents[did] ?? null;

let key: EcdsaMultikey.KeyPair;
let signed: Record<string, unknown>;
let resolveDid: (did: string) => Promise<unknown>;

beforeAll(async () => {
  key = await EcdsaMultikey.generate({
    curve: "P-256",
    id: KEY_ID,
    controller: ISSUER,
  });
  signed = await sign(key);
  resolveDid = resolveFrom({ [ISSUER]: didDocument(ISSUER, key) });
});

describe("verifyCredential", () => {
  it("accepts a VC signed by the issuer's assertion key", async () => {
    const result = await verifyCredential(signed, { resolveDid });

    expect(result.status).toBe("valid");
  });

  it("rejects a VC whose claims changed after signing", async () => {
    const tampered = structuredClone(signed);
    (tampered.credentialSubject as Record<string, unknown>).regime = "SEC";

    const result = await verifyCredential(tampered, { resolveDid });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("proof verifies failed");
  });

  it("rejects a VC signed by a key the issuer doesn't list", async () => {
    const other = await EcdsaMultikey.generate({
      curve: "P-256",
      id: KEY_ID,
      controller: ISSUER,
    });

    const result = await verifyCredential(await sign(other), { resolveDid });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("proof verifies failed");
  });

  it("rejects a key the issuer lists but not for assertions", async () => {
    const result = await verifyCredential(signed, {
      resolveDid: resolveFrom({
        [ISSUER]: didDocument(ISSUER, key, { assert: false }),
      }),
    });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("proof verifies failed");
  });

  it("rejects an issuer that isn't accepted", async () => {
    const result = await verifyCredential(signed, {
      resolveDid,
      issuers: ["did:web:registry-sandbox.bluprynt.com"],
    });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("issuer is accepted failed");
  });

  it("rejects something that isn't a VC", async () => {
    const { type: _, ...untyped } = signed;

    const result = await verifyCredential(untyped, { resolveDid });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("credential is well-formed failed");
  });

  it("rejects a VC past its validUntil", async () => {
    const expiring = await sign(key, {
      ...unsigned,
      validUntil: "2026-08-01T00:00:00Z",
    });

    const result = await verifyCredential(expiring, {
      resolveDid,
      now: new Date("2026-09-01T00:00:00Z"),
    });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("credential is well-formed failed");
  });

  it("resolves the issuer over did:web by default", async () => {
    const fetched: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      fetched.push(url);
      return Response.json(didDocument(ISSUER, key));
    });

    try {
      const result = await verifyCredential(signed);

      expect(result.status).toBe("valid");
      expect(fetched).toEqual([
        "https://registry.bluprynt.com/.well-known/did.json",
      ]);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("can't vouch for a VC whose issuer DID doesn't resolve", async () => {
    const result = await verifyCredential(signed, {
      resolveDid: async () => null,
    });

    expect(result.status).toBe("unverifiable");
  });

  it("rejects a VC signed through a DID document that claims to be the issuer's", async () => {
    const attacker = "did:web:evil.example";
    const forger = await EcdsaMultikey.generate({
      curve: "P-256",
      id: `${attacker}#key-1`,
      controller: attacker,
    });

    const result = await verifyCredential(await sign(forger), {
      resolveDid: resolveFrom({
        [ISSUER]: didDocument(ISSUER, key),
        [attacker]: { ...didDocument(attacker, forger), id: ISSUER },
      }),
    });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("proof verifies failed");
  });

  it("accepts a VC with a good proof next to one it can't resolve", async () => {
    const stranger = await EcdsaMultikey.generate({
      curve: "P-256",
      id: "did:web:unknown.example#key-1",
      controller: "did:web:unknown.example",
    });
    const { proof } = await sign(stranger);

    const result = await verifyCredential(
      { ...signed, proof: [signed.proof, proof] },
      { resolveDid },
    );

    expect(result.status).toBe("valid");
  });
});

describe("a revoked signing key", () => {
  const withRevoked = (document: ReturnType<typeof didDocument>) => ({
    ...document,
    verificationMethod: document.verificationMethod.map((method) =>
      method.id === KEY_ID
        ? { ...method, revoked: "2026-10-20T00:00:00Z" }
        : method,
    ),
  });

  it.each([
    ["still", true],
    ["no longer", false],
  ])(
    "can't be vouched for when %s listed for assertions",
    async (_, assert) => {
      const result = await verifyCredential(signed, {
        resolveDid: resolveFrom({
          [ISSUER]: withRevoked(didDocument(ISSUER, key, { assert })),
        }),
      });

      expect(result.status).toBe("unverifiable");
      expect(result.reason).toBe("signing key is revoked");
    },
  );

  it("doesn't excuse a VC that changed after signing", async () => {
    const tampered = structuredClone(signed);
    (tampered.credentialSubject as Record<string, unknown>).regime = "SEC";

    const result = await verifyCredential(tampered, {
      resolveDid: resolveFrom({
        [ISSUER]: withRevoked(didDocument(ISSUER, key)),
      }),
    });

    expect(result.status).toBe("invalid");
    expect(result.reason).toBe("proof verifies failed");
  });

  it("doesn't matter once a current key has signed the VC too", async () => {
    const current = await EcdsaMultikey.generate({
      curve: "P-256",
      id: `${ISSUER}#key-2`,
      controller: ISSUER,
    });
    const { proof } = await sign(current);
    const old = withRevoked(didDocument(ISSUER, key));
    const added = didDocument(ISSUER, current);

    const result = await verifyCredential(
      { ...signed, proof: [signed.proof, proof] },
      {
        resolveDid: resolveFrom({
          [ISSUER]: {
            ...old,
            verificationMethod: [
              ...old.verificationMethod,
              ...added.verificationMethod,
            ],
            assertionMethod: [...old.assertionMethod, ...added.assertionMethod],
          },
        }),
      },
    );

    expect(result.status).toBe("valid");
  });
});

describe("credentialStatus", () => {
  const INDEX = 4211;
  const listUrl = (purpose: string) =>
    `https://registry.bluprynt.com/status/${purpose}-1`;

  const entry = (purpose: string, overrides: Record<string, unknown> = {}) => ({
    id: `${listUrl(purpose)}#${INDEX}`,
    type: "BitstringStatusListEntry",
    statusPurpose: purpose,
    statusListIndex: String(INDEX),
    statusListCredential: listUrl(purpose),
    ...overrides,
  });

  const encode = (set: number[]) => {
    const bytes = new Uint8Array(131_072 / 8);
    for (const index of set) bytes[index >> 3] = 0x80 >> (index & 7);
    return `u${gzipSync(bytes).toString("base64url")}`;
  };

  const statusList = (
    purpose: string,
    set: number[] = [],
    overrides: Record<string, unknown> = {},
    signer = key,
  ) =>
    sign(signer, {
      "@context": ["https://www.w3.org/ns/credentials/v2"],
      id: listUrl(purpose),
      type: ["VerifiableCredential", "BitstringStatusListCredential"],
      issuer: ISSUER,
      validFrom: "2026-07-01T00:00:00Z",
      credentialSubject: {
        id: `${listUrl(purpose)}#list`,
        type: "BitstringStatusList",
        statusPurpose: purpose,
        encodedList: encode(set),
      },
      ...overrides,
    });

  const serve = (lists: Record<string, unknown>) =>
    vi.fn(async (url: unknown) =>
      String(url) in lists
        ? Response.json(lists[String(url)])
        : new Response("nope", { status: 500 }),
    );

  const check = async (
    credentialStatus: unknown,
    fetch: (url: unknown) => Promise<Response>,
  ) =>
    verifyCredential(await sign(key, { ...unsigned, credentialStatus }), {
      resolveDid,
      fetch,
    });

  const revocation = listUrl("revocation");
  const suspension = listUrl("suspension");
  const unreadable = {
    status: "unverifiable",
    reason: `could not read status list ${revocation}`,
  };

  it("accepts a VC that is neither suspended nor revoked", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation"),
      [suspension]: await statusList("suspension"),
    });

    const result = await check(
      [entry("suspension"), entry("revocation")],
      fetch,
    );

    expect(result.status).toBe("valid");
    expect(result.steps.map((s) => s.check).slice(-2)).toEqual([
      "credential is not suspended",
      "credential is not revoked",
    ]);
  });

  it("rejects a revoked VC", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation", [INDEX]),
      [suspension]: await statusList("suspension"),
    });

    expect(
      await check([entry("suspension"), entry("revocation")], fetch),
    ).toMatchObject({
      status: "invalid",
      reason: "credential is not revoked failed",
    });
  });

  it("rejects a suspended VC", async () => {
    const fetch = serve({
      [suspension]: await statusList("suspension", [INDEX]),
    });

    expect(await check(entry("suspension"), fetch)).toMatchObject({
      status: "invalid",
      reason: "credential is not suspended failed",
    });
  });

  it("rejects a revoked VC even when its other list can't be read", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation", [INDEX]),
    });

    expect(
      (await check([entry("suspension"), entry("revocation")], fetch)).status,
    ).toBe("invalid");
  });

  it("reads only the VC's own bit", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation", [INDEX - 1, INDEX + 1]),
    });

    expect((await check(entry("revocation"), fetch)).status).toBe("valid");
  });

  it("accepts a list dated slightly ahead of this clock", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation", [], {
        validFrom: new Date(Date.now() + 120_000).toISOString(),
      }),
    });

    expect((await check(entry("revocation"), fetch)).status).toBe("valid");
  });

  it("can't vouch when the list responds with an error", async () => {
    expect(await check(entry("revocation"), serve({}))).toMatchObject(
      unreadable,
    );
  });

  it("can't vouch when the list can't be fetched", async () => {
    const fetch = async () => {
      throw new TypeError("fetch failed");
    };

    expect(await check(entry("revocation"), fetch)).toMatchObject(unreadable);
  });

  it("can't vouch when the list is signed by another key", async () => {
    const other = await EcdsaMultikey.generate({
      curve: "P-256",
      id: KEY_ID,
      controller: ISSUER,
    });
    const fetch = serve({
      [revocation]: await statusList("revocation", [], {}, other),
    });

    expect(await check(entry("revocation"), fetch)).toMatchObject(unreadable);
  });

  it("can't vouch when another list is served in its place", async () => {
    const fetch = serve({
      [revocation]: await statusList("revocation", [], {
        id: `${revocation}0`,
      }),
    });

    expect(await check(entry("revocation"), fetch)).toMatchObject(unreadable);
  });

  it("can't vouch when the list is for another purpose", async () => {
    const list = await statusList("suspension", [], { id: revocation });

    expect(
      await check(entry("revocation"), serve({ [revocation]: list })),
    ).toMatchObject(unreadable);
  });

  it("can't vouch when what's served isn't a status list", async () => {
    const list = await statusList("revocation", [], {
      type: ["VerifiableCredential"],
    });

    expect(
      await check(entry("revocation"), serve({ [revocation]: list })),
    ).toMatchObject(unreadable);
  });

  it("can't vouch when a list points at a status list of its own", async () => {
    const list = await statusList("revocation", [], {
      credentialStatus: entry("revocation"),
    });

    expect(
      await check(entry("revocation"), serve({ [revocation]: list })),
    ).toMatchObject(unreadable);
  });

  it.each(["131072", "-1", "4211.5", ""])(
    "can't vouch for index %j",
    async (statusListIndex) => {
      const fetch = serve({ [revocation]: await statusList("revocation") });

      expect(
        await check(entry("revocation", { statusListIndex }), fetch),
      ).toMatchObject(unreadable);
    },
  );

  it.each([
    "https://example.com/status/revocation-1",
    "http://registry.bluprynt.com/status/revocation-1",
  ])("doesn't fetch %s, which isn't on the issuer's host", async (url) => {
    const fetch = serve({});

    expect(
      await check(entry("revocation", { statusListCredential: url }), fetch),
    ).toMatchObject({
      status: "unverifiable",
      reason: `could not read status list ${url}`,
    });
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each([{ type: "Other" }, { statusPurpose: "message" }, { statusSize: 2 }])(
    "can't vouch for an entry with %j",
    async (overrides) => {
      expect(
        await check(entry("revocation", overrides), serve({})),
      ).toMatchObject({
        status: "unverifiable",
        reason: "credentialStatus not supported",
      });
    },
  );

  it("can't vouch when the list is by another accepted issuer", async () => {
    const issuer = "did:web:other.example";
    const other = await EcdsaMultikey.generate({
      curve: "P-256",
      id: `${issuer}#key-1`,
      controller: issuer,
    });
    const list = await statusList("revocation", [], { issuer }, other);
    const credential = await sign(key, {
      ...unsigned,
      credentialStatus: entry("revocation"),
    });

    const result = await verifyCredential(credential, {
      issuers: [ISSUER, issuer],
      resolveDid: resolveFrom({
        [ISSUER]: didDocument(ISSUER, key),
        [issuer]: didDocument(issuer, other),
      }),
      fetch: serve({ [revocation]: list }),
    });

    expect(result).toMatchObject(unreadable);
  });

  it("doesn't fetch lists for a VC whose proof fails", async () => {
    const fetch = serve({});
    const tampered = await sign(key, {
      ...unsigned,
      credentialStatus: entry("revocation"),
    });
    (tampered.credentialSubject as Record<string, unknown>).regime = "SEC";

    const result = await verifyCredential(tampered, { resolveDid, fetch });

    expect(result.reason).toBe("proof verifies failed");
    expect(fetch).not.toHaveBeenCalled();
  });
});
