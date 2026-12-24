import type { ChurchDirectoryEntry } from "../types";
import { safeFetchJson } from "./api";
import {
  parseBlocoBauruCsvOrTable,
  parseBlocoBauruExcelBuffer,
} from "./blocoBauruSearch";

function fnv1aHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function computeDirectoryHash(entries: ChurchDirectoryEntry[]): string {
  const serialized = entries
    .map(
      (e) =>
        `${e.region}|${e.church}|${e.type}|${e.city}|${e.neighborhood}|${e.fullAddress}|${e.serviceHours}|${e.pastorName}|${e.pastorPhone}|${e.notes}`
    )
    .join("\n");
  return `${entries.length}_${fnv1aHash(serialized)}`;
}

function base64ToArrayBuffer(base64: string): ArrayBuffer {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes.buffer;
}

export interface SheetSyncResult {
  entries: ChurchDirectoryEntry[];
  hash: string;
  format: "csv" | "xlsx";
}

export async function fetchDirectoryFromSheetUrl(
  rawUrl: string
): Promise<SheetSyncResult> {
  const url = rawUrl.trim();
  if (!url) {
    throw new Error("Informe o link da planilha do Google Sheets ou Google Drive.");
  }

  const { ok, data } = await safeFetchJson<{
    format?: "csv" | "xlsx_base64";
    rawText?: string;
    base64?: string;
  }>("/api/fetch-sheet", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
  });

  if (!ok) {
    throw new Error(data.error || "Não foi possível carregar a planilha.");
  }

  let entries: ChurchDirectoryEntry[] = [];
  let format: "csv" | "xlsx" = "csv";

  if (data.format === "xlsx_base64" && typeof data.base64 === "string") {
    format = "xlsx";
    entries = parseBlocoBauruExcelBuffer(base64ToArrayBuffer(data.base64));
  } else {
    entries = parseBlocoBauruCsvOrTable(data.rawText || "");
  }

  if (entries.length === 0) {
    throw new Error(
      "Nenhuma unidade encontrada. Verifique se as colunas seguem o padrão (Região, Igreja, Tipo, Cidade, Bairro, Endereço Completo, Horários de Cultos, Pastor Responsável, Telefone/WhatsApp do Pastor, Observações)."
    );
  }

  return {
    entries,
    hash: computeDirectoryHash(entries),
    format,
  };
}
