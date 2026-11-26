import "server-only";

const bodyLimitBytes = 64 * 1024;

// Next represents an empty Node request with a non-null stream. Inspect bytes,
// refusing as soon as any arrive instead of trusting Content-Length.
export async function readEmptyBody(request: Request): Promise<{ ok: true } | { ok: false }> {
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  try {
    if (request.bodyUsed) return { ok: false };
    const body = request.body;
    if (!body) return { ok: true };
    reader = body.getReader();
    while (true) {
      const { done, value } = await reader.read();
      if (done) return { ok: true };
      if (value.byteLength) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
    }
  } catch {
    return { ok: false };
  } finally {
    reader?.releaseLock();
  }
}

// Count bytes from the stream: Content-Length is optional and untrusted.
export async function readApiJson(request: Request): Promise<{ ok: true; value: unknown } | { ok: false }> {
  if (!request.body) return { ok: false };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > bodyLimitBytes) {
        await reader.cancel().catch(() => {});
        return { ok: false };
      }
      chunks.push(value);
    }
    const bytes = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
    return { ok: true, value: JSON.parse(new TextDecoder().decode(bytes)) };
  } catch {
    return { ok: false };
  } finally {
    reader.releaseLock();
  }
}
