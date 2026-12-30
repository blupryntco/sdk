import type { KyiRegistries, KyiToken } from "@bluprynt/sdk-core";
import {
  decodeFunctionData,
  encodeFunctionResult,
  getAddress,
  type Hex,
  keccak256,
  parseAbi,
  stringToHex,
  zeroHash,
} from "viem";
import { afterEach, describe, expect, it, vi } from "vitest";
import { evmKyi } from "./kyi.js";

const abi = parseAbi([
  "function getIdentity(address account) view returns (bytes32)",
  "function getCredentialTypes(bytes32 ccid) view returns (bytes32[])",
  "struct Credential { uint40 expiresAt; bytes credentialData; }",
  "function getCredential(bytes32 ccid, bytes32 credentialTypeId) view returns (Credential)",
  "function validate(bytes32 ccid, bytes32 credentialTypeId, bytes context) view returns (bool)",
]);

const KYI = keccak256(stringToHex("KYI"));
const OTHER = keccak256(stringToHex("OTHER"));
const caip2 = "eip155:1";
const address = (n: number): Hex => `0x${n.toString(16).padStart(40, "a")}`;
const tokenAddress = address(1);
const identityRegistry = address(2);
const credentialRegistry = address(3);
const ccid: Hex = `0x${"5e".repeat(32)}`;
const did = `did:web:registry.bluprynt.com:credentials:01JE2B9TWN4R/registries/${caip2}:${credentialRegistry}`;

const token: KyiToken = {
  caip19: `${caip2}/erc20:${tokenAddress}`,
  caip2,
  chain_slug: null,
  address: tokenAddress,
  standard: null,
  decimals: null,
  verified_at: null,
};

const deployment = (n: number, protocol = "chainlink", chain = caip2) => ({
  protocol,
  caip2: chain,
  caip10: `${chain}:${address(n)}`,
});

const registries = (
  identities = [{ ...deployment(2), identity_types: ["asset"] }],
  credentials = [deployment(3)],
): KyiRegistries => ({
  identities: [
    {
      deployments: [
        { ...deployment(8), identity_types: ["issuer"] },
        ...identities,
      ],
    },
  ],
  credentials: [
    {
      deployments: [
        deployment(9, "eas"),
        deployment(9, "chainlink", "eip155:8453"),
        ...credentials,
      ],
    },
  ],
});

interface Chain {
  identity?: Hex;
  types?: Hex[];
  data?: Hex;
  live?: boolean;
  reverting?: Hex;
}

const pointer = (value: unknown) => stringToHex(JSON.stringify(value));

function mockChain({
  identity = ccid,
  types = [OTHER, KYI],
  data = pointer({ ipfs: "ipfs://bafk", did }),
  live = true,
  reverting,
}: Chain = {}) {
  const calls: { to: string; block: string }[] = [];
  const call = ({ to, data: input }: { to: Hex; data: Hex }): Hex => {
    const { functionName, args } = decodeFunctionData({ abi, data: input });
    switch (functionName) {
      case "getIdentity":
        return encodeFunctionResult({
          abi,
          functionName,
          result:
            to === identityRegistry && args[0].toLowerCase() === tokenAddress
              ? identity
              : zeroHash,
        });
      case "getCredentialTypes":
        return encodeFunctionResult({ abi, functionName, result: types });
      case "getCredential":
        return encodeFunctionResult({
          abi,
          functionName,
          result: { expiresAt: 1823085638, credentialData: data },
        });
      case "validate":
        return encodeFunctionResult({
          abi,
          functionName,
          result: live && args[0] === ccid && args[1] === KYI,
        });
    }
  };
  vi.stubGlobal(
    "fetch",
    vi.fn(async (_url: string, init: RequestInit) => {
      const { id, method, params } = JSON.parse(init.body as string);
      if (method === "eth_getBlockByNumber") {
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: {
            number: "0x10",
            hash: zeroHash,
            timestamp: "0x6a000000",
            transactions: [],
          },
        });
      }
      calls.push({ to: params[0].to, block: params[1] });
      if (params[0].to === reverting) {
        const error = { code: 3, message: "execution reverted" };
        return Response.json({ jsonrpc: "2.0", id, error });
      }
      return Response.json({ jsonrpc: "2.0", id, result: call(params[0]) });
    }),
  );
  return calls;
}

const read = (from = registries(), of = token) =>
  evmKyi.readKyiCredentials?.(of, from, {
    rpcUrls: { [caip2]: "https://rpc.test" },
  });

afterEach(() => vi.unstubAllGlobals());

describe("readKyiCredentials", () => {
  it("reads the identity and its KYI credential", async () => {
    mockChain();

    expect(await read()).toEqual({
      ccid,
      registry: `${caip2}:${identityRegistry}`,
      credentials: [
        { registry: `${caip2}:${credentialRegistry}`, live: true, did },
      ],
      position: {
        block: "16",
        time: new Date(0x6a000000 * 1000).toISOString(),
      },
    });
  });

  it("gives undefined for a token without an identity", async () => {
    mockChain({ identity: zeroHash });

    expect(await read()).toBeUndefined();
  });

  it("lists no credentials for an identity without KYI", async () => {
    mockChain({ types: [OTHER] });

    expect((await read())?.credentials).toEqual([]);
  });

  it("reports a credential the registry no longer validates", async () => {
    mockChain({ live: false });

    expect((await read())?.credentials).toMatchObject([{ live: false, did }]);
  });

  it.each<[string, Hex]>([
    ["empty", "0x"],
    ["not JSON", "0xdeadbeef"],
    ["JSON null", pointer(null)],
    ["without a DID", pointer({ ipfs: "ipfs://bafk" })],
    ["with a DID that isn't a string", pointer({ did: 1 })],
  ])("has no DID when credentialData is %s", async (_, data) => {
    mockChain({ data });

    expect((await read())?.credentials).toMatchObject([
      { live: true, did: null },
    ]);
  });

  it("reads every ACE credential registry on the chain", async () => {
    mockChain();

    const result = await read(
      registries(undefined, [deployment(3), deployment(4)]),
    );

    expect(result?.credentials.map((c) => c.registry)).toEqual([
      `${caip2}:${address(3)}`,
      `${caip2}:${address(4)}`,
    ]);
  });

  it("keeps the other registries when one reverts", async () => {
    mockChain({ reverting: address(4) });

    const result = await read(
      registries(undefined, [deployment(4), deployment(3)]),
    );

    expect(result?.credentials).toEqual([
      { registry: `${caip2}:${address(4)}`, live: null, did: null },
      { registry: `${caip2}:${credentialRegistry}`, live: true, did },
    ]);
  });

  it("accepts a checksummed token address", async () => {
    mockChain();

    const result = await read(registries(), {
      ...token,
      address: getAddress(tokenAddress),
    });

    expect(result?.ccid).toBe(ccid);
  });

  it("reads everything at one block", async () => {
    const calls = mockChain();

    await read();

    expect(calls).toHaveLength(4);
    expect(new Set(calls.map((c) => c.block))).toEqual(new Set(["0x10"]));
  });

  it("throws when the chain has no ACE registries", async () => {
    mockChain();

    await expect(read(registries([]))).rejects.toThrow(
      `No Bluprynt ACE registries on ${caip2}`,
    );
    await expect(read(registries(undefined, []))).rejects.toThrow(
      `No Bluprynt ACE registries on ${caip2}`,
    );
  });

  it("throws on two asset identity registries", async () => {
    mockChain();
    const twice = [2, 5].map((n) => ({
      ...deployment(n),
      identity_types: ["asset"],
    }));

    await expect(read(registries(twice))).rejects.toThrow(
      `More than one asset identity registry on ${caip2}`,
    );
  });

  it("throws when the RPC fails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("boom", { status: 500 })),
    );

    await expect(read()).rejects.toThrow();
  });
});
