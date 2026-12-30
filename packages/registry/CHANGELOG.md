# @bluprynt/sdk-registry

## 0.2.0

### Minor Changes

- 5179337: `verifyCredential` now reads the revocation and suspension lists a VC names. A revoked or suspended VC is `invalid`, and one that is neither can be `valid`, where before any VC with a `credentialStatus` was `unverifiable`. A VC signed only by a key its issuer has revoked is `unverifiable`.

  Security: with a custom `resolveDid`, `verifyCredential` could accept a forged VC, if a DID document from another host claimed to be the issuer's. It now requires a DID document's `id` to be the DID it was resolved for. The default resolver was not affected.

- a6151a0: Add `fetchDocument(cid)`, which gets a document Bluprynt published to IPFS by its CID or `ipfs://` URI, without an API key.

## 0.1.0

### Minor Changes

- a70fc0a: Add `@bluprynt/sdk-registry` with `verifyCredential`: checks that a W3C verifiable credential is well-formed, comes from an accepted issuer, and carries an `ecdsa-jcs-2019` proof by a key its issuer's `did:web` document lists for assertions. `CheckStep.via` gains `"web"` for checks that resolve DIDs.

### Patch Changes

- Updated dependencies [a70fc0a]
- Updated dependencies [6659375]
  - @bluprynt/sdk-core@0.2.0
