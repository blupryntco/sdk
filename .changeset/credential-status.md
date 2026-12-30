---
"@bluprynt/sdk-registry": minor
---

`verifyCredential` now reads the revocation and suspension lists a VC names. A revoked or suspended VC is `invalid`, and one that is neither can be `valid`, where before any VC with a `credentialStatus` was `unverifiable`. A VC signed by a key its issuer has revoked is `unverifiable`.
