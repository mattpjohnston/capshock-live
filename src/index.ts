export interface Env {}

export default {
  async fetch(request: Request, _env: Env, _ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);
    if (url.pathname === "/health") {
      return Response.json({ ok: true, service: "capshock-live" });
    }
    return new Response("CapShock Live — bootstrap", {
      status: 200,
      headers: { "content-type": "text/plain; charset=utf-8" },
    });
  },
};
