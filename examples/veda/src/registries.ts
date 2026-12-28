import type { ReferenceRegistryList } from "@bluprynt/sdk";
import { type Address, getAddress, keccak256, parseAbi, toBytes } from "viem";

export const KYI = keccak256(toBytes("KYI"));

export const aceAbi = parseAbi([
  "function getIdentity(address account) view returns (bytes32)",
  "function validate(bytes32 ccid, bytes32 credentialTypeId, bytes context) view returns (bool)",
]);

export interface AceRegistries {
  assetIdentityRegistry: Address;
  credentialRegistry: Address;
}

export function parseEvmCaip2(caip2: string): number {
  const match = /^eip155:(\d+)$/.exec(caip2);
  if (!match) {
    throw new Error(
      `Only EVM chains (eip155:<id>) are supported, got ${caip2}`,
    );
  }
  return Number(match[1]);
}

export function assertChain(expected: number, actual: number): void {
  if (expected !== actual) {
    throw new Error(`RPC_URL is on chain ${actual}, expected ${expected}`);
  }
}

export function findAceRegistries(
  registries: ReferenceRegistryList["data"],
  caip2: string,
): AceRegistries {
  const identities = registries.identities
    .flatMap((registry) => registry.deployments)
    .filter(
      (d) =>
        d.protocol === "chainlink" &&
        d.caip2 === caip2 &&
        d.identity_types.includes("asset"),
    );
  const credentials = registries.credentials
    .flatMap((registry) => registry.deployments)
    .filter((d) => d.protocol === "chainlink" && d.caip2 === caip2);

  if (identities.length === 0 || credentials.length === 0) {
    throw new Error(`No Bluprynt ACE registries on ${caip2}`);
  }
  return {
    assetIdentityRegistry: single(identities, "asset identity", caip2),
    credentialRegistry: single(credentials, "credential", caip2),
  };
}

function single(
  deployments: { caip10: string }[],
  kind: string,
  caip2: string,
): Address {
  if (deployments.length > 1) {
    throw new Error(`More than one ${kind} registry on ${caip2}`);
  }
  return getAddress(deployments[0]?.caip10.split(":").at(-1) ?? "");
}
