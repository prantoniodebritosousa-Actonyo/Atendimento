import "dotenv/config";
import express, { type Response as ExpressResponse } from "express";
import dns from "node:dns/promises";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";

const WHATSAPP_INBOX_PATH = process.env.VERCEL
  ? path.join("/tmp", ".whatsapp-inbox.json")
  : path.join(process.cwd(), ".whatsapp-inbox.json");

const WHATSAPP_STATUS_PATH = process.env.VERCEL
  ? path.join("/tmp", ".whatsapp-statuses.json")
  : path.join(process.cwd(), ".whatsapp-statuses.json");

const WHATSAPP_META_PATH = process.env.VERCEL
  ? path.join("/tmp", ".whatsapp-meta.json")
  : path.join(process.cwd(), ".whatsapp-meta.json");

interface WhatsAppWebhookMeta {
  lastWebhookAt?: string;
}

function loadWhatsAppMeta(): WhatsAppWebhookMeta {
  try {
    if (!fs.existsSync(WHATSAPP_META_PATH)) return {};
    const parsed = JSON.parse(fs.readFileSync(WHATSAPP_META_PATH, "utf-8"));
    return parsed && typeof parsed === "object"
      ? (parsed as WhatsAppWebhookMeta)
      : {};
  } catch {
    return {};
  }
}

function saveWhatsAppMeta(meta: WhatsAppWebhookMeta): void {
  try {
    fs.writeFileSync(WHATSAPP_META_PATH, JSON.stringify(meta, null, 2), "utf-8");
  } catch {
    // ignore disk write issues gracefully
  }
}

export interface WhatsAppInboxEvent {
  id: string;
  fromDigits: string;
  contactName?: string;
  text: string;
  timestamp: string;
  receivedAt: string;
  mediaType?: string;
  mediaId?: string;
  mediaMimeType?: string;
}

export interface WhatsAppStatusEvent {
  wamid: string;
  recipientDigits: string;
  status: "accepted" | "sent" | "delivered" | "read" | "failed";
  timestamp: string;
  receivedAt: string;
  errorCode?: number;
  errorTitle?: string;
  errorMessage?: string;
}

function loadWhatsAppInbox(): WhatsAppInboxEvent[] {
  try {
    if (!fs.existsSync(WHATSAPP_INBOX_PATH)) return [];
    const raw = fs.readFileSync(WHATSAPP_INBOX_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WhatsAppInboxEvent[]) : [];
  } catch {
    return [];
  }
}

function saveWhatsAppInbox(items: WhatsAppInboxEvent[]): void {
  try {
    fs.writeFileSync(
      WHATSAPP_INBOX_PATH,
      JSON.stringify(items.slice(-500), null, 2),
      "utf-8"
    );
  } catch {
    // ignore disk write issues gracefully
  }
}

function loadWhatsAppStatuses(): WhatsAppStatusEvent[] {
  try {
    if (!fs.existsSync(WHATSAPP_STATUS_PATH)) return [];
    const raw = fs.readFileSync(WHATSAPP_STATUS_PATH, "utf-8");
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as WhatsAppStatusEvent[]) : [];
  } catch {
    return [];
  }
}

function saveWhatsAppStatuses(items: WhatsAppStatusEvent[]): void {
  try {
    fs.writeFileSync(
      WHATSAPP_STATUS_PATH,
      JSON.stringify(items.slice(-500), null, 2),
      "utf-8"
    );
  } catch {
    // ignore disk write issues gracefully
  }
}

function translateMetaWhatsAppError(
  code?: number,
  fallbackTitle?: string,
  fallbackDetails?: string
): string {
  switch (code) {
    case 131047:
      return "Janela de 24h fechada: o contato não respondeu seu número da API nas últimas 24h. Envie um modelo aprovado (template) ou abra no WA Business.";
    case 131030:
      return "Número não autorizado no modo de teste da Meta: adicione este telefone na lista de destinatários permitidos na Meta ou ative o número de produção.";
    case 131026:
      return "Mensagem não entregável: confira se o número tem WhatsApp, DDD e 9º dígito corretos, ou se o destinatário bloqueou a conta.";
    case 131042:
      return "Pendência de faturamento/pagamento na conta do WhatsApp Business na Meta.";
    case 131048:
      return "Limite de taxa de spam atingido pela conta na Meta. Aguarde antes de enviar novamente.";
    case 131051:
      return "Tipo de mensagem não suportado pela Meta para este destinatário.";
    case 131056:
      return "Muitas mensagens seguidas para o mesmo contato em pouco tempo.";
    case 130472:
      return "A Meta restringiu a entrega de marketing/teste para este número.";
    case 132000:
    case 132001:
      return "Modelo (template) não encontrado ou idioma diferente do aprovado na Meta.";
    case 132012:
    case 132018:
      return "Parâmetros do modelo (template) incorretos ou incompatíveis com o aprovado na Meta.";
    case 132015:
    case 132016:
      return "Modelo (template) pausado ou desativado pela Meta.";
    case 131000:
      return "Erro interno temporário da Meta ao entregar a mensagem.";
    case 131009:
      return "Parâmetro ou número de telefone inválido enviado à Meta.";
    case 133010:
      return "Número de telefone remetente ainda não registrado na Cloud API da Meta.";
    case 190:
      return "Token de acesso (WHATSAPP_ACCESS_TOKEN) expirado ou inválido na Meta.";
    case 100:
      return "Parâmetro inválido ou ID do número (WHATSAPP_PHONE_NUMBER_ID) incorreto.";
    default: {
      const detail = [fallbackTitle, fallbackDetails].filter(Boolean).join(" — ");
      return detail || "A Meta recusou a entrega da mensagem.";
    }
  }
}

function normalizeBrWhatsAppDigits(raw: string): string {
  const digits = raw.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12 && digits.length <= 13) {
    return digits;
  }
  if (digits.length >= 10 && digits.length <= 11) {
    return `55${digits}`;
  }
  return digits;
}

function getAiClient(): GoogleGenAI {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error(
      "GEMINI_API_KEY não configurada no servidor. Verifique as variáveis de ambiente."
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: {
      headers: {
        "User-Agent": "aistudio-build",
      },
    },
  });
}

function isPrivateOrReservedIp(ip: string): boolean {
  if (net.isIPv4(ip)) {
    const parts = ip.split(".").map(Number);
    if (parts.length !== 4 || parts.some((n) => Number.isNaN(n))) return true;
    const [a, b] = parts;
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a >= 224) return true;
    return false;
  }
  if (net.isIPv6(ip)) {
    const normalized = ip.toLowerCase();
    if (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fe80:") ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.") ||
      normalized.startsWith("::ffff:169.254.")
    ) {
      return true;
    }
    return false;
  }
  return true;
}

async function assertSafeExternalUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error("Link inválido. Informe uma URL completa começando com https://");
  }

  if (parsed.protocol !== "https:") {
    throw new Error("Apenas links seguros HTTPS são permitidos.");
  }

  const hostname = parsed.hostname.toLowerCase();
  if (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    throw new Error("Endereço de rede local não permitido.");
  }

  if (net.isIP(hostname) && isPrivateOrReservedIp(hostname)) {
    throw new Error("Endereço IP privado ou reservado não permitido.");
  }

  try {
    const resolved = await dns.lookup(hostname, { all: true });
    if (
      !resolved.length ||
      resolved.some((entry) => isPrivateOrReservedIp(entry.address))
    ) {
      throw new Error("Destino da URL resolve para um endereço não público.");
    }
  } catch (err) {
    if (err instanceof Error && err.message.includes("não público")) {
      throw err;
    }
    throw new Error("Não foi possível validar o domínio informado.");
  }

  return parsed;
}

function normalizeGoogleSheetsCsvUrl(parsed: URL): string {
  if (
    parsed.hostname === "docs.google.com" &&
    parsed.pathname.includes("/spreadsheets/d/")
  ) {
    const match = parsed.pathname.match(/\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
    if (match?.[1]) {
      const sheetId = match[1];
      if (parsed.pathname.includes("/d/e/")) {
        const out = new URL(parsed.toString());
        out.searchParams.set("output", "csv");
        out.searchParams.set("_cb", String(Date.now()));
        return out.toString();
      }
      const gidFromHash = parsed.hash.match(/gid=(\d+)/)?.[1];
      const gidFromQuery = parsed.searchParams.get("gid");
      const gid = gidFromQuery || gidFromHash;
      const exportUrl = new URL(
        `https://docs.google.com/spreadsheets/d/${sheetId}/export`
      );
      exportUrl.searchParams.set("format", "csv");
      if (gid) exportUrl.searchParams.set("gid", gid);
      exportUrl.searchParams.set("_cb", String(Date.now()));
      return exportUrl.toString();
    }
  }

  // Google Drive shared file links (Excel .xlsx or CSV stored in Drive)
  if (parsed.hostname === "drive.google.com") {
    const fileMatch = parsed.pathname.match(/\/file\/d\/([a-zA-Z0-9_-]+)/);
    const idFromQuery = parsed.searchParams.get("id");
    const fileId = fileMatch?.[1] || idFromQuery;
    if (fileId && /^[a-zA-Z0-9_-]+$/.test(fileId)) {
      const dlUrl = new URL("https://drive.google.com/uc");
      dlUrl.searchParams.set("export", "download");
      dlUrl.searchParams.set("id", fileId);
      dlUrl.searchParams.set("_cb", String(Date.now()));
      return dlUrl.toString();
    }
  }

  return parsed.toString();
}

function isTransientOverloadError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  return (
    msg.includes("503") ||
    msg.includes("502") ||
    msg.includes("504") ||
    msg.includes("500") ||
    msg.includes("408") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("DEADLINE_EXCEEDED") ||
    msg.includes("high demand") ||
    msg.includes("overloaded") ||
    msg.includes("429") ||
    msg.includes("ECONNRESET") ||
    msg.includes("ETIMEDOUT") ||
    msg.includes("timeout") ||
    msg.includes("fetch failed")
  );
}

function getHttpStatusForError(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (msg.includes("GEMINI_API_KEY") || msg.includes("403")) return 403;
  if (msg.includes("400") || msg.includes("INVALID_ARGUMENT")) return 400;
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) return 429;
  if (msg.includes("timeout") || msg.includes("DEADLINE_EXCEEDED")) return 504;
  return 503;
}

function formatFriendlyGeminiError(err: unknown, fallbackMsg: string): string {
  const msg = err instanceof Error ? err.message : String(err ?? "");
  if (
    msg.includes("timeout") ||
    msg.includes("DEADLINE_EXCEEDED") ||
    msg.includes("ETIMEDOUT")
  ) {
    return "A análise do print demorou além do limite. Tente novamente ou envie uma imagem recortada apenas com os cards.";
  }
  if (
    msg.includes("503") ||
    msg.includes("UNAVAILABLE") ||
    msg.includes("high demand")
  ) {
    return "O serviço de leitura está com alta demanda neste instante (503). Tente novamente em alguns segundos ou crie o card manualmente mantendo o print anexado.";
  }
  if (msg.includes("429") || msg.includes("RESOURCE_EXHAUSTED")) {
    return "Limite temporário de requisições atingido. Aguarde alguns instantes e tente novamente.";
  }
  if (msg.includes("API_KEY") || msg.includes("403")) {
    return "Chave da API Gemini ausente ou inválida nas variáveis de ambiente do servidor (GEMINI_API_KEY).";
  }
  return msg && !msg.trim().startsWith("{") ? msg : fallbackMsg;
}

function withTimeout<T>(
  promise: Promise<T>,
  timeoutMs: number,
  label: string
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`${label} timeout after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

type InteractionContentBlock =
  | { type: "text"; text: string }
  | { type: "image"; mime_type: string; data: string };

async function runFastVisionInteraction(
  ai: GoogleGenAI,
  params: {
    input: InteractionContentBlock[];
    schema: Record<string, unknown>;
    systemInstruction?: string;
  }
): Promise<string> {
  const attempts: Array<{
    model: string;
    thinkingLevel: "minimal" | "low";
    timeoutMs: number;
    delayMs: number;
  }> = [
    {
      model: "gemini-3.5-flash-lite",
      thinkingLevel: "minimal",
      timeoutMs: 22000,
      delayMs: 0,
    },
    {
      model: "gemini-4-hydrogen",
      thinkingLevel: "low",
      timeoutMs: 32000,
      delayMs: 250,
    },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      const interaction = await withTimeout(
        ai.interactions.create({
          model: attempt.model,
          input: params.input as never,
          ...(params.systemInstruction
            ? { system_instruction: params.systemInstruction }
            : {}),
          generation_config: {
            thinking_level: attempt.thinkingLevel,
          },
          response_format: {
            type: "text",
            mime_type: "application/json",
            schema: params.schema,
          },
          store: false,
        }),
        attempt.timeoutMs,
        `Gemini (${attempt.model})`
      );

      const text = interaction.output_text?.trim();
      if (!text) {
        throw new Error(`Resposta vazia do modelo ${attempt.model}`);
      }
      return text;
    } catch (err) {
      lastError = err;
      if (!isTransientOverloadError(err)) {
        if (attempt.model === "gemini-3.5-flash-lite") {
          console.warn(
            `Fallback from ${attempt.model}:`,
            err instanceof Error ? err.message : err
          );
          continue;
        }
        throw err;
      }
      console.warn(
        `Transient Gemini error on ${attempt.model}:`,
        err instanceof Error ? err.message : err
      );
    }
  }
  throw lastError;
}

async function generateWithRetryAndFallback(
  ai: GoogleGenAI,
  request: {
    contents: unknown;
    config?: Record<string, unknown>;
    fallbackConfig?: Record<string, unknown>;
  }
) {
  const attempts: Array<{
    model: string;
    useFallbackConfig: boolean;
    delayMs: number;
  }> = [
    { model: "gemini-4-hydrogen", useFallbackConfig: false, delayMs: 0 },
    { model: "gemini-3.5-flash-lite", useFallbackConfig: true, delayMs: 250 },
    { model: "gemini-3.5-flash-lite", useFallbackConfig: true, delayMs: 900 },
  ];

  let lastError: unknown;
  for (const attempt of attempts) {
    if (attempt.delayMs > 0) {
      await new Promise((r) => setTimeout(r, attempt.delayMs));
    }
    try {
      const baseCfg = attempt.useFallbackConfig
        ? request.fallbackConfig ?? request.config ?? {}
        : request.config ?? {};
      const cfg = { ...baseCfg };
      if (attempt.model === "gemini-3.5-flash-lite") {
        delete cfg.thinkingConfig;
      }
      return await ai.models.generateContent({
        model: attempt.model,
        contents: request.contents as never,
        config: cfg as never,
      });
    } catch (err) {
      lastError = err;
      if (!isTransientOverloadError(err)) {
        throw err;
      }
      console.warn(
        `Transient Gemini error on ${attempt.model} (fallback=${attempt.useFallbackConfig}):`,
        err instanceof Error ? err.message : err
      );
    }
  }
  throw lastError;
}

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw
    .replace(/^```json\s*/i, "")
    .replace(/^```\s*/i, "")
    .replace(/```\s*$/i, "")
    .trim();

  try {
    return JSON.parse(cleaned) as Record<string, unknown>;
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start !== -1 && end > start) {
      return JSON.parse(cleaned.slice(start, end + 1)) as Record<string, unknown>;
    }
    throw new Error("Resposta em formato inesperado ao analisar os dados.");
  }
}

export function createApiApp(): express.Express {
  const app = express();

  app.use(express.json({ limit: "25mb" }));

  // 1. Screenshot OCR + Vision extraction via Gemini
  app.post("/api/analyze-screenshot", async (req, res) => {
    try {
      const { imageBase64, mimeType } = req.body ?? {};
      if (typeof imageBase64 !== "string" || !imageBase64.trim()) {
        res.status(400).json({ error: "Imagem não enviada." });
        return;
      }

      const allowedMimes = new Set([
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/webp",
      ]);
      const normalizedMime =
        typeof mimeType === "string" && allowedMimes.has(mimeType.toLowerCase())
          ? mimeType.toLowerCase() === "image/jpg"
            ? "image/jpeg"
            : mimeType.toLowerCase()
          : "image/png";

      const base64Data = imageBase64.replace(
        /^data:image\/[a-zA-Z+]+;base64,/,
        ""
      );
      if (base64Data.length > 24_000_000) {
        res
          .status(400)
          .json({ error: "Imagem muito grande. Envie um arquivo de até 18 MB." });
        return;
      }

      const ai = getAiClient();

      const prompt = `Analise este print de atendimento online (como cards do "Bot Universal", mensagens do WhatsApp ou formulários de atendimento no Estado de São Paulo / Bloco Bauru).
ATENÇÃO: O print pode conter apenas UM card/pessoa OU ser um print estendido/longo contendo VÁRIOS cards de atendimento em sequência.
Extraia TODOS os cards de atendimento visíveis na imagem, na ordem de cima para baixo, sem misturar os dados de uma pessoa com outra.

Para cada atendimento encontrado, extraia com precisão apenas o que está visível:
- name: Nome da pessoa (campo "Nome:" no card ou nome do contato).
- phone: Telefone / WhatsApp da pessoa (campo "Telefone:", ex.: +5561982850469).
- theme: Tema ou assunto (campo "Tema:", ex.: Apoio emocional).
- city: Cidade / UF (campo "Cidade:", ex.: Itaí - SP ou Bauru - SP).
- neighborhood: Bairro visível no endereço (ex.: Centro, Vila Sta Terezinha).
- address: Endereço / Rua / Número (campo "Endereço:", ex.: Rua Expedicionário, 1381 - Centro).
- cep: CEP se visível (ex.: 17035-893).
- location: Localização completa combinando endereço, bairro e cidade (ex.: "Rua Expedicionário, 1381 - Centro, Itaí - SP").
- summary: Motivo, pedido de oração ou resumo da necessidade (se houver conversa, resuma em 1 a 4 frases; se for card do Bot Universal apenas com Tema e localidade, escreva ex.: "Atendimento recebido pelo Bot Universal — Tema: Apoio emocional").
- notes: Detalhes adicionais visíveis neste card (ex.: horário da mensagem no WhatsApp, observação).

Se algum campo não estiver visível em determinado card, retorne "".`;

      const outputText = await runFastVisionInteraction(ai, {
        input: [
          {
            type: "image",
            mime_type: normalizedMime,
            data: base64Data,
          },
          { type: "text", text: prompt },
        ],
        schema: {
          type: "object",
          properties: {
            cards: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  name: { type: "string" },
                  phone: { type: "string" },
                  theme: { type: "string" },
                  city: { type: "string" },
                  neighborhood: { type: "string" },
                  address: { type: "string" },
                  cep: { type: "string" },
                  location: { type: "string" },
                  summary: { type: "string" },
                  notes: { type: "string" },
                },
                required: [
                  "name",
                  "phone",
                  "theme",
                  "city",
                  "neighborhood",
                  "address",
                  "cep",
                  "location",
                  "summary",
                  "notes",
                ],
              },
            },
          },
          required: ["cards"],
        },
      });

      const parsed = extractJsonObject(outputText);
      const rawCards = Array.isArray(parsed.cards) ? parsed.cards : [];
      const cards = rawCards.map((c) => {
        const item = (c ?? {}) as Record<string, unknown>;
        const city = String(item.city ?? "").trim();
        const neighborhood = String(item.neighborhood ?? "").trim();
        const address = String(item.address ?? "").trim();
        const cep = String(item.cep ?? "").trim();
        const theme = String(item.theme ?? "").trim();
        const rawLoc = String(item.location ?? "").trim();
        const rawSummary = String(item.summary ?? "").trim();
        const combinedLocation =
          rawLoc ||
          [address, neighborhood, city, cep].filter(Boolean).join(", ");
        const finalSummary =
          rawSummary ||
          (theme ? `Atendimento recebido pelo Bot Universal — Tema: ${theme}` : "");
        return {
          name: String(item.name ?? "").trim(),
          phone: String(item.phone ?? "").trim(),
          theme,
          city,
          neighborhood,
          address,
          cep,
          location: combinedLocation,
          summary: finalSummary,
          notes: String(item.notes ?? "").trim(),
        };
      });

      if (cards.length === 0) {
        cards.push({
          name: String(parsed.name ?? "").trim(),
          phone: String(parsed.phone ?? "").trim(),
          theme: String(parsed.theme ?? "").trim(),
          city: String(parsed.city ?? "").trim(),
          neighborhood: String(parsed.neighborhood ?? "").trim(),
          address: String(parsed.address ?? "").trim(),
          cep: String(parsed.cep ?? "").trim(),
          location: String(parsed.location ?? "").trim(),
          summary: String(parsed.summary ?? "").trim(),
          notes: String(parsed.notes ?? "").trim(),
        });
      }

      res.json({
        cards,
        name: cards[0].name,
        phone: cards[0].phone,
        city: cards[0].city,
        neighborhood: cards[0].neighborhood,
        address: cards[0].address,
        cep: cards[0].cep,
        location: cards[0].location,
        summary: cards[0].summary,
        notes: cards[0].notes,
      });
    } catch (err) {
      console.error("Error analyzing screenshot:", err);
      res.status(getHttpStatusForError(err)).json({
        error: formatFriendlyGeminiError(err, "Falha ao analisar a imagem."),
      });
    }
  });

  // 1b. Organize & Auto-Generate Etapa 4 Attendance Report
  app.post("/api/organize-report", async (req, res) => {
    try {
      const { imageBase64, mimeType, rawText, context, mode } = req.body ?? {};
      const hasImage =
        typeof imageBase64 === "string" && imageBase64.trim().length > 0;
      const hasRawText =
        typeof rawText === "string" && rawText.trim().length > 0;
      const ctxObj = (context && typeof context === "object"
        ? context
        : {}) as Record<string, unknown>;

      const hasContextData = Boolean(
        String(ctxObj.personTranscript ?? "").trim() ||
          String(ctxObj.pastorTranscript ?? "").trim() ||
          String(ctxObj.pastorReport ?? "").trim() ||
          String(ctxObj.userNotes ?? "").trim() ||
          String(ctxObj.initialSummary ?? "").trim() ||
          String(ctxObj.personName ?? "").trim() ||
          String(ctxObj.churchName ?? "").trim()
      );

      if (!hasImage && !hasRawText && !hasContextData) {
        res.status(400).json({
          error:
            "Preencha os dados ou tenha mensagens na conversa antes de gerar o relato automático.",
        });
        return;
      }

      const ai = getAiClient();
      const inputBlocks: InteractionContentBlock[] = [];

      if (hasImage) {
        const allowedMimes = new Set([
          "image/png",
          "image/jpeg",
          "image/jpg",
          "image/webp",
        ]);
        const normalizedMime =
          typeof mimeType === "string" && allowedMimes.has(mimeType.toLowerCase())
            ? mimeType.toLowerCase() === "image/jpg"
              ? "image/jpeg"
              : mimeType.toLowerCase()
            : "image/png";
        const base64Data = imageBase64.replace(
          /^data:image\/[a-zA-Z+]+;base64,/,
          ""
        );
        if (base64Data.length > 24_000_000) {
          res.status(400).json({
            error: "Imagem muito grande. Envie um arquivo de até 18 MB.",
          });
          return;
        }
        inputBlocks.push({
          type: "image",
          mime_type: normalizedMime,
          data: base64Data,
        });
      }

      const hasPhoto = Boolean(ctxObj.hasPhoto);
      const personTranscript = String(ctxObj.personTranscript ?? "")
        .trim()
        .slice(0, 8000);
      const pastorTranscript = String(ctxObj.pastorTranscript ?? "")
        .trim()
        .slice(0, 8000);
      const pastorReportRaw = String(ctxObj.pastorReport ?? "")
        .trim()
        .slice(0, 4000);
      const userNotes = String(ctxObj.userNotes ?? "")
        .trim()
        .slice(0, 4000);

      const contextLines = [
        ctxObj.personName ? `Pessoa: ${String(ctxObj.personName)}` : "",
        ctxObj.personPhone ? `Telefone: ${String(ctxObj.personPhone)}` : "",
        ctxObj.cityNeighborhood
          ? `Localidade: ${String(ctxObj.cityNeighborhood)}`
          : "",
        ctxObj.churchName ? `Igreja indicada: ${String(ctxObj.churchName)}` : "",
        ctxObj.pastorName ? `Pastor responsável: ${String(ctxObj.pastorName)}` : "",
        ctxObj.status ? `Status atual no app: ${String(ctxObj.status)}` : "",
        ctxObj.initialSummary
          ? `Motivo/Pedido inicial: ${String(ctxObj.initialSummary)}`
          : "",
        `Foto do atendimento anexada: ${hasPhoto ? "SIM" : "NÃO"}`,
      ]
        .filter(Boolean)
        .join("\n");

      const prompt = `Você é o redator oficial de relatos de atendimento do Bloco Bauru (Igreja Universal).
Modo solicitado: ${mode === "refine" ? "refinar o relato com base no que o pastor relatou e nas observações do atendente" : "gerar relato automático completo analisando tudo o que aconteceu no atendimento"}.

DADOS DO ATENDIMENTO:
${contextLines}

${personTranscript ? `HISTÓRICO DA CONVERSA COM A PESSOA:\n"""\n${personTranscript}\n"""\n` : "HISTÓRICO DA CONVERSA COM A PESSOA: (nenhuma mensagem registrada)\n"}
${pastorTranscript ? `HISTÓRICO DA CONVERSA COM O PASTOR:\n"""\n${pastorTranscript}\n"""\n` : "HISTÓRICO DA CONVERSA COM O PASTOR: (nenhuma mensagem registrada)\n"}
${pastorReportRaw ? `RELATO DIRETO DO PASTOR:\n"""\n${pastorReportRaw}\n"""\n` : ""}
${userNotes ? `OBSERVAÇÃO / RASCUNHO DO ATENDENTE:\n"""\n${userNotes}\n"""\n` : ""}
${hasRawText ? `TEXTO EXTRA COLADO:\n"""\n${String(rawText).slice(0, 6000)}\n"""\n` : ""}

INSTRUÇÕES IMPORTANTES:
1. Classifique corretamente o desfecho real (outcome):
   - "atendido": se o pastor confirmou que a pessoa compareceu / foi atendida (ou o atendente escreveu isso).
   - "encaminhado_outro_estado": se a pessoa mora/estará em outro estado ou fora da área de atendimento e foi encaminhada.
   - "nao_respondeu": se o atendente enviou mensagem(ns) para a pessoa e ela não respondeu / não retornou.
   - "agendado": se a pessoa confirmou dia/horário para ir à igreja, mas ainda não há confirmação de que já foi atendida.
   - "aguardando_pastor": se o pastor já foi acionado e ainda não retornou com o relato/foto.
   - "em_andamento": outros casos em conversa/triagem.
2. Escreva summary em português claro, respeitoso, direto e natural (2 a 4 frases), pronto para o relatório oficial:
   - Informe claramente o que aconteceu (se foi atendida, encaminhada para outro estado, não respondeu, agendada, ou aguardando retorno do pastor).
   - Se foi atendida, incorpore de forma fiel e bem escrita tudo o que o pastor relatou (sem inventar fatos).
   - Se o atendente escreveu uma observação/rascunho, refine e incorpore com boa redação.
   - Não repita telefone ou data dentro de summary pois esses campos já aparecem no cabeçalho do relato.
3. Em pastorHighlights, entregue apenas o texto refinado/bem escrito do que o pastor relatou sobre o atendimento (ou "" se o pastor não relatou nada ainda).
4. Em photoNote:
   - Se hasPhoto for true: "Foto do atendimento anexada."
   - Se outcome for "atendido" e hasPhoto for false: "Pendente — anexar a foto do atendimento."
   - Nos demais casos sem foto: "Não aplicável / aguardando."
5. Nunca invente fatos, nomes, horários, estados ou relatos que não estejam nos dados acima.

Retorne apenas o JSON no formato solicitado.`;

      inputBlocks.push({ type: "text", text: prompt });

      const outputText = await runFastVisionInteraction(ai, {
        input: inputBlocks,
        schema: {
          type: "object",
          properties: {
            outcome: { type: "string" },
            outcomeLabel: { type: "string" },
            summary: { type: "string" },
            pastorHighlights: { type: "string" },
            photoNote: { type: "string" },
            detectedPersonName: { type: "string" },
            detectedPhone: { type: "string" },
            detectedCityNeighborhood: { type: "string" },
            suggestedStatus: { type: "string" },
          },
          required: [
            "outcome",
            "outcomeLabel",
            "summary",
            "pastorHighlights",
            "photoNote",
            "detectedPersonName",
            "detectedPhone",
            "detectedCityNeighborhood",
            "suggestedStatus",
          ],
        },
      });

      const parsed = extractJsonObject(outputText);
      res.json({
        outcome: String(parsed.outcome ?? "").trim(),
        outcomeLabel: String(parsed.outcomeLabel ?? "").trim(),
        summary: String(parsed.summary ?? "").trim(),
        pastorHighlights: String(parsed.pastorHighlights ?? "").trim(),
        photoNote: String(parsed.photoNote ?? "").trim(),
        detectedPersonName: String(parsed.detectedPersonName ?? "").trim(),
        detectedPhone: String(parsed.detectedPhone ?? "").trim(),
        detectedCityNeighborhood: String(
          parsed.detectedCityNeighborhood ?? ""
        ).trim(),
        suggestedStatus: String(parsed.suggestedStatus ?? "").trim(),
      });
    } catch (err) {
      console.error("Error organizing report:", err);
      res.status(getHttpStatusForError(err)).json({
        error: formatFriendlyGeminiError(
          err,
          "Não foi possível gerar o relato automático no momento."
        ),
      });
    }
  });

  // 2. Find nearest Igreja Universal in São Paulo state + meeting schedules
  app.post("/api/find-church", async (req, res) => {
    try {
      const { location, churchesUrl, customCatalogText } = req.body ?? {};
      if (typeof location !== "string" || !location.trim()) {
        res.status(400).json({
          error:
            "Informe a cidade, bairro ou endereço da pessoa antes de buscar a igreja.",
        });
        return;
      }

      const trimmedLocation = location.trim().slice(0, 220);
      let validatedUrl = "https://www.universal.org/localizar/";
      if (typeof churchesUrl === "string" && churchesUrl.trim()) {
        const safeUrl = await assertSafeExternalUrl(churchesUrl.trim());
        validatedUrl = safeUrl.toString();
      }

      const catalogSnippet =
        typeof customCatalogText === "string" && customCatalogText.trim()
          ? `\n\nCatálogo/texto adicional de endereços e horários fornecido pela equipe:\n${customCatalogText
              .trim()
              .slice(0, 12000)}`
          : "";

      const ai = getAiClient();

      const prompt = `Você auxilia voluntários a encaminhar pessoas no Estado de São Paulo para a unidade mais próxima da Igreja Universal do Reino de Deus (IURD).

Localização / endereço da pessoa: "${trimmedLocation}" (Estado de São Paulo, Brasil).
Link oficial de localização configurado: ${validatedUrl}${catalogSnippet}

Tarefas:
1. Consulte o link configurado (${validatedUrl}) e faça busca na web (incluindo site:universal.org) para localizar a Igreja Universal do Reino de Deus mais próxima do endereço/cidade "${trimmedLocation}" no Estado de São Paulo.
2. Obtenha o nome da unidade/igreja, endereço completo (rua, número, bairro, cidade - SP) e a grade de horários das reuniões/cultos durante o dia (manhã, tarde e noite) ao longo da semana.
3. Os atendimentos presenciais acontecem nos intervalos ENTRE os horários de cultos durante o dia. Para cada reunião encontrada, informe o dia da semana ("Segunda", "Terça", "Quarta", "Quinta", "Sexta", "Sábado", "Domingo" ou "Todos os dias"), horário de início ("HH:MM") e horário de término estimado ("HH:MM" — se o site informar apenas o horário de início, considere duração padrão de 01h30min para cada culto e indique na observação que o término foi estimado).

Retorne EXCLUSIVAMENTE um objeto JSON válido neste formato (sem texto fora do JSON):
{
  "churchName": "Nome completo da unidade da Universal",
  "neighborhoodOrCity": "Bairro / Cidade - SP",
  "fullAddress": "Endereço completo com número, bairro, cidade - SP",
  "distanceNote": "Breve nota explicando por que é a unidade mais próxima de ${trimmedLocation}",
  "referenceLink": "URL oficial ou fonte encontrada",
  "scheduleSummary": "Resumo dos horários principais das reuniões e observações",
  "meetings": [
    {
      "day": "Segunda",
      "startTime": "07:00",
      "endTime": "08:30",
      "title": "Reunião / Culto"
    }
  ]
}`;

      const churchFallbackSchema = {
        type: Type.OBJECT,
        properties: {
          churchName: { type: Type.STRING },
          neighborhoodOrCity: { type: Type.STRING },
          fullAddress: { type: Type.STRING },
          distanceNote: { type: Type.STRING },
          referenceLink: { type: Type.STRING },
          scheduleSummary: { type: Type.STRING },
          meetings: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                day: { type: Type.STRING },
                startTime: { type: Type.STRING },
                endTime: { type: Type.STRING },
                title: { type: Type.STRING },
              },
              required: ["day", "startTime", "endTime", "title"],
            },
          },
        },
        required: [
          "churchName",
          "neighborhoodOrCity",
          "fullAddress",
          "distanceNote",
          "referenceLink",
          "scheduleSummary",
          "meetings",
        ],
      };

      const response = await generateWithRetryAndFallback(ai, {
        contents: prompt,
        config: {
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
          tools: [{ googleSearch: {} }, { urlContext: {} }],
        },
        fallbackConfig: {
          responseMimeType: "application/json",
          responseSchema: churchFallbackSchema,
        },
      });

      const rawText = response.text ?? "";
      const parsed = extractJsonObject(rawText);

      const groundingChunks =
        response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const sources = groundingChunks
        .map((chunk) => {
          const web = (chunk as { web?: { uri?: string; title?: string } }).web;
          if (
            web?.uri &&
            (web.uri.startsWith("https://") || web.uri.startsWith("http://"))
          ) {
            return { uri: web.uri, title: web.title || web.uri };
          }
          return null;
        })
        .filter((s): s is { uri: string; title: string } => Boolean(s));

      const rawMeetings = Array.isArray(parsed.meetings) ? parsed.meetings : [];
      const meetings = rawMeetings
        .map((m) => {
          const item = m as Record<string, unknown>;
          return {
            day: String(item.day ?? "Segunda").trim(),
            startTime: String(item.startTime ?? "").trim(),
            endTime: String(item.endTime ?? "").trim(),
            title: String(item.title ?? "Reunião").trim(),
          };
        })
        .filter((m) => /^\d{1,2}:\d{2}$/.test(m.startTime));

      res.json({
        churchName: String(parsed.churchName ?? "").trim(),
        neighborhoodOrCity: String(parsed.neighborhoodOrCity ?? "").trim(),
        fullAddress: String(parsed.fullAddress ?? "").trim(),
        distanceNote: String(parsed.distanceNote ?? "").trim(),
        referenceLink: String(parsed.referenceLink ?? validatedUrl).trim(),
        scheduleSummary: String(parsed.scheduleSummary ?? "").trim(),
        meetings,
        sources,
      });
    } catch (err) {
      console.error("Error finding church:", err);
      res.status(503).json({
        error: formatFriendlyGeminiError(
          err,
          "Não foi possível consultar a igreja mais próxima no momento."
        ),
      });
    }
  });

  // 3. Fetch shared Google Sheet / CSV URL safely
  app.post("/api/fetch-sheet", async (req, res) => {
    try {
      const { url } = req.body ?? {};
      if (typeof url !== "string" || !url.trim()) {
        res.status(400).json({ error: "Informe o link da planilha." });
        return;
      }

      const parsed = await assertSafeExternalUrl(url);
      const targetUrl = normalizeGoogleSheetsCsvUrl(parsed);
      const finalParsed = await assertSafeExternalUrl(targetUrl);

      let currentUrl = finalParsed.toString();
      let fetchRes: Response | null = null;
      for (let hop = 0; hop < 4; hop++) {
        await assertSafeExternalUrl(currentUrl);
        fetchRes = await fetch(currentUrl, {
          headers: {
            Accept:
              "text/csv,text/tab-separated-values,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;q=0.9,*/*;q=0.8",
            "User-Agent": "Atendimento-SP-SheetSync/1.0",
            "Cache-Control": "no-cache, no-store, must-revalidate",
            Pragma: "no-cache",
          },
          redirect: "manual",
          signal: AbortSignal.timeout(12000),
        });
        if (
          fetchRes.status >= 300 &&
          fetchRes.status < 400 &&
          fetchRes.headers.get("location")
        ) {
          currentUrl = new URL(
            fetchRes.headers.get("location")!,
            currentUrl
          ).toString();
          continue;
        }
        break;
      }

      if (!fetchRes || !fetchRes.ok) {
        const statusCode = fetchRes?.status ?? 400;
        res.status(400).json({
          error: `Não foi possível acessar a planilha (código ${statusCode}). Verifique se o compartilhamento está público ("Qualquer pessoa com o link").`,
        });
        return;
      }

      const contentType = (fetchRes.headers.get("content-type") ?? "").toLowerCase();
      const buffer = Buffer.from(await fetchRes.arrayBuffer());

      if (buffer.byteLength > 5_000_000) {
        res.status(400).json({ error: "Planilha excede o limite de 5 MB." });
        return;
      }

      res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate, proxy-revalidate");
      res.setHeader("Pragma", "no-cache");
      res.setHeader("Expires", "0");

      const isZipXlsx =
        contentType.includes("spreadsheetml") ||
        contentType.includes("ms-excel") ||
        (buffer.byteLength >= 4 &&
          buffer[0] === 0x50 &&
          buffer[1] === 0x4b &&
          buffer[2] === 0x03 &&
          buffer[3] === 0x04);

      if (isZipXlsx) {
        res.json({
          format: "xlsx_base64",
          base64: buffer.toString("base64"),
          resolvedUrl: finalParsed.toString(),
        });
        return;
      }

      const text = buffer.toString("utf8");

      if (
        contentType.includes("text/html") &&
        (text.includes("accounts.google.com") || text.includes("<html"))
      ) {
        res.status(400).json({
          error:
            "A planilha do Google Sheets parece estar privada ou exige login. Altere o compartilhamento para 'Qualquer pessoa com o link pode ver' ou copie as linhas e cole na opção 'Colar Tabela'.",
        });
        return;
      }

      res.json({
        format: "csv",
        rawText: text,
        resolvedUrl: finalParsed.toString(),
      });
    } catch (err) {
      console.error("Error fetching sheet:", err);
      const message =
        err instanceof Error ? err.message : "Erro ao importar a planilha.";
      res.status(400).json({ error: message });
    }
  });

  // 4. WhatsApp Business Cloud API + Webhook Inbox + Real-time SSE Stream
  const inboxEvents: WhatsAppInboxEvent[] = loadWhatsAppInbox();
  const inboxIds = new Set(inboxEvents.map((e) => e.id));
  const statusEvents: WhatsAppStatusEvent[] = loadWhatsAppStatuses();
  const sseClients = new Set<ExpressResponse>();

  const broadcastSsePayload = (payloadObj: Record<string, unknown>) => {
    const payload = `data: ${JSON.stringify(payloadObj)}\n\n`;
    for (const client of sseClients) {
      try {
        client.write(payload);
      } catch {
        sseClients.delete(client);
      }
    }
  };

  const broadcastInboxEvent = (evt: WhatsAppInboxEvent) => {
    broadcastSsePayload({ eventType: "message", ...evt });
  };

  const broadcastStatusEvent = (evt: WhatsAppStatusEvent) => {
    broadcastSsePayload({ eventType: "status", ...evt });
  };

  const STATUS_RANK: Record<WhatsAppStatusEvent["status"], number> = {
    accepted: 1,
    sent: 2,
    delivered: 3,
    read: 4,
    failed: 5,
  };

  let webhookMeta: WhatsAppWebhookMeta = loadWhatsAppMeta();

  const syncInboxFromDisk = (): WhatsAppInboxEvent[] => {
    const diskEvents = loadWhatsAppInbox();
    const byId = new Map<string, WhatsAppInboxEvent>();
    for (const evt of [...diskEvents, ...inboxEvents]) {
      if (evt?.id) byId.set(evt.id, evt);
    }
    const merged = Array.from(byId.values()).sort((a, b) => {
      const ta = new Date(a.timestamp || a.receivedAt).getTime() || 0;
      const tb = new Date(b.timestamp || b.receivedAt).getTime() || 0;
      return ta - tb;
    });
    inboxEvents.length = 0;
    inboxIds.clear();
    for (const evt of merged.slice(-500)) {
      inboxEvents.push(evt);
      inboxIds.add(evt.id);
    }
    return inboxEvents;
  };

  const syncStatusesFromDisk = (): WhatsAppStatusEvent[] => {
    const diskStatuses = loadWhatsAppStatuses();
    const byWamid = new Map<string, WhatsAppStatusEvent>();
    for (const st of [...diskStatuses, ...statusEvents]) {
      if (!st?.wamid) continue;
      const prev = byWamid.get(st.wamid);
      if (!prev || STATUS_RANK[st.status] >= STATUS_RANK[prev.status]) {
        byWamid.set(st.wamid, st);
      }
    }
    const merged = Array.from(byWamid.values()).slice(-500);
    statusEvents.length = 0;
    statusEvents.push(...merged);
    return statusEvents;
  };

  const upsertStatusEvent = (evt: WhatsAppStatusEvent) => {
    const idx = statusEvents.findIndex((s) => s.wamid === evt.wamid);
    if (idx >= 0) {
      const prev = statusEvents[idx];
      if (STATUS_RANK[evt.status] >= STATUS_RANK[prev.status]) {
        statusEvents[idx] = evt;
      } else {
        return;
      }
    } else {
      statusEvents.push(evt);
      if (statusEvents.length > 500) {
        statusEvents.shift();
      }
    }
    broadcastStatusEvent(evt);
  };

  const getWhatsAppVerifyToken = (): string =>
    (
      process.env.WHATSAPP_WEBHOOK_VERIFY_TOKEN ||
      process.env.WHATSAPP_VERIFY_TOKEN ||
      process.env.WEBHOOK_VERIFY_TOKEN ||
      process.env.VERIFY_TOKEN ||
      ""
    ).trim();

  app.get("/api/whatsapp/status", (_req, res) => {
    const hasToken = Boolean(process.env.WHATSAPP_ACCESS_TOKEN?.trim());
    const hasPhoneId = Boolean(process.env.WHATSAPP_PHONE_NUMBER_ID?.trim());
    const hasVerifyToken = Boolean(getWhatsAppVerifyToken());
    res.setHeader(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, proxy-revalidate"
    );
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.json({
      configured: hasToken && hasPhoneId,
      webhookConfigured: hasVerifyToken,
      hasAccessToken: hasToken,
      hasPhoneNumberId: hasPhoneId,
    });
  });

  app.get("/api/whatsapp/diagnostics", async (_req, res) => {
    const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
    const mergedStatuses = syncStatusesFromDisk();
    const mergedInbox = syncInboxFromDisk();
    const diskMeta = loadWhatsAppMeta();
    const lastWebhookAt = diskMeta.lastWebhookAt || webhookMeta.lastWebhookAt;
    const recentInbox = mergedInbox
      .slice(-15)
      .reverse()
      .map((m) => ({
        id: m.id,
        fromDigits: m.fromDigits,
        contactName: m.contactName,
        text: m.text,
        timestamp: m.timestamp,
        receivedAt: m.receivedAt,
      }));

    if (!token || !phoneNumberId) {
      res.status(200).json({
        ok: false,
        error: "WHATSAPP_ACCESS_TOKEN ou WHATSAPP_PHONE_NUMBER_ID ausente no servidor.",
        recentStatuses: mergedStatuses.slice(-15).reverse(),
        recentInboxCount: mergedInbox.length,
        lastWebhookAt,
        recentInbox,
      });
      return;
    }

    try {
      const fields = [
        "display_phone_number",
        "verified_name",
        "quality_rating",
        "code_verification_status",
        "account_mode",
        "platform_type",
        "messaging_limit_tier",
        "status",
      ].join(",");

      const metaRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}?fields=${encodeURIComponent(fields)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          signal: AbortSignal.timeout(10000),
        }
      );

      const metaJson = (await metaRes.json().catch(() => ({}))) as {
        display_phone_number?: string;
        verified_name?: string;
        quality_rating?: string;
        code_verification_status?: string;
        account_mode?: string;
        platform_type?: string;
        messaging_limit_tier?: string;
        status?: string;
        error?: { code?: number; message?: string };
      };

      if (!metaRes.ok) {
        res.status(200).json({
          ok: false,
          error: translateMetaWhatsAppError(
            metaJson.error?.code,
            metaJson.error?.message
          ),
          recentStatuses: mergedStatuses.slice(-15).reverse(),
          recentInboxCount: mergedInbox.length,
          lastWebhookAt,
          recentInbox,
        });
        return;
      }

      res.json({
        ok: true,
        phoneNumber: {
          displayPhoneNumber: metaJson.display_phone_number,
          verifiedName: metaJson.verified_name,
          qualityRating: metaJson.quality_rating,
          codeVerificationStatus: metaJson.code_verification_status,
          accountMode: metaJson.account_mode,
          platformType: metaJson.platform_type,
          messagingLimitTier: metaJson.messaging_limit_tier,
          status: metaJson.status,
        },
        recentStatuses: mergedStatuses.slice(-15).reverse(),
        recentInboxCount: mergedInbox.length,
        lastWebhookAt,
        recentInbox,
      });
    } catch (err) {
      res.status(200).json({
        ok: false,
        error:
          err instanceof Error
            ? `Erro ao consultar Meta Graph API: ${err.message}`
            : "Erro ao consultar Meta Graph API.",
        recentStatuses: mergedStatuses.slice(-15).reverse(),
        recentInboxCount: mergedInbox.length,
        lastWebhookAt,
        recentInbox,
      });
    }
  });

  app.get("/api/whatsapp/inbox", (req, res) => {
    const since = typeof req.query.since === "string" ? req.query.since : "";
    const sinceMs = since ? new Date(since).getTime() : 0;
    const source = syncInboxFromDisk();
    const items =
      sinceMs > 0
        ? source.filter(
            (e) =>
              new Date(e.receivedAt).getTime() > sinceMs ||
              new Date(e.timestamp).getTime() > sinceMs
          )
        : source.slice(-200);

    const statusSource = syncStatusesFromDisk();
    const statusItems = statusSource.slice(-200);

    res.setHeader(
      "Cache-Control",
      "no-store, no-cache, must-revalidate, proxy-revalidate"
    );
    res.setHeader("Pragma", "no-cache");
    res.setHeader("Expires", "0");
    res.json({ messages: items, statuses: statusItems });
  });

  app.get("/api/whatsapp/media/:mediaId", async (req, res) => {
    const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
    if (!token) {
      res.status(503).json({
        error: "WHATSAPP_ACCESS_TOKEN não configurado no servidor.",
      });
      return;
    }

    const mediaId = String(req.params.mediaId ?? "").trim();
    if (!/^[\w-]{1,128}$/.test(mediaId)) {
      res.status(400).json({ error: "Identificador de mídia inválido." });
      return;
    }

    try {
      const metaRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`,
        {
          headers: { Authorization: `Bearer ${token}` },
        }
      );

      if (!metaRes.ok) {
        const errBody = await metaRes.text().catch(() => "");
        console.error("Meta media lookup failed:", metaRes.status, errBody);
        res.status(metaRes.status === 404 ? 404 : 502).json({
          error: "Mídia indisponível ou expirada na Meta.",
        });
        return;
      }

      const metaJson = (await metaRes.json()) as {
        url?: string;
        mime_type?: string;
        file_size?: number;
      };

      const downloadUrl = String(metaJson.url ?? "").trim();
      const mimeType = String(metaJson.mime_type ?? "image/jpeg").trim();

      let parsedUrl: URL;
      try {
        parsedUrl = new URL(downloadUrl);
      } catch {
        res.status(502).json({ error: "URL de mídia inválida retornada pela Meta." });
        return;
      }

      const host = parsedUrl.hostname.toLowerCase();
      const isAllowedMetaHost =
        parsedUrl.protocol === "https:" &&
        (host.endsWith(".fbsbx.com") ||
          host.endsWith(".fbcdn.net") ||
          host.endsWith(".facebook.com") ||
          host.endsWith(".whatsapp.net"));

      if (!isAllowedMetaHost) {
        res.status(502).json({ error: "Host de mídia não autorizado." });
        return;
      }

      const MAX_BYTES = 8 * 1024 * 1024;
      if (typeof metaJson.file_size === "number" && metaJson.file_size > MAX_BYTES) {
        res.status(413).json({ error: "Imagem excede o limite de 8 MB." });
        return;
      }

      const allowedMime =
        mimeType.startsWith("image/") ||
        mimeType.startsWith("audio/") ||
        mimeType.startsWith("video/") ||
        mimeType === "application/pdf";
      if (!allowedMime) {
        res.status(415).json({ error: "Tipo de arquivo não suportado." });
        return;
      }

      const fileRes = await fetch(downloadUrl, {
        headers: { Authorization: `Bearer ${token}` },
      });

      if (!fileRes.ok) {
        res.status(502).json({ error: "Falha ao baixar imagem da Meta." });
        return;
      }

      const arrayBuf = await fileRes.arrayBuffer();
      if (arrayBuf.byteLength > MAX_BYTES) {
        res.status(413).json({ error: "Imagem excede o limite de 8 MB." });
        return;
      }

      res.setHeader("Content-Type", mimeType);
      res.setHeader("Cache-Control", "private, max-age=3600");
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      console.error("WhatsApp media proxy error:", err);
      res.status(500).json({ error: "Erro ao carregar mídia do WhatsApp." });
    }
  });

  app.get("/api/whatsapp/stream", (req, res) => {
    res.setHeader("Content-Type", "text/event-stream");
    res.setHeader("Cache-Control", "no-cache, no-transform");
    res.setHeader("Connection", "keep-alive");
    res.setHeader("X-Accel-Buffering", "no");
    res.flushHeaders?.();

    if (process.env.VERCEL) {
      res.write("event: mode\ndata: poll\n\n");
      res.end();
      return;
    }

    res.write("event: mode\ndata: sse\n\n");
    sseClients.add(res);
    const heartbeat = setInterval(() => {
      try {
        res.write(": keepalive\n\n");
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25000);

    req.on("close", () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  const pickQueryString = (
    req: express.Request,
    dottedKey: string,
    nestedKey: string
  ): string => {
    const hubObj = req.query.hub as Record<string, unknown> | undefined;
    const raw = req.query[dottedKey] ?? hubObj?.[nestedKey];
    if (Array.isArray(raw)) {
      return typeof raw[0] === "string" ? raw[0] : String(raw[0] ?? "");
    }
    return typeof raw === "string" ? raw : raw != null ? String(raw) : "";
  };

  const handleWhatsAppWebhookGet = (
    req: express.Request,
    res: express.Response
  ) => {
    const mode = pickQueryString(req, "hub.mode", "mode");
    const token = pickQueryString(req, "hub.verify_token", "verify_token");
    const challenge = pickQueryString(req, "hub.challenge", "challenge");
    const expectedToken = getWhatsAppVerifyToken();

    if (
      mode === "subscribe" &&
      expectedToken.length > 0 &&
      token.trim() === expectedToken
    ) {
      res.status(200).type("text/plain").send(challenge);
      return;
    }
    res.status(403).type("text/plain").send("Webhook verification failed.");
  };

  app.get(["/api/whatsapp/webhook", "/webhook"], handleWhatsAppWebhookGet);

  app.post(["/api/whatsapp/webhook", "/webhook"], (req, res) => {
    try {
      syncInboxFromDisk();
      syncStatusesFromDisk();
      webhookMeta = {
        ...webhookMeta,
        lastWebhookAt: new Date().toISOString(),
      };
      saveWhatsAppMeta(webhookMeta);

      let parsedBody: unknown = req.body;
      if (typeof parsedBody === "string") {
        try {
          parsedBody = JSON.parse(parsedBody);
        } catch {
          parsedBody = {};
        }
      }
      const body = parsedBody as Record<string, unknown> | undefined;
      const entries = Array.isArray(body?.entry) ? body.entry : [];
      let added = false;

      let addedStatuses = false;

      for (const entry of entries) {
        const changes = Array.isArray((entry as Record<string, unknown>)?.changes)
          ? ((entry as Record<string, unknown>).changes as unknown[])
          : [];
        for (const change of changes) {
          const value = (change as Record<string, unknown>)?.value as
            | Record<string, unknown>
            | undefined;
          if (!value) continue;

          // Process delivery status callbacks (sent / delivered / read / failed)
          const statuses = Array.isArray(value.statuses)
            ? (value.statuses as Array<Record<string, unknown>>)
            : [];
          for (const st of statuses) {
            const wamid = String(st.id ?? "").trim();
            const rawStatus = String(st.status ?? "").trim().toLowerCase();
            if (
              !wamid ||
              !["sent", "delivered", "read", "failed"].includes(rawStatus)
            ) {
              continue;
            }
            const recipientDigits = String(st.recipient_id ?? "").replace(
              /\D/g,
              ""
            );
            const tsNum = Number(st.timestamp ?? 0);
            const isoTs =
              tsNum > 0
                ? new Date(tsNum * 1000).toISOString()
                : new Date().toISOString();
            const errors = Array.isArray(st.errors)
              ? (st.errors as Array<Record<string, unknown>>)
              : [];
            const firstErr = errors[0];
            const errorCode =
              typeof firstErr?.code === "number" ? firstErr.code : undefined;
            const errorTitle =
              typeof firstErr?.title === "string" ? firstErr.title : undefined;
            const errorDetails =
              typeof (firstErr?.error_data as Record<string, unknown> | undefined)
                ?.details === "string"
                ? String(
                    (firstErr?.error_data as Record<string, unknown>).details
                  )
                : typeof firstErr?.message === "string"
                  ? firstErr.message
                  : undefined;

            const statusEvt: WhatsAppStatusEvent = {
              wamid,
              recipientDigits,
              status: rawStatus as WhatsAppStatusEvent["status"],
              timestamp: isoTs,
              receivedAt: new Date().toISOString(),
              errorCode,
              errorTitle,
              errorMessage:
                rawStatus === "failed"
                  ? translateMetaWhatsAppError(
                      errorCode,
                      errorTitle,
                      errorDetails
                    )
                  : undefined,
            };

            if (rawStatus === "failed") {
              console.warn(
                "WhatsApp delivery failed:",
                JSON.stringify({
                  wamid,
                  recipientDigits,
                  errorCode,
                  errorTitle,
                  errorDetails,
                })
              );
            }

            upsertStatusEvent(statusEvt);
            addedStatuses = true;
          }

          const contacts = Array.isArray(value.contacts)
            ? (value.contacts as Array<Record<string, unknown>>)
            : [];
          const contactNameMap = new Map<string, string>();
          for (const c of contacts) {
            const waId = String(c.wa_id ?? "").replace(/\D/g, "");
            const profileName = String(
              (c.profile as Record<string, unknown> | undefined)?.name ?? ""
            ).trim();
            if (waId && profileName) contactNameMap.set(waId, profileName);
          }

          const messages = Array.isArray(value.messages)
            ? (value.messages as Array<Record<string, unknown>>)
            : [];
          for (const msg of messages) {
            const id =
              String(msg.id ?? "").trim() ||
              `wa-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
            if (inboxIds.has(id)) continue;

            const rawFrom =
              String(msg.from ?? "").replace(/\D/g, "") ||
              String(contacts[0]?.wa_id ?? "").replace(/\D/g, "");
            const fromDigits = rawFrom;
            if (!fromDigits) continue;

            const msgType = String(msg.type ?? "text");
            let text = "";
            let mediaId: string | undefined;
            let mediaMimeType: string | undefined;
            if (msgType === "text") {
              text = String(
                (msg.text as Record<string, unknown> | undefined)?.body ?? ""
              ).trim();
            } else if (msgType === "button") {
              text = String(
                (msg.button as Record<string, unknown> | undefined)?.text ?? ""
              ).trim();
            } else if (msgType === "interactive") {
              const interactive = msg.interactive as
                | Record<string, unknown>
                | undefined;
              const btn = interactive?.button_reply as
                | Record<string, unknown>
                | undefined;
              const list = interactive?.list_reply as
                | Record<string, unknown>
                | undefined;
              text = String(btn?.title ?? list?.title ?? "").trim();
            } else if (msgType === "image") {
              const imgObj = msg.image as Record<string, unknown> | undefined;
              const caption = String(imgObj?.caption ?? "").trim();
              const rawMediaId = String(imgObj?.id ?? "").trim();
              const rawMime = String(imgObj?.mime_type ?? "").trim();
              if (rawMediaId) mediaId = rawMediaId;
              if (rawMime) mediaMimeType = rawMime;
              text = caption ? caption : "[Imagem recebida]";
            } else if (msgType === "audio") {
              text = "[Áudio recebido no WhatsApp]";
            } else if (msgType === "video") {
              const caption = String(
                (msg.video as Record<string, unknown> | undefined)?.caption ?? ""
              ).trim();
              text = caption ? `[Vídeo] ${caption}` : "[Vídeo recebido no WhatsApp]";
            } else if (msgType === "sticker") {
              const stickerObj = msg.sticker as Record<string, unknown> | undefined;
              const rawMediaId = String(stickerObj?.id ?? "").trim();
              const rawMime = String(stickerObj?.mime_type ?? "").trim();
              if (rawMediaId) mediaId = rawMediaId;
              if (rawMime) mediaMimeType = rawMime;
              text = "[Figurinha]";
            } else if (msgType === "location") {
              const loc = msg.location as Record<string, unknown> | undefined;
              const label = String(loc?.name ?? loc?.address ?? "").trim();
              text = label
                ? `[Localização] ${label}`
                : "[Localização recebida no WhatsApp]";
            } else if (msgType === "reaction") {
              const emoji = String(
                (msg.reaction as Record<string, unknown> | undefined)?.emoji ?? ""
              ).trim();
              text = emoji ? `[Reação] ${emoji}` : "";
            } else if (msgType === "document") {
              const caption = String(
                (msg.document as Record<string, unknown> | undefined)?.caption ??
                  (msg.document as Record<string, unknown> | undefined)?.filename ??
                  ""
              ).trim();
              text = caption ? `[Documento] ${caption}` : "[Documento recebido no WhatsApp]";
            } else {
              text = `[Mensagem (${msgType}) recebida no WhatsApp]`;
            }

            if (!text) continue;

            const tsNum = Number(msg.timestamp ?? 0);
            const isoTs =
              tsNum > 0
                ? new Date(tsNum * 1000).toISOString()
                : new Date().toISOString();

            const evt: WhatsAppInboxEvent = {
              id,
              fromDigits,
              contactName: contactNameMap.get(fromDigits),
              text,
              timestamp: isoTs,
              receivedAt: new Date().toISOString(),
              mediaType: msgType,
              ...(mediaId ? { mediaId } : {}),
              ...(mediaMimeType ? { mediaMimeType } : {}),
            };

            inboxIds.add(id);
            inboxEvents.push(evt);
            if (inboxEvents.length > 500) {
              const removed = inboxEvents.shift();
              if (removed) inboxIds.delete(removed.id);
            }
            added = true;
            broadcastInboxEvent(evt);
          }
        }
      }

      if (added) {
        saveWhatsAppInbox(inboxEvents);
      }
      if (addedStatuses) {
        saveWhatsAppStatuses(statusEvents);
      }
      res.status(200).json({ ok: true });
    } catch (err) {
      console.error("Webhook error:", err);
      res.status(200).json({ ok: true });
    }
  });

  app.post("/api/whatsapp/send", async (req, res) => {
    try {
      const {
        toPhone,
        text,
        templateName,
        templateLanguage,
        templateParameters,
        templateComponents,
      } = req.body ?? {};
      if (typeof toPhone !== "string") {
        res
          .status(400)
          .json({ error: "Informe o telefone de destino." });
        return;
      }
      const digits = normalizeBrWhatsAppDigits(toPhone);
      const isTemplateSend =
        typeof templateName === "string" && templateName.trim().length > 0;
      const cleanText = typeof text === "string" ? text.trim() : "";

      if (digits.length < 10 || (!isTemplateSend && !cleanText)) {
        res
          .status(400)
          .json({ error: "Número de WhatsApp inválido ou mensagem vazia." });
        return;
      }

      const token = process.env.WHATSAPP_ACCESS_TOKEN?.trim();
      const phoneNumberId = process.env.WHATSAPP_PHONE_NUMBER_ID?.trim();
      if (!token || !phoneNumberId) {
        res.status(501).json({
          error:
            "API do WhatsApp Business Cloud não configurada no servidor. Configure WHATSAPP_ACCESS_TOKEN e WHATSAPP_PHONE_NUMBER_ID nas variáveis de ambiente ou envie pelo botão Abrir no WhatsApp Business.",
        });
        return;
      }

      const sanitizeMetaParam = (raw: unknown): string => {
        const cleaned = String(raw ?? "")
          .replace(/[\r\n\t]+/g, " ")
          .replace(/\s{2,}/g, " ")
          .trim();
        return (cleaned || "-").slice(0, 1000);
      };

      const cleanTemplateName = isTemplateSend ? templateName.trim() : "";
      const langCode =
        typeof templateLanguage === "string" && templateLanguage.trim()
          ? templateLanguage.trim()
          : cleanTemplateName === "hello_world"
            ? "en_US"
            : "pt_BR";

      let resolvedComponents:
        | Array<{
            type: string;
            sub_type?: string;
            index?: string;
            parameters: Array<Record<string, unknown>>;
          }>
        | undefined;

      if (isTemplateSend) {
        if (
          Array.isArray(templateComponents) &&
          templateComponents.length > 0
        ) {
          resolvedComponents = templateComponents
            .filter(
              (comp): comp is Record<string, unknown> =>
                Boolean(comp) &&
                typeof comp === "object" &&
                typeof (comp as Record<string, unknown>).type === "string" &&
                Array.isArray((comp as Record<string, unknown>).parameters)
            )
            .map((comp) => {
              const compType = String(comp.type).trim().toLowerCase();
              const params = (comp.parameters as unknown[]).map((param) => {
                if (
                  param &&
                  typeof param === "object" &&
                  (param as Record<string, unknown>).type === "text"
                ) {
                  return {
                    type: "text",
                    text: sanitizeMetaParam(
                      (param as Record<string, unknown>).text
                    ),
                  };
                }
                if (typeof param === "string" || typeof param === "number") {
                  return {
                    type: "text",
                    text: sanitizeMetaParam(param),
                  };
                }
                return param as Record<string, unknown>;
              });
              return {
                type: compType,
                ...(typeof comp.sub_type === "string"
                  ? { sub_type: comp.sub_type }
                  : {}),
                ...(typeof comp.index === "string"
                  ? { index: comp.index }
                  : {}),
                parameters: params,
              };
            });
        } else if (
          Array.isArray(templateParameters) &&
          templateParameters.length > 0
        ) {
          resolvedComponents = [
            {
              type: "body",
              parameters: templateParameters.map((val) => ({
                type: "text",
                text: sanitizeMetaParam(val),
              })),
            },
          ];
        }
      }

      const payload = isTemplateSend
        ? {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: digits,
            type: "template",
            template: {
              name: cleanTemplateName,
              language: { code: langCode },
              ...(resolvedComponents && resolvedComponents.length > 0
                ? { components: resolvedComponents }
                : {}),
            },
          }
        : {
            messaging_product: "whatsapp",
            recipient_type: "individual",
            to: digits,
            type: "text",
            text: {
              preview_url: true,
              body: cleanText,
            },
          };

      const graphRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneNumberId)}/messages`,
        {
          method: "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
          signal: AbortSignal.timeout(15000),
        }
      );

      const graphJson = (await graphRes.json().catch(() => ({}))) as {
        contacts?: Array<{ input?: string; wa_id?: string }>;
        messages?: Array<{ id?: string; message_status?: string }>;
        error?: {
          code?: number;
          message?: string;
          error_data?: { details?: string };
        };
      };

      if (!graphRes.ok) {
        res.status(graphRes.status).json({
          errorCode: graphJson.error?.code,
          error: translateMetaWhatsAppError(
            graphJson.error?.code,
            graphJson.error?.message,
            graphJson.error?.error_data?.details
          ),
        });
        return;
      }

      const wamid = graphJson.messages?.[0]?.id ?? "";
      const waId = graphJson.contacts?.[0]?.wa_id ?? digits;
      const messageStatus = (
        graphJson.messages?.[0]?.message_status || "accepted"
      ).toLowerCase();

      if (wamid) {
        syncStatusesFromDisk();
        upsertStatusEvent({
          wamid,
          recipientDigits: waId,
          status:
            messageStatus === "sent" ||
            messageStatus === "delivered" ||
            messageStatus === "read" ||
            messageStatus === "failed"
              ? messageStatus
              : "accepted",
          timestamp: new Date().toISOString(),
          receivedAt: new Date().toISOString(),
        });
        saveWhatsAppStatuses(statusEvents);
      }

      res.json({
        ok: true,
        messageId: wamid,
        waId,
        sentTo: digits,
        messageStatus,
        timestamp: new Date().toISOString(),
      });
    } catch (err) {
      console.error("Error sending WhatsApp Cloud API message:", err);
      res.status(500).json({
        error:
          err instanceof Error
            ? err.message
            : "Erro ao enviar mensagem pela API do WhatsApp.",
      });
    }
  });

  app.post("/api/whatsapp/extract-reply", async (req, res) => {
    try {
      const { imageBase64, mimeType, senderHint, existingMessages } =
        req.body ?? {};
      if (typeof imageBase64 !== "string" || !imageBase64.trim()) {
        res.status(400).json({ error: "Imagem não enviada." });
        return;
      }

      const base64Data = imageBase64.replace(
        /^data:image\/[a-zA-Z+]+;base64,/,
        ""
      );
      const allowedMimes = new Set([
        "image/png",
        "image/jpeg",
        "image/jpg",
        "image/webp",
      ]);
      const normalizedMime =
        typeof mimeType === "string" && allowedMimes.has(mimeType.toLowerCase())
          ? mimeType.toLowerCase() === "image/jpg"
            ? "image/jpeg"
            : mimeType.toLowerCase()
          : "image/jpeg";

      const safeSender =
        typeof senderHint === "string" && senderHint.trim()
          ? senderHint.trim().slice(0, 80)
          : "contato";

      const safeExisting = Array.isArray(existingMessages)
        ? existingMessages
            .slice(-40)
            .map((m) => ({
              direction:
                m?.direction === "outbound" ? "outbound" : "inbound",
              text: String(m?.text ?? "").trim().slice(0, 500),
            }))
            .filter((m) => m.text.length > 0)
        : [];

      const existingInboundBlock =
        safeExisting.length > 0
          ? `\n\nMensagens JÁ SALVAS na conversa do app (NÃO repita nenhuma destas mensagens recebidas):\n${safeExisting
              .filter((m) => m.direction === "inbound")
              .map((m, i) => `${i + 1}. "${m.text}"`)
              .join("\n")}`
          : "";

      const ai = getAiClient();
      const prompt = `Analise este print de conversa do WhatsApp com "${safeSender}".
Identifique APENAS as mensagens RECEBIDAS dessa pessoa (balões à ESQUERDA, normalmente brancos/cinza-escuro no WhatsApp).
Ignore completamente:
- mensagens enviadas por nós (balões à DIREITA / verdes);
- cabeçalho do app, barra de digitação, datas de sistema ("Hoje", "Ontem") e avisos de criptografia;
- qualquer mensagem recebida que JÁ ESTEJA na lista de mensagens já salvas abaixo (mesmo com pequena diferença de pontuação, quebra de linha ou emoji).${existingInboundBlock}

Retorne em JSON:
- missingMessages: lista em ordem cronológica (de cima para baixo) APENAS com as respostas recebidas que ainda FALTAM no app. Cada item tem:
  - text: transcrição fiel da mensagem (se for foto/áudio sem texto, descreva brevemente entre colchetes, ex.: "[Foto enviada]" ou "[Áudio]");
  - time: horário exibido no balão (ex.: "14:32"), ou "" se não aparecer.
- replyText: as mensagens de missingMessages unidas por quebra de linha ("" se não houver nenhuma nova).`;

      const outputText = await runFastVisionInteraction(ai, {
        input: [
          { type: "image", mime_type: normalizedMime, data: base64Data },
          { type: "text", text: prompt },
        ],
        schema: {
          type: "object",
          properties: {
            replyText: { type: "string" },
            missingMessages: {
              type: "array",
              items: {
                type: "object",
                properties: {
                  text: { type: "string" },
                  time: { type: "string" },
                },
                required: ["text", "time"],
              },
            },
          },
          required: ["replyText", "missingMessages"],
        },
      });

      const parsed = extractJsonObject(outputText);
      const rawList = Array.isArray(parsed.missingMessages)
        ? parsed.missingMessages
        : [];
      const missingMessages = rawList
        .map((item: unknown) => {
          const obj = (item ?? {}) as { text?: unknown; time?: unknown };
          return {
            text: String(obj.text ?? "").trim(),
            time: String(obj.time ?? "").trim(),
          };
        })
        .filter((item: { text: string }) => item.text.length > 0);

      const replyText =
        missingMessages.length > 0
          ? missingMessages.map((m: { text: string }) => m.text).join("\n")
          : String(parsed.replyText ?? "").trim();

      res.json({ replyText, missingMessages });
    } catch (err) {
      res.status(getHttpStatusForError(err)).json({
        error: formatFriendlyGeminiError(
          err,
          "Não foi possível ler o print da resposta."
        ),
      });
    }
  });

  app.use("/api", (_req, res) => {
    res.status(404).json({ error: "Rota de API não encontrada." });
  });

  // Ensure JSON error payloads even on Express body-parser errors (413/400)
  app.use(
    (
      err: unknown,
      _req: express.Request,
      res: express.Response,
      _next: express.NextFunction
    ) => {
      const status =
        typeof (err as { status?: unknown })?.status === "number"
          ? ((err as { status: number }).status)
          : 500;
      const msg =
        status === 413
          ? "A imagem enviada é muito grande. Tente enviar um print menor."
          : err instanceof Error
            ? err.message
            : "Erro interno no servidor.";
      res.status(status).json({ error: msg });
    }
  );

  return app;
}
