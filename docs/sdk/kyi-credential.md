# Verifying a KYI credential

When a token passes KYI, Bluprynt can register a [KYI credential](/reference/glossary#kyi-credential) for it on-chain. `verifyKyiCredential` from `@bluprynt/sdk-registry` starts from the token, reads that credential from the chain, and follows it to the signed documents behind it and to the wallet that controls the token.

It works on EVM, for credentials in Bluprynt's Chainlink ACE registries.

```sh
npm install @bluprynt/sdk @bluprynt/sdk-registry @bluprynt/sdk-chain-evm
```

```ts
import { createClient } from "@bluprynt/sdk";
import { evmKyi } from "@bluprynt/sdk-chain-evm";
import { verifyKyiCredential } from "@bluprynt/sdk-registry";

const client = createClient({ apiKey: process.env.BLUPRYNT_API_KEY ?? "" });
const { data: registries } = await client.listRegistries();

const report = await verifyKyiCredential("eip155:1/erc20:0x…", {
  chains: [evmKyi],
  registries,
  rpcUrls: { "eip155:1": "https://…" },
});

report?.evidence; // "confirmed" | "contradicted" | "inconclusive"
```

## The result

| Result | When |
| --- | --- |
| `undefined` | The token has no KYI credential on-chain. That doesn't contradict anything: a token can pass KYI without one |
| `confirmed` | The credential and the identity are valid, at least one controlling wallet is valid now, and nothing contradicts them |
| `contradicted` | The credential, the identity, a wallet's document or a wallet's proof was checked and didn't hold |
| `inconclusive` | Nothing contradicts the credential, but something couldn't be checked, or no published wallet matches the chain now |

The report says what was checked:

| Field | What it covers |
| --- | --- |
| `ccid` | The token's [on-chain identity](/reference/glossary#ccid) |
| `credential` | The registry holds the credential and validates it now. It links to a document that this issuer signed, that is a KYI credential about this identity, and that is neither revoked nor suspended. `position` is the block that was read |
| `identity` | The identity's signed document holds, and the identity lists the token as one of its accounts |
| `controllers` | One check per proof that a published wallet controls this token, made like [`checkKyiVerification`](/sdk/report#checks) at `"now"`. A wallet whose own document can't be verified has `method: "document"` |

`credential` and `identity` have a `status`, a `reason` and `steps`, as in [Checking published data](/sdk/published-data#what-it-checks). If a chain has several credential registries, `credential` is the best result among them.

### Outdated wallets

A wallet can stay published after the chain has moved on: the token got a new owner, or a Safe changed its signers. Its proof still holds, but its `at.now` is `invalid`. That doesn't contradict the token. The report is `confirmed` if another wallet is valid now, and `inconclusive` if none is.

So `inconclusive` can also mean that control of the token moved to a wallet Bluprynt hasn't published. If that matters to you, look for an `invalid` `at.now` in `controllers`.

## When it's inconclusive

These reasons don't count against the token:

- `no document linked on-chain`: the credential was registered without a link to its document.
- `document is unsigned`: the document was published before Bluprynt signed them.
- `document <cid> not found`, `no document published` or `could not resolve <did>`: a document is missing, or not published yet.
- `token is not listed in the identity`: the token was registered before Bluprynt published identities, or its entry isn't published yet. A token whose entry was removed, or that is listed as a wallet, is `invalid`.
- `could not read the registry`: the credential registry's contract reverted.
- `evidence is malformed` or `not a CID: <link>`: something published can't be parsed.
- `controllers` is empty: no published wallet has a proof for this token.
- The wallet's proof has expired, or the SDK [can't read its authority](/reference/evm#authorities) on-chain.

The reasons of [`verifyCredential`](/sdk/published-data#what-it-checks) can appear too.

## Options

| Option | Default | Use |
| --- | --- | --- |
| `chains` | Required | Chain checkers. Only `evmKyi` reads KYI credentials today |
| `registries` | Required | The `data` of [`client.listRegistries()`](/sdk/api-client#list-registries) |
| `rpcUrls` | None | RPC endpoints by CAIP-2 ID. The token's chain needs one, and so does the chain of any transfer proof |
| `issuer` | `did:web:registry.bluprynt.com` | The one issuer to accept. Every document must be signed by it and served from its host |
| `resolveDid` | `did:web` over HTTPS | `(did) => Promise<document \| null>`, to cache DID documents |
| `fetch` | The global `fetch` | Fetches documents and status lists |

The call throws when it can't start or finish the reads: a malformed CAIP-19 ID, no checker or no ACE registries for the chain, or a failed RPC or document request.

## What it still trusts

- **The registry addresses.** The SDK reads the contracts you pass in `registries`. It doesn't check that they are Bluprynt's.
- **Bluprynt's host.** The chain shows that the credential was registered. The signing key, the documents and the status lists all come from the issuer's host, so this check is not independent of Bluprynt.
- **Your RPC.** On-chain facts are what it returned.
- **Some multisig authorities.** For a Safe that isn't the token's `owner()`, the SDK checks the Safe's owners and threshold, but not that the Safe controls the token. See [EVM checks](/reference/evm#authorities).

A document that names no status list can still be `valid`, but the SDK then can't tell whether it was revoked. KYI credentials Bluprynt issues now always name one.

It reads today's state only. It can't tell you whether the credential held at a past moment.
