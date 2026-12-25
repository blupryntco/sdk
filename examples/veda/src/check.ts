import { createClient } from "@bluprynt/sdk";
import { createPublicClient, http, isAddress, zeroHash } from "viem";
import {
  aceAbi,
  assertChain,
  findAceRegistries,
  KYI,
  parseEvmCaip2,
} from "./registries.ts";

const usage =
  "Usage: check <caip2> <token>... (env: BLUPRYNT_API_KEY, RPC_URL)";

const [caip2, ...tokens] = process.argv.slice(2);
const { BLUPRYNT_API_KEY: apiKey, RPC_URL: rpcUrl } = process.env;

if (!caip2 || tokens.length === 0 || !apiKey || !rpcUrl) {
  console.error(usage);
  process.exit(1);
}
const invalid = tokens.filter((token) => !isAddress(token));
if (invalid.length > 0) {
  console.error(`Not an address: ${invalid.join(", ")}\n${usage}`);
  process.exit(1);
}

const chainId = parseEvmCaip2(caip2);
const { data } = await createClient({ apiKey }).listRegistries();
const { assetIdentityRegistry, credentialRegistry } = findAceRegistries(
  data,
  caip2,
);

const rpc = createPublicClient({ transport: http(rpcUrl) });
assertChain(chainId, await rpc.getChainId());

console.log(`Asset identity registry: ${assetIdentityRegistry}`);
console.log(`Credential registry:     ${credentialRegistry}\n`);

const results = await Promise.all(
  tokens.map(async (token) => {
    const ccid = await rpc.readContract({
      address: assetIdentityRegistry,
      abi: aceAbi,
      functionName: "getIdentity",
      args: [token as `0x${string}`],
    });
    if (ccid === zeroHash) {
      return { token, ccid: "-", verdict: "not verified (no identity)" };
    }
    const valid = await rpc.readContract({
      address: credentialRegistry,
      abi: aceAbi,
      functionName: "validate",
      args: [ccid, KYI, "0x"],
    });
    return {
      token,
      ccid,
      verdict: valid
        ? "KYI verified"
        : "not verified (no valid KYI credential)",
    };
  }),
);

for (const { token, ccid, verdict } of results) {
  console.log(`${token}  ${ccid}  ${verdict}`);
}
if (results.some(({ verdict }) => verdict !== "KYI verified")) process.exit(2);
