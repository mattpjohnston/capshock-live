export const error = (message: string, status: number) =>
  Response.json({ error: message }, { status, headers: { "Cache-Control": "no-store" } });

const oversized = () => error("Request too large.", 413);

export async function rawBody(req: Request, limit: number): Promise<string | Response> {
  if (Number(req.headers.get("content-length")) > limit) return oversized();
  try {
    const reader = req.body?.getReader();
    if (!reader) return error("Missing request.", 400);
    const buffer = new Uint8Array(limit);
    let size = 0;
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      if (size + chunk.value.length > limit) {
        await reader.cancel();
        return oversized();
      }
      buffer.set(chunk.value, size);
      size += chunk.value.length;
    }
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(buffer.subarray(0, size));
  } catch {
    return error("Invalid request.", 400);
  }
}
