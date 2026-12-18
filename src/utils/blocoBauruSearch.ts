import * as XLSX from "xlsx";
import {
  BLOCO_BAURU_DIRECTORY,
  CATEDRAL_BAURU_PASTORS,
  NEIGHBORHOOD_COORDS,
  SP_CITY_COORDS,
} from "../data/blocoBauruDirectory";
import type {
  ChurchDirectoryEntry,
  ChurchRankResult,
  PastorOption,
} from "../types";

export function normalizeText(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function cleanCityName(cityRaw: string): string {
  return normalizeText(
    cityRaw
      .replace(/\s*-\s*sp\b/gi, "")
      .replace(/\s*-\s*s[aã]o paulo\b/gi, "")
      .replace(/\bbrasil\b/gi, "")
  );
}

/**
 * Prefixos de CEP das principais cidades do Bloco Bauru
 */
const CEP_PREFIX_TO_CITY: Array<{ prefix: string; city: string }> = [
  { prefix: "170", city: "bauru" },
  { prefix: "1712", city: "agudos" },
  { prefix: "1716", city: "arealva" },
  { prefix: "1718", city: "iacanga" },
  { prefix: "1720", city: "jau" },
  { prefix: "1721", city: "jau" },
  { prefix: "1724", city: "bocaina" },
  { prefix: "1725", city: "bariri" },
  { prefix: "1728", city: "pederneiras" },
  { prefix: "1729", city: "macatuba" },
  { prefix: "1730", city: "dois corregos" },
  { prefix: "1732", city: "mineiros do tiete" },
  { prefix: "1734", city: "barra bonita" },
  { prefix: "1735", city: "igaracu do tiete" },
  { prefix: "1738", city: "brotas" },
  { prefix: "1740", city: "garca" },
  { prefix: "1747", city: "duartina" },
  { prefix: "1748", city: "cabralia paulista" },
  { prefix: "1749", city: "piratininga" },
  { prefix: "1750", city: "marilia" },
  { prefix: "1751", city: "marilia" },
  { prefix: "1752", city: "marilia" },
  { prefix: "1753", city: "marilia" },
  { prefix: "1756", city: "vera cruz" },
  { prefix: "1757", city: "oriente" },
  { prefix: "1758", city: "pompeia" },
  { prefix: "1637", city: "promissao" },
  { prefix: "1640", city: "lins" },
  { prefix: "1643", city: "guaicara" },
  { prefix: "1645", city: "getulina" },
  { prefix: "1648", city: "guaimbe" },
  { prefix: "1650", city: "cafelandia" },
  { prefix: "1660", city: "pirajui" },
  { prefix: "1859", city: "bofete" },
  { prefix: "1860", city: "botucatu" },
  { prefix: "1861", city: "botucatu" },
  { prefix: "1864", city: "pardinho" },
  { prefix: "1865", city: "sao manuel" },
  { prefix: "1866", city: "pratania" },
  { prefix: "18670", city: "areiopolis" },
  { prefix: "18675", city: "borebi" },
  { prefix: "1868", city: "lencois paulista" },
  { prefix: "1869", city: "itatinga" },
  { prefix: "1870", city: "avare" },
  { prefix: "1871", city: "arandu" },
  { prefix: "1872", city: "paranapanema" },
  { prefix: "1873", city: "itai" },
  { prefix: "1874", city: "taquarituba" },
  { prefix: "1876", city: "cerqueira cesar" },
  { prefix: "1880", city: "piraju" },
  { prefix: "1887", city: "fartura" },
  { prefix: "1889", city: "taguai" },
  { prefix: "1890", city: "santa cruz do rio pardo" },
  { prefix: "1895", city: "ipaussu" },
  { prefix: "1896", city: "bernardino de campos" },
  { prefix: "1990", city: "ourinhos" },
  { prefix: "1991", city: "ourinhos" },
  { prefix: "1992", city: "salto grande" },
];

const STOP_WORDS = new Set([
  "sp",
  "sao",
  "paulo",
  "brasil",
  "rua",
  "r",
  "avenida",
  "av",
  "alameda",
  "al",
  "praca",
  "pc",
  "travessa",
  "estrada",
  "rodovia",
  "cep",
  "numero",
  "nro",
  "n",
  "bairro",
  "jardim",
  "jd",
  "vila",
  "vl",
  "parque",
  "pq",
  "nucleo",
  "residencial",
  "habitacional",
  "conjunto",
  "centro",
  "de",
  "da",
  "do",
  "das",
  "dos",
  "e",
  "em",
  "na",
  "no",
  "proximo",
  "perto",
  "igreja",
  "universal",
  "paulista",
]);

function extractCepDigits(text: string): string {
  const match = text.match(/\b(\d{5})-?(\d{3})\b/);
  if (match) return `${match[1]}${match[2]}`;
  const digitsOnly = text.replace(/\D/g, "");
  if (digitsOnly.length === 8) return digitsOnly;
  return "";
}

function haversineKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

function getEntryCoords(
  entry: ChurchDirectoryEntry
): { lat: number; lng: number } | null {
  const cityKey = cleanCityName(entry.city);
  const nbKey = `${cityKey}|${normalizeText(entry.neighborhood)}`;
  if (NEIGHBORHOOD_COORDS[nbKey]) {
    return NEIGHBORHOOD_COORDS[nbKey];
  }
  const churchKey = `${cityKey}|${normalizeText(entry.church)}`;
  if (NEIGHBORHOOD_COORDS[churchKey]) {
    return NEIGHBORHOOD_COORDS[churchKey];
  }
  if (SP_CITY_COORDS[cityKey]) {
    return SP_CITY_COORDS[cityKey];
  }
  const regionKey = cleanCityName(entry.region.replace(/\(.*?\)/g, ""));
  return SP_CITY_COORDS[regionKey] ?? null;
}

function detectCityFromQuery(
  rawQuery: string,
  cepDigits: string,
  directory: ChurchDirectoryEntry[]
): string | null {
  const norm = normalizeText(rawQuery);
  const candidateCities = new Set<string>(Object.keys(SP_CITY_COORDS));
  for (const entry of directory) {
    const c = cleanCityName(entry.city);
    if (c) candidateCities.add(c);
  }

  // Sort descending by length so multi-word cities match before substrings
  const sortedCities = Array.from(candidateCities).sort(
    (a, b) => b.length - a.length
  );

  for (const city of sortedCities) {
    if (city.length < 3) continue;
    const regex = new RegExp(`(^|\\b)${city.replace(/\s+/g, "\\s+")}(\\b|$)`);
    if (regex.test(norm)) {
      return city;
    }
  }

  if (cepDigits) {
    const sortedPrefixes = [...CEP_PREFIX_TO_CITY].sort(
      (a, b) => b.prefix.length - a.prefix.length
    );
    for (const item of sortedPrefixes) {
      if (cepDigits.startsWith(item.prefix)) {
        return item.city;
      }
    }
  }

  return null;
}

function detectQueryCoords(
  rawQuery: string,
  detectedCity: string | null
): { lat: number; lng: number } | null {
  const norm = normalizeText(rawQuery);
  if (detectedCity) {
    for (const [key, coords] of Object.entries(NEIGHBORHOOD_COORDS)) {
      const [city, nb] = key.split("|");
      if (city === detectedCity && nb && norm.includes(nb)) {
        return coords;
      }
    }
    if (SP_CITY_COORDS[detectedCity]) {
      return SP_CITY_COORDS[detectedCity];
    }
  }
  return null;
}

function isPrimaryUnitType(type: string): boolean {
  const norm = normalizeText(type);
  return !norm.includes("auxiliar");
}

function isSedeRegional(type: string): boolean {
  const norm = normalizeText(type);
  return norm.includes("sede regional") || norm.includes("catedral");
}

export function buildGoogleMapsUrl(entry: ChurchDirectoryEntry): string {
  const query =
    entry.fullAddress.trim() ||
    [entry.church, entry.neighborhood, entry.city].filter(Boolean).join(", ");
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
    query
  )}`;
}

/**
 * Extrai o melhor contato de WhatsApp/telefone disponível para um registro da planilha,
 * incluindo fallback quando a unidade está marcada como "-" (ex.: Santa Tereza / Cabrália Paulista).
 */
export function resolvePastorContact(
  entry: ChurchDirectoryEntry,
  directory: ChurchDirectoryEntry[] = BLOCO_BAURU_DIRECTORY
): {
  pastorName: string;
  phone: string;
  isFallbackRegional: boolean;
  churchPhone?: string;
} {
  const churchPhoneMatch = entry.notes.match(
    /Tel\.\s*Igreja:\s*(\(?\d{2}\)?\s*\d{4,5}-?\d{4})/i
  );
  const churchPhone = churchPhoneMatch?.[1];

  const cleanPhone = entry.pastorPhone.replace(/\D/g, "");
  if (cleanPhone.length >= 10) {
    return {
      pastorName: entry.pastorName.trim() || "Pastor Responsável",
      phone: entry.pastorPhone.trim(),
      isFallbackRegional: false,
      churchPhone,
    };
  }

  // Fallback para o Pastor Titular Regional da mesma Região
  const regionalSede = directory.find(
    (item) =>
      normalizeText(item.region) === normalizeText(entry.region) &&
      isSedeRegional(item.type) &&
      item.pastorPhone.replace(/\D/g, "").length >= 10
  );

  if (regionalSede) {
    return {
      pastorName: `${regionalSede.pastorName} (Regional ${regionalSede.region})`,
      phone: regionalSede.pastorPhone,
      isFallbackRegional: true,
      churchPhone,
    };
  }

  return {
    pastorName: entry.pastorName || "Equipe Regional",
    phone: churchPhone ?? "",
    isFallbackRegional: Boolean(churchPhone),
    churchPhone,
  };
}

export function isCatedralBauru(entry?: ChurchDirectoryEntry): boolean {
  if (!entry) return false;
  const reg = normalizeText(entry.region);
  const name = normalizeText(entry.church);
  return (
    reg.includes("catedral") ||
    name.includes("catedral bauru") ||
    name.includes("catedral de bauru")
  );
}

/**
 * Retorna a lista de pastores disponíveis para a unidade selecionada.
 * Na Catedral de Bauru, retorna todos os 21 pastores da Catedral com função e WhatsApp.
 * Em outras Sedes/Igrejas que compartilham o mesmo endereço físico, também lista os pastores auxiliares.
 */
export function getChurchPastorsOptions(
  entry?: ChurchDirectoryEntry,
  directory: ChurchDirectoryEntry[] = BLOCO_BAURU_DIRECTORY
): PastorOption[] {
  if (!entry) return [];

  if (isCatedralBauru(entry)) {
    return CATEDRAL_BAURU_PASTORS;
  }

  const targetAddr = normalizeText(entry.fullAddress);
  const sameAddressRows = targetAddr
    ? directory.filter(
        (item) => normalizeText(item.fullAddress) === targetAddr
      )
    : [entry];

  const options: PastorOption[] = [];
  const seenNames = new Set<string>();

  for (const row of sameAddressRows) {
    const resolved = resolvePastorContact(row, directory);
    const nameKey = normalizeText(resolved.pastorName);
    if (!nameKey || seenNames.has(nameKey)) continue;
    seenNames.add(nameKey);
    options.push({
      id: row.id,
      name: resolved.pastorName,
      phone: resolved.phone,
      role: row.notes || row.type,
    });
  }

  if (options.length === 0) {
    const resolved = resolvePastorContact(entry, directory);
    options.push({
      id: entry.id,
      name: resolved.pastorName,
      phone: resolved.phone,
      role: entry.type,
    });
  }

  return options;
}

/**
 * Ranqueia as 3 igrejas mais próximas exclusivamente a partir da planilha oficial Bloco Bauru.
 * Prioriza mesma cidade + bairro/CEP/rua mais próximos; caso a cidade não possua unidade,
 * indica a unidade/núcleo ou Sede Regional mais próxima geograficamente.
 */
export function rankNearestChurches(
  rawQuery: string,
  directory: ChurchDirectoryEntry[] = BLOCO_BAURU_DIRECTORY,
  limit = 3
): ChurchRankResult[] {
  const trimmed = rawQuery.trim();
  if (!trimmed || directory.length === 0) {
    // Sem filtro digitado: retorna Sedes principais do Bloco como sugestão rápida
    return directory
      .filter((e) => isSedeRegional(e.type))
      .slice(0, limit)
      .map((entry) => ({
        entry,
        score: 50,
        matchReason: "Sede Regional / Catedral do Bloco Bauru",
        mapsUrl: buildGoogleMapsUrl(entry),
        isRegionalFallback: false,
      }));
  }

  const normQuery = normalizeText(trimmed);
  const cepDigits = extractCepDigits(trimmed);
  const detectedCity = detectCityFromQuery(trimmed, cepDigits, directory);
  const queryCoords = detectQueryCoords(trimmed, detectedCity);

  const tokens = normQuery
    .split(/\s+/)
    .filter((t) => t.length >= 3 && !STOP_WORDS.has(t));

  const cityHasUnit = detectedCity
    ? directory.some((e) => cleanCityName(e.city) === detectedCity)
    : false;

  const scored: ChurchRankResult[] = directory.map((entry) => {
    let score = 0;
    const reasons: string[] = [];

    const entryCity = cleanCityName(entry.city);
    const entryRegion = cleanCityName(entry.region.replace(/\(.*?\)/g, ""));
    const entryNeighborhood = normalizeText(entry.neighborhood);
    const entryAddress = normalizeText(entry.fullAddress);
    const entryChurch = normalizeText(entry.church);
    const entryCep = extractCepDigits(entry.fullAddress);

    const sameCity = Boolean(detectedCity && entryCity === detectedCity);

    // 1. Correspondência de CEP exato ou prefixo
    if (cepDigits && entryCep) {
      if (cepDigits === entryCep) {
        score += 380;
        reasons.push("CEP idêntico");
      } else if (cepDigits.slice(0, 5) === entryCep.slice(0, 5)) {
        score += 180;
        reasons.push("Mesma faixa de CEP");
      } else if (cepDigits.slice(0, 4) === entryCep.slice(0, 4)) {
        score += 65;
      }
    }

    // 2. Mesma cidade
    if (sameCity) {
      score += 220;
      reasons.push(`Mesma cidade (${entry.city})`);
    } else if (detectedCity && entryRegion === detectedCity) {
      score += 75;
    }

    // 3. Correspondência de Bairro / Nome da Igreja / Rua
    if (
      entryNeighborhood &&
      entryNeighborhood !== "centro" &&
      normQuery.includes(entryNeighborhood)
    ) {
      score += 240;
      reasons.push(`Bairro ${entry.neighborhood}`);
    } else if (
      entryNeighborhood === "centro" &&
      normQuery.includes("centro") &&
      sameCity
    ) {
      score += 140;
      reasons.push("Região Central");
    }

    if (entryChurch && normQuery.includes(entryChurch)) {
      score += 200;
      reasons.push(`Unidade ${entry.church}`);
    }

    let tokenHits = 0;
    for (const token of tokens) {
      if (entryNeighborhood.includes(token)) {
        score += 45;
        tokenHits++;
      } else if (entryAddress.includes(token)) {
        score += 32;
        tokenHits++;
      } else if (entryChurch.includes(token)) {
        score += 35;
        tokenHits++;
      } else if (entryCity.includes(token)) {
        score += 20;
      }
    }
    if (tokenHits > 0 && !reasons.some((r) => r.startsWith("Bairro"))) {
      reasons.push("Endereço / Bairro compatível");
    }

    // 4. Proximidade geográfica via Haversine
    let distanceKm: number | undefined;
    const entryCoords = getEntryCoords(entry);
    if (queryCoords && entryCoords) {
      distanceKm = Math.round(
        haversineKm(
          queryCoords.lat,
          queryCoords.lng,
          entryCoords.lat,
          entryCoords.lng
        ) * 10
      ) / 10;

      // Bônus inverso à distância (0 km -> +180, 30 km -> +105, 80 km -> +30)
      score += Math.max(0, 180 - distanceKm * 2.2);

      if (!sameCity && distanceKm <= 45) {
        reasons.push(`Aprox. ${distanceKm.toFixed(0)} km`);
      }
    }

    // 5. Prioridade de tipo de unidade (titular vs auxiliar; Sede Regional no fallback)
    if (isPrimaryUnitType(entry.type)) {
      score += 22;
    } else {
      score -= 18;
    }

    if (!cityHasUnit && isSedeRegional(entry.type)) {
      score += 28;
      if (distanceKm !== undefined && distanceKm < 60) {
        reasons.push("Sede Regional próxima");
      }
    }

    const isRegionalFallback = Boolean(
      detectedCity && !cityHasUnit && !sameCity
    );

    const matchReason =
      reasons.length > 0
        ? reasons.slice(0, 2).join(" · ")
        : distanceKm !== undefined
          ? `Distância estimada: ${distanceKm.toFixed(0)} km`
          : `Região ${entry.region}`;

    return {
      entry,
      score,
      distanceKm,
      matchReason,
      mapsUrl: buildGoogleMapsUrl(entry),
      isRegionalFallback,
    };
  });

  scored.sort((a, b) => b.score - a.score);

  // Deduplica unidades no mesmo endereço físico (ex.: Sede Regional + Sede Auxiliar)
  // para que o Top 3 mostre 3 opções geográficas distintas sempre que possível
  const picked: ChurchRankResult[] = [];
  const seenAddresses = new Set<string>();

  for (const item of scored) {
    const addrKey = normalizeText(
      item.entry.fullAddress || `${item.entry.church}-${item.entry.city}`
    );
    if (seenAddresses.has(addrKey)) continue;
    seenAddresses.add(addrKey);
    picked.push(item);
    if (picked.length >= limit) break;
  }

  // Completa caso haja menos de `limit` endereços distintos
  if (picked.length < limit) {
    for (const item of scored) {
      if (!picked.some((p) => p.entry.id === item.entry.id)) {
        picked.push(item);
        if (picked.length >= limit) break;
      }
    }
  }

  return picked;
}

/**
 * Parser compatível com a planilha oficial Bloco Bauru (CSV, TSV ou Excel .xlsx)
 * Colunas: Região, Igreja, Tipo, Cidade, Bairro, Endereço Completo,
 * Horários de Cultos, Pastor Responsável, Telefone/WhatsApp do Pastor, Observações
 */
export function parseBlocoBauruCsvOrTable(
  rawText: string
): ChurchDirectoryEntry[] {
  const lines = rawText
    .replace(/\r\n/g, "\n")
    .replace(/\r/g, "\n")
    .split("\n")
    .filter((l) => l.trim().length > 0);

  if (lines.length === 0) return [];

  const delimiter = lines[0].includes("\t")
    ? "\t"
    : lines.some((l) => l.includes(";")) && !lines.some((l) => l.includes('","'))
      ? ";"
      : ",";

  const rows = lines.map((line) => splitDelimitedLine(line, delimiter));
  return rowsToDirectoryEntries(rows);
}

export function parseBlocoBauruExcelBuffer(
  buffer: ArrayBuffer
): ChurchDirectoryEntry[] {
  const workbook = XLSX.read(buffer, { type: "array" });
  const preferredName =
    workbook.SheetNames.find((n) =>
      normalizeText(n).includes("igrejas")
    ) ?? workbook.SheetNames[0];
  if (!preferredName) return [];
  const sheet = workbook.Sheets[preferredName];
  const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: "",
    blankrows: false,
  });
  const stringRows = rawRows.map((row) =>
    (Array.isArray(row) ? row : []).map((cell) => String(cell ?? "").trim())
  );
  return rowsToDirectoryEntries(stringRows);
}

function rowsToDirectoryEntries(rows: string[][]): ChurchDirectoryEntry[] {
  let headerIndex = -1;
  for (let i = 0; i < Math.min(rows.length, 25); i++) {
    const cells = rows[i].map((c) => normalizeText(c));
    if (
      cells.some((c) => c === "igreja" || c === "unidade") &&
      cells.some((c) => c === "cidade") &&
      cells.some((c) => c.includes("endereco") || c.includes("pastor"))
    ) {
      headerIndex = i;
      break;
    }
  }

  if (headerIndex === -1) {
    return [];
  }

  const headers = rows[headerIndex].map((h) => normalizeText(h));
  const colIdx = {
    region: findColIndex(headers, ["regiao", "bloco"]),
    church: findColIndex(headers, ["igreja", "unidade"]),
    type: findColIndex(headers, ["tipo"]),
    city: findColIndex(headers, ["cidade"]),
    neighborhood: findColIndex(headers, ["bairro"]),
    fullAddress: findColIndex(headers, ["endereco completo", "endereco"]),
    serviceHours: findColIndex(headers, ["horarios de cultos", "horarios", "cultos"]),
    pastorName: findColIndex(headers, ["pastor responsavel", "pastor"]),
    pastorPhone: findColIndex(headers, ["telefone whatsapp do pastor", "telefone", "whatsapp"]),
    notes: findColIndex(headers, ["observacoes", "obs"]),
  };

  const entries: ChurchDirectoryEntry[] = [];
  for (let r = headerIndex + 1; r < rows.length; r++) {
    const row = rows[r];
    if (!row || row.every((c) => !c.trim())) continue;

    const church = getCell(row, colIdx.church);
    const city = getCell(row, colIdx.city);
    const fullAddress = getCell(row, colIdx.fullAddress);
    if (!church && !city && !fullAddress) continue;

    entries.push({
      id: `bauru-import-${r}`,
      region: getCell(row, colIdx.region),
      church,
      type: getCell(row, colIdx.type) || "Igreja Local",
      city,
      neighborhood: getCell(row, colIdx.neighborhood),
      fullAddress,
      serviceHours: getCell(row, colIdx.serviceHours),
      pastorName: getCell(row, colIdx.pastorName),
      pastorPhone: getCell(row, colIdx.pastorPhone),
      notes: getCell(row, colIdx.notes),
    });
  }

  return entries;
}

function findColIndex(headers: string[], candidates: string[]): number {
  for (const cand of candidates) {
    const idx = headers.findIndex((h) => h.includes(cand));
    if (idx !== -1) return idx;
  }
  return -1;
}

function getCell(row: string[], idx: number): string {
  if (idx < 0 || idx >= row.length) return "";
  return (row[idx] ?? "").trim();
}

function splitDelimitedLine(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === delimiter && !inQuotes) {
      result.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  result.push(current.trim());
  return result;
}
