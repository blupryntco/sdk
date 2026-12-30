// @bluprynt/sdk-registry — read and verify what Bluprynt publishes: identities, credentials, attestations.

export {
  DEFAULT_REGISTRY_URL,
  type FetchDocumentOptions,
  fetchDocument,
} from "./documents.js";
export {
  type KyiCredentialReport,
  type VerifyKyiCredentialOptions,
  verifyKyiCredential,
} from "./kyi-credential.js";
export {
  BLUPRYNT_ISSUER,
  type VerifyCredentialOptions,
  verifyCredential,
} from "./vc.js";
