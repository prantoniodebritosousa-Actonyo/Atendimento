import type { IncomingMessage, ServerResponse } from "node:http";
import { createApiApp } from "../_lib/apiApp.ts";

const app = createApiApp();

export default function handler(req: IncomingMessage, res: ServerResponse) {
  const rawUrl = req.url || "/";
  const parsed = new URL(rawUrl, "http://localhost");
  // Ensure Express always matches /api/whatsapp/webhook while keeping Meta query params
  req.url = `/api/whatsapp/webhook${parsed.search}`;
  return app(req as never, res as never);
}
