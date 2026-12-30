export function didWebHost(did: string): string | undefined {
  const [, host] = /^did:web:([^:#?/]+)/.exec(did) ?? [];
  return host && decodeURIComponent(host);
}

/** Reads one bit of a Bitstring Status List: multibase base64url, gzipped, most significant bit first. */
export async function bitAt(
  encodedList: string,
  index: number,
): Promise<boolean> {
  if (!encodedList.startsWith("u")) throw new Error("Not base64url");
  const base64 = encodedList.slice(1).replace(/-/g, "+").replace(/_/g, "/");
  const gzipped = Uint8Array.from(atob(base64), (c) => c.charCodeAt(0));
  const stream = new Blob([gzipped])
    .stream()
    .pipeThrough(new DecompressionStream("gzip"));
  const bytes = new Uint8Array(await new Response(stream).arrayBuffer());
  const byte = bytes[Math.floor(index / 8)];
  if (byte === undefined) throw new RangeError(`No status at index ${index}`);
  return (byte & (0x80 >> (index % 8))) !== 0;
}
