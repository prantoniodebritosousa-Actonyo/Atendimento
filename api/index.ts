import type { IncomingMessage, ServerResponse } from "node:http";
import { createApiApp } from "./_lib/apiApp.ts";

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || "/";
  const parsed = new URL(rawUrl, "http://localhost");
  const forwardedPath = parsed.searchParams.get("__vercel_path");

  if (forwardedPath !== null) {
    parsed.searchParams.delete("__vercel_path");
    const cleanPath = forwardedPath.replace(/^\/+/, "");
    const search = parsed.searchParams.toString();
    req.url = `/api/${cleanPath}${search ? `?${search}` : ""}`;
  } else if (
    !parsed.pathname.startsWith("/api") &&
    !parsed.pathname.startsWith("/webhook")
  ) {
    req.url = `/api${parsed.pathname.startsWith("/") ? "" : "/"}${parsed.pathname}${parsed.search}`;
  }

  return app(req as never, res as never);
}
