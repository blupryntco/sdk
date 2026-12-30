# @bluprynt/sdk-registry

> **Pre-alpha — not usable yet.** The API surface can change or disappear without notice. No
> support, no stability guarantees.

Read and verify what Bluprynt publishes: identities, credentials and attestations. Optional —
install it alongside [`@bluprynt/sdk`][sdk] only if you need it.

```sh
npm install @bluprynt/sdk-registry
```

```ts
import { fetchDocument, verifyCredential } from "@bluprynt/sdk-registry";

const credential = await fetchDocument("ipfs://bafkrei…");
if (credential) {
  const result = await verifyCredential(credential);
  result.status; // "valid" | "invalid" | "unverifiable"
}
```

`fetchDocument` gets a published document by its IPFS CID. It needs no API key.
It doesn't check that the content matches the CID, so compare the document's `id` and
`credentialSubject.id` with what you expect.

Everything Bluprynt publishes to IPFS is a W3C verifiable credential (VC). `verifyCredential`
tells whether one was really published by Bluprynt: it's well-formed, comes from an accepted
issuer (Bluprynt by default), and carries an `ecdsa-jcs-2019` proof by a key its issuer's
`did:web` document lists for assertions. It also reads the issuer's status lists, so a revoked or
suspended VC is `invalid`. See
[Checking published data](https://sdk.bluprynt.com/sdk/published-data).

`verifyKyiCredential` starts from a token instead: it reads the token's KYI credential on-chain and
follows it to the signed documents and the wallet that controls the token. EVM only. See
[Verifying a KYI credential](https://sdk.bluprynt.com/sdk/kyi-credential).

ESM + CJS, bundled types.

[sdk]: https://www.npmjs.com/package/@bluprynt/sdk
