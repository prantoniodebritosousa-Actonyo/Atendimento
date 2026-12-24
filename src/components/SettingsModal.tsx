import React, { useMemo, useRef, useState } from "react";
import {
  Activity,
  AlertCircle,
  Archive,
  Bell,
  BellOff,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Download,
  FileSpreadsheet,
  FileText,
  Link2,
  Loader2,
  LogOut,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Send,
  Smartphone,
  Trash2,
  Upload,
  Volume2,
  X,
} from "lucide-react";
import {
  BLOCO_BAURU_DIRECTORY,
  BLOCO_BAURU_DIRECTORY_LABEL,
} from "../data/blocoBauruDirectory";
import type {
  AppSettings,
  Atendimento,
  BackupPayload,
  ChurchDirectoryEntry,
  MessageTemplates,
  SenderConfig,
  WhatsAppCloudStatus,
  WhatsAppDiagnostics,
} from "../types";
import { safeFetchJson } from "../utils/api";
import {
  normalizeText,
  parseBlocoBauruCsvOrTable,
  parseBlocoBauruExcelBuffer,
} from "../utils/blocoBauruSearch";
import {
  DEFAULT_PASTOR_REFERRAL_TEMPLATE,
  DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
  DEFAULT_PERSON_WELCOME_TEMPLATE,
  formatPhoneDisplay,
  formatPhoneMask,
  resolveEffectiveTemplates,
} from "../utils/whatsapp";
import type {
  NotificationPermissionState,
  NotificationPreferences,
} from "../utils/notifications";

export type SettingsModalTab =
  | "whatsapp"
  | "templates"
  | "directory"
  | "backup";

interface SettingsModalProps {
  isOpen: boolean;
  initialTab: SettingsModalTab;
  onClose: () => void;
  settings: AppSettings;
  cloudStatus: WhatsAppCloudStatus;
  onUpdateSenderConfig: (next: SenderConfig) => void;
  directory: ChurchDirectoryEntry[];
  onSaveDirectory: (next: ChurchDirectoryEntry[], label: string) => void;
  isSyncingDirectory?: boolean;
  onSyncDirectoryUrl?: (
    url: string,
    forceSaveMeta?: boolean
  ) => Promise<{ updated: boolean; count: number; format: "csv" | "xlsx" } | null>;
  onToggleDirectoryAutoSync?: (enabled: boolean) => Promise<void>;
  onDisconnectDirectoryUrl?: () => Promise<void>;
  onExportBackup: () => void;
  onImportBackup: (payload: BackupPayload) => Promise<void>;
  cloudUserEmail?: string | null;
  cloudAuthReady?: boolean;
  isSyncingCloud?: boolean;
  lastCloudSyncAt?: string | null;
  cloudSyncError?: string | null;
  totalAtendimentosCount?: number;
  olderThan90DaysCount?: number;
  onCloudSignIn?: () => Promise<void>;
  onCloudSignOut?: () => Promise<void>;
  onCloudSyncNow?: () => Promise<void>;
  onPruneOlderThan90Days?: () => Promise<void>;
  archivedAtendimentos?: Atendimento[];
  onRestoreArchived?: (id: string) => Promise<void> | void;
  onDownloadArchivedJson?: (item: Atendimento) => Promise<void> | void;
  onDownloadArchivedTxt?: (item: Atendimento) => Promise<void> | void;
  onDownloadAllArchived?: () => Promise<void> | void;
  notificationPrefs?: NotificationPreferences;
  notificationPermission?: NotificationPermissionState;
  onUpdateNotificationPrefs?: (next: NotificationPreferences) => void;
  onToggleNotifications?: () => Promise<void> | void;
  onTestNotification?: () => Promise<void> | void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab,
  onClose,
  settings,
  cloudStatus,
  onUpdateSenderConfig,
  directory,
  onSaveDirectory,
  isSyncingDirectory = false,
  onSyncDirectoryUrl,
  onToggleDirectoryAutoSync,
  onDisconnectDirectoryUrl,
  onExportBackup,
  onImportBackup,
  cloudUserEmail,
  cloudAuthReady,
  isSyncingCloud,
  lastCloudSyncAt,
  cloudSyncError,
  totalAtendimentosCount = 0,
  olderThan90DaysCount = 0,
  onCloudSignIn,
  onCloudSignOut,
  onCloudSyncNow,
  onPruneOlderThan90Days,
  archivedAtendimentos = [],
  onRestoreArchived,
  onDownloadArchivedJson,
  onDownloadArchivedTxt,
  onDownloadAllArchived,
  notificationPrefs,
  notificationPermission = "default",
  onUpdateNotificationPrefs,
  onToggleNotifications,
  onTestNotification,
}) => {
  const [activeTab, setActiveTab] = useState<SettingsModalTab>(initialTab);
  const [copiedWebhook, setCopiedWebhook] = useState(false);

  // Templates draft state
  const [templateDraft, setTemplateDraft] = useState<MessageTemplates>(() =>
    resolveEffectiveTemplates(settings.senderConfig)
  );
  const [templatesSavedNotice, setTemplatesSavedNotice] = useState(false);

  // Directory search & import state
  const [dirSearch, setDirSearch] = useState("");
  const [importMode, setImportMode] = useState<"none" | "paste">(
    "none"
  );
  const [sheetUrl, setSheetUrl] = useState("");
  const [pastedText, setPastedText] = useState("");
  const [isFetchingSheet, setIsFetchingSheet] = useState(false);
  const [dirMessage, setDirMessage] = useState<string | null>(null);
  const [dirError, setDirError] = useState<string | null>(null);

  // Backup feedback
  const [backupMessage, setBackupMessage] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [busyArchivedKey, setBusyArchivedKey] = useState<string | null>(null);

  // Meta diagnostics & template test state
  const [diagnostics, setDiagnostics] = useState<WhatsAppDiagnostics | null>(
    null
  );
  const [isLoadingDiagnostics, setIsLoadingDiagnostics] = useState(false);
  const [testPhone, setTestPhone] = useState("");
  const [testTemplateName, setTestTemplateName] = useState("hello_world");
  const [testTemplateLang, setTestTemplateLang] = useState("en_US");
  const [isSendingTest, setIsSendingTest] = useState(false);
  const [testResult, setTestResult] = useState<{
    ok: boolean;
    text: string;
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const personWelcomeRef = useRef<HTMLTextAreaElement>(null);
  const personAddressRef = useRef<HTMLTextAreaElement>(null);
  const pastorReferralRef = useRef<HTMLTextAreaElement>(null);

  React.useEffect(() => {
    if (isOpen) {
      setActiveTab(initialTab);
      setTemplateDraft(resolveEffectiveTemplates(settings.senderConfig));
      setTemplatesSavedNotice(false);
      setDirMessage(null);
      setDirError(null);
      setSheetUrl(settings.directorySheetUrl || "");
      setBackupMessage(null);
      setBackupError(null);
    }
  }, [isOpen, initialTab, settings.senderConfig, settings.directorySheetUrl]);

  const filteredDirectory = useMemo(() => {
    const q = normalizeText(dirSearch);
    if (!q) return directory;
    return directory.filter((item) => {
      const hay = normalizeText(
        `${item.region} ${item.church} ${item.type} ${item.city} ${item.neighborhood} ${item.fullAddress} ${item.pastorName} ${item.pastorPhone}`
      );
      return hay.includes(q);
    });
  }, [directory, dirSearch]);

  if (!isOpen) return null;

  const sender = settings.senderConfig;

  const handleRestoreOfficialDirectory = () => {
    onSaveDirectory(BLOCO_BAURU_DIRECTORY, BLOCO_BAURU_DIRECTORY_LABEL);
    setDirError(null);
    setDirMessage(
      `Base oficial restaurada com ${BLOCO_BAURU_DIRECTORY.length} unidades e pastores do Bloco Bauru.`
    );
  };

  const handleImportFromUrl = async () => {
    const targetUrl = sheetUrl.trim();
    if (!targetUrl) {
      setDirError("Cole o link compartilhado do Google Sheets ou Google Drive.");
      return;
    }
    setIsFetchingSheet(true);
    setDirError(null);
    setDirMessage(null);
    try {
      if (onSyncDirectoryUrl) {
        const res = await onSyncDirectoryUrl(targetUrl, true);
        if (res) {
          setDirMessage(
            res.updated
              ? `Sincronização automática ativada! ${res.count} registros atualizados da planilha.`
              : `Planilha já está atualizada (${res.count} registros). Sincronização automática ativa.`
          );
        }
        return;
      }
      const { ok, data } = await safeFetchJson<{ rawText?: string }>(
        "/api/fetch-sheet",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: targetUrl }),
        }
      );
      if (!ok) {
        throw new Error(data.error || "Não foi possível carregar a planilha.");
      }
      const parsed = parseBlocoBauruCsvOrTable(data.rawText || "");
      if (parsed.length === 0) {
        throw new Error(
          "Nenhuma unidade encontrada. Verifique se as colunas seguem o padrão (Região, Igreja, Tipo, Cidade, Bairro, Endereço Completo, Horários de Cultos, Pastor Responsável, Telefone/WhatsApp do Pastor, Observações)."
        );
      }
      onSaveDirectory(parsed, `Google Sheets (${parsed.length} registros)`);
      setDirMessage(
        `${parsed.length} registros importados com sucesso da planilha online.`
      );
    } catch (err) {
      setDirError(
        err instanceof Error ? err.message : "Erro ao importar planilha."
      );
    } finally {
      setIsFetchingSheet(false);
    }
  };

  const handleApplyPastedTable = () => {
    setDirError(null);
    setDirMessage(null);
    const parsed = parseBlocoBauruCsvOrTable(pastedText);
    if (parsed.length === 0) {
      setDirError(
        "Não foi possível identificar as colunas da planilha Bloco Bauru no texto colado."
      );
      return;
    }
    onSaveDirectory(parsed, `Tabela Colada (${parsed.length} registros)`);
    setDirMessage(`${parsed.length} registros atualizados na base local.`);
    setPastedText("");
    setImportMode("none");
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 backdrop-blur-[2px] sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-sheet-up flex max-h-[92dvh] w-full max-w-4xl flex-col overflow-hidden rounded-t-3xl border border-slate-200 bg-white shadow-2xl pb-safe sm:max-h-[90vh] sm:rounded-xl sm:pb-0 sm:shadow-xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto mt-2.5 h-1.5 w-10 shrink-0 rounded-full bg-slate-300 sm:hidden" aria-hidden="true" />
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-slate-200 px-5 py-3.5 sm:items-center sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="text-base font-semibold text-slate-900 sm:text-lg"
            >
              Configurações — WhatsApp & Base Bloco Bauru
            </h2>
            <p className="text-xs text-slate-500">
              Alterações no WhatsApp remetente são salvas automaticamente no navegador.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[40px] min-w-[40px] shrink-0 items-center justify-center rounded-xl text-slate-400 hover:bg-slate-100 hover:text-slate-700 sm:min-h-0 sm:min-w-0 sm:rounded-lg sm:p-2"
            aria-label="Fechar configurações"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="no-scrollbar flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 bg-slate-50 px-4 pt-2 sm:gap-2 sm:px-6 sm:pt-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("whatsapp")}
            className={`min-h-[38px] border-b-2 px-3 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "whatsapp"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            WhatsApp de Envio
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("templates")}
            className={`min-h-[38px] border-b-2 px-3 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "templates"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Mensagens Padrão
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("directory")}
            className={`min-h-[38px] border-b-2 px-3 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "directory"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Base Bloco Bauru ({directory.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("backup")}
            className={`min-h-[38px] border-b-2 px-3 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "backup"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            Backup e Restauração
          </button>
        </div>

        {/* Body */}
        <div className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {activeTab === "whatsapp" && (
            <div className="space-y-5">
              <div className="flex items-center justify-between rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3">
                <div className="space-y-0.5">
                  <p className="text-xs font-semibold text-emerald-950">
                    Canal ativo para os disparos e relatos
                  </p>
                  <p className="text-xs text-emerald-800">
                    {sender.channelName.trim() ||
                      "Plantão Atendimento Bloco Bauru"}{" "}
                    ·{" "}
                    <span className="font-mono tabular-nums">
                      {sender.senderWhatsapp.trim()
                        ? `+55 ${formatPhoneDisplay(sender.senderWhatsapp)}`
                        : "Número ainda não informado"}
                    </span>
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-800 whitespace-nowrap">
                  <CheckCircle2 className="h-4 w-4 text-emerald-700" />
                  Salvo automático
                </span>
              </div>

              {notificationPrefs && onToggleNotifications && (
                <div className="space-y-3 rounded-xl border border-slate-200 bg-slate-50/70 p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      <div
                        className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full ${
                          notificationPrefs.enabled
                            ? "bg-[#e7fce3] text-[#008069]"
                            : "bg-slate-200 text-slate-600"
                        }`}
                      >
                        {notificationPrefs.enabled ? (
                          <Bell className="h-4 w-4" />
                        ) : (
                          <BellOff className="h-4 w-4" />
                        )}
                      </div>
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          Notificações de novas mensagens
                        </p>
                        <p className="text-[11px] text-slate-600">
                          {notificationPermission === "denied"
                            ? "Bloqueadas no navegador — libere nas configurações do aparelho."
                            : notificationPermission === "unsupported"
                              ? "Aviso por banner e som dentro do app."
                              : notificationPrefs.enabled
                                ? "Ativas para avisar assim que alguém responder."
                                : "Toque para ativar alertas imediatos no celular ou PC."}
                        </p>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => void onToggleNotifications()}
                      className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                        notificationPrefs.enabled
                          ? "bg-[#008069] text-white hover:bg-[#016a57]"
                          : "border border-slate-300 bg-white text-slate-800 hover:bg-slate-100"
                      }`}
                    >
                      {notificationPrefs.enabled ? "Ativas" : "Ativar"}
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 border-t border-slate-200/80 pt-3">
                    {onUpdateNotificationPrefs && (
                      <>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateNotificationPrefs({
                              ...notificationPrefs,
                              soundEnabled: !notificationPrefs.soundEnabled,
                            })
                          }
                          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            notificationPrefs.soundEnabled
                              ? "border-[#00a884]/40 bg-[#e7fce3] text-[#008069]"
                              : "border-slate-200 bg-white text-slate-600"
                          }`}
                        >
                          <Volume2 className="h-3.5 w-3.5" />
                          Som {notificationPrefs.soundEnabled ? "ligado" : "desligado"}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onUpdateNotificationPrefs({
                              ...notificationPrefs,
                              vibrationEnabled:
                                !notificationPrefs.vibrationEnabled,
                            })
                          }
                          className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors ${
                            notificationPrefs.vibrationEnabled
                              ? "border-[#00a884]/40 bg-[#e7fce3] text-[#008069]"
                              : "border-slate-200 bg-white text-slate-600"
                          }`}
                        >
                          <Smartphone className="h-3.5 w-3.5" />
                          Vibração{" "}
                          {notificationPrefs.vibrationEnabled ? "ligada" : "desligada"}
                        </button>
                      </>
                    )}
                    {onTestNotification && (
                      <button
                        type="button"
                        onClick={() => void onTestNotification()}
                        className="ml-auto inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-2.5 text-xs font-semibold text-slate-700 hover:bg-slate-100"
                      >
                        <Bell className="h-3.5 w-3.5 text-[#008069]" />
                        Testar
                      </button>
                    )}
                  </div>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Nome / Identificação do Atendente ou Canal
                  </label>
                  <input
                    type="text"
                    value={sender.channelName}
                    onChange={(e) =>
                      onUpdateSenderConfig({
                        ...sender,
                        channelName: e.target.value,
                      })
                    }
                    placeholder="Ex.: Plantão Atendimento Bloco Bauru"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Aparece nas mensagens pré-programadas e no Relato Oficial (Etapa 4).
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Número de WhatsApp Remetente
                  </label>
                  <div className="flex min-h-[44px] items-center overflow-hidden rounded-xl border border-slate-200 focus-within:border-blue-600 sm:min-h-0 sm:rounded-lg">
                    <span className="border-r border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm font-medium text-slate-600 select-none">
                      +55
                    </span>
                    <input
                      type="tel"
                      inputMode="tel"
                      value={sender.senderWhatsapp}
                      onChange={(e) =>
                        onUpdateSenderConfig({
                          ...sender,
                          senderWhatsapp: formatPhoneMask(e.target.value),
                        })
                      }
                      placeholder="(14) 99999-9999"
                      className="w-full px-3 py-2.5 font-mono text-base text-slate-900 tabular-nums focus:outline-none sm:text-sm"
                    />
                  </div>
                  <p className="mt-1 text-[11px] text-slate-500">
                    Máscara automática (XX) XXXXX-XXXX. Exibido no cabeçalho do app.
                  </p>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 bg-slate-50/70 p-4 space-y-2.5">
                <label className="block text-xs font-semibold text-slate-800">
                  Aplicativo usado para abrir os envios
                </label>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                  {[
                    {
                      value: "business" as const,
                      title: "WhatsApp Business",
                      desc: "Padrão · Abre direto no WA Business do celular",
                    },
                    {
                      value: "web" as const,
                      title: "WhatsApp Web",
                      desc: "Abre direto em web.whatsapp.com no navegador",
                    },
                    {
                      value: "standard" as const,
                      title: "WhatsApp Comum (wa.me)",
                      desc: "Link universal padrão do aparelho",
                    },
                  ].map((opt) => {
                    const selected =
                      (sender.whatsappAppMode ?? "business") === opt.value;
                    return (
                      <button
                        key={opt.value}
                        type="button"
                        onClick={() =>
                          onUpdateSenderConfig({
                            ...sender,
                            whatsappAppMode: opt.value,
                          })
                        }
                        className={`rounded-lg border px-3 py-2.5 text-left transition-colors ${
                          selected
                            ? "border-emerald-700 bg-emerald-50 text-emerald-950"
                            : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
                        }`}
                      >
                        <div className="text-xs font-semibold">{opt.title}</div>
                        <div className="mt-0.5 text-[11px] opacity-80">
                          {opt.desc}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Assinatura padrão opcional (final das mensagens da Etapa 3)
                </label>
                <textarea
                  rows={3}
                  value={sender.signature}
                  onChange={(e) =>
                    onUpdateSenderConfig({
                      ...sender,
                      signature: e.target.value,
                    })
                  }
                  placeholder="Ex.: Equipe de Atendimento · Igreja Universal Bloco Bauru"
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Cloud API / Real-Time Continuity Status */}
              <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-semibold text-slate-900">
                    Recebimento Automático de Respostas (WhatsApp Business Cloud API)
                  </span>
                  <span
                    className={`text-xs font-semibold ${
                      cloudStatus.configured
                        ? "text-emerald-700"
                        : "text-slate-600"
                    }`}
                  >
                    {cloudStatus.configured
                      ? "Conectado (Envio Direto + Webhook)"
                      : "Modo Híbrido Ativo (WhatsApp Business + Registro)"}
                  </span>
                </div>
                <p className="text-[11px] leading-relaxed text-slate-600">
                  {cloudStatus.configured
                    ? `Envio direto pela API Meta ativo dentro do app. Verificação do webhook: ${cloudStatus.webhookConfigured ? "configurada." : "pendente."}`
                    : "Para liberar o botão \"Enviar Direto (API)\" dentro de cada atendimento (sem abrir o WhatsApp Business externo), confirme que as 3 variáveis abaixo estão salvas no servidor (Vercel > Settings > Environment Variables) e faça um novo Redeploy:"}
                </p>
                {!cloudStatus.configured && (
                  <div className="space-y-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px]">
                    {[
                      {
                        label: "WHATSAPP_ACCESS_TOKEN",
                        ok: Boolean(cloudStatus.hasAccessToken),
                      },
                      {
                        label: "WHATSAPP_PHONE_NUMBER_ID",
                        ok: Boolean(cloudStatus.hasPhoneNumberId),
                      },
                      {
                        label: "WHATSAPP_WEBHOOK_VERIFY_TOKEN",
                        ok: Boolean(cloudStatus.webhookConfigured),
                      },
                    ].map((row) => (
                      <div
                        key={row.label}
                        className="flex items-center justify-between gap-2"
                      >
                        <code className="font-mono text-slate-700">
                          {row.label}
                        </code>
                        <span
                          className={
                            row.ok
                              ? "font-semibold text-emerald-700"
                              : "font-semibold text-amber-700"
                          }
                        >
                          {row.ok ? "OK" : "Faltando"}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
                {typeof window !== "undefined" && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2">
                      <span className="text-[11px] font-medium text-slate-500">
                        URL do Webhook Meta:
                      </span>
                      <code className="flex-1 truncate font-mono text-[11px] text-slate-800">
                        {`${window.location.origin}/api/whatsapp/webhook`}
                      </code>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(
                              `${window.location.origin}/api/whatsapp/webhook`
                            );
                            setCopiedWebhook(true);
                            window.setTimeout(() => setCopiedWebhook(false), 2000);
                          } catch {
                            // ignore clipboard errors
                          }
                        }}
                        className="inline-flex items-center gap-1 rounded border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                      >
                        {copiedWebhook ? (
                          <>
                            <Check className="h-3 w-3 text-emerald-600" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3 w-3" />
                            Copiar URL
                          </>
                        )}
                      </button>
                    </div>
                    {window.location.hostname.includes("ais-dev-") && (
                      <p className="text-[11px] leading-relaxed text-amber-800">
                        Atenção: este link é apenas da pré-visualização privada (ais-dev). Para a Meta conseguir validar o webhook, clique em <strong>Deploy</strong> (no topo do AI Studio) e cole na Meta a <strong>URL pública do Cloud Run</strong> publicada + <code>/api/whatsapp/webhook</code> (nunca use domínio <code>.ai.studio</code>).
                      </p>
                    )}
                  </div>
                )}

                {/* Meta Delivery Diagnostics & Template Test */}
                {cloudStatus.configured && (
                  <div className="space-y-3 rounded-xl border border-slate-200 bg-white p-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-xs font-semibold text-slate-900">
                          Diagnóstico de Entrega (Meta)
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Confira se o número está em modo teste (Sandbox) ou se houve falha de entrega no webhook.
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={isLoadingDiagnostics}
                        onClick={async () => {
                          setIsLoadingDiagnostics(true);
                          try {
                            const { ok, data } =
                              await safeFetchJson<WhatsAppDiagnostics>(
                                "/api/whatsapp/diagnostics"
                              );
                            if (ok) {
                              setDiagnostics(data);
                            } else {
                              setDiagnostics({
                                ok: false,
                                error:
                                  data.error ||
                                  "Não foi possível consultar o diagnóstico.",
                                recentStatuses: [],
                                recentInboxCount: 0,
                              });
                            }
                          } finally {
                            setIsLoadingDiagnostics(false);
                          }
                        }}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap sm:min-h-0"
                      >
                        {isLoadingDiagnostics ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Activity className="h-3.5 w-3.5 text-blue-700" />
                        )}
                        Verificar Número
                      </button>
                    </div>

                    {diagnostics && (
                      <div className="space-y-2.5 border-t border-slate-100 pt-2.5 text-[11px]">
                        {diagnostics.ok && diagnostics.phoneNumber ? (
                          <div className="grid grid-cols-1 gap-1.5 rounded-lg bg-slate-50 p-2.5 sm:grid-cols-2">
                            <div>
                              <span className="text-slate-500">Número API:</span>{" "}
                              <strong className="font-mono text-slate-900">
                                {diagnostics.phoneNumber.displayPhoneNumber || "—"}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Nome:</span>{" "}
                              <strong className="text-slate-900">
                                {diagnostics.phoneNumber.verifiedName || "—"}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Modo:</span>{" "}
                              <strong
                                className={
                                  diagnostics.phoneNumber.accountMode === "SANDBOX"
                                    ? "text-amber-700"
                                    : "text-emerald-700"
                                }
                              >
                                {diagnostics.phoneNumber.accountMode === "SANDBOX"
                                  ? "TESTE (Sandbox — exige números liberados)"
                                  : diagnostics.phoneNumber.accountMode || "—"}
                              </strong>
                            </div>
                            <div>
                              <span className="text-slate-500">Qualidade / Status:</span>{" "}
                              <strong className="text-slate-900">
                                {diagnostics.phoneNumber.qualityRating || "—"} ·{" "}
                                {diagnostics.phoneNumber.status || "—"}
                              </strong>
                            </div>
                          </div>
                        ) : (
                          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 p-2.5 text-red-800">
                            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                            <span>{diagnostics.error}</span>
                          </div>
                        )}

                        <div className="space-y-1">
                          <div className="flex flex-wrap items-center justify-between gap-1">
                            <p className="font-semibold text-slate-700">
                              Últimos retornos de entrega do webhook ({diagnostics.recentStatuses.length}):
                            </p>
                            {diagnostics.lastWebhookAt && (
                              <span className="text-[10px] text-slate-500">
                                Último evento Meta:{" "}
                                {new Date(diagnostics.lastWebhookAt).toLocaleString("pt-BR")}
                              </span>
                            )}
                          </div>
                          {diagnostics.recentStatuses.length === 0 ? (
                            <p className="text-slate-500">
                              Nenhum status recebido nesta instância ainda. Envie uma mensagem ou modelo de teste abaixo e clique em "Verificar Número" após alguns segundos (confirme também se o campo <strong>messages</strong> está assinado no Webhook da Meta).
                            </p>
                          ) : (
                            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                              {diagnostics.recentStatuses.map((st) => (
                                <div
                                  key={`${st.wamid}-${st.status}`}
                                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-mono text-slate-700 tabular-nums">
                                      +{st.recipientDigits}
                                    </span>
                                    <span
                                      className={`font-semibold uppercase ${
                                        st.status === "failed"
                                          ? "text-red-700"
                                          : st.status === "delivered" ||
                                              st.status === "read"
                                            ? "text-emerald-700"
                                            : "text-amber-700"
                                      }`}
                                    >
                                      {st.status}
                                      {st.errorCode ? ` (${st.errorCode})` : ""}
                                    </span>
                                  </div>
                                  {st.errorMessage && (
                                    <p className="mt-0.5 text-red-700">
                                      {st.errorMessage}
                                    </p>
                                  )}
                                </div>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="space-y-1">
                          <p className="font-semibold text-slate-700">
                            Últimas mensagens recebidas no webhook ({diagnostics.recentInbox?.length ?? diagnostics.recentInboxCount}):
                          </p>
                          {!diagnostics.recentInbox || diagnostics.recentInbox.length === 0 ? (
                            <p className="text-slate-500">
                              Nenhuma mensagem recebida nesta instância ainda. Se a pessoa já respondeu, confirme se a chave <strong>Assinar webhooks</strong> (campo <strong>messages</strong>) está ligada na Meta.
                            </p>
                          ) : (
                            <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-slate-200 bg-slate-50 p-2">
                              {diagnostics.recentInbox.map((msg) => (
                                <div
                                  key={msg.id}
                                  className="rounded border border-slate-200 bg-white px-2.5 py-1.5"
                                >
                                  <div className="flex items-center justify-between gap-2">
                                    <span className="font-semibold text-slate-800">
                                      {msg.contactName || "Contato"}{" "}
                                      <span className="font-mono font-normal text-slate-500 tabular-nums">
                                        +{msg.fromDigits}
                                      </span>
                                    </span>
                                    <span className="text-[10px] text-slate-400">
                                      {new Date(msg.timestamp || msg.receivedAt).toLocaleString("pt-BR")}
                                    </span>
                                  </div>
                                  <p className="mt-0.5 truncate text-slate-700">
                                    {msg.text}
                                  </p>
                                </div>
                              ))}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* Template test sender (bypasses 24h window) */}
                    <div className="space-y-2 border-t border-slate-100 pt-2.5">
                      <p className="text-[11px] font-semibold text-slate-800">
                        Testar entrega com Modelo Aprovado (funciona fora da janela de 24h)
                      </p>
                      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
                        <input
                          type="tel"
                          inputMode="tel"
                          value={testPhone}
                          onChange={(e) =>
                            setTestPhone(formatPhoneMask(e.target.value))
                          }
                          placeholder="(14) 99999-9999"
                          className="min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 font-mono text-base text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none sm:min-h-0 sm:text-xs"
                        />
                        <input
                          type="text"
                          value={testTemplateName}
                          onChange={(e) => {
                            const val = e.target.value;
                            setTestTemplateName(val);
                            if (val.trim() === "hello_world") {
                              setTestTemplateLang("en_US");
                            }
                          }}
                          placeholder="hello_world"
                          className="min-h-[42px] rounded-lg border border-slate-200 px-3 py-2 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:text-xs"
                        />
                        <div className="flex gap-1.5">
                          <input
                            type="text"
                            value={testTemplateLang}
                            onChange={(e) => setTestTemplateLang(e.target.value)}
                            placeholder="en_US"
                            className="min-h-[42px] w-20 rounded-lg border border-slate-200 px-2 py-2 font-mono text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:text-xs"
                          />
                          <button
                            type="button"
                            disabled={
                              isSendingTest ||
                              !testPhone.trim() ||
                              !testTemplateName.trim()
                            }
                            onClick={async () => {
                              setIsSendingTest(true);
                              setTestResult(null);
                              try {
                                const { ok, data } = await safeFetchJson<{
                                  ok?: boolean;
                                  waId?: string;
                                  sentTo?: string;
                                  messageStatus?: string;
                                }>(
                                  "/api/whatsapp/send",
                                  {
                                    method: "POST",
                                    headers: {
                                      "Content-Type": "application/json",
                                    },
                                    body: JSON.stringify({
                                      toPhone: testPhone,
                                      templateName: testTemplateName.trim(),
                                      templateLanguage:
                                        testTemplateLang.trim() || "en_US",
                                    }),
                                  }
                                );
                                if (!ok) {
                                  setTestResult({
                                    ok: false,
                                    text:
                                      data.error ||
                                      "Falha ao enviar modelo de teste.",
                                  });
                                } else {
                                  setTestResult({
                                    ok: true,
                                    text: `Modelo "${testTemplateName.trim()}" aceito pela Meta para +${data.waId || data.sentTo}. Aguarde alguns segundos e clique em "Verificar Número" para confirmar se foi entregue ou recusado.`,
                                  });
                                }
                              } finally {
                                setIsSendingTest(false);
                              }
                            }}
                            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-700 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-50 sm:min-h-0 whitespace-nowrap"
                          >
                            {isSendingTest ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Send className="h-3.5 w-3.5" />
                            )}
                            Enviar Teste
                          </button>
                        </div>
                      </div>
                      {testResult && (
                        <p
                          className={`text-[11px] leading-snug ${
                            testResult.ok
                              ? "text-emerald-800"
                              : "text-red-700 font-medium"
                          }`}
                        >
                          {testResult.text}
                        </p>
                      )}
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={onClose}
                  className="rounded-lg bg-blue-700 px-5 py-2 text-sm font-medium text-white hover:bg-blue-800"
                >
                  Concluir
                </button>
              </div>
            </div>
          )}

          {activeTab === "templates" && (
            <div className="space-y-5">
              <div className="rounded-lg border border-blue-200 bg-blue-50/70 px-4 py-3 text-xs text-blue-950">
                <p className="font-semibold">
                  Textos padrão das mensagens da Etapa 3
                </p>
                <p className="mt-0.5 text-blue-900/90">
                  Edite os textos abaixo se quiser usar outro modelo como padrão nos próximos atendimentos. Clique nas variáveis para inseri-las onde estiver o cursor.
                </p>
              </div>

              {templatesSavedNotice && (
                <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-800">
                  <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-600" />
                  <span>
                    Textos padrão salvos no navegador e aplicados aos novos atendimentos.
                  </span>
                </div>
              )}

              {/* Template 1: Pessoa Atendida (1º Contato) */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      1. Mensagem para a Pessoa Atendida (1º Contato)
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Usada automaticamente ao iniciar o atendimento e no botão "1º Contato".
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateDraft((prev) => ({
                        ...prev,
                        personWelcome: DEFAULT_PERSON_WELCOME_TEMPLATE,
                      }));
                      setTemplatesSavedNotice(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restaurar Padrão
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">
                    Variáveis:
                  </span>
                  {[
                    { tag: "{nome}", label: "Nome da pessoa" },
                    { tag: "{igreja}", label: "Igreja" },
                    { tag: "{cidade}", label: "Cidade" },
                  ].map((v) => (
                    <button
                      key={v.tag}
                      type="button"
                      title={v.label}
                      onClick={() => {
                        const el = personWelcomeRef.current;
                        const current = templateDraft.personWelcome;
                        const pos = el?.selectionStart ?? current.length;
                        const next =
                          current.slice(0, pos) + v.tag + current.slice(pos);
                        setTemplateDraft((prev) => ({
                          ...prev,
                          personWelcome: next,
                        }));
                        setTemplatesSavedNotice(false);
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                    >
                      {v.tag}
                    </button>
                  ))}
                </div>

                <textarea
                  ref={personWelcomeRef}
                  rows={6}
                  value={templateDraft.personWelcome}
                  onChange={(e) => {
                    setTemplateDraft((prev) => ({
                      ...prev,
                      personWelcome: e.target.value,
                    }));
                    setTemplatesSavedNotice(false);
                  }}
                  className="custom-scrollbar w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Template 2: Encaminhamento para o Pastor */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      2. Mensagem de Encaminhamento para o Pastor
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Enviada ao pastor responsável ou escolhido na Etapa 2 / Etapa 3.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateDraft((prev) => ({
                        ...prev,
                        pastorReferral: DEFAULT_PASTOR_REFERRAL_TEMPLATE,
                      }));
                      setTemplatesSavedNotice(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restaurar Padrão
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">
                    Variáveis:
                  </span>
                  {[
                    { tag: "{pastor}", label: "Nome do pastor" },
                    { tag: "{igreja}", label: "Igreja" },
                    { tag: "{nome}", label: "Pessoa atendida" },
                    { tag: "{whatsapp}", label: "WhatsApp" },
                    { tag: "{localidade}", label: "Localidade" },
                    { tag: "{relato}", label: "Motivo / Relato" },
                  ].map((v) => (
                    <button
                      key={v.tag}
                      type="button"
                      title={v.label}
                      onClick={() => {
                        const el = pastorReferralRef.current;
                        const current = templateDraft.pastorReferral;
                        const pos = el?.selectionStart ?? current.length;
                        const next =
                          current.slice(0, pos) + v.tag + current.slice(pos);
                        setTemplateDraft((prev) => ({
                          ...prev,
                          pastorReferral: next,
                        }));
                        setTemplatesSavedNotice(false);
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                    >
                      {v.tag}
                    </button>
                  ))}
                </div>

                <textarea
                  ref={pastorReferralRef}
                  rows={9}
                  value={templateDraft.pastorReferral}
                  onChange={(e) => {
                    setTemplateDraft((prev) => ({
                      ...prev,
                      pastorReferral: e.target.value,
                    }));
                    setTemplatesSavedNotice(false);
                  }}
                  className="custom-scrollbar w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              {/* Template 3: Endereço da Igreja (opcional) */}
              <div className="space-y-2 rounded-xl border border-slate-200 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h3 className="text-sm font-semibold text-slate-900">
                      3. Mensagem com Endereço da Igreja (botão "+ Endereço da Igreja")
                    </h3>
                    <p className="text-[11px] text-slate-500">
                      Usada quando você clica em "+ Endereço da Igreja" na Etapa 3.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setTemplateDraft((prev) => ({
                        ...prev,
                        personChurchAddress:
                          DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
                      }));
                      setTemplatesSavedNotice(false);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3 w-3" />
                    Restaurar Padrão
                  </button>
                </div>

                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="text-[11px] font-medium text-slate-500">
                    Variáveis:
                  </span>
                  {[
                    { tag: "{nome}", label: "Primeiro nome" },
                    { tag: "{igreja}", label: "Igreja" },
                    { tag: "{endereco}", label: "Endereço completo" },
                    { tag: "{maps}", label: "Link Google Maps" },
                    { tag: "{horarios}", label: "Horários de cultos" },
                  ].map((v) => (
                    <button
                      key={v.tag}
                      type="button"
                      title={v.label}
                      onClick={() => {
                        const el = personAddressRef.current;
                        const current = templateDraft.personChurchAddress;
                        const pos = el?.selectionStart ?? current.length;
                        const next =
                          current.slice(0, pos) + v.tag + current.slice(pos);
                        setTemplateDraft((prev) => ({
                          ...prev,
                          personChurchAddress: next,
                        }));
                        setTemplatesSavedNotice(false);
                      }}
                      className="rounded border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-blue-300 hover:bg-blue-50 hover:text-blue-800"
                    >
                      {v.tag}
                    </button>
                  ))}
                </div>

                <textarea
                  ref={personAddressRef}
                  rows={8}
                  value={templateDraft.personChurchAddress}
                  onChange={(e) => {
                    setTemplateDraft((prev) => ({
                      ...prev,
                      personChurchAddress: e.target.value,
                    }));
                    setTemplatesSavedNotice(false);
                  }}
                  className="custom-scrollbar w-full rounded-lg border border-slate-200 px-3 py-2 text-xs leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    const restored = {
                      personWelcome: DEFAULT_PERSON_WELCOME_TEMPLATE,
                      personChurchAddress:
                        DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
                      pastorReferral: DEFAULT_PASTOR_REFERRAL_TEMPLATE,
                    };
                    setTemplateDraft(restored);
                    onUpdateSenderConfig({
                      ...sender,
                      templates: restored,
                    });
                    setTemplatesSavedNotice(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3.5 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  Restaurar Todos os Padrões Originais
                </button>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      const nextTemplates: MessageTemplates = {
                        personWelcome: templateDraft.personWelcome.trim()
                          ? templateDraft.personWelcome
                          : DEFAULT_PERSON_WELCOME_TEMPLATE,
                        personChurchAddress:
                          templateDraft.personChurchAddress.trim()
                            ? templateDraft.personChurchAddress
                            : DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
                        pastorReferral: templateDraft.pastorReferral.trim()
                          ? templateDraft.pastorReferral
                          : DEFAULT_PASTOR_REFERRAL_TEMPLATE,
                      };
                      setTemplateDraft(nextTemplates);
                      onUpdateSenderConfig({
                        ...sender,
                        templates: nextTemplates,
                      });
                      setTemplatesSavedNotice(true);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-800"
                  >
                    <Save className="h-3.5 w-3.5" />
                    Salvar Textos Padrão
                  </button>
                  <button
                    type="button"
                    onClick={onClose}
                    className="rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
                  >
                    Concluir
                  </button>
                </div>
              </div>
            </div>
          )}

          {activeTab === "directory" && (
            <div className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">
                    {settings.directorySourceLabel ||
                      BLOCO_BAURU_DIRECTORY_LABEL}
                  </h3>
                  <p className="text-xs text-slate-500">
                    Fonte exclusiva usada na Etapa 2 para localizar igreja, endereço, horários e pastor.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      setImportMode(importMode === "paste" ? "none" : "paste")
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      importMode === "paste"
                        ? "border-blue-600 bg-blue-50 text-blue-800"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <FileSpreadsheet className="h-3.5 w-3.5" />
                    Colar CSV
                  </button>
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Atualizar Excel/CSV
                  </button>
                  <button
                    type="button"
                    onClick={handleRestoreOfficialDirectory}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                  >
                    <RotateCcw className="h-3.5 w-3.5" />
                    Restaurar Oficial (85)
                  </button>
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept=".xlsx,.xls,.csv,.tsv,.txt"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setDirError(null);
                      setDirMessage(null);
                      try {
                        let parsed: ChurchDirectoryEntry[] = [];
                        if (
                          file.name.toLowerCase().endsWith(".xlsx") ||
                          file.name.toLowerCase().endsWith(".xls")
                        ) {
                          const buf = await file.arrayBuffer();
                          parsed = parseBlocoBauruExcelBuffer(buf);
                        } else {
                          const text = await file.text();
                          parsed = parseBlocoBauruCsvOrTable(text);
                        }
                        if (parsed.length === 0) {
                          setDirError(
                            "Nenhuma linha válida encontrada com as colunas da planilha Bloco Bauru."
                          );
                        } else {
                          onSaveDirectory(
                            parsed,
                            `${file.name} (${parsed.length} registros)`
                          );
                          setDirMessage(
                            `${parsed.length} registros carregados de "${file.name}".`
                          );
                        }
                      } catch {
                        setDirError("Erro ao ler o arquivo selecionado.");
                      }
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>

              {/* Sincronização Automática via Google Sheets / Drive */}
              <div className="space-y-2.5 rounded-xl border border-blue-200 bg-blue-50/50 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Link2 className="h-4 w-4 shrink-0 text-blue-700" />
                    <span className="text-xs font-semibold text-slate-900">
                      Atualização automática (Google Sheets / Drive)
                    </span>
                  </div>
                  {settings.directorySheetUrl && (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${
                        settings.directoryAutoSync !== false
                          ? "bg-emerald-100 text-emerald-800"
                          : "bg-slate-200 text-slate-700"
                      }`}
                    >
                      {settings.directoryAutoSync !== false
                        ? "Auto ativa"
                        : "Pausada"}
                    </span>
                  )}
                </div>

                <p className="text-[11px] leading-relaxed text-slate-600">
                  Cole o link compartilhado da planilha (&ldquo;Qualquer pessoa com o link pode ver&rdquo;). O app verifica e atualiza automaticamente ao abrir, ao voltar para o app e a cada 5 minutos.
                </p>

                <div className="flex flex-col gap-2 sm:flex-row">
                  <input
                    type="url"
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="min-h-[42px] flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:text-xs"
                  />
                  <button
                    type="button"
                    onClick={handleImportFromUrl}
                    disabled={isFetchingSheet || isSyncingDirectory}
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap sm:min-h-0"
                  >
                    {isFetchingSheet || isSyncingDirectory ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Sincronizando...
                      </>
                    ) : settings.directorySheetUrl &&
                      sheetUrl.trim() === settings.directorySheetUrl ? (
                      <>
                        <RefreshCw className="h-3.5 w-3.5" />
                        Atualizar agora
                      </>
                    ) : (
                      "Salvar e Sincronizar"
                    )}
                  </button>
                </div>

                {settings.directorySheetUrl && (
                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1 text-[11px] text-slate-600">
                    <span>
                      {settings.directoryUpdatedAt
                        ? `Última verificação: ${new Date(
                            settings.directoryUpdatedAt
                          ).toLocaleString("pt-BR")}`
                        : "Pronto para sincronizar"}
                    </span>
                    <div className="flex items-center gap-2">
                      {onToggleDirectoryAutoSync && (
                        <button
                          type="button"
                          onClick={() =>
                            void onToggleDirectoryAutoSync(
                              settings.directoryAutoSync === false
                            )
                          }
                          className="rounded-md border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                        >
                          {settings.directoryAutoSync !== false
                            ? "Pausar auto"
                            : "Reativar auto"}
                        </button>
                      )}
                      {onDisconnectDirectoryUrl && (
                        <button
                          type="button"
                          onClick={async () => {
                            await onDisconnectDirectoryUrl();
                            setSheetUrl("");
                            setDirError(null);
                            setDirMessage(
                              "Link desconectado. Os dados atuais permanecem salvos no app."
                            );
                          }}
                          className="rounded-md border border-red-200 bg-white px-2.5 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                        >
                          Desconectar
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </div>

              {importMode === "paste" && (
                <div className="space-y-2 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <textarea
                    rows={4}
                    value={pastedText}
                    onChange={(e) => setPastedText(e.target.value)}
                    placeholder="Cole aqui o conteúdo da planilha Bloco Bauru (incluindo a linha de cabeçalho Região, Igreja, Tipo, Cidade, Bairro, Endereço Completo...)"
                    className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setImportMode("none")}
                      className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700"
                    >
                      Cancelar
                    </button>
                    <button
                      type="button"
                      onClick={handleApplyPastedTable}
                      className="rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-blue-800"
                    >
                      Aplicar Tabela Colada
                    </button>
                  </div>
                </div>
              )}

              {dirError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{dirError}</span>
                </div>
              )}

              {dirMessage && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{dirMessage}</span>
                </div>
              )}

              {/* Search within directory */}
              <div className="relative">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                <input
                  type="search"
                  value={dirSearch}
                  onChange={(e) => setDirSearch(e.target.value)}
                  placeholder="Filtrar por cidade, bairro, região, igreja ou pastor..."
                  className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-base text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-xs"
                />
              </div>

              <div className="custom-scrollbar max-h-80 overflow-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="sticky top-0 border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-3 py-2 font-medium">Igreja / Tipo</th>
                      <th className="px-3 py-2 font-medium">Cidade / Bairro</th>
                      <th className="px-3 py-2 font-medium">Endereço</th>
                      <th className="px-3 py-2 font-medium">Pastor / WhatsApp</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredDirectory.map((item) => (
                      <tr key={item.id} className="hover:bg-slate-50">
                        <td className="px-3 py-2 align-top">
                          <div className="font-semibold text-slate-900">
                            {item.church}
                          </div>
                          <div className="text-[11px] text-slate-500">
                            {item.type} · Região {item.region}
                          </div>
                        </td>
                        <td className="px-3 py-2 align-top text-slate-700">
                          <div>{item.city}</div>
                          <div className="text-[11px] text-slate-500">
                            {item.neighborhood}
                          </div>
                        </td>
                        <td className="px-3 py-2 align-top text-slate-600">
                          <div>{item.fullAddress || "—"}</div>
                          {item.serviceHours && (
                            <div className="mt-0.5 text-[11px] text-blue-700">
                              Cultos: {item.serviceHours}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <div className="font-medium text-slate-900">
                            {item.pastorName || "Sem pastor cadastrado"}
                          </div>
                          <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                            {item.pastorPhone || "—"}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === "backup" && (
            <div className="space-y-5">
              {/* 90-Day Cloud History (Firebase Firestore) */}
              <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border ${
                        cloudUserEmail
                          ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                          : "border-slate-200 bg-white text-slate-500"
                      }`}
                    >
                      {cloudUserEmail ? (
                        <Cloud className="h-4 w-4" />
                      ) : (
                        <CloudOff className="h-4 w-4" />
                      )}
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Nuvem em Tempo Real (retenção de 1 ano / 365 dias)
                      </h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                        {cloudUserEmail
                          ? `Sincronização em tempo real ativa para ${cloudUserEmail}. Continue o mesmo atendimento em outro celular de onde parou — histórico e relatos ficam salvos por pelo menos 1 ano (365 dias).`
                          : "Conecte sua conta Google para sincronizar atendimentos em tempo real entre vários celulares e manter todo o histórico salvo na nuvem por pelo menos 1 ano (365 dias)."}
                      </p>
                    </div>
                  </div>
                </div>

                {cloudSyncError && (
                  <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                    <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
                    <span>{cloudSyncError}</span>
                  </div>
                )}

                {cloudUserEmail ? (
                  <div className="space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-[11px] text-slate-600">
                      <span>
                        <strong className="text-slate-900">{totalAtendimentosCount}</strong>{" "}
                        {totalAtendimentosCount === 1
                          ? "atendimento salvo"
                          : "atendimentos salvos"}{" "}
                        ·{" "}
                        <strong className="text-slate-900">{olderThan90DaysCount}</strong>{" "}
                        com mais de 1 ano
                      </span>
                      {lastCloudSyncAt && (
                        <span className="tabular-nums text-slate-500">
                          Última sincronização:{" "}
                          {new Date(lastCloudSyncAt).toLocaleString("pt-BR")}
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        disabled={isSyncingCloud || !onCloudSyncNow}
                        onClick={onCloudSyncNow}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg bg-emerald-700 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-800 disabled:opacity-60 sm:min-h-0"
                      >
                        {isSyncingCloud ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <RefreshCw className="h-3.5 w-3.5" />
                        )}
                        {isSyncingCloud ? "Sincronizando..." : "Sincronizar Agora"}
                      </button>

                      <button
                        type="button"
                        disabled={
                          isSyncingCloud ||
                          olderThan90DaysCount === 0 ||
                          !onPruneOlderThan90Days
                        }
                        onClick={onPruneOlderThan90Days}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 sm:min-h-0"
                      >
                        <Trash2 className="h-3.5 w-3.5 text-slate-500" />
                        Limpar com +1 ano ({olderThan90DaysCount})
                      </button>

                      <button
                        type="button"
                        disabled={isSyncingCloud || !onCloudSignOut}
                        onClick={onCloudSignOut}
                        className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 disabled:opacity-50 sm:ml-auto sm:min-h-0"
                      >
                        <LogOut className="h-3.5 w-3.5" />
                        Sair
                      </button>
                    </div>

                    <p className="text-[11px] leading-relaxed text-slate-500">
                      Nada é apagado automaticamente antes de 1 ano (365 dias). Prints e fotos anexadas permanecem salvos localmente no aparelho para manter a nuvem rápida.
                    </p>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3">
                    <button
                      type="button"
                      disabled={cloudAuthReady === false || isSyncingCloud || !onCloudSignIn}
                      onClick={onCloudSignIn}
                      className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 sm:min-h-0"
                    >
                      {isSyncingCloud ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Cloud className="h-3.5 w-3.5" />
                      )}
                      Entrar com Google e Ativar Nuvem (1 ano)
                    </button>
                  </div>
                )}
              </div>

              {/* Atendimentos Guardados na Nuvem (retirados da tela após finalizados) */}
              <div className="rounded-xl border border-[#00a884]/25 bg-[#e7fce3]/35 p-4 sm:p-5 space-y-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="flex items-start gap-2.5">
                    <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#00a884]/30 bg-white text-[#008069]">
                      <Archive className="h-4 w-4" />
                    </div>
                    <div>
                      <h3 className="text-sm font-semibold text-slate-900">
                        Atendimentos Guardados ({archivedAtendimentos.length})
                      </h3>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-600">
                        Atendimentos finalizados que foram retirados da tela principal. Ficam guardados na nuvem para baixar ou restaurar quando quiser.
                      </p>
                    </div>
                  </div>
                  {archivedAtendimentos.length > 0 && onDownloadAllArchived && (
                    <button
                      type="button"
                      disabled={busyArchivedKey !== null}
                      onClick={async () => {
                        setBusyArchivedKey("all");
                        setBackupError(null);
                        try {
                          await onDownloadAllArchived();
                          setBackupMessage(
                            `Download concluído: ${archivedAtendimentos.length} atendimentos guardados.`
                          );
                        } catch (err) {
                          setBackupError(
                            err instanceof Error
                              ? err.message
                              : "Falha ao baixar atendimentos guardados."
                          );
                        } finally {
                          setBusyArchivedKey(null);
                        }
                      }}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#016a57] disabled:opacity-60 whitespace-nowrap"
                    >
                      {busyArchivedKey === "all" ? (
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      ) : (
                        <Download className="h-3.5 w-3.5" />
                      )}
                      Baixar todos (.json)
                    </button>
                  )}
                </div>

                {archivedAtendimentos.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-[#00a884]/30 bg-white/80 px-3.5 py-3 text-xs text-slate-500">
                    Nenhum atendimento guardado ainda. Quando um atendimento estiver finalizado (após o relato do pastor), toque em{" "}
                    <strong className="text-slate-700">Guardar atendimento</strong>{" "}
                    para retirá-lo da tela e mantê-lo aqui.
                  </p>
                ) : (
                  <div className="custom-scrollbar max-h-72 space-y-2 overflow-y-auto pr-0.5">
                    {archivedAtendimentos.map((item) => {
                      const archivedDate = item.archivedAt || item.updatedAt || item.createdAt;
                      const formattedDate = (() => {
                        const d = new Date(archivedDate);
                        return Number.isNaN(d.getTime())
                          ? ""
                          : d.toLocaleDateString("pt-BR");
                      })();
                      return (
                        <div
                          key={item.id}
                          className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:flex-row sm:items-center sm:justify-between"
                        >
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {item.personName.trim() || "Atendimento sem nome"}
                            </p>
                            <p className="truncate text-[11px] text-slate-500">
                              {item.selectedChurch?.church || item.personCity || "Sem igreja"}
                              {formattedDate ? ` · Guardado em ${formattedDate}` : ""}
                            </p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            {onDownloadArchivedTxt && (
                              <button
                                type="button"
                                disabled={busyArchivedKey !== null}
                                onClick={async () => {
                                  setBusyArchivedKey(`${item.id}:txt`);
                                  setBackupError(null);
                                  try {
                                    await onDownloadArchivedTxt(item);
                                  } catch (err) {
                                    setBackupError(
                                      err instanceof Error
                                        ? err.message
                                        : "Falha ao baixar relato."
                                    );
                                  } finally {
                                    setBusyArchivedKey(null);
                                  }
                                }}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                              >
                                {busyArchivedKey === `${item.id}:txt` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <FileText className="h-3 w-3 text-[#008069]" />
                                )}
                                Relato (.txt)
                              </button>
                            )}
                            {onDownloadArchivedJson && (
                              <button
                                type="button"
                                disabled={busyArchivedKey !== null}
                                onClick={async () => {
                                  setBusyArchivedKey(`${item.id}:json`);
                                  setBackupError(null);
                                  try {
                                    await onDownloadArchivedJson(item);
                                  } catch (err) {
                                    setBackupError(
                                      err instanceof Error
                                        ? err.message
                                        : "Falha ao baixar arquivo."
                                    );
                                  } finally {
                                    setBusyArchivedKey(null);
                                  }
                                }}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 text-[11px] font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60 whitespace-nowrap"
                              >
                                {busyArchivedKey === `${item.id}:json` ? (
                                  <Loader2 className="h-3 w-3 animate-spin" />
                                ) : (
                                  <Download className="h-3 w-3 text-blue-700" />
                                )}
                                Baixar (.json)
                              </button>
                            )}
                            {onRestoreArchived && (
                              <button
                                type="button"
                                disabled={busyArchivedKey !== null}
                                onClick={async () => {
                                  setBusyArchivedKey(`${item.id}:restore`);
                                  setBackupError(null);
                                  try {
                                    await onRestoreArchived(item.id);
                                    setBackupMessage(
                                      `"${item.personName.trim() || "Atendimento"}" restaurado para a tela principal.`
                                    );
                                  } finally {
                                    setBusyArchivedKey(null);
                                  }
                                }}
                                className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-[#00a884]/35 bg-[#e7fce3]/60 px-2.5 py-1 text-[11px] font-semibold text-[#008069] hover:bg-[#e7fce3] disabled:opacity-60 whitespace-nowrap"
                              >
                                <RotateCcw className="h-3 w-3" />
                                Restaurar
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              <p className="text-sm text-slate-600">
                Além da nuvem, todos os atendimentos, prints anexados, mensagens e configurações continuam salvos no armazenamento local deste navegador. Exporte uma cópia de segurança (.json) sempre que desejar.
              </p>

              {backupMessage && (
                <div className="flex items-start gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs text-emerald-800">
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                  <span>{backupMessage}</span>
                </div>
              )}

              {backupError && (
                <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-800">
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{backupError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-xl border border-slate-200 p-5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Exportar Backup Completo
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Gera um arquivo .json com todos os atendimentos, base de igrejas e WhatsApp configurado.
                  </p>
                  <button
                    type="button"
                    onClick={onExportBackup}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Baixar Backup (.json)
                  </button>
                </div>

                <div className="rounded-xl border border-slate-200 p-5">
                  <h3 className="text-sm font-semibold text-slate-900">
                    Importar / Restaurar Backup
                  </h3>
                  <p className="mt-1 text-xs text-slate-500">
                    Restaura os dados de um arquivo .json exportado anteriormente.
                  </p>
                  <button
                    type="button"
                    onClick={() => backupFileInputRef.current?.click()}
                    className="mt-4 inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-xs font-medium text-slate-800 hover:bg-slate-50"
                  >
                    <Upload className="h-3.5 w-3.5" />
                    Selecionar Arquivo de Backup
                  </button>
                  <input
                    ref={backupFileInputRef}
                    type="file"
                    accept="application/json,.json"
                    className="hidden"
                    onChange={async (e) => {
                      const file = e.target.files?.[0];
                      if (!file) return;
                      setBackupError(null);
                      setBackupMessage(null);
                      try {
                        const text = await file.text();
                        const parsed = JSON.parse(text) as BackupPayload;
                        if (!parsed || !Array.isArray(parsed.atendimentos)) {
                          throw new Error("Arquivo de backup inválido.");
                        }
                        await onImportBackup(parsed);
                        setBackupMessage(
                          `Backup restaurado: ${parsed.atendimentos.length} atendimentos carregados.`
                        );
                      } catch (err) {
                        setBackupError(
                          err instanceof Error
                            ? err.message
                            : "Falha ao restaurar arquivo."
                        );
                      }
                      e.target.value = "";
                    }}
                  />
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
