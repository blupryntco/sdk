import type {
  KyiCredentialRecord,
  KyiOnchainIdentity,
  KyiRegistries,
  KyiToken,
} from "@bluprynt/sdk-core";
import {
  type Address,
  ContractFunctionExecutionError,
  ContractFunctionRevertedError,
  ContractFunctionZeroDataError,
  type Hex,
  hexToString,
  keccak256,
  type PublicClient,
  parseAbi,
  stringToHex,
  zeroHash,
} from "viem";

const KYI = keccak256(stringToHex("KYI"));

const aceAbi = parseAbi([
  "function getIdentity(address account) view returns (bytes32)",
  "function getCredentialTypes(bytes32 ccid) view returns (bytes32[])",
  "struct Credential { uint40 expiresAt; bytes credentialData; }",
  "function getCredential(bytes32 ccid, bytes32 credentialTypeId) view returns (Credential)",
  "function validate(bytes32 ccid, bytes32 credentialTypeId, bytes context) view returns (bool)",
]);

/** Reads a token's identity and KYI credentials from Bluprynt's Chainlink ACE registries, all at the latest block. */
export async function readAceCredentials(
  rpc: PublicClient,
  token: KyiToken,
  registries: KyiRegistries,
): Promise<KyiOnchainIdentity | undefined> {
  const { identity, credentials } = aceRegistries(registries, token.caip2);
  const block = await rpc.getBlock();
  const at = { abi: aceAbi, blockNumber: block.number };

  const ccid = await rpc.readContract({
    ...at,
    address: addressOf(identity),
    functionName: "getIdentity",
    args: [token.address as Address],
  });
  if (ccid === zeroHash) return undefined;

  const readRecord = async (
    registry: string,
  ): Promise<KyiCredentialRecord[]> => {
    const contract = { ...at, address: addressOf(registry) };
    const types = await rpc.readContract({
      ...contract,
      functionName: "getCredentialTypes",
      args: [ccid],
    });
    if (!types.includes(KYI)) return [];
    const [live, { credentialData }] = await Promise.all([
      rpc.readContract({
        ...contract,
        functionName: "validate",
        args: [ccid, KYI, "0x"],
      }),
      rpc.readContract({
        ...contract,
        functionName: "getCredential",
        args: [ccid, KYI],
      }),
    ]);
    return [{ registry, live, did: didIn(credentialData) }];
  };
  const records = await Promise.all(
    credentials.map((registry) =>
      readRecord(registry).catch((error) => {
        if (!isRevert(error)) throw error;
        return [{ registry, live: null, did: null }];
      }),
    ),
  );

  return {
    ccid,
    registry: identity,
    credentials: records.flat(),
    position: {
      block: block.number.toString(),
      time: new Date(Number(block.timestamp) * 1000).toISOString(),
    },
  };
}

/** A contract that reverted or isn't there, as opposed to an RPC that failed. */
export const isRevert = (
  error: unknown,
): error is ContractFunctionExecutionError =>
  error instanceof ContractFunctionExecutionError &&
  error.walk(
    (e) =>
      e instanceof ContractFunctionRevertedError ||
      e instanceof ContractFunctionZeroDataError,
  ) !== null;

function aceRegistries(registries: KyiRegistries, caip2: string) {
  const ace = (groups: KyiRegistries["identities"]) =>
    groups
      .flatMap((group) => group.deployments)
      .filter((d) => d.protocol === "chainlink" && d.caip2 === caip2);
  const [identity, ...others] = ace(registries.identities).filter((d) =>
    d.identity_types?.includes("asset"),
  );
  const credentials = ace(registries.credentials).map((d) => d.caip10);

  if (!identity || credentials.length === 0) {
    throw new Error(`No Bluprynt ACE registries on ${caip2}`);
  }
  if (others.length > 0) {
    throw new Error(`More than one asset identity registry on ${caip2}`);
  }
  return { identity: identity.caip10, credentials };
}

const addressOf = (caip10: string) => caip10.split(":").at(-1) as Address;

function didIn(credentialData: Hex): string | null {
  try {
    const { did } = JSON.parse(hexToString(credentialData));
    return typeof did === "string" ? did : null;
  } catch {
    return null;
  }
}
