import type { ReferenceRegistryList } from "@bluprynt/sdk";
import { describe, expect, it } from "vitest";
import { assertChain, findAceRegistries, parseEvmCaip2 } from "./registries.ts";

const sepolia = "eip155:11155111";
const address = (n: number) => `0x${n.toString(16).padStart(40, "0")}`;
const explorer = "https://sepolia.etherscan.io/tx/{txHash}";

const identity = (n: number, identity_types: string[]) => ({
  protocol: "chainlink" as const,
  caip2: sepolia,
  caip10: `${sepolia}:${address(n)}`,
  identity_types,
  explorer_url_template: explorer,
});

const identityRegistry = {
  name: "Bluprynt identities",
  managed_by: "Bluprynt",
  deployments: [identity(1, ["issuer"]), identity(2, ["asset"])],
};

const registries: ReferenceRegistryList["data"] = {
  identities: [identityRegistry],
  credentials: [
    {
      name: "Bluprynt credentials",
      managed_by: "Bluprynt",
      deployments: [
        {
          protocol: "chainlink",
          caip2: sepolia,
          caip10: `${sepolia}:${address(3)}`,
          explorer_url_template: explorer,
        },
        {
          protocol: "eas",
          caip2: sepolia,
          caip10: `${sepolia}:${address(4)}`,
          explorer_url_template: explorer,
          eas_schema_uid: null,
        },
      ],
    },
  ],
};

describe("findAceRegistries", () => {
  it("picks the asset identity registry", () => {
    expect(findAceRegistries(registries, sepolia).assetIdentityRegistry).toBe(
      address(2),
    );
  });

  it("picks the chainlink credential registry", () => {
    expect(findAceRegistries(registries, sepolia).credentialRegistry).toBe(
      address(3),
    );
  });

  it("throws when the chain has no ACE registries", () => {
    expect(() => findAceRegistries(registries, "eip155:1")).toThrow(
      "No Bluprynt ACE registries on eip155:1",
    );
  });

  it("throws on two asset identity registries on one chain", () => {
    const twice = {
      ...registries,
      identities: [
        {
          ...identityRegistry,
          deployments: [identity(2, ["asset"]), identity(5, ["asset"])],
        },
      ],
    };
    expect(() => findAceRegistries(twice, sepolia)).toThrow(
      `More than one asset identity registry on ${sepolia}`,
    );
  });
});

describe("parseEvmCaip2", () => {
  it("rejects non-EVM chains", () => {
    expect(() =>
      parseEvmCaip2("solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp"),
    ).toThrow(
      "Only EVM chains (eip155:<id>) are supported, got solana:5eykt4UsFv8P8NJdTREpY1vzqKqZKvdp",
    );
    expect(parseEvmCaip2(sepolia)).toBe(11155111);
  });
});

describe("assertChain", () => {
  it("throws on a mismatch", () => {
    expect(() => assertChain(11155111, 1)).toThrow(
      "RPC_URL is on chain 1, expected 11155111",
    );
    expect(() => assertChain(1, 1)).not.toThrow();
  });
});
