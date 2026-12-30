---
"@bluprynt/sdk-registry": minor
---

`verifyCredential` now reads the revocation and suspension lists a VC names. A revoked or suspended VC is `invalid`, and one that is neither can be `valid`, where before any VC with a `credentialStatus` was `unverifiable`. A VC signed only by a key its issuer has revoked is `unverifiable`.

Security: with a custom `resolveDid`, `verifyCredential` could accept a forged VC, if a DID document from another host claimed to be the issuer's. It now requires a DID document's `id` to be the DID it was resolved for. The default resolver was not affected.
