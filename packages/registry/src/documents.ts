export const DEFAULT_REGISTRY_URL = "https://registry.bluprynt.com";

export interface FetchDocumentOptions {
  /** Registry to fetch from; defaults to Bluprynt's. */
  baseUrl?: string;
  fetch?: typeof fetch;
}

const CID = /^(Qm[1-9A-HJ-NP-Za-km-z]{44}|b[a-z2-7]{58,})$/;

const bareCid = (cid: string) => cid.replace(/^ipfs:\/\//, "");

export const isCid = (cid: string) => CID.test(bareCid(cid));

/** Fetches a document Bluprynt published to IPFS, by CID or `ipfs://` URI; undefined when the registry doesn't have it. */
export async function fetchDocument(
  cid: string,
  {
    baseUrl = DEFAULT_REGISTRY_URL,
    fetch = globalThis.fetch,
  }: FetchDocumentOptions = {},
): Promise<Record<string, unknown> | undefined> {
  if (!isCid(cid)) throw new Error(`Not a CID: ${cid}`);
  const response = await fetch(
    `${baseUrl.replace(/\/$/, "")}/documents/${bareCid(cid)}`,
  );
  if (response.status === 404) return undefined;
  if (!response.ok) {
    throw new Error(`Bluprynt registry responded ${response.status}`);
  }
  return (await response.json()) as Record<string, unknown>;
}
