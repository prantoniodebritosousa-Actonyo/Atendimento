import {
  getStatusDisplayLabel,
  type Atendimento,
  type AtendimentoStatus,
  type ChurchDirectoryEntry,
  type ConversationMessage,
  type MessageDeliveryStatus,
  type MessageTemplates,
  type PastorOption,
  type SenderConfig,
  type WhatsAppAppMode,
} from "../types";
import { buildGoogleMapsUrl, resolvePastorContact } from "./blocoBauruSearch";

export const DEFAULT_PERSON_WELCOME_TEMPLATE = `Olá, {nome}, tudo bem?

Eu me chamo Carina e sou uma das voluntárias que prestam atendimento às pessoas que desejam apoio emocional no Estado de São Paulo.

Você entrou em contato conosco por meio de uma das nossas postagens no Instagram ou Facebook, correto?`;

export const DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE = `Olá, {nome}, tudo bem?

Já localizamos a Igreja Universal mais próxima de você!

⛪ *Igreja Indicada:* {igreja}
📍 *Endereço Completo:* {endereco}
🗺️ *Como chegar (Google Maps):* {maps}

{horarios}

Qual horário fica melhor para você ir até lá hoje?`;

export const DEFAULT_PASTOR_REFERRAL_TEMPLATE = `Olá, Pastor {pastor}, tudo bem com o senhor?

Estamos encaminhando um atendimento do Bloco Bauru para a {igreja}:

👤 Pessoa Atendida: {nome}
📱 WhatsApp: {whatsapp}
📍 Localidade: {localidade}
📝 Motivo / Relato: {relato}

A pessoa já recebeu o endereço da igreja e foi orientada a procurar o senhor. O senhor já pode entrar em contato para combinar o melhor horário para o atendimento.
Peço que me envie uma foto e o relato do atendimento para registrarmos no sistema. Agradecemos!`;

export const DEFAULT_MESSAGE_TEMPLATES: MessageTemplates = {
  personWelcome: DEFAULT_PERSON_WELCOME_TEMPLATE,
  personChurchAddress: DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
  pastorReferral: DEFAULT_PASTOR_REFERRAL_TEMPLATE,
};

export const WHATSAPP_TEMPLATES = {
  ATENDIMENTO_INICIAL: "atendimento_inicial",
  ENCAMINHAMENTO_PASTOR: "encaminhamento_pastor",
} as const;

export interface WhatsAppTemplateComponent {
  type: "header" | "body" | "button";
  sub_type?: string;
  index?: string;
  parameters: Array<{
    type: "text";
    text: string;
  }>;
}

export interface WhatsAppTemplatePayload {
  name: string;
  language: string;
  components: WhatsAppTemplateComponent[];
}

/**
 * Normaliza parâmetros para modelos aprovados pela Meta Cloud API:
 * sem quebras de linha, tabs ou mais de 4 espaços seguidos, e nunca vazio.
 */
export function sanitizeTemplateParameter(
  value: string | undefined,
  fallback: string
): string {
  const cleaned = String(value ?? "")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  const safe = cleaned || fallback;
  return safe.slice(0, 1000);
}

/**
 * Payload de template Meta para atendimento inicial: `atendimento_inicial`
 * Variável {{1}}: nome da pessoa atendida
 */
export function buildAtendimentoInicialTemplate(params: {
  personName: string;
}): WhatsAppTemplatePayload {
  return {
    name: WHATSAPP_TEMPLATES.ATENDIMENTO_INICIAL,
    language: "pt_BR",
    components: [
      {
        type: "body",
        parameters: [
          {
            type: "text",
            text: sanitizeTemplateParameter(params.personName, "amigo(a)"),
          },
        ],
      },
    ],
  };
}

/**
 * Payload de template Meta para encaminhamento ao pastor: `encaminhamento_pastor`
 * Variáveis do corpo:
 * {{1}} Nome do pastor
 * {{2}} Igreja indicada
 * {{3}} Nome da pessoa atendida
 * {{4}} WhatsApp da pessoa
 * {{5}} Localidade
 * {{6}} Motivo / Relato
 */
export function buildEncaminhamentoPastorTemplate(params: {
  pastorName?: string;
  churchLabel?: string;
  personName: string;
  personPhone: string;
  locationLabel: string;
  summary: string;
}): WhatsAppTemplatePayload {
  const phoneDisplay = params.personPhone.trim()
    ? formatPhoneWithCountryCode(params.personPhone)
    : "Não informado";

  return {
    name: WHATSAPP_TEMPLATES.ENCAMINHAMENTO_PASTOR,
    language: "pt_BR",
    components: [
      {
        type: "body",
        parameters: [
          {
            type: "text",
            text: sanitizeTemplateParameter(params.pastorName, "Pastor"),
          },
          {
            type: "text",
            text: sanitizeTemplateParameter(params.churchLabel, "sua igreja"),
          },
          {
            type: "text",
            text: sanitizeTemplateParameter(params.personName, "Não informado"),
          },
          {
            type: "text",
            text: sanitizeTemplateParameter(phoneDisplay, "Não informado"),
          },
          {
            type: "text",
            text: sanitizeTemplateParameter(
              params.locationLabel,
              "Não informada"
            ),
          },
          {
            type: "text",
            text: sanitizeTemplateParameter(params.summary, "Não informado"),
          },
        ],
      },
    ],
  };
}

export function resolveEffectiveTemplates(
  senderConfig?: Partial<SenderConfig>
): MessageTemplates {
  const custom = senderConfig?.templates;
  return {
    personWelcome:
      typeof custom?.personWelcome === "string" && custom.personWelcome.trim()
        ? custom.personWelcome
        : DEFAULT_PERSON_WELCOME_TEMPLATE,
    personChurchAddress:
      typeof custom?.personChurchAddress === "string" &&
      custom.personChurchAddress.trim()
        ? custom.personChurchAddress
        : DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
    pastorReferral:
      typeof custom?.pastorReferral === "string" && custom.pastorReferral.trim()
        ? custom.pastorReferral
        : DEFAULT_PASTOR_REFERRAL_TEMPLATE,
  };
}

/**
 * Extrai o primeiro número brasileiro válido (caso haja mais de um separado por '/')
 * e normaliza para formato wa.me (55 + DDD + número).
 */
export function normalizePhoneDigits(raw: string): string {
  const primaryPart = raw.split(/[\/|;]/)[0] ?? raw;
  const digits = primaryPart.replace(/\D/g, "");
  if (!digits) return "";
  if (digits.startsWith("55") && digits.length >= 12 && digits.length <= 13) {
    return digits;
  }
  if (digits.length >= 10 && digits.length <= 11) {
    return `55${digits}`;
  }
  return digits;
}

/**
 * Máscara dinâmica `(XX) XXXXX-XXXX` (ou `(XX) XXXX-XXXX` se 10 dígitos)
 * removendo o prefixo +55 quando colado.
 */
export function formatPhoneMask(raw: string): string {
  let digits = raw.replace(/\D/g, "");
  if (digits.startsWith("55") && digits.length > 11) {
    digits = digits.slice(2);
  }
  digits = digits.slice(0, 11);

  if (!digits) return "";
  if (digits.length <= 2) return `(${digits}`;
  if (digits.length <= 6) return `(${digits.slice(0, 2)}) ${digits.slice(2)}`;
  if (digits.length <= 10) {
    return `(${digits.slice(0, 2)}) ${digits.slice(2, 6)}-${digits.slice(6)}`;
  }
  return `(${digits.slice(0, 2)}) ${digits.slice(2, 7)}-${digits.slice(7, 11)}`;
}

export function formatPhoneDisplay(raw: string): string {
  if (!raw || raw.trim() === "-") return "Não informado";
  const primaryPart = raw.split(/[\/|;]/)[0] ?? raw;
  const digits = primaryPart.replace(/\D/g, "");
  if (!digits) return raw;
  const local =
    digits.startsWith("55") && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return raw;
}

export function formatPhoneWithCountryCode(raw: string): string {
  const formatted = formatPhoneDisplay(raw);
  if (!formatted || formatted === "Não informado") return "Não informado";
  return `+55 ${formatted}`;
}

function getPlatformKind(): "android" | "ios" | "desktop" {
  if (typeof navigator === "undefined") return "desktop";
  const ua = navigator.userAgent || "";
  if (/Android/i.test(ua)) return "android";
  if (/iPhone|iPad|iPod/i.test(ua)) return "ios";
  return "desktop";
}

export interface WhatsAppLinkInfo {
  url: string;
  isNativeScheme: boolean;
  buttonLabel: string;
}

export function buildWhatsAppLink(
  phone: string,
  message: string,
  mode: WhatsAppAppMode = "business"
): WhatsAppLinkInfo | null {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 10) return null;

  const encodedText = encodeURIComponent(message);
  const platform = getPlatformKind();

  if (mode === "business") {
    if (platform === "android") {
      const fallbackUrl = encodeURIComponent(
        `https://api.whatsapp.com/send?phone=${digits}&text=${encodedText}`
      );
      return {
        url: `intent://send?phone=${digits}&text=${encodedText}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${fallbackUrl};end`,
        isNativeScheme: true,
        buttonLabel: "Abrir no WhatsApp Business",
      };
    }
    if (platform === "ios") {
      return {
        url: `whatsapp-smb://send?phone=${digits}&text=${encodedText}`,
        isNativeScheme: true,
        buttonLabel: "Abrir no WhatsApp Business",
      };
    }
    return {
      url: `https://web.whatsapp.com/send?phone=${digits}&text=${encodedText}`,
      isNativeScheme: false,
      buttonLabel: "Abrir no WhatsApp Business (Web)",
    };
  }

  if (mode === "web") {
    return {
      url: `https://web.whatsapp.com/send?phone=${digits}&text=${encodedText}`,
      isNativeScheme: false,
      buttonLabel: "Abrir no WhatsApp Web",
    };
  }

  return {
    url: `https://wa.me/${digits}?text=${encodedText}`,
    isNativeScheme: false,
    buttonLabel: "Abrir no WhatsApp",
  };
}

export function buildWhatsAppShareLink(
  message: string,
  mode: WhatsAppAppMode = "business"
): WhatsAppLinkInfo {
  const encodedText = encodeURIComponent(message);
  const platform = getPlatformKind();

  if (mode === "business") {
    if (platform === "android") {
      const fallbackUrl = encodeURIComponent(
        `https://api.whatsapp.com/send?text=${encodedText}`
      );
      return {
        url: `intent://send?text=${encodedText}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${fallbackUrl};end`,
        isNativeScheme: true,
        buttonLabel: "Compartilhar no WhatsApp Business",
      };
    }
    if (platform === "ios") {
      return {
        url: `whatsapp-smb://send?text=${encodedText}`,
        isNativeScheme: true,
        buttonLabel: "Compartilhar no WhatsApp Business",
      };
    }
    return {
      url: `https://web.whatsapp.com/send?text=${encodedText}`,
      isNativeScheme: false,
      buttonLabel: "Compartilhar no WhatsApp Business (Web)",
    };
  }

  if (mode === "web") {
    return {
      url: `https://web.whatsapp.com/send?text=${encodedText}`,
      isNativeScheme: false,
      buttonLabel: "Compartilhar no WhatsApp Web",
    };
  }

  return {
    url: `https://wa.me/?text=${encodedText}`,
    isNativeScheme: false,
    buttonLabel: "Compartilhar no WhatsApp",
  };
}

export function buildWhatsAppUrl(
  phone: string,
  message: string,
  mode: WhatsAppAppMode = "business"
): string | null {
  return buildWhatsAppLink(phone, message, mode)?.url ?? null;
}

export function buildWhatsAppShareUrl(
  message: string,
  mode: WhatsAppAppMode = "business"
): string {
  return buildWhatsAppShareLink(message, mode).url;
}

function appendSignature(body: string, signature?: string): string {
  const sig = signature?.trim();
  if (!sig) return body;
  return `${body}\n\n${sig}`;
}

function stripTrailingSignature(body: string, signature?: string): string {
  const sig = signature?.trim();
  if (!sig) return body.trim();
  const suffix = `\n\n${sig}`;
  if (body.trimEnd().endsWith(suffix)) {
    return body.trimEnd().slice(0, -suffix.length).trimEnd();
  }
  return body.trim();
}

function replaceLiteralAll(
  text: string,
  search: string,
  replacement: string
): string {
  const needle = search.trim();
  if (!needle) return text;
  return text.split(needle).join(replacement);
}

function renderTemplateVariables(
  template: string,
  vars: Record<string, string>
): string {
  let result = template;

  if (!vars.nome?.trim()) {
    result = result
      .replace(/Olá,\s*\{nome\}\s*,/gi, "Olá,")
      .replace(/Olá\s+\{nome\}\s*,/gi, "Olá,")
      .replace(/,\s*\{nome\}/gi, "")
      .replace(/\{nome\}\s*,/gi, "")
      .replace(/\{nome\}/gi, "");
  }

  if (!vars.pastor?.trim()) {
    result = result
      .replace(/Pastor\s+\{pastor\}/gi, "Pastor")
      .replace(/Pr\.\s*\{pastor\}/gi, "Pastor")
      .replace(/\{pastor\}/gi, "Pastor");
  }

  for (const [key, val] of Object.entries(vars)) {
    const pattern = new RegExp(`\\{${key}\\}`, "gi");
    result = result.replace(pattern, val);
  }

  return result.replace(/[ \t]+\n/g, "\n").trim();
}

/**
 * Etapa 3 — Mensagem 1 (Padrão 1º Contato com a Pessoa Atendida)
 */
export function buildPersonWelcomeMessage(params: {
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const templates = resolveEffectiveTemplates(params.senderConfig);
  const name = params.personName.trim();
  const churchLabel = params.church
    ? `${params.church.church} (${params.church.city})`
    : "";
  const cityLabel = params.church?.city || "";

  const body = renderTemplateVariables(templates.personWelcome, {
    nome: name,
    igreja: churchLabel,
    cidade: cityLabel,
    atendente:
      params.senderConfig.channelName.trim() ||
      "Plantão Atendimento Bloco Bauru",
  });

  return appendSignature(body, params.senderConfig.signature);
}

/**
 * Etapa 3 — Modelo opcional com Endereço da Igreja + Google Maps (após 1º contato)
 */
export function buildPersonChurchAddressMessage(params: {
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  if (!params.church) {
    return buildPersonWelcomeMessage(params);
  }

  const templates = resolveEffectiveTemplates(params.senderConfig);
  const firstName = params.personName.trim().split(/\s+/)[0] || "";
  const mapsUrl = buildGoogleMapsUrl(params.church);
  const address =
    params.church.fullAddress ||
    `${params.church.neighborhood}, ${params.church.city}`;
  const horariosBlock = params.church.serviceHours.trim()
    ? `⏰ *Horários de Cultos:* ${params.church.serviceHours.trim()}\nNos intervalos entre as reuniões, nossa equipe e o pastor estão à disposição para atendê-lo(a) pessoalmente.`
    : `⏰ *Atendimento Presencial:* Os atendimentos acontecem durante o dia, nos intervalos entre as reuniões. Ao chegar à igreja, procure o pastor ou um obreiro de plantão para ser acolhido(a).`;

  const body = renderTemplateVariables(templates.personChurchAddress, {
    nome: firstName,
    igreja: `${params.church.church} (${params.church.city})`,
    endereco: address,
    maps: mapsUrl,
    horarios: horariosBlock,
    cidade: params.church.city,
  });

  return appendSignature(body, params.senderConfig.signature);
}

/**
 * Etapa 3 — Mensagem 2 (Padrão 1º Contato / Encaminhamento para o Pastor)
 */
export function buildPastorReferralMessage(params: {
  personName: string;
  personPhone: string;
  locationLabel: string;
  summary: string;
  church?: ChurchDirectoryEntry;
  selectedPastor?: PastorOption;
  senderConfig: SenderConfig;
  directory?: ChurchDirectoryEntry[];
}): string {
  const templates = resolveEffectiveTemplates(params.senderConfig);
  const pastorInfo = params.selectedPastor
    ? {
        pastorName: params.selectedPastor.name,
        phone: params.selectedPastor.phone,
      }
    : params.church
      ? resolvePastorContact(params.church, params.directory)
      : null;

  const pastorNameDisplay =
    pastorInfo &&
    pastorInfo.pastorName &&
    !pastorInfo.pastorName.toUpperCase().includes("SEM PASTOR")
      ? pastorInfo.pastorName.replace(/\s*\(Regional.*\)$/i, "").trim()
      : "";

  const churchLabel = params.church
    ? `${params.church.church} (${params.church.city})`
    : "sua igreja";

  const phoneDisplay = params.personPhone.trim()
    ? formatPhoneWithCountryCode(params.personPhone)
    : "Não informado";

  const body = renderTemplateVariables(templates.pastorReferral, {
    pastor: pastorNameDisplay,
    igreja: churchLabel,
    nome: params.personName.trim() || "Não informado",
    whatsapp: phoneDisplay,
    localidade:
      params.locationLabel.trim() || params.church?.city || "Não informada",
    relato: params.summary.trim() || "Não informado",
  });

  return appendSignature(body, params.senderConfig.signature);
}

/**
 * Converte uma mensagem editada na Etapa 3 em modelo reutilizável com variáveis
 */
export function extractPersonWelcomeTemplate(params: {
  message: string;
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  let tpl = stripTrailingSignature(
    params.message,
    params.senderConfig.signature
  );
  const name = params.personName.trim();
  if (name) {
    tpl = replaceLiteralAll(tpl, name, "{nome}");
  } else {
    tpl = tpl.replace(/Olá,\s*tudo bem\?/i, "Olá, {nome}, tudo bem?");
  }
  if (params.church) {
    tpl = replaceLiteralAll(
      tpl,
      `${params.church.church} (${params.church.city})`,
      "{igreja}"
    );
  }
  return tpl;
}

export function extractPersonChurchAddressTemplate(params: {
  message: string;
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  let tpl = stripTrailingSignature(
    params.message,
    params.senderConfig.signature
  );
  const firstName = params.personName.trim().split(/\s+/)[0] || "";
  if (firstName) {
    tpl = replaceLiteralAll(tpl, firstName, "{nome}");
  } else {
    tpl = tpl.replace(/Olá,\s*tudo bem\?/i, "Olá, {nome}, tudo bem?");
  }
  if (params.church) {
    const mapsUrl = buildGoogleMapsUrl(params.church);
    const address =
      params.church.fullAddress ||
      `${params.church.neighborhood}, ${params.church.city}`;
    const horariosBlock = params.church.serviceHours.trim()
      ? `⏰ *Horários de Cultos:* ${params.church.serviceHours.trim()}\nNos intervalos entre as reuniões, nossa equipe e o pastor estão à disposição para atendê-lo(a) pessoalmente.`
      : `⏰ *Atendimento Presencial:* Os atendimentos acontecem durante o dia, nos intervalos entre as reuniões. Ao chegar à igreja, procure o pastor ou um obreiro de plantão para ser acolhido(a).`;

    tpl = replaceLiteralAll(tpl, horariosBlock, "{horarios}");
    tpl = replaceLiteralAll(tpl, mapsUrl, "{maps}");
    tpl = replaceLiteralAll(tpl, address, "{endereco}");
    tpl = replaceLiteralAll(
      tpl,
      `${params.church.church} (${params.church.city})`,
      "{igreja}"
    );
  }
  return tpl;
}

export function extractPastorReferralTemplate(params: {
  message: string;
  personName: string;
  personPhone: string;
  locationLabel: string;
  summary: string;
  church?: ChurchDirectoryEntry;
  selectedPastor?: PastorOption;
  senderConfig: SenderConfig;
  directory?: ChurchDirectoryEntry[];
}): string {
  let tpl = stripTrailingSignature(
    params.message,
    params.senderConfig.signature
  );

  const pastorInfo = params.selectedPastor
    ? {
        pastorName: params.selectedPastor.name,
        phone: params.selectedPastor.phone,
      }
    : params.church
      ? resolvePastorContact(params.church, params.directory)
      : null;

  const pastorNameDisplay =
    pastorInfo &&
    pastorInfo.pastorName &&
    !pastorInfo.pastorName.toUpperCase().includes("SEM PASTOR")
      ? pastorInfo.pastorName.replace(/\s*\(Regional.*\)$/i, "").trim()
      : "";

  if (pastorNameDisplay) {
    tpl = replaceLiteralAll(tpl, pastorNameDisplay, "{pastor}");
  }
  if (params.church) {
    tpl = replaceLiteralAll(
      tpl,
      `${params.church.church} (${params.church.city})`,
      "{igreja}"
    );
  }
  if (params.personName.trim()) {
    tpl = replaceLiteralAll(tpl, params.personName.trim(), "{nome}");
  }
  if (params.personPhone.trim()) {
    tpl = replaceLiteralAll(
      tpl,
      formatPhoneWithCountryCode(params.personPhone),
      "{whatsapp}"
    );
  }
  const loc = params.locationLabel.trim() || params.church?.city || "";
  if (loc) {
    tpl = replaceLiteralAll(tpl, loc, "{localidade}");
  }
  if (params.summary.trim()) {
    tpl = replaceLiteralAll(tpl, params.summary.trim(), "{relato}");
  }

  return tpl;
}

/**
 * Etapa 4 — Relato Oficial Padrão (resumido) com desfecho, relato do pastor e status da foto
 */
export function buildOfficialWhatsappReport(params: {
  createdAt: string;
  personName: string;
  personPhone: string;
  cityNeighborhood: string;
  church?: ChurchDirectoryEntry;
  selectedPastor?: PastorOption;
  summary: string;
  pastorReport?: string;
  hasPastorPhoto?: boolean;
  status: AtendimentoStatus;
  senderConfig: SenderConfig;
  directory?: ChurchDirectoryEntry[];
}): string {
  const dateObj = new Date(params.createdAt || Date.now());
  const dateFormatted = Number.isNaN(dateObj.getTime())
    ? new Date().toLocaleString("pt-BR")
    : dateObj.toLocaleString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
        hour: "2-digit",
        minute: "2-digit",
      });

  const phoneText = params.personPhone.trim()
    ? formatPhoneWithCountryCode(params.personPhone)
    : "Não informado";

  const churchLabel = params.church
    ? `${params.church.church} (${params.church.city})`
    : "Não definida";

  let pastorLabel = "Não definido";
  if (params.selectedPastor) {
    pastorLabel = params.selectedPastor.name;
  } else if (params.church) {
    const resolved = resolvePastorContact(params.church, params.directory);
    pastorLabel = resolved.pastorName;
  }

  const lines = [
    `*RELATO DE ATENDIMENTO · BLOCO BAURU*`,
    ``,
    `Data: ${dateFormatted}`,
    `Pessoa: ${params.personName.trim() || "Não informado"} (${phoneText})`,
    `Localidade: ${params.cityNeighborhood.trim() || params.church?.city || "Não informado"}`,
    `Igreja: ${churchLabel}`,
    `Pastor: ${pastorLabel}`,
    `Status: ${getStatusDisplayLabel(params.status)}`,
    ``,
    `*Resumo / Desfecho:*`,
    params.summary.trim() || "Atendimento encaminhado pela equipe do Bloco Bauru.",
  ];

  const cleanPastorReport = params.pastorReport?.trim();
  if (cleanPastorReport) {
    lines.push(``, `*Relato do Pastor:*`, cleanPastorReport);
  }

  lines.push(
    ``,
    `Foto do atendimento: ${params.hasPastorPhoto ? "Enviada pelo pastor (anexada)" : "Aguardando envio"}`
  );

  const channelName = params.senderConfig.channelName.trim();
  if (channelName) {
    lines.push(`Atendente: ${channelName}`);
  }

  return lines.join("\n");
}

const STATUS_PRIORITY: Record<MessageDeliveryStatus, number> = {
  accepted: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

/**
 * Mescla duas listas de mensagens sem duplicar e mantendo ordem cronológica e o melhor status de entrega.
 */
export function mergeConversationThreads(
  threadA: ConversationMessage[] = [],
  threadB: ConversationMessage[] = []
): ConversationMessage[] {
  const byKey = new Map<string, ConversationMessage>();
  const keyOf = (m: ConversationMessage) => m.wamid || m.id;

  for (const msg of [...threadA, ...threadB]) {
    if (!msg) continue;
    const key = keyOf(msg);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, msg);
      continue;
    }
    const prevRank = prev.deliveryStatus ? STATUS_PRIORITY[prev.deliveryStatus] : 0;
    const nextRank = msg.deliveryStatus ? STATUS_PRIORITY[msg.deliveryStatus] : 0;
    const winner = nextRank >= prevRank ? msg : prev;
    byKey.set(key, {
      ...prev,
      ...winner,
      imageDataUrl: msg.imageDataUrl || prev.imageDataUrl,
    });
  }

  return Array.from(byKey.values()).sort(
    (a, b) =>
      (new Date(a.timestamp).getTime() || 0) -
      (new Date(b.timestamp).getTime() || 0)
  );
}

/**
 * Extrai o texto das respostas recebidas do pastor dentro do app para pré-preencher o relato final.
 */
export function extractPastorReportFromThread(
  pastorThread?: ConversationMessage[]
): string {
  if (!pastorThread || pastorThread.length === 0) return "";
  const inbound = pastorThread
    .filter((m) => m.direction === "inbound" && m.text.trim())
    .map((m) => m.text.trim());
  if (inbound.length === 0) return "";
  return inbound.slice(-3).join("\n");
}

/**
 * Retorna a última imagem enviada pelo pastor na conversa (se houver).
 */
export function getLatestPastorPhoto(
  pastorThread?: ConversationMessage[]
): string | undefined {
  if (!pastorThread || pastorThread.length === 0) return undefined;
  for (let i = pastorThread.length - 1; i >= 0; i -= 1) {
    const m = pastorThread[i];
    if (m.direction === "inbound" && m.imageDataUrl) {
      return m.imageDataUrl;
    }
  }
  return undefined;
}

function singlePhoneMatch(cleanA: string, cleanB: string): boolean {
  if (cleanA.length < 8 || cleanB.length < 8) return false;

  const localA =
    cleanA.startsWith("55") && cleanA.length >= 12 ? cleanA.slice(2) : cleanA;
  const localB =
    cleanB.startsWith("55") && cleanB.length >= 12 ? cleanB.slice(2) : cleanB;

  if (localA === localB) return true;

  // Tolerar diferença de 9º dígito no mesmo DDD (ex.: 14999991234 vs 1499991234)
  if (localA.length >= 10 && localB.length >= 10) {
    const dddA = localA.slice(0, 2);
    const dddB = localB.slice(0, 2);
    if (dddA === dddB && localA.slice(-8) === localB.slice(-8)) {
      return true;
    }
  }
  return false;
}

/**
 * Compara dois números brasileiros de WhatsApp (suportando múltiplos telefones separados por "/", "|" ou ";")
 * considerando variações com/sem 55 e 9º dígito.
 */
export function phonesMatch(phoneA: string, phoneB: string): boolean {
  const partsA = phoneA
    .split(/[\/|;]/)
    .map((s) => s.replace(/\D/g, ""))
    .filter((s) => s.length >= 8);
  const partsB = phoneB
    .split(/[\/|;]/)
    .map((s) => s.replace(/\D/g, ""))
    .filter((s) => s.length >= 8);
  for (const a of partsA) {
    for (const b of partsB) {
      if (singlePhoneMatch(a, b)) return true;
    }
  }
  return false;
}

/**
 * Retorna a última mensagem trocada (com a pessoa ou com o pastor) neste atendimento.
 */
export function getLatestConversationMessage(
  item: Atendimento
): ConversationMessage | null {
  const all = [
    ...(item.personThread ?? []),
    ...(item.pastorThread ?? []),
  ];
  if (all.length === 0) return null;
  let latest = all[0];
  let latestTime = new Date(latest.timestamp).getTime() || 0;
  for (let i = 1; i < all.length; i += 1) {
    const ts = new Date(all[i].timestamp).getTime() || 0;
    if (ts >= latestTime) {
      latest = all[i];
      latestTime = ts;
    }
  }
  return latest;
}

/**
 * Formata o histórico de conversas (pessoa + pastor) para importação direta na Etapa 4.
 */
export function formatThreadTranscript(params: {
  personThread?: ConversationMessage[];
  pastorThread?: ConversationMessage[];
  personName?: string;
  pastorName?: string;
}): string {
  const combined = [
    ...(params.personThread ?? []).map((m) => ({ ...m, scope: "Pessoa" })),
    ...(params.pastorThread ?? []).map((m) => ({ ...m, scope: "Pastor" })),
  ].sort(
    (a, b) =>
      (new Date(a.timestamp).getTime() || 0) -
      (new Date(b.timestamp).getTime() || 0)
  );

  if (combined.length === 0) return "";

  return combined
    .map((m) => {
      const d = new Date(m.timestamp);
      const timeLabel = Number.isNaN(d.getTime())
        ? ""
        : d.toLocaleString("pt-BR", {
            day: "2-digit",
            month: "2-digit",
            hour: "2-digit",
            minute: "2-digit",
          });
      const who =
        m.direction === "outbound"
          ? `Atendente -> ${m.scope}`
          : m.scope === "Pessoa"
            ? params.personName?.trim() || "Pessoa Atendida"
            : params.pastorName?.trim() || "Pastor";
      return `[${timeLabel}] ${who}: ${m.text}`;
    })
    .join("\n\n");
}

export function isRegionalHeadquarters(
  church?: ChurchDirectoryEntry
): boolean {
  if (!church) return false;
  const hay = `${church.type} ${church.church}`
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  return hay.includes("sede") || hay.includes("catedral");
}

export function buildPersonServiceHoursMessage(params: {
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const firstName = params.personName.trim().split(/\s+/)[0] || "";
  const greeting = firstName ? `Olá, ${firstName}! Tudo bem?` : "Olá! Tudo bem?";

  const church = params.church;
  const locationLabel = church
    ? `na *${church.church}*${
        church.fullAddress || church.city
          ? ` (${church.fullAddress || church.city})`
          : ""
      }`
    : "na igreja indicada";

  const customHours = church?.serviceHours?.trim() || "";
  const isSede = isRegionalHeadquarters(church);

  let scheduleBlock: string;
  if (customHours) {
    scheduleBlock =
      `⏰ *Horários de cultos nesta unidade:*\n` +
      `• ${customHours}`;
  } else if (isSede) {
    scheduleBlock =
      `⏰ *Horários habituais dos cultos (Sede Regional):*\n` +
      `• 7h • 10h • 12h • 15h • 18h • 19h30`;
  } else {
    scheduleBlock =
      `⏰ *Horários habituais dos cultos:*\n` +
      `• Manhã: *7h ou 8h*\n` +
      `• Tarde: *15h*\n` +
      `• Noite: *19h ou 19h30*`;
  }

  const durationHint =
    !customHours && isSede
      ? `• Manhã e tarde (durante a semana): cerca de *1 hora* — bons horários para atendimento: logo após as 8h, 11h, 13h ou 16h\n` +
        `• Noite (durante a semana) e fim de semana: cerca de *1 hora e meia (1h30)*`
      : `• Manhã e tarde (durante a semana): cerca de *1 hora*\n` +
        `• Noite (durante a semana) e fim de semana: cerca de *1 hora e meia (1h30)*`;

  const closing =
    !customHours && !isSede
      ? `Qual horário fica melhor para você ir até a igreja? Se quiser confirmar o horário exato de início na sua unidade, me avise que verifico para você!`
      : `Qual horário fica melhor para você ir até a igreja? Se preferir, posso avisar o pastor do horário aproximado em que você pretende chegar.`;

  const body =
    `${greeting}\n\n` +
    `Para o seu atendimento presencial ${locationLabel}, o ideal é comparecer *nos intervalos entre os horários de cultos*, assim o pastor consegue atendê-lo(a) com calma.\n\n` +
    `${scheduleBlock}\n\n` +
    `🕒 *Duração aproximada de cada culto:*\n` +
    `${durationHint}\n\n` +
    `${closing}`;

  return appendSignature(body, params.senderConfig.signature);
}

export function buildPersonConfirmTimeMessage(params: {
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const firstName = params.personName.trim().split(/\s+/)[0] || "";
  const greeting = firstName ? `Olá, ${firstName}!` : "Olá!";
  const churchPart = params.church
    ? ` na ${params.church.church} (${params.church.fullAddress || params.church.city})`
    : " na Igreja Universal indicada";
  const body = `${greeting} Tudo bem?\n\nConseguiu verificar qual horário fica melhor para comparecer ao atendimento presencial${churchPart}?\nO pastor já está avisado para recebê-lo(a).`;
  return appendSignature(body, params.senderConfig.signature);
}

export function buildPastorFollowUpPhotoMessage(params: {
  personName: string;
  pastorName?: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const pastorDisplay =
    params.pastorName &&
    !params.pastorName.toUpperCase().includes("SEM PASTOR")
      ? `Pastor ${params.pastorName.replace(/\s*\(Regional.*\)$/i, "").trim()}`
      : "Pastor";
  const personDisplay = params.personName.trim() || "da pessoa encaminhada";
  const churchPart = params.church ? ` (${params.church.church})` : "";
  const body = `Olá, ${pastorDisplay}, a paz!\n\nPassando para confirmar se o senhor já conseguiu falar ou atender ${personDisplay}${churchPart}.\nAssim que o atendimento for realizado, por favor nos envie aqui a foto e um breve relato para registrarmos no sistema. Obrigada!`;
  return appendSignature(body, params.senderConfig.signature);
}

