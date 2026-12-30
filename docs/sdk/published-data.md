# Checking published data

Everything Bluprynt publishes to IPFS is a W3C [verifiable credential](https://www.w3.org/TR/vc-data-model-2.0/) (VC): identities, credentials, attestations, and whatever we publish next. A VC is a format, not a kind of data. Don't confuse it with a Bluprynt credential, such as a license or a disclosure, which is one of the things we publish *as* a VC.

Anyone can upload a lookalike document to IPFS. A VC carries what the lookalike can't: a proof, a signature by its issuer over everything in it. `verifyCredential` from `@bluprynt/sdk-registry` checks that proof, and so tells whether the data was really published by Bluprynt: it's well-formed, its issuer is one you accept, and it's signed by that issuer's key. It also reads the issuer's status lists, to tell whether the VC has been revoked or suspended since.

```sh
npm install @bluprynt/sdk-registry
```

```ts
import { verifyCredential } from "@bluprynt/sdk-registry";

const result = await verifyCredential(credential);

result.status; // "valid" | "invalid" | "unverifiable"
result.reason; // why, when not valid
result.steps; // each check, in order
```

`credential` is the parsed VC JSON from IPFS.

## Fetch a document

`fetchDocument` gets a document by its CID from Bluprynt's registry. It needs no API key and works in the browser.

```ts
import { fetchDocument, verifyCredential } from "@bluprynt/sdk-registry";

const credential = await fetchDocument("ipfs://bafkrei…");
if (credential) {
  const result = await verifyCredential(credential);
}
```

It takes a CID, bare or as `ipfs://<cid>`, and throws on anything else. The CID must be a CIDv0 (`Qm…`) or a CIDv1 in lowercase base32 (`b…`), without a path after it. It returns `undefined` when the registry doesn't have the document, and throws when the request fails. Set `baseUrl` to fetch from another registry, or `fetch` to use your own client. A document from another registry has another issuer, so pass that issuer in `issuers` when you verify it.

`fetchDocument` doesn't hash the document against its CID, so always pass the result to `verifyCredential`. That proves who signed the document, not that it's the one the CID names: compare its `id` and `credentialSubject.id` with what you expect. Documents published before Bluprynt signed them have no proof, and `verifyCredential` rejects them: nothing in the SDK vouches for their content.

## What it checks

The checks run in order. If one of the first three fails, the rest don't run.

| Step | Fails when |
| --- | --- |
| `credential is well-formed` | The VC doesn't follow the VC data model, or `now` falls outside `validFrom` / `validUntil` |
| `issuer is accepted` | `issuer` isn't one of `options.issuers` |
| `proof verifies` | The proof isn't an `ecdsa-jcs-2019` signature by a key the issuer's DID document lists under `assertionMethod`, or anything in the VC changed after signing |
| `credential is not suspended` | The VC's bit is set in the issuer's suspension list. A suspension can be lifted later |
| `credential is not revoked` | The VC's bit is set in the issuer's revocation list. A revocation is permanent |

The last two run only for the lists the VC names in `credentialStatus`. A VC that names none can still be `valid`, but the SDK then can't tell whether it was revoked. Each list is a signed VC too: it has to be on the issuer's own host and signed by the same issuer.

A failed step makes the result `invalid`, with `reason` set to `<step> failed`. A forged, altered, or foreign VC fails the same way.

The result is `unverifiable` when nothing failed but the SDK couldn't finish:

- `could not resolve <did>`: the issuer's DID document couldn't be fetched.
- `signing key is revoked`: the issuer has withdrawn the key that signed the VC. The signature checks out, but someone who stole the key could have made it.
- `could not read status list <url>`: the list couldn't be fetched, or isn't a list this issuer signed for this purpose.
- `credentialStatus not supported`: the VC has a status entry other than a one-bit `BitstringStatusListEntry` for revocation or suspension.

## Options

| Option | Default | Use |
| --- | --- | --- |
| `issuers` | `["did:web:registry.bluprynt.com"]` | Issuer DIDs you accept |
| `resolveDid` | `did:web` over HTTPS | `(did) => Promise<document \| null>`, to cache DID documents. To verify offline, set `fetch` too |
| `now` | The current time | The moment `validFrom` and `validUntil` are checked against |
| `fetch` | The global `fetch` | Fetches status lists |

Status lists only say what is true today. Setting `now` to a past moment doesn't tell you whether the VC was revoked or suspended then.

`did:web:registry.bluprynt.com` resolves to `https://registry.bluprynt.com/.well-known/did.json`. JSON-LD contexts are bundled with the SDK; verifying never fetches one.

## What it doesn't check

A valid result says Bluprynt published the data and that it wasn't changed. It doesn't say that the claims in it are true, or that its subject is the one you care about: compare `credentialSubject.id` yourself.
