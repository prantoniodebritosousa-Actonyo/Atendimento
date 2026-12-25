import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  Camera,
  Check,
  CheckCircle2,
  Cloud,
  CloudOff,
  Copy,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FileText,
  Link2,
  Loader2,
  LogOut,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Search,
  Trash2,
  Upload,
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
} from "../types";
import { safeFetchJson } from "../utils/api";
import {
  normalizeText,
  parseBlocoBauruCsvOrTable,
  parseBlocoBauruExcelBuffer,
} from "../utils/blocoBauruSearch";
import { DEFAULT_WHATSAPP_AVATAR_URL } from "../utils/storage";
import {
  buildPublicWhatsAppUrl,
  buildWhatsAppLink,
  DEFAULT_PASTOR_REFERRAL_TEMPLATE,
  DEFAULT_PERSON_CHURCH_ADDRESS_TEMPLATE,
  DEFAULT_PERSON_WELCOME_TEMPLATE,
  formatPhoneDisplay,
  formatPhoneMask,
  resolveEffectiveTemplates,
} from "../utils/whatsapp";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";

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
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab,
  onClose,
  settings,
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
}) => {
  const [activeTab, setActiveTab] = useState<SettingsModalTab>(initialTab);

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
  const [copiedWaLink, setCopiedWaLink] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const backupFileInputRef = useRef<HTMLInputElement>(null);
  const avatarFileInputRef = useRef<HTMLInputElement>(null);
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
        <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3 sm:px-6 sm:py-4">
          <div className="min-w-0">
            <h2
              id="settings-modal-title"
              className="truncate text-base font-semibold text-slate-900 sm:text-lg"
            >
              <span className="sm:hidden">Configurações</span>
              <span className="hidden sm:inline">
                Configurações — WhatsApp & Base Bloco Bauru
              </span>
            </h2>
            <p className="hidden text-xs text-slate-500 sm:block">
              Alterações no WhatsApp remetente são salvas automaticamente no navegador.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-slate-500 hover:bg-slate-100 hover:text-slate-700 sm:min-h-0 sm:min-w-0 sm:rounded-lg sm:p-2"
            aria-label="Fechar configurações"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Navigation Tabs */}
        <div className="no-scrollbar grid shrink-0 grid-cols-4 border-b border-slate-200 bg-slate-50 px-2 pt-2 sm:flex sm:gap-2 sm:overflow-x-auto sm:px-6 sm:pt-2.5">
          <button
            type="button"
            onClick={() => setActiveTab("whatsapp")}
            className={`min-h-[40px] border-b-2 px-1 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:px-3 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "whatsapp"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <span className="sm:hidden">WhatsApp</span>
            <span className="hidden sm:inline">WhatsApp de Envio</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("templates")}
            className={`min-h-[40px] border-b-2 px-1 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:px-3 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "templates"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <span className="sm:hidden">Textos</span>
            <span className="hidden sm:inline">Mensagens Padrão</span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("directory")}
            className={`min-h-[40px] border-b-2 px-1 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:px-3 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "directory"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <span className="sm:hidden">Planilha</span>
            <span className="hidden sm:inline">
              Base Bloco Bauru ({directory.length})
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("backup")}
            className={`min-h-[40px] border-b-2 px-1 pb-2 text-xs font-semibold transition-colors sm:min-h-0 sm:px-3 sm:pb-2.5 sm:text-sm sm:font-medium whitespace-nowrap shrink-0 ${
              activeTab === "backup"
                ? "border-blue-700 text-blue-700"
                : "border-transparent text-slate-600 hover:text-slate-900"
            }`}
          >
            <span className="sm:hidden">Backup</span>
            <span className="hidden sm:inline">Backup e Restauração</span>
          </button>
        </div>

        {/* Body */}
        <div className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-4 sm:p-6">
          {activeTab === "whatsapp" && (() => {
            const avatarSrc = sender.avatarUrl || DEFAULT_WHATSAPP_AVATAR_URL;
            const publicWaLink = buildPublicWhatsAppUrl(sender.senderWhatsapp);
            const testWaLink = buildWhatsAppLink(
              sender.senderWhatsapp,
              `Olá! Este é o canal oficial ${sender.channelName.trim() || "Atendimento Web"}.`,
              sender.whatsappAppMode ?? "business"
            );
            return (
            <div className="space-y-5">
              {/* WhatsApp Business Contact Profile Card */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/70 p-4 space-y-3">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex min-w-0 items-center gap-3.5">
                    <div className="relative shrink-0">
                      <img
                        src={avatarSrc}
                        alt={sender.channelName.trim() || "Atendimento Web"}
                        className="h-16 w-16 rounded-full object-cover ring-2 ring-white shadow-xs"
                      />
                      <button
                        type="button"
                        onClick={() => avatarFileInputRef.current?.click()}
                        title="Trocar foto de perfil"
                        aria-label="Trocar foto de perfil"
                        className="absolute -bottom-0.5 -right-0.5 flex h-6 w-6 items-center justify-center rounded-full border border-white bg-[#008069] text-white shadow-xs hover:bg-[#016a57]"
                      >
                        <Camera className="h-3 w-3" />
                      </button>
                      <input
                        ref={avatarFileInputRef}
                        type="file"
                        accept="image/*"
                        className="hidden"
                        onChange={async (e) => {
                          const file = e.target.files?.[0];
                          if (!file) return;
                          try {
                            const dataUrl = await resizeImageFileToDataUrl(file);
                            onUpdateSenderConfig({
                              ...sender,
                              avatarUrl: dataUrl,
                            });
                          } catch {
                            // keep current avatar on invalid image
                          }
                          e.target.value = "";
                        }}
                      />
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="truncate text-sm font-bold text-[#111b21]">
                          {sender.channelName.trim() || "Atendimento Web"}
                        </p>
                        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#008069] whitespace-nowrap">
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          WhatsApp Business ativo
                        </span>
                      </div>
                      <p className="font-mono text-xs font-medium text-emerald-900 tabular-nums">
                        {sender.senderWhatsapp.trim()
                          ? `+55 ${formatPhoneDisplay(sender.senderWhatsapp)}`
                          : "Número ainda não informado"}
                      </p>
                      <p className="text-[11px] text-emerald-800/80">
                        Salvo automaticamente · usado nos envios e no Relato Oficial
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {publicWaLink && (
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            await navigator.clipboard.writeText(publicWaLink);
                            setCopiedWaLink(true);
                            window.setTimeout(() => setCopiedWaLink(false), 2200);
                          } catch {
                            // clipboard blocked
                          }
                        }}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/60 whitespace-nowrap"
                      >
                        {copiedWaLink ? (
                          <>
                            <Check className="h-3.5 w-3.5 text-[#008069]" />
                            Link copiado
                          </>
                        ) : (
                          <>
                            <Copy className="h-3.5 w-3.5" />
                            Copiar link wa.me
                          </>
                        )}
                      </button>
                    )}
                    <a
                      href={avatarSrc}
                      download="atendimento-web-perfil.jpg"
                      className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-emerald-900 hover:bg-emerald-100/60 whitespace-nowrap"
                      title="Baixar imagem para usar como foto no WhatsApp Business"
                    >
                      <Download className="h-3.5 w-3.5" />
                      Baixar foto
                    </a>
                    {testWaLink && (
                      <a
                        href={testWaLink.url}
                        target={testWaLink.isNativeScheme ? undefined : "_blank"}
                        rel={testWaLink.isNativeScheme ? undefined : "noopener noreferrer"}
                        className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#016a57] whitespace-nowrap"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                        Abrir no WA Business
                      </a>
                    )}
                  </div>
                </div>
                {publicWaLink && (
                  <p className="border-t border-emerald-200/70 pt-2 text-[11px] text-emerald-900">
                    Link direto do seu contato:{" "}
                    <span className="font-mono font-medium select-all">
                      {publicWaLink}
                    </span>
                  </p>
                )}
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Nome do Contato / Canal no WhatsApp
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
                    placeholder="Atendimento Web"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                  />
                  <p className="mt-1 text-[11px] text-slate-500">
                    Aparece no topo do app, na importação de conversas e no Relato Oficial.
                  </p>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Número de WhatsApp Business Remetente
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
                      placeholder="(14) 99730-8626"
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

              {/* WhatsApp Business Guide (No Meta API needed) */}
              <div className="rounded-xl border border-[#00a884]/25 bg-[#e7fce3]/40 p-4 space-y-2.5">
                <div className="flex items-center gap-2">
                  <MessageCircle className="h-4 w-4 shrink-0 text-[#008069]" />
                  <span className="text-xs font-semibold text-[#111b21]">
                    Uso 100% gratuito com WhatsApp Business
                  </span>
                </div>
                <ul className="space-y-1.5 text-[11px] leading-relaxed text-slate-700">
                  <li>
                    <strong>1. Mensagens enviadas:</strong> ao tocar em{" "}
                    <em>Abrir no WhatsApp Business</em>, o app já abre a conversa preenchida e salva o envio no histórico automaticamente.
                  </li>
                  <li>
                    <strong>2. Respostas recebidas:</strong> na conversa, toque em{" "}
                    <em>Registrar resposta</em> para colar a mensagem (ou anexar a foto/print do pastor). O status e a nuvem atualizam na hora.
                  </li>
                  <li>
                    <strong>3. Conversa inteira de uma vez:</strong> use o botão{" "}
                    <em>Importar conversa</em> no topo do chat e envie o arquivo{" "}
                    <strong>.txt</strong> exportado do WhatsApp Business (<em>Exportar conversa → Sem mídia</em>).
                  </li>
                </ul>
                <p className="text-[11px] text-slate-500">
                  O WhatsApp não permite que sites leiam mensagens privadas automaticamente sem API paga; por isso, esse modo mantém tudo gratuito e sem risco para o seu número.
                </p>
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
            );
          })()}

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
