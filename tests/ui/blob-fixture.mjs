// Called only by the guarded E2E loopback listener. Never select a real store.
export async function seedBlobFixture(req, res) {
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req) {
      size += chunk.length;
      if (size > 5 * 1024 * 1024) { res.writeHead(413).end(); return; }
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    const store = globalThis[Symbol.for("realti.localBlobStore")];
    if (!(store?.objects instanceof Map) || typeof body.body !== "string" ||
      !/^homes\/[0-9a-f-]{36}\/[0-9a-f-]{36}$/i.test(body.key) ||
      !["image/jpeg", "image/png", "image/webp"].includes(body.contentType)) {
      res.writeHead(400).end(); return;
    }
    await store.put(body.key, Buffer.from(body.body, "base64"), body.contentType);
    res.writeHead(204).end();
  } catch { res.writeHead(400).end(); }
}
