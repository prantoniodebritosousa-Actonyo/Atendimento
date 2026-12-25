export type AtendimentoStatus =
  | "Novo"
  | "Em Acolhimento"
  | "Igreja Definida"
  | "Pastor Acionado"
  | "Concluído";

export const ATENDIMENTO_STATUSES: AtendimentoStatus[] = [
  "Novo",
  "Em Acolhimento",
  "Igreja Definida",
  "Pastor Acionado",
  "Concluído",
];

export function getStatusDisplayLabel(status: AtendimentoStatus): string {
  return status === "Em Acolhimento" ? "Em Atendimento" : status;
}

export type WorkflowStep = 1 | 2 | 3 | 4;

export interface ChurchDirectoryEntry {
  id: string;
  region: string; // Região
  church: string; // Igreja
  type: string; // Tipo (Sede Regional, Sede Auxiliar, Igreja Local, Núcleo, Catedral / Sede Regional, Igreja Auxiliar)
  city: string; // Cidade (ex: "Agudos - SP")
  neighborhood: string; // Bairro
  fullAddress: string; // Endereço Completo
  serviceHours: string; // Horários de Cultos
  pastorName: string; // Pastor Responsável
  pastorPhone: string; // Telefone/WhatsApp do Pastor
  notes: string; // Observações
}

export interface ChurchRankResult {
  entry: ChurchDirectoryEntry;
  score: number;
  distanceKm?: number;
  matchReason: string;
  mapsUrl: string;
  isRegionalFallback: boolean;
}

export type WhatsAppAppMode = "business" | "web" | "standard";

export interface PastorOption {
  id: string;
  name: string;
  phone: string;
  role: string;
}

export interface MessageTemplates {
  personWelcome: string;
  personChurchAddress: string;
  personConfirmTime?: string;
  pastorReferral: string;
  pastorFollowUpPhoto?: string;
}

export interface SenderConfig {
  channelName: string; // Ex: Atendimento Web
  senderWhatsapp: string; // Ex: (14) 99730-8626
  signature: string; // Assinatura padrão opcional
  whatsappAppMode?: WhatsAppAppMode; // Padrão: "business"
  avatarUrl?: string; // Foto de perfil exibida no app
  templates?: MessageTemplates;
}

export type ConversationChannel = "person" | "pastor";
export type MessageDirection = "outbound" | "inbound";
export type MessageDeliveryMode =
  | "cloud_api"
  | "whatsapp_business"
  | "manual_log";

export type MessageDeliveryStatus =
  | "accepted"
  | "sent"
  | "delivered"
  | "read"
  | "failed";

export interface ConversationMessage {
  id: string;
  channel: ConversationChannel;
  direction: MessageDirection;
  text: string;
  timestamp: string;
  deliveryMode: MessageDeliveryMode;
  wamid?: string;
  deliveryStatus?: MessageDeliveryStatus;
  deliveryError?: string;
  deliveryErrorCode?: number;
  recipientWaId?: string;
  imageDataUrl?: string;
  senderLabel?: string;
}

export interface WhatsAppStatusEvent {
  wamid: string;
  recipientDigits: string;
  status: MessageDeliveryStatus;
  timestamp: string;
  receivedAt: string;
  errorCode?: number;
  errorTitle?: string;
  errorMessage?: string;
}

export interface WhatsAppCloudStatus {
  configured: boolean;
  webhookConfigured: boolean;
  hasAccessToken?: boolean;
  hasPhoneNumberId?: boolean;
}

export interface WhatsAppDiagnostics {
  ok: boolean;
  error?: string;
  phoneNumber?: {
    displayPhoneNumber?: string;
    verifiedName?: string;
    qualityRating?: string;
    codeVerificationStatus?: string;
    accountMode?: string;
    platformType?: string;
    messagingLimitTier?: string;
    status?: string;
  };
  recentStatuses: WhatsAppStatusEvent[];
  recentInboxCount: number;
  lastWebhookAt?: string;
  recentInbox?: Array<{
    id: string;
    fromDigits: string;
    contactName?: string;
    text: string;
    timestamp: string;
    receivedAt: string;
  }>;
}

export interface Atendimento {
  id: string;
  createdAt: string;
  updatedAt: string;
  status: AtendimentoStatus;
  activeStep: WorkflowStep;

  // Optional screenshot from Etapa 1 (Bot Universal / print inicial)
  screenshotDataUrl?: string;
  screenshotFileName?: string;
  ocrNotes?: string;

  // Etapa 1 — Dados da Pessoa Atendida & Localização
  personName: string;
  personPhone: string;
  personCity: string;
  personNeighborhood: string;
  personAddress: string;
  personCep: string;
  personLocationQuery: string; // Campo unificado ou digitado/colado
  initialSummary: string; // Motivo / Pedido de oração ou necessidade

  // Etapa 2 — Igreja Selecionada da Planilha Oficial Bloco Bauru
  searchQueryUsed?: string;
  selectedChurch?: ChurchDirectoryEntry;
  selectedChurchDistanceKm?: number;
  selectedChurchMatchReason?: string;
  selectedPastorOverride?: PastorOption;

  // Etapa 3 — Mensagens Pré-Programadas & Continuidade das Conversas
  personMessage: string;
  personMessageCustom?: boolean;
  personMessageSentAt?: string;
  pastorMessage: string;
  pastorMessageCustom?: boolean;
  pastorMessageSentAt?: string;
  personThread?: ConversationMessage[];
  pastorThread?: ConversationMessage[];
  unreadPersonCount?: number;
  unreadPastorCount?: number;

  // Etapa 4 — Relato Oficial do Atendimento
  reportScreenshotDataUrl?: string;
  reportScreenshotFileName?: string;
  rawConversationText: string;
  organizedSummary: string;
  formattedWhatsappReport: string;
  reportCustom?: boolean;

  // Arquivamento na nuvem (guardado fora da tela principal após finalizado)
  archived?: boolean;
  archivedAt?: string;
}

export type AtendimentoProgressKey =
  | "nao_iniciado"
  | "agendando"
  | "agendado"
  | "aguardando_pastor"
  | "finalizado";

export interface AtendimentoProgressInfo {
  key: AtendimentoProgressKey;
  label: string;
  shortLabel: string;
  badgeClass: string;
  dotClass: string;
}

export const ATENDIMENTO_PROGRESS_STAGES: AtendimentoProgressInfo[] = [
  {
    key: "nao_iniciado",
    label: "Não iniciado",
    shortLabel: "Não iniciado",
    badgeClass: "bg-slate-100 text-slate-700",
    dotClass: "bg-slate-400",
  },
  {
    key: "agendando",
    label: "Agendando atendimento",
    shortLabel: "Agendando",
    badgeClass: "bg-blue-50 text-blue-700",
    dotClass: "bg-blue-500",
  },
  {
    key: "agendado",
    label: "Atendimento agendado",
    shortLabel: "Agendado",
    badgeClass: "bg-violet-50 text-violet-700",
    dotClass: "bg-violet-500",
  },
  {
    key: "aguardando_pastor",
    label: "Aguardando relato do pastor",
    shortLabel: "Aguard. pastor",
    badgeClass: "bg-amber-50 text-amber-800",
    dotClass: "bg-amber-500",
  },
  {
    key: "finalizado",
    label: "Finalizado",
    shortLabel: "Finalizado",
    badgeClass: "bg-[#e7fce3] text-[#008069]",
    dotClass: "bg-[#00a884]",
  },
];

export function hasPastorReport(item: Atendimento): boolean {
  if (
    item.rawConversationText?.trim() ||
    item.organizedSummary?.trim() ||
    item.reportScreenshotDataUrl
  ) {
    return true;
  }
  const pastorInbound = (item.pastorThread ?? []).filter(
    (m) => m.direction === "inbound"
  );
  if (pastorInbound.length === 0) return false;
  return pastorInbound.some((m) => {
    if (m.imageDataUrl) return true;
    const t = (m.text ?? "").trim();
    if (t.length >= 25) return true;
    return /relat|atend|realiz|comparec|convers|ora[cç]|orientad|recebi|foto|conclu/i.test(
      t
    );
  });
}

export function getAtendimentoProgress(
  item: Atendimento
): AtendimentoProgressInfo {
  const byKey = (key: AtendimentoProgressKey): AtendimentoProgressInfo =>
    ATENDIMENTO_PROGRESS_STAGES.find((s) => s.key === key)!;

  // 1. Finalizado (manual "Concluído" OR pastor report arrived / Etapa 4 filled)
  if (item.status === "Concluído" || hasPastorReport(item)) {
    return byKey("finalizado");
  }

  const personThread = item.personThread ?? [];
  const pastorThread = item.pastorThread ?? [];
  const hasPastorOutbound =
    pastorThread.some((m) => m.direction === "outbound") ||
    Boolean(item.pastorMessageSentAt) ||
    item.status === "Pastor Acionado";

  // 2. Pastor já foi acionado e ainda não chegou o relato
  if (hasPastorOutbound) {
    return byKey("aguardando_pastor");
  }

  // 3. Atendimento agendado (endereço/horários enviados OU confirmação na conversa)
  const sentAddressOrHours = personThread.some(
    (m) =>
      m.direction === "outbound" &&
      /endere[cç]o completo|hor[aá]rios de atendimento|google maps|igreja indicada|procure o pastor/i.test(
        m.text ?? ""
      )
  );
  const personConfirmedSchedule = personThread.some(
    (m) =>
      m.direction === "inbound" &&
      /\b(agendad|confirmad|combinad|vou [aà]s|vou ir|vou hoje|vou amanh|irei|chego [aà]s|estarei|pode ser [aà]s|\b\d{1,2}h|\b\d{1,2}:\d{2}|de manh[aã]|[aà] tarde|[aà] noite|segunda|ter[cç]a|quarta|quinta|sexta|s[aá]bado|domingo)\b/i.test(
        m.text ?? ""
      )
  );
  if (sentAddressOrHours || personConfirmedSchedule) {
    return byKey("agendado");
  }

  // 4. Agendando atendimento (já começou conversa com a pessoa ou igreja já escolhida)
  if (
    personThread.length > 0 ||
    Boolean(item.personMessageSentAt) ||
    item.status === "Em Acolhimento" ||
    item.status === "Igreja Definida" ||
    Boolean(item.selectedChurch)
  ) {
    return byKey("agendando");
  }

  // 5. Ainda não iniciou conversa
  return byKey("nao_iniciado");
}

export interface AppSettings {
  senderConfig: SenderConfig;
  directoryUpdatedAt?: string;
  directorySourceLabel?: string;
  directorySheetUrl?: string;
  directoryAutoSync?: boolean;
  directoryContentHash?: string;
}

export interface BackupPayload {
  version: number;
  exportedAt: string;
  settings: AppSettings;
  directory: ChurchDirectoryEntry[];
  atendimentos: Atendimento[];
}
