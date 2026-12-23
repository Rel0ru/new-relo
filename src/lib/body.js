// Read a request body as JSON, up to a size no real client of this site comes
// near. An unlimited read is memory and CPU any stranger can spend: Cloudflare
// passes on bodies of up to 100 MB (2026-12-23 audit, SEC-10). Throws a
// RangeError past the limit and a SyntaxError for a body that is not JSON.

export const BODY_MAX_BYTES = 64 * 1024;

export async function readJson(request, max = BODY_MAX_BYTES) {
  const chunks = [];
  let size = 0;
  const reader = request.body?.getReader();
  while (reader) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel();
      throw new RangeError(`body over ${max} bytes`);
    }
    chunks.push(value);
  }
  return JSON.parse(await new Blob(chunks).text());
}
