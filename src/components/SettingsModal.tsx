import React, { useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Download,
  FileSpreadsheet,
  Link2,
  Loader2,
  RotateCcw,
  Save,
  Search,
  Upload,
  X,
} from "lucide-react";
import {
  BLOCO_BAURU_DIRECTORY,
  BLOCO_BAURU_DIRECTORY_LABEL,
} from "../data/blocoBauruDirectory";
import type {
  AppSettings,
  BackupPayload,
  ChurchDirectoryEntry,
  MessageTemplates,
  SenderConfig,
  WhatsAppCloudStatus,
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
  onExportBackup: () => void;
  onImportBackup: (payload: BackupPayload) => Promise<void>;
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
  onExportBackup,
  onImportBackup,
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
  const [importMode, setImportMode] = useState<"none" | "link" | "paste">(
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
      setBackupMessage(null);
      setBackupError(null);
    }
  }, [isOpen, initialTab, settings.senderConfig]);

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
    if (!sheetUrl.trim()) {
      setDirError("Informe o link público do Google Sheets ou arquivo CSV.");
      return;
    }
    setIsFetchingSheet(true);
    setDirError(null);
    setDirMessage(null);
    try {
      const { ok, data } = await safeFetchJson<{ rawText?: string }>(
        "/api/fetch-sheet",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ url: sheetUrl.trim() }),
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
      setImportMode("none");
      setSheetUrl("");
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
                      "Plantão Acolhimento Bloco Bauru"}{" "}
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
                    placeholder="Ex.: Plantão Acolhimento Bloco Bauru"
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
                  placeholder="Ex.: Equipe de Acolhimento · Igreja Universal Bloco Bauru"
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
                      setImportMode(importMode === "link" ? "none" : "link")
                    }
                    className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                      importMode === "link"
                        ? "border-blue-600 bg-blue-50 text-blue-800"
                        : "border-slate-200 text-slate-700 hover:bg-slate-50"
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5" />
                    Google Sheets
                  </button>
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

              {importMode === "link" && (
                <div className="flex flex-col gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:flex-row">
                  <input
                    type="url"
                    value={sheetUrl}
                    onChange={(e) => setSheetUrl(e.target.value)}
                    placeholder="https://docs.google.com/spreadsheets/d/..."
                    className="flex-1 rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleImportFromUrl}
                    disabled={isFetchingSheet}
                    className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-blue-700 px-4 py-2 text-xs font-medium text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                  >
                    {isFetchingSheet ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Carregando...
                      </>
                    ) : (
                      "Importar Link"
                    )}
                  </button>
                </div>
              )}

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
              <p className="text-sm text-slate-600">
                Todos os atendimentos, prints anexados, mensagens e configurações ficam salvos no armazenamento local do seu navegador. Exporte uma cópia de segurança sempre que precisar trocar de computador.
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
