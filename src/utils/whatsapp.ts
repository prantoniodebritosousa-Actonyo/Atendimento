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

export const DEFAULT_PERSON_WELCOME_TEMPLATE = `Olá, boa tarde, me chamo Carina sou uma das voluntárias que presta atendimento àqueles que desejam um apoio emocional no Estado de São Paulo. Você entrou em contato conosco através de uma das nossas postagens do Instagram/ Facebook, correto?`;

export const DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE = `Olá, {nome}, tudo bem?

Já localizamos a Igreja Universal mais próxima de você!

⛪ *Igreja Indicada:* {igreja}
📍 *Endereço Completo:* {endereco}
🗺️ *Como chegar (Google Maps):* {maps}

{horarios}

Qual horário fica melhor para você ir até lá hoje?`;

export const DEFAULT_PERSON_CONFIRM_TIME_TEMPLATE = `Conseguiu verificar qual horário fica melhor para comparecer ao atendimento presencial na {igreja} ({endereco})?
O pastor já está avisado para recebê-lo(a).`;

export const DEFAULT_PASTOR_REFERRAL_TEMPLATE = `Olá, Pastor {pastor}, tudo bem com o senhor?

Estamos encaminhando um atendimento do Bloco Bauru para a {igreja}:

👤 Pessoa Atendida: {nome}
📱 WhatsApp: {whatsapp}
📍 Localidade: {localidade}
📝 Motivo / Relato: {relato}

A pessoa já recebeu o endereço da igreja e foi orientada a procurar o senhor. O senhor já pode entrar em contato para combinar o melhor horário para o atendimento.
Peço que me envie uma foto e o relato do atendimento para registrarmos no sistema. Agradecemos!`;

export const DEFAULT_PASTOR_FOLLOWUP_PHOTO_TEMPLATE = `Olá, {pastor}, tudo bem?

Passando para confirmar se o senhor já conseguiu falar ou atender {nome}{igreja}.
Assim que o atendimento for realizado, por favor nos envie aqui a foto e um breve relato para registrarmos no sistema. Obrigada!`;

export const DEFAULT_MESSAGE_TEMPLATES: MessageTemplates = {
  personWelcome: DEFAULT_PERSON_WELCOME_TEMPLATE,
  personChurchAddress: DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
  personConfirmTime: DEFAULT_PERSON_CONFIRM_TIME_TEMPLATE,
  pastorReferral: DEFAULT_PASTOR_REFERRAL_TEMPLATE,
  pastorFollowUpPhoto: DEFAULT_PASTOR_FOLLOWUP_PHOTO_TEMPLATE,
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

const LEGACY_PASTOR_FOLLOWUP_NORM =
  "ola pastor a paz passando para confirmar se o senhor ja conseguiu falar ou atender nome igreja assim que o atendimento for realizado por favor nos envie aqui a foto e um breve relato para registrarmos no sistema obrigada";

function normalizeTemplateForMatch(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function isLegacyCarinaWelcome(text: string): boolean {
  const norm = normalizeTemplateForMatch(text);
  if (!norm) return false;
  if (norm === normalizeTemplateForMatch(DEFAULT_PERSON_WELCOME_TEMPLATE)) {
    return false;
  }
  return (
    norm.includes("me chamo carina") &&
    (norm.includes("prestam atendimento") ||
      norm.includes("por meio de uma das nossas postagens") ||
      norm.includes("instagram ou facebook") ||
      norm.includes("as pessoas que desejam apoio emocional"))
  );
}

function stripPastorAPazGreeting(text: string): string {
  return text
    .replace(/,\s*a\s+paz\s*[!.,;]*/gi, ", tudo bem?")
    .replace(/\ba\s+paz\s*[!.,;]*\s*/gi, "")
    .replace(/,\s*,/g, ",")
    .trim();
}

function stripArrivalLine(text: string): string {
  return text
    .replace(
      /\s*Ao chegar à igreja,?\s*procure o pastor ou um obreiro de plantão para ser acolhido\(a\) com calma\.?\s*/gi,
      "\n\n"
    )
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function stripConfirmTimeGreeting(text: string): string {
  return text
    .replace(/^\s*Ol[áa],?\s*(?:\{nome\}[!,.\s]*)?[Tt]udo bem\??\s*/i, "")
    .trim();
}

export function resolveEffectiveTemplates(
  senderConfig?: Partial<SenderConfig>
): Required<MessageTemplates> {
  const custom = senderConfig?.templates;

  const rawWelcome =
    typeof custom?.personWelcome === "string" ? custom.personWelcome.trim() : "";
  const personWelcome =
    rawWelcome && !isLegacyCarinaWelcome(rawWelcome)
      ? custom!.personWelcome!
      : DEFAULT_PERSON_WELCOME_TEMPLATE;

  const rawChurchAddress =
    typeof custom?.personChurchAddress === "string"
      ? custom.personChurchAddress.trim()
      : "";
  const personChurchAddress = rawChurchAddress
    ? stripArrivalLine(custom!.personChurchAddress!)
    : DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE;

  const rawConfirmTime =
    typeof custom?.personConfirmTime === "string"
      ? custom.personConfirmTime.trim()
      : "";
  const cleanedConfirmTime = rawConfirmTime
    ? stripConfirmTimeGreeting(custom!.personConfirmTime!)
    : "";
  const personConfirmTime = cleanedConfirmTime
    ? cleanedConfirmTime
    : DEFAULT_PERSON_CONFIRM_TIME_TEMPLATE;

  const rawPastorReferral =
    typeof custom?.pastorReferral === "string"
      ? custom.pastorReferral.trim()
      : "";
  const pastorReferral = rawPastorReferral
    ? stripPastorAPazGreeting(custom!.pastorReferral!)
    : DEFAULT_PASTOR_REFERRAL_TEMPLATE;

  const rawPastorFollowUp =
    typeof custom?.pastorFollowUpPhoto === "string"
      ? custom.pastorFollowUpPhoto.trim()
      : "";
  const pastorFollowUpPhoto =
    rawPastorFollowUp &&
    normalizeTemplateForMatch(rawPastorFollowUp) !== LEGACY_PASTOR_FOLLOWUP_NORM
      ? stripPastorAPazGreeting(custom!.pastorFollowUpPhoto!)
      : DEFAULT_PASTOR_FOLLOWUP_PHOTO_TEMPLATE;

  return {
    personWelcome,
    personChurchAddress,
    personConfirmTime,
    pastorReferral,
    pastorFollowUpPhoto,
  };
}

/**
 * Extrai o primeiro número brasileiro válido (caso haja mais de um separado por '/')
 * e normaliza para formato wa.me (55 + DDD + número).
 */
export function normalizePhoneDigits(raw: string): string {
  const primaryPart = raw.split(/[\/|;]/)[0] ?? raw;
  let digits = primaryPart.replace(/\D/g, "");
  if (!digits) return "";
  // Remove leading 0 from Brazilian DDD formats (ex.: 014997308626 or 55014997308626)
  if (digits.startsWith("0") && (digits.length === 11 || digits.length === 12)) {
    digits = digits.slice(1);
  }
  if (digits.startsWith("550") && (digits.length === 13 || digits.length === 14)) {
    digits = `55${digits.slice(3)}`;
  }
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

function encodeWhatsAppText(message: string): string {
  return encodeURIComponent(message).replace(
    /[!'()*]/g,
    (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`
  );
}

export interface WhatsAppLinkInfo {
  url: string;
  fallbackUrl?: string;
  isNativeScheme: boolean;
  buttonLabel: string;
  mobileLabel: string;
}

export function isInIframe(): boolean {
  if (typeof window === "undefined") return false;
  try {
    return window.self !== window.top;
  } catch {
    return true;
  }
}

export function getWhatsAppLinkTarget(
  link: Pick<WhatsAppLinkInfo, "isNativeScheme">
): "_blank" | "_top" | undefined {
  if (!link.isNativeScheme) return "_blank";
  return isInIframe() ? "_top" : undefined;
}

function buildAndroidBusinessIntent(
  query: string,
  fallbackUrl: string
): string {
  return `intent://send?${query}#Intent;scheme=whatsapp;package=com.whatsapp.w4b;S.browser_fallback_url=${encodeURIComponent(fallbackUrl)};end`;
}

export function buildWhatsAppLink(
  phone: string,
  message: string,
  mode: WhatsAppAppMode = "business"
): WhatsAppLinkInfo | null {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 10) return null;

  const encodedText = encodeWhatsAppText(message);
  const platform = getPlatformKind();
  const query = `phone=${digits}&text=${encodedText}`;
  const universalUrl = `https://api.whatsapp.com/send?${query}`;

  if (mode === "business") {
    if (platform === "android") {
      return {
        url: buildAndroidBusinessIntent(query, universalUrl),
        fallbackUrl: universalUrl,
        isNativeScheme: true,
        buttonLabel: "Abrir no WhatsApp Business",
        mobileLabel: "Abrir WA Business",
      };
    }
    if (platform === "ios") {
      return {
        url: `whatsapp-smb://send?${query}`,
        fallbackUrl: universalUrl,
        isNativeScheme: true,
        buttonLabel: "Abrir no WhatsApp Business",
        mobileLabel: "Abrir WA Business",
      };
    }
    return {
      url: `https://web.whatsapp.com/send?${query}`,
      isNativeScheme: false,
      buttonLabel: "Abrir no WhatsApp Business (Web)",
      mobileLabel: "Abrir no WA Business",
    };
  }

  if (mode === "web") {
    return {
      url: `https://web.whatsapp.com/send?${query}`,
      isNativeScheme: false,
      buttonLabel: "Abrir no WhatsApp Web",
      mobileLabel: "Abrir WA Web",
    };
  }

  return {
    url: universalUrl,
    isNativeScheme: false,
    buttonLabel: "Abrir no WhatsApp",
    mobileLabel: "Abrir WhatsApp",
  };
}

export function buildWhatsAppShareLink(
  message: string,
  mode: WhatsAppAppMode = "business"
): WhatsAppLinkInfo {
  const encodedText = encodeWhatsAppText(message);
  const platform = getPlatformKind();
  const query = `text=${encodedText}`;
  const universalUrl = `https://api.whatsapp.com/send?${query}`;

  if (mode === "business") {
    if (platform === "android") {
      return {
        url: buildAndroidBusinessIntent(query, universalUrl),
        fallbackUrl: universalUrl,
        isNativeScheme: true,
        buttonLabel: "Compartilhar no WhatsApp Business",
        mobileLabel: "Enviar WA Business",
      };
    }
    if (platform === "ios") {
      return {
        url: `whatsapp-smb://send?${query}`,
        fallbackUrl: universalUrl,
        isNativeScheme: true,
        buttonLabel: "Compartilhar no WhatsApp Business",
        mobileLabel: "Enviar WA Business",
      };
    }
    return {
      url: `https://web.whatsapp.com/send?${query}`,
      isNativeScheme: false,
      buttonLabel: "Compartilhar no WhatsApp Business (Web)",
      mobileLabel: "Enviar WA Business",
    };
  }

  if (mode === "web") {
    return {
      url: `https://web.whatsapp.com/send?${query}`,
      isNativeScheme: false,
      buttonLabel: "Compartilhar no WhatsApp Web",
      mobileLabel: "Enviar WA Web",
    };
  }

  return {
    url: universalUrl,
    isNativeScheme: false,
    buttonLabel: "Compartilhar no WhatsApp",
    mobileLabel: "Enviar WhatsApp",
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

export function buildPublicWhatsAppUrl(phone: string): string {
  const digits = normalizePhoneDigits(phone);
  return digits.length >= 10 ? `https://wa.me/${digits}` : "";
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
    atendente: params.senderConfig.channelName.trim() || "Atendimento Web",
  });

  return appendSignature(body, params.senderConfig.signature);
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

function formatChurchAttendanceHoursBlock(
  church: ChurchDirectoryEntry
): string {
  if (isRegionalHeadquarters(church)) {
    return (
      `⏰ *Horários de Atendimento:*\n` +
      `Por ser uma *Sede*, temos atendimento disponível nos seguintes horários:\n` +
      `• *Segunda a sábado:*\n` +
      `  Manhã: *9h e 11h*\n` +
      `  Tarde: *14h, 16h30 e 17h*\n` +
      `• *Domingo:* das *14h às 17h*`
    );
  }

  return (
    `⏰ *Horários de Atendimento:*\n` +
    `Temos atendimento disponível nos seguintes horários:\n` +
    `• *Manhã:* *9h, 10h e 11h*\n` +
    `• *Tarde:* *14h, 16h30, 17h e 18h*`
  );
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
  const horariosBlock = formatChurchAttendanceHoursBlock(params.church);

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
    const horariosBlock = formatChurchAttendanceHoursBlock(params.church);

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
  outcomeLabel?: string;
  photoNote?: string;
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

  const cleanSummary = params.summary.trim();
  const cleanPastorReport = params.pastorReport?.trim() ?? "";
  const statusDisplay =
    params.outcomeLabel?.trim() || getStatusDisplayLabel(params.status);

  const lines = [
    `*RELATO DE ATENDIMENTO · BLOCO BAURU*`,
    ``,
    `Data: ${dateFormatted}`,
    `Pessoa: ${params.personName.trim() || "Não informado"} (${phoneText})`,
    `Localidade: ${params.cityNeighborhood.trim() || params.church?.city || "Não informado"}`,
    `Igreja: ${churchLabel}`,
    `Pastor: ${pastorLabel}`,
    `Situação: ${statusDisplay}`,
    ``,
    `*Resumo / Desfecho:*`,
    cleanSummary || "Atendimento em acompanhamento pela equipe do Bloco Bauru.",
  ];

  // Only include separate Pastor block if it isn't already verbatim inside the summary
  const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
  if (
    cleanPastorReport &&
    !norm(cleanSummary).includes(norm(cleanPastorReport))
  ) {
    lines.push(``, `*Relato do Pastor:*`, cleanPastorReport);
  }

  const photoLine = params.hasPastorPhoto
    ? "Anexada"
    : params.photoNote?.trim() ||
      (params.status === "Concluído"
        ? "Pendente — anexar foto se houve atendimento presencial"
        : "Aguardando envio");

  lines.push(``, `Foto do atendimento: ${photoLine}`);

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

export function buildPersonConfirmTimeMessage(params: {
  personName: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const templates = resolveEffectiveTemplates(params.senderConfig);
  const firstName = params.personName.trim().split(/\s+/)[0] || "";
  const churchName = params.church
    ? params.church.church
    : "Igreja Universal indicada";
  const address = params.church
    ? params.church.fullAddress || params.church.city
    : "";

  const body = renderTemplateVariables(templates.personConfirmTime, {
    nome: firstName,
    igreja: churchName,
    endereco: address,
    cidade: params.church?.city || "",
  });
  return appendSignature(body, params.senderConfig.signature);
}

export function buildPastorFollowUpPhotoMessage(params: {
  personName: string;
  pastorName?: string;
  church?: ChurchDirectoryEntry;
  senderConfig: SenderConfig;
}): string {
  const templates = resolveEffectiveTemplates(params.senderConfig);
  const pastorDisplay =
    params.pastorName &&
    !params.pastorName.toUpperCase().includes("SEM PASTOR")
      ? `Pastor ${params.pastorName.replace(/\s*\(Regional.*\)$/i, "").trim()}`
      : "Pastor";
  const personDisplay = params.personName.trim() || "da pessoa encaminhada";
  const churchPart = params.church ? ` (${params.church.church})` : "";

  const body = renderTemplateVariables(templates.pastorFollowUpPhoto, {
    pastor: pastorDisplay,
    nome: personDisplay,
    igreja: churchPart,
    cidade: params.church?.city || "",
  });
  return appendSignature(body, params.senderConfig.signature);
}

function simpleStableHash(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

function parseWhatsAppDateToIso(
  datePart: string,
  timePart: string
): string {
  const cleanDate = datePart.trim();
  const cleanTime = timePart.trim();
  const dMatch = cleanDate.match(/^(\d{1,2})\/(\d{1,2})\/(\d{2,4})$/);
  const tMatch = cleanTime.match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!dMatch || !tMatch) {
    return new Date().toISOString();
  }
  const day = Number(dMatch[1]);
  const month = Number(dMatch[2]) - 1;
  let year = Number(dMatch[3]);
  if (year < 100) year += 2000;
  const hour = Number(tMatch[1]);
  const minute = Number(tMatch[2]);
  const second = Number(tMatch[3] || "0");
  const dt = new Date(year, month, day, hour, minute, second);
  return Number.isNaN(dt.getTime())
    ? new Date().toISOString()
    : dt.toISOString();
}

function normalizeSenderKey(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .trim();
}

/**
 * Interpreta conversas copiadas ou exportadas (.txt) do WhatsApp Business
 * nos formatos Android (`DD/MM/AAAA HH:MM - Nome: texto`) e iOS (`[DD/MM/AAAA, HH:MM:SS] Nome: texto`),
 * gerando IDs estáveis para não duplicar mensagens já importadas.
 */
export function parseWhatsAppChatExport(
  rawText: string,
  options: {
    channel: "person" | "pastor";
    myNameHint?: string;
    contactName?: string;
  }
): ConversationMessage[] {
  const text = rawText.replace(/\r\n/g, "\n").replace(/\u200e|\u200f/g, "");
  const lines = text.split("\n");

  const headerRegexes = [
    // iOS: [24/12/2026, 14:32:10] Nome: mensagem
    /^\[(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\]\s+([^:]+):\s*(.*)$/,
    // Android: 24/12/2026 14:32 - Nome: mensagem
    /^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+(\d{1,2}:\d{2}(?::\d{2})?)\s*[-–]\s*([^:]+):\s*(.*)$/,
  ];

  interface RawParsed {
    timestamp: string;
    sender: string;
    body: string;
  }

  const parsedItems: RawParsed[] = [];

  for (const line of lines) {
    let matched: RegExpMatchArray | null = null;
    for (const rx of headerRegexes) {
      matched = line.match(rx);
      if (matched) break;
    }

    if (matched) {
      const [, datePart, timePart, senderRaw, bodyStart] = matched;
      const sender = senderRaw.trim();
      const body = (bodyStart ?? "").trim();
      if (
        /criptografia de ponta a ponta|end-to-end encrypted|mensagens e chamadas/i.test(
          body
        )
      ) {
        continue;
      }
      parsedItems.push({
        timestamp: parseWhatsAppDateToIso(datePart, timePart),
        sender,
        body,
      });
    } else if (parsedItems.length > 0) {
      const trimmed = line.trim();
      // Ignora avisos de sistema sem remetente
      if (
        /^(\d{1,2}\/\d{1,2}\/\d{2,4}),?\s+\d{1,2}:\d{2}/.test(trimmed) &&
        /criptografia|alterou o código|criou o grupo|adicionou/i.test(trimmed)
      ) {
        continue;
      }
      parsedItems[parsedItems.length - 1].body +=
        parsedItems[parsedItems.length - 1].body ? `\n${line}` : line;
    }
  }

  const myHintNorm = normalizeSenderKey(options.myNameHint ?? "");
  const contactNorm = normalizeSenderKey(options.contactName ?? "");
  const commonSelfNames = [
    "voce",
    "you",
    "eu",
    "me",
    "atendente",
    "atendimento",
    "atendimento web",
    "plantao",
  ];

  const isOutboundSender = (sender: string): boolean => {
    const sNorm = normalizeSenderKey(sender);
    if (!sNorm) return false;
    if (
      contactNorm &&
      contactNorm.length >= 3 &&
      (sNorm === contactNorm ||
        sNorm.includes(contactNorm) ||
        contactNorm.includes(sNorm))
    ) {
      return false;
    }
    if (
      myHintNorm &&
      myHintNorm.length >= 2 &&
      (sNorm === myHintNorm ||
        sNorm.includes(myHintNorm) ||
        myHintNorm.includes(sNorm))
    ) {
      return true;
    }
    return commonSelfNames.some((alias) => sNorm === alias);
  };

  return parsedItems
    .filter((item) => item.body.trim().length > 0)
    .map((item, idx) => {
      const outbound = isOutboundSender(item.sender);
      const cleanBody = item.body.trim();
      const stableId = `waexp-${options.channel}-${simpleStableHash(
        `${item.timestamp}|${item.sender}|${cleanBody.slice(0, 120)}`
      )}-${idx}`;
      return {
        id: stableId,
        channel: options.channel,
        direction: outbound ? "outbound" : "inbound",
        text: cleanBody,
        timestamp: item.timestamp,
        deliveryMode: "whatsapp_business",
        senderLabel: outbound
          ? "Você"
          : item.sender ||
            options.contactName?.trim() ||
            (options.channel === "person" ? "Pessoa" : "Pastor"),
      };
    });
}
