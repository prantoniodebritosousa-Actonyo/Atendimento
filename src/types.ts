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
  pastorReferral: string;
}

export interface SenderConfig {
  channelName: string; // Ex: Plantão Acolhimento Bloco Bauru
  senderWhatsapp: string; // Ex: (14) 99999-9999
  signature: string; // Assinatura padrão opcional
  whatsappAppMode?: WhatsAppAppMode; // Padrão: "business"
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
