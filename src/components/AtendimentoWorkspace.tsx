import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Eraser,
  ExternalLink,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Maximize2,
  MessageCircle,
  Phone,
  RefreshCw,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  User,
  UserCheck,
  X,
} from "lucide-react";
import {
  ATENDIMENTO_STATUSES,
  type Atendimento,
  type AtendimentoStatus,
  type ChurchDirectoryEntry,
  type ConversationChannel,
  type ConversationMessage,
  type PastorOption,
  type SenderConfig,
  type WhatsAppCloudStatus,
  type WorkflowStep,
} from "../types";
import { safeFetchJson } from "../utils/api";
import {
  buildGoogleMapsUrl,
  getChurchPastorsOptions,
  isCatedralBauru,
  normalizeText,
  rankNearestChurches,
  resolvePastorContact,
} from "../utils/blocoBauruSearch";
import {
  buildOfficialWhatsappReport,
  buildPastorFollowUpPhotoMessage,
  buildPastorReferralMessage,
  buildPersonChurchAddressMessage,
  buildPersonConfirmTimeMessage,
  buildPersonWelcomeMessage,
  buildWhatsAppLink,
  buildWhatsAppShareLink,
  extractPastorReferralTemplate,
  extractPersonChurchAddressTemplate,
  extractPersonWelcomeTemplate,
  formatPhoneDisplay,
  formatPhoneMask,
  formatPhoneWithCountryCode,
  formatThreadTranscript,
  getLatestConversationMessage,
  resolveEffectiveTemplates,
} from "../utils/whatsapp";
import { ConversationThreadPanel } from "./ConversationThreadPanel";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";
import type { SettingsModalTab } from "./SettingsModal";

interface AtendimentoWorkspaceProps {
  atendimento: Atendimento;
  directory: ChurchDirectoryEntry[];
  senderConfig: SenderConfig;
  cloudStatus: WhatsAppCloudStatus;
  onUpdate: (updated: Atendimento) => void;
  onUpdateSenderConfig: (next: SenderConfig) => void;
  onDelete: (id: string) => void;
  onCreateFresh: () => void;
  onOpenPrintModalForCurrent: () => void;
  onOpenSettings: (tab?: SettingsModalTab) => void;
  onBackMobile: () => void;
}

const STEPS: Array<{
  step: WorkflowStep;
  mobileTitle: string;
  shortTitle: string;
  title: string;
}> = [
  { step: 1, mobileTitle: "Dados", shortTitle: "1. Dados", title: "Dados & Localização" },
  { step: 2, mobileTitle: "Igreja", shortTitle: "2. Igreja", title: "Igreja Mais Próxima" },
  { step: 3, mobileTitle: "Msg", shortTitle: "3. Mensagens", title: "Mensagens WhatsApp" },
  { step: 4, mobileTitle: "Relato", shortTitle: "4. Relato", title: "Relato Oficial" },
];

function renderWhatsAppFormattedPreview(text: string): React.ReactNode {
  return text.split("\n").map((line, lineIdx) => {
    const parts = line.split(/(\*[^*\n]+\*)/g);
    return (
      <div key={lineIdx} className="min-h-[1.25rem] leading-relaxed">
        {parts.map((part, idx) => {
          if (part.startsWith("*") && part.endsWith("*") && part.length > 2) {
            return (
              <strong key={idx} className="font-semibold text-slate-950">
                {part.slice(1, -1)}
              </strong>
            );
          }
          return <span key={idx}>{part}</span>;
        })}
      </div>
    );
  });
}

export const AtendimentoWorkspace: React.FC<AtendimentoWorkspaceProps> = ({
  atendimento,
  directory,
  senderConfig,
  cloudStatus,
  onUpdate,
  onUpdateSenderConfig,
  onDelete,
  onCreateFresh,
  onOpenPrintModalForCurrent,
  onOpenSettings,
  onBackMobile,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [personTemplateKind, setPersonTemplateKind] = useState<
    "welcome" | "address"
  >("welcome");
  const [mobileChannel, setMobileChannel] = useState<ConversationChannel>("person");
  const [savedTemplateKey, setSavedTemplateKey] = useState<
    "person" | "pastor" | null
  >(null);

  // Etapa 2 local search UI
  const [manualSearchText, setManualSearchText] = useState(
    atendimento.searchQueryUsed ?? ""
  );
  const [showFullDirectory, setShowFullDirectory] = useState(false);
  const [fullDirFilter, setFullDirFilter] = useState("");
  const [customHoursDraft, setCustomHoursDraft] = useState(
    atendimento.selectedChurch?.serviceHours ?? ""
  );

  // Etapa 4 report AI organizing state
  const [isOrganizingReport, setIsOrganizingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [isDraggingReport, setIsDraggingReport] = useState(false);

  const reportFileInputRef = useRef<HTMLInputElement>(null);

  // Reset transient UI state strictly when switching atendimento.id
  useEffect(() => {
    setConfirmDelete(false);
    setZoomImageUrl(null);
    setPersonTemplateKind("welcome");
    setMobileChannel(
      (atendimento.unreadPastorCount ?? 0) > 0 &&
        (atendimento.unreadPersonCount ?? 0) === 0
        ? "pastor"
        : "person"
    );
    setSavedTemplateKey(null);
    setManualSearchText(atendimento.searchQueryUsed ?? "");
    setShowFullDirectory(false);
    setFullDirFilter("");
    setCustomHoursDraft(atendimento.selectedChurch?.serviceHours ?? "");
    setReportError(null);
    setIsOrganizingReport(false);
  }, [atendimento.id]);

  useEffect(() => {
    setCustomHoursDraft(atendimento.selectedChurch?.serviceHours ?? "");
  }, [atendimento.selectedChurch?.id, atendimento.selectedChurch?.serviceHours]);

  // Helper: combine location fields from Etapa 1
  const derivedLocationQuery = useMemo(() => {
    if (manualSearchText.trim()) return manualSearchText.trim();
    const parts = [
      atendimento.personAddress,
      atendimento.personNeighborhood,
      atendimento.personCity,
      atendimento.personCep,
    ]
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 0) return parts.join(", ");
    return atendimento.personLocationQuery.trim();
  }, [
    manualSearchText,
    atendimento.personAddress,
    atendimento.personNeighborhood,
    atendimento.personCity,
    atendimento.personCep,
    atendimento.personLocationQuery,
  ]);

  const cityNeighborhoodDisplay = useMemo(() => {
    const joined = [atendimento.personCity, atendimento.personNeighborhood]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" · ");
    return (
      joined ||
      atendimento.personLocationQuery.trim() ||
      atendimento.selectedChurch?.city ||
      ""
    );
  }, [
    atendimento.personCity,
    atendimento.personNeighborhood,
    atendimento.personLocationQuery,
    atendimento.selectedChurch?.city,
  ]);

  // Unique city list for Etapa 1 autocomplete
  const citySuggestions = useMemo(() => {
    const set = new Set<string>();
    for (const item of directory) {
      if (item.city.trim()) set.add(item.city.trim());
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, "pt-BR"));
  }, [directory]);

  // Top 3 ranked churches from Bloco Bauru spreadsheet
  const top3Churches = useMemo(() => {
    return rankNearestChurches(derivedLocationQuery, directory, 3);
  }, [derivedLocationQuery, directory]);

  const filteredAllChurches = useMemo(() => {
    const q = normalizeText(fullDirFilter);
    if (!q) return directory;
    return directory.filter((item) =>
      normalizeText(
        `${item.region} ${item.church} ${item.type} ${item.city} ${item.neighborhood} ${item.fullAddress} ${item.pastorName}`
      ).includes(q)
    );
  }, [directory, fullDirFilter]);

  const handleCopy = async (key: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      window.setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 2200);
    } catch {
      // ignore clipboard errors gracefully
    }
  };

  const applySyncedUpdates = (
    patch: Partial<Atendimento>,
    overrideSender?: SenderConfig
  ) => {
    const activeSender = overrideSender ?? senderConfig;
    const next: Atendimento = {
      ...atendimento,
      ...patch,
      updatedAt: new Date().toISOString(),
    };

    const locDisplay =
      [next.personCity, next.personNeighborhood]
        .map((s) => s.trim())
        .filter(Boolean)
        .join(" - ") ||
      next.personLocationQuery.trim() ||
      next.selectedChurch?.city ||
      "";

    if (!next.personMessageCustom) {
      next.personMessage = buildPersonWelcomeMessage({
        personName: next.personName,
        church: next.selectedChurch,
        senderConfig: activeSender,
      });
    }

    if (!next.pastorMessageCustom) {
      next.pastorMessage = buildPastorReferralMessage({
        personName: next.personName,
        personPhone: next.personPhone,
        locationLabel: [next.personAddress, locDisplay]
          .filter(Boolean)
          .join(", "),
        summary: next.initialSummary,
        church: next.selectedChurch,
        selectedPastor: next.selectedPastorOverride,
        senderConfig: activeSender,
        directory,
      });
    }

    if (!next.reportCustom) {
      next.formattedWhatsappReport = buildOfficialWhatsappReport({
        createdAt: next.createdAt,
        personName: next.personName,
        personPhone: next.personPhone,
        cityNeighborhood: locDisplay,
        church: next.selectedChurch,
        selectedPastor: next.selectedPastorOverride,
        summary: next.organizedSummary.trim() || next.initialSummary,
        status: next.status,
        senderConfig: activeSender,
        directory,
      });
    }

    onUpdate(next);
  };

  const handleSelectChurch = (
    entry: ChurchDirectoryEntry,
    distanceKm?: number,
    matchReason?: string
  ) => {
    const nextStatus: AtendimentoStatus =
      atendimento.status === "Novo" || atendimento.status === "Em Acolhimento"
        ? "Igreja Definida"
        : atendimento.status;

    const sameChurch = atendimento.selectedChurch?.id === entry.id;
    const options = getChurchPastorsOptions(entry, directory);
    const nextPastorOverride = sameChurch
      ? atendimento.selectedPastorOverride
      : options.length > 1
        ? options[0]
        : undefined;

    applySyncedUpdates({
      selectedChurch: entry,
      selectedChurchDistanceKm: distanceKm,
      selectedChurchMatchReason: matchReason,
      selectedPastorOverride: nextPastorOverride,
      status: nextStatus,
      personMessageCustom: false,
      pastorMessageCustom: false,
      reportCustom: false,
    });
  };

  const handleSelectPastorOption = (option: PastorOption) => {
    applySyncedUpdates({
      selectedPastorOverride: option,
      pastorMessageCustom: false,
      reportCustom: false,
    });
  };

  const handleOrganizeReport = async (overrideImage?: {
    dataUrl: string;
    fileName: string;
  }) => {
    const imgUrl = overrideImage?.dataUrl ?? atendimento.reportScreenshotDataUrl;
    const rawText = atendimento.rawConversationText.trim();

    if (!imgUrl && !rawText) {
      // Just rebuild structured report from Etapa 1-3 fields
      applySyncedUpdates({
        reportCustom: false,
        organizedSummary:
          atendimento.organizedSummary.trim() || atendimento.initialSummary,
      });
      return;
    }

    setIsOrganizingReport(true);
    setReportError(null);
    try {
      const mimeMatch = imgUrl?.match(/^data:(image\/[a-zA-Z+]+);base64,/);
      const mimeType = mimeMatch?.[1] ?? "image/png";

      const pastorResolved = atendimento.selectedChurch
        ? resolvePastorContact(atendimento.selectedChurch, directory)
        : null;

      const { ok, data } = await safeFetchJson<{
        summary?: string;
        detectedPersonName?: string;
        detectedPhone?: string;
        detectedCityNeighborhood?: string;
        suggestedStatus?: string;
      }>("/api/organize-report", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: imgUrl || "",
          mimeType,
          rawText,
          context: {
            personName: atendimento.personName,
            personPhone: atendimento.personPhone,
            cityNeighborhood: cityNeighborhoodDisplay,
            churchName: atendimento.selectedChurch?.church,
            pastorName: pastorResolved?.pastorName,
            initialSummary: atendimento.initialSummary,
          },
        }),
      });

      if (!ok) {
        throw new Error(
          data.error || "Não foi possível organizar o relato automaticamente."
        );
      }

      const validStatus = ATENDIMENTO_STATUSES.includes(
        data.suggestedStatus as AtendimentoStatus
      )
        ? (data.suggestedStatus as AtendimentoStatus)
        : atendimento.status;

      const nextSummary =
        data.summary?.trim() ||
        atendimento.organizedSummary.trim() ||
        atendimento.initialSummary;

      applySyncedUpdates({
        ...(overrideImage
          ? {
              reportScreenshotDataUrl: overrideImage.dataUrl,
              reportScreenshotFileName: overrideImage.fileName,
            }
          : {}),
        personName: atendimento.personName.trim() || data.detectedPersonName || "",
        personPhone:
          atendimento.personPhone.trim() ||
          (data.detectedPhone ? formatPhoneMask(data.detectedPhone) : ""),
        personLocationQuery:
          atendimento.personLocationQuery.trim() ||
          data.detectedCityNeighborhood ||
          "",
        organizedSummary: nextSummary,
        status: validStatus,
        reportCustom: false,
      });
    } catch (err) {
      setReportError(
        err instanceof Error
          ? err.message
          : "Erro ao organizar relato da conversa."
      );
      if (overrideImage) {
        applySyncedUpdates({
          reportScreenshotDataUrl: overrideImage.dataUrl,
          reportScreenshotFileName: overrideImage.fileName,
        });
      }
    } finally {
      setIsOrganizingReport(false);
    }
  };

  // Handle Ctrl+V directly inside Etapa 4 for conversation screenshot
  useEffect(() => {
    if (atendimento.activeStep !== 4) return;
    const onPaste = async (e: ClipboardEvent) => {
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            const dataUrl = await resizeImageFileToDataUrl(blob);
            await handleOrganizeReport({
              dataUrl,
              fileName: "conversa-colada.png",
            });
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  });

  const whatsappMode = senderConfig.whatsappAppMode ?? "business";

  const personWhatsAppLink = buildWhatsAppLink(
    atendimento.personPhone,
    atendimento.personMessage,
    whatsappMode
  );

  const selectedChurchPastorOptions = useMemo(() => {
    return getChurchPastorsOptions(atendimento.selectedChurch, directory);
  }, [atendimento.selectedChurch, directory]);

  const selectedPastorContact = useMemo(() => {
    if (atendimento.selectedPastorOverride) {
      return {
        pastorName: atendimento.selectedPastorOverride.name,
        phone: atendimento.selectedPastorOverride.phone,
        role: atendimento.selectedPastorOverride.role,
        isFallbackRegional: false,
      };
    }
    if (!atendimento.selectedChurch) return null;
    const resolved = resolvePastorContact(atendimento.selectedChurch, directory);
    return {
      ...resolved,
      role: atendimento.selectedChurch.type,
    };
  }, [atendimento.selectedChurch, atendimento.selectedPastorOverride, directory]);

  const pastorWhatsAppLink = selectedPastorContact?.phone
    ? buildWhatsAppLink(
        selectedPastorContact.phone,
        atendimento.pastorMessage,
        whatsappMode
      )
    : null;

  const shareReportWhatsAppLink = buildWhatsAppShareLink(
    atendimento.formattedWhatsappReport,
    whatsappMode
  );

  const latestMessage = useMemo(
    () => getLatestConversationMessage(atendimento),
    [atendimento]
  );

  const totalUnreadReplies =
    (atendimento.unreadPersonCount ?? 0) + (atendimento.unreadPastorCount ?? 0);

  const totalThreadMessages =
    (atendimento.personThread?.length ?? 0) +
    (atendimento.pastorThread?.length ?? 0);

  const handleAppendThreadMessage = (
    channel: ConversationChannel,
    msg: ConversationMessage,
    clearDraftAfterSend?: boolean
  ) => {
    if (channel === "person") {
      const nextThread = [...(atendimento.personThread ?? []), msg];
      const nextStatus: AtendimentoStatus =
        msg.direction === "outbound" && atendimento.status === "Novo"
          ? "Em Acolhimento"
          : atendimento.status;
      applySyncedUpdates({
        personThread: nextThread,
        ...(msg.direction === "outbound"
          ? {
              personMessageSentAt: msg.timestamp,
              unreadPersonCount: 0,
            }
          : {
              unreadPersonCount: 0,
            }),
        ...(clearDraftAfterSend
          ? {
              personMessage: "",
              personMessageCustom: true,
            }
          : {}),
        status: nextStatus,
      });
    } else {
      const nextThread = [...(atendimento.pastorThread ?? []), msg];
      const nextStatus: AtendimentoStatus =
        msg.direction === "outbound" && atendimento.status !== "Concluído"
          ? "Pastor Acionado"
          : atendimento.status;
      applySyncedUpdates({
        pastorThread: nextThread,
        ...(msg.direction === "outbound"
          ? {
              pastorMessageSentAt: msg.timestamp,
              unreadPastorCount: 0,
            }
          : {
              unreadPastorCount: 0,
            }),
        ...(clearDraftAfterSend
          ? {
              pastorMessage: "",
              pastorMessageCustom: true,
            }
          : {}),
        status: nextStatus,
      });
    }
  };

  const stepCompleted: Record<WorkflowStep, boolean> = {
    1: Boolean(
      atendimento.personName.trim() &&
        (atendimento.personCity.trim() ||
          atendimento.personLocationQuery.trim() ||
          atendimento.personCep.trim())
    ),
    2: Boolean(atendimento.selectedChurch),
    3: Boolean(
      atendimento.personMessageSentAt ||
        atendimento.pastorMessageSentAt ||
        totalThreadMessages > 0
    ),
    4: Boolean(
      atendimento.formattedWhatsappReport.trim() &&
        (atendimento.organizedSummary.trim() ||
          atendimento.reportScreenshotDataUrl ||
          atendimento.rawConversationText.trim())
    ),
  };

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-slate-50">
      {/* Compact Workspace Top Sub-Header */}
      <div className="shrink-0 border-b border-slate-200 bg-white px-3 py-2 sm:px-6 sm:py-3 pt-safe">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-3">
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Voltar para lista"
              className="inline-flex min-h-[38px] min-w-[38px] shrink-0 items-center justify-center gap-1 rounded-lg border border-slate-200 px-2 text-xs font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 lg:hidden whitespace-nowrap"
            >
              <ArrowLeft className="h-4 w-4" />
              <span className="hidden sm:inline">Lista</span>
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-sm font-bold text-slate-900 sm:text-lg">
                  {atendimento.personName.trim() || "Atendimento em Andamento"}
                </h1>
                {atendimento.personPhone.trim() && (
                  <span className="hidden font-mono text-xs text-slate-500 tabular-nums sm:inline">
                    · {formatPhoneDisplay(atendimento.personPhone)}
                  </span>
                )}
              </div>
              <p className="truncate text-[11px] text-slate-500 sm:text-xs">
                {cityNeighborhoodDisplay || "Preencha os dados na Etapa 1"}
                {atendimento.selectedChurch
                  ? ` · ${atendimento.selectedChurch.church}`
                  : ""}
                {latestMessage && (
                  <button
                    type="button"
                    onClick={() => {
                      setMobileChannel(latestMessage.channel);
                      applySyncedUpdates({ activeStep: 3 });
                    }}
                    className="ml-1.5 hidden text-blue-700 hover:underline sm:inline"
                  >
                    · Última msg:{" "}
                    {latestMessage.direction === "inbound"
                      ? latestMessage.channel === "person"
                        ? "Pessoa"
                        : "Pastor"
                      : "Você"}{" "}
                    "{latestMessage.text.slice(0, 42)}
                    {latestMessage.text.length > 42 ? "..." : ""}"
                  </button>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
            <select
              aria-label="Status do atendimento"
              value={atendimento.status}
              onChange={(e) =>
                applySyncedUpdates({
                  status: e.target.value as AtendimentoStatus,
                })
              }
              className="min-h-[38px] max-w-[116px] rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:max-w-none sm:px-2.5 sm:py-1.5 sm:text-xs"
            >
              {ATENDIMENTO_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {st}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={onCreateFresh}
              title="Limpar para Novo Atendimento"
              aria-label="Limpar para Novo Atendimento"
              className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center gap-1.5 rounded-lg border border-blue-200 bg-blue-50 px-2 text-xs font-semibold text-blue-800 transition-colors hover:bg-blue-100 active:bg-blue-200 sm:min-h-0 sm:min-w-0 sm:px-3 sm:py-1.5 whitespace-nowrap"
            >
              <Eraser className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
              <span className="hidden md:inline">Limpar para Novo Atendimento</span>
            </button>

            {confirmDelete ? (
              <div className="flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1">
                <span className="hidden text-xs font-medium text-red-800 sm:inline">
                  Excluir?
                </span>
                <button
                  type="button"
                  onClick={() => onDelete(atendimento.id)}
                  className="min-h-[30px] rounded bg-red-600 px-2.5 py-0.5 text-xs font-semibold text-white hover:bg-red-700 sm:min-h-0"
                >
                  Sim
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[30px] rounded px-2 py-0.5 text-xs text-slate-600 hover:bg-white sm:min-h-0"
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-slate-200 p-1.5 text-slate-400 hover:border-red-200 hover:bg-red-50 hover:text-red-600 sm:min-h-0 sm:min-w-0"
                title="Excluir atendimento"
                aria-label="Excluir atendimento"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Single-Row 4-Step Segmented Progress Bar */}
        <nav
          aria-label="Etapas do atendimento"
          className="mt-2 grid grid-cols-4 gap-1 sm:mt-3 sm:gap-2"
        >
          {STEPS.map((item) => {
            const isActive = atendimento.activeStep === item.step;
            const isDone = stepCompleted[item.step];
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => applySyncedUpdates({ activeStep: item.step })}
                className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg border px-1.5 py-1.5 text-center transition-colors active:scale-[0.98] sm:min-h-0 sm:justify-between sm:gap-2 sm:px-3 sm:py-2 sm:text-left ${
                  isActive
                    ? "border-blue-700 bg-blue-700 text-white"
                    : isDone
                      ? "border-emerald-200 bg-emerald-50/80 text-emerald-900 hover:bg-emerald-50"
                      : "border-slate-200 bg-slate-50 text-slate-700 hover:bg-slate-100"
                }`}
              >
                <span className="truncate text-[11px] font-semibold sm:text-xs">
                  <span className="sm:hidden">
                    {item.step}. {item.mobileTitle}
                  </span>
                  <span className="hidden sm:inline">
                    Etapa {item.step} · {item.title}
                  </span>
                </span>
                {item.step === 3 && totalUnreadReplies > 0 ? (
                  <span
                    className={`shrink-0 text-[10px] font-bold tabular-nums whitespace-nowrap sm:text-[11px] ${
                      isActive ? "text-emerald-200" : "text-emerald-700"
                    }`}
                  >
                    <span className="sm:hidden">({totalUnreadReplies})</span>
                    <span className="hidden sm:inline">
                      {totalUnreadReplies} nova{totalUnreadReplies > 1 ? "s" : ""}
                    </span>
                  </span>
                ) : (
                  isDone &&
                  !isActive && (
                    <CheckCircle2 className="hidden h-3.5 w-3.5 shrink-0 text-emerald-600 sm:block" />
                  )
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Main Step Content */}
      <div className="custom-scrollbar flex-1 overflow-y-auto overscroll-contain p-3 sm:p-6 pb-safe">
        <div className="mx-auto max-w-4xl space-y-4 sm:space-y-5 pb-6">
          {/* ================= ETAPA 1 ================= */}
          {atendimento.activeStep === 1 && (
            <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-4 sm:space-y-5 sm:rounded-xl sm:p-6">
              <div className="flex flex-col gap-3 border-b border-slate-100 pb-3.5 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between sm:pb-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">
                    Etapa 1 — Dados & Localização
                  </h2>
                  <p className="text-xs text-slate-500">
                    Preencha manualmente ou leia um print da galeria.
                  </p>
                </div>

                <button
                  type="button"
                  onClick={onOpenPrintModalForCurrent}
                  className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2 text-xs font-semibold text-blue-800 hover:bg-blue-100 active:bg-blue-200 sm:min-h-0 sm:w-auto sm:rounded-lg sm:border-slate-200 sm:bg-slate-50 sm:text-slate-800 sm:hover:bg-slate-100 whitespace-nowrap"
                >
                  <ImageIcon className="h-4 w-4 text-blue-700" />
                  <span className="sm:hidden">Ler Print da Galeria</span>
                  <span className="hidden sm:inline">Ler Print / Colar Ctrl+V</span>
                </button>
              </div>

              {atendimento.screenshotDataUrl && (
                <div className="flex items-center justify-between gap-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <button
                      type="button"
                      onClick={() =>
                        setZoomImageUrl(atendimento.screenshotDataUrl ?? null)
                      }
                      className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
                      title="Ampliar print"
                    >
                      <img
                        src={atendimento.screenshotDataUrl}
                        alt="Print anexado"
                        className="h-full w-full object-cover"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-slate-900/40 opacity-0 transition-opacity group-hover:opacity-100">
                        <Maximize2 className="h-4 w-4 text-white" />
                      </span>
                    </button>
                    <div className="min-w-0">
                      <p className="truncate text-xs font-semibold text-slate-800">
                        {atendimento.screenshotFileName || "Print anexado"}
                      </p>
                      <p className="truncate text-[11px] text-slate-500">
                        {atendimento.ocrNotes ||
                          "Clique na miniatura para ampliar"}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() =>
                      setZoomImageUrl(atendimento.screenshotDataUrl ?? null)
                    }
                    className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap"
                  >
                    Ver Print
                  </button>
                </div>
              )}

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Nome da Pessoa
                  </label>
                  <input
                    type="text"
                    autoComplete="name"
                    value={atendimento.personName}
                    onChange={(e) =>
                      applySyncedUpdates({ personName: e.target.value })
                    }
                    placeholder="Ex.: Maria Aparecida Silva"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                  />
                </div>

                <div>
                  <div className="mb-1.5 flex items-center justify-between gap-2">
                    <label className="text-xs font-semibold text-slate-700">
                      WhatsApp da Pessoa
                    </label>
                    {atendimento.personPhone.replace(/\D/g, "").length >= 10 && (
                      <div className="flex items-center gap-2.5 text-[11px] font-semibold">
                        <a
                          href={`tel:+55${atendimento.personPhone.replace(/\D/g, "")}`}
                          className="inline-flex items-center gap-1 text-blue-700 hover:underline"
                        >
                          <Phone className="h-3 w-3" />
                          Ligar
                        </a>
                        <button
                          type="button"
                          onClick={() => {
                            setMobileChannel("person");
                            applySyncedUpdates({ activeStep: 3 });
                          }}
                          className="inline-flex items-center gap-1 text-emerald-700 hover:underline"
                        >
                          <MessageCircle className="h-3 w-3" />
                          Conversar
                        </button>
                      </div>
                    )}
                  </div>
                  <div className="flex min-h-[44px] items-center overflow-hidden rounded-xl border border-slate-200 focus-within:border-blue-600 sm:min-h-0 sm:rounded-lg">
                    <span className="border-r border-slate-200 bg-slate-50 px-3 py-2.5 font-mono text-sm font-medium text-slate-600 select-none">
                      +55
                    </span>
                    <input
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel-national"
                      value={atendimento.personPhone}
                      onChange={(e) =>
                        applySyncedUpdates({
                          personPhone: formatPhoneMask(e.target.value),
                        })
                      }
                      placeholder="(14) 99999-9999"
                      className="w-full px-3 py-2.5 font-mono text-base text-slate-900 tabular-nums focus:outline-none sm:text-sm"
                    />
                  </div>
                </div>

                <div>
                  <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                    Cidade (SP)
                  </label>
                  <input
                    type="text"
                    list="bloco-bauru-cities"
                    value={atendimento.personCity}
                    onChange={(e) =>
                      applySyncedUpdates({ personCity: e.target.value })
                    }
                    placeholder="Ex.: Bauru - SP, Itaí - SP, Jaú - SP"
                    className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                  />
                  <datalist id="bloco-bauru-cities">
                    {citySuggestions.map((city) => (
                      <option key={city} value={city} />
                    ))}
                  </datalist>
                </div>

                <div className="grid grid-cols-3 gap-2.5 sm:gap-3">
                  <div className="col-span-2">
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Bairro
                    </label>
                    <input
                      type="text"
                      value={atendimento.personNeighborhood}
                      onChange={(e) =>
                        applySyncedUpdates({
                          personNeighborhood: e.target.value,
                        })
                      }
                      placeholder="Ex.: Centro, Vila Sta Terezinha"
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      CEP
                    </label>
                    <input
                      type="text"
                      inputMode="numeric"
                      value={atendimento.personCep}
                      onChange={(e) =>
                        applySyncedUpdates({ personCep: e.target.value })
                      }
                      placeholder="17000-000"
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 px-2.5 py-2.5 font-mono text-base text-slate-900 tabular-nums focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:px-3 sm:text-sm"
                    />
                  </div>
                </div>
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Endereço Completo ou Localização Colada
                </label>
                <input
                  type="text"
                  value={atendimento.personAddress}
                  onChange={(e) =>
                    applySyncedUpdates({ personAddress: e.target.value })
                  }
                  placeholder="Ex.: Rua Expedicionário, 1381 - Centro"
                  className="min-h-[44px] w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base text-slate-900 focus:border-blue-600 focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                />
              </div>

              <div>
                <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                  Motivo / Pedido de Oração ou Necessidade
                </label>
                <textarea
                  rows={4}
                  value={atendimento.initialSummary}
                  onChange={(e) =>
                    applySyncedUpdates({ initialSummary: e.target.value })
                  }
                  placeholder="Descreva brevemente o pedido de oração, situação familiar, emocional ou espiritual..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none sm:rounded-lg sm:text-sm"
                />
              </div>

              <div className="flex justify-end border-t border-slate-100 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setManualSearchText("");
                    applySyncedUpdates({
                      activeStep: 2,
                      searchQueryUsed: "",
                    });
                  }}
                  className="inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-blue-800 active:scale-[0.98] sm:min-h-0 sm:w-auto sm:rounded-lg whitespace-nowrap"
                >
                  Buscar Igreja Mais Próxima
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* ================= ETAPA 2 ================= */}
          {atendimento.activeStep === 2 && (
            <section className="space-y-5">
              <div className="rounded-2xl border border-slate-200 bg-white p-4 sm:rounded-xl sm:p-6 space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Etapa 2 — Igreja Mais Próxima
                    </h2>
                    <p className="text-xs text-slate-500">
                      Consulta exclusiva na planilha oficial ({directory.length} unidades).
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => onOpenSettings("directory")}
                    className="text-xs font-medium text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Ver Planilha
                  </button>
                </div>

                {/* Search Input */}
                <div className="flex flex-col gap-2 sm:flex-row">
                  <div className="relative flex-1">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
                    <input
                      type="text"
                      value={manualSearchText}
                      onChange={(e) => {
                        setManualSearchText(e.target.value);
                        onUpdate({
                          ...atendimento,
                          searchQueryUsed: e.target.value,
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      placeholder={
                        derivedLocationQuery
                          ? `Buscando por: ${derivedLocationQuery}`
                          : "Cidade, Bairro, CEP ou Endereço..."
                      }
                      className="min-h-[44px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2.5 pl-9 pr-3 text-base text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
                    />
                  </div>
                  {manualSearchText && (
                    <button
                      type="button"
                      onClick={() => {
                        setManualSearchText("");
                        onUpdate({
                          ...atendimento,
                          searchQueryUsed: "",
                          updatedAt: new Date().toISOString(),
                        });
                      }}
                      className="rounded-lg border border-slate-200 px-3 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      Usar Dados da Etapa 1
                    </button>
                  )}
                </div>

                {derivedLocationQuery && (
                  <p className="text-xs text-slate-600">
                    Critério de busca ativo:{" "}
                    <strong className="font-semibold text-slate-900">
                      {derivedLocationQuery}
                    </strong>
                    {top3Churches[0]?.isRegionalFallback && (
                      <span className="text-amber-700">
                        {" "}
                        · Cidade sem unidade própria na planilha — exibindo as unidades e Sedes Regionais mais próximas.
                      </span>
                    )}
                  </p>
                )}

                {/* Top 3 Ranked Results */}
                <div className="space-y-3">
                  {top3Churches.map((item, idx) => {
                    const { entry, distanceKm, matchReason, mapsUrl } = item;
                    const isSelected =
                      atendimento.selectedChurch?.id === entry.id;
                    const pastorContact = resolvePastorContact(entry, directory);
                    const isEditingHours = isSelected;

                    return (
                      <div
                        key={entry.id}
                        className={`rounded-xl border p-4 transition-colors ${
                          isSelected
                            ? "border-blue-700 bg-blue-50/40"
                            : "border-slate-200 bg-white hover:border-slate-300"
                        }`}
                      >
                        <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                          <div className="space-y-1.5 min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-2 text-xs">
                              <span className="font-mono font-bold text-blue-700">
                                #{idx + 1}
                              </span>
                              <span className="font-semibold text-slate-900 text-base">
                                {entry.church}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="font-medium text-slate-700">
                                {entry.type}
                              </span>
                              <span className="text-slate-400">·</span>
                              <span className="text-slate-600">
                                Região {entry.region}
                              </span>
                              {distanceKm !== undefined && (
                                <>
                                  <span className="text-slate-400">·</span>
                                  <span className="font-mono text-slate-700 tabular-nums">
                                    ~{distanceKm.toFixed(1)} km
                                  </span>
                                </>
                              )}
                            </div>

                            <p className="text-xs font-medium text-emerald-700">
                              {matchReason}
                            </p>

                            <div className="space-y-1 pt-1 text-xs text-slate-700">
                              <p className="flex items-start gap-1.5">
                                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span>
                                  <strong className="font-medium text-slate-900">
                                    {entry.city}
                                  </strong>
                                  {entry.neighborhood
                                    ? ` — Bairro: ${entry.neighborhood}`
                                    : ""}
                                  {entry.fullAddress
                                    ? ` · ${entry.fullAddress}`
                                    : ""}
                                </span>
                              </p>

                              <p className="flex items-start gap-1.5">
                                <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span>
                                  <strong className="font-medium text-slate-900">
                                    Pastor:
                                  </strong>{" "}
                                  {pastorContact.pastorName}
                                  {pastorContact.phone && (
                                    <span className="ml-2 font-mono text-slate-800 tabular-nums">
                                      · {formatPhoneDisplay(pastorContact.phone)}
                                    </span>
                                  )}
                                  {pastorContact.isFallbackRegional && (
                                    <span className="ml-1.5 text-amber-700">
                                      (Contato Regional)
                                    </span>
                                  )}
                                </span>
                              </p>

                              <p className="flex items-start gap-1.5">
                                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-slate-400" />
                                <span>
                                  <strong className="font-medium text-slate-900">
                                    Horários de Cultos:
                                  </strong>{" "}
                                  {entry.serviceHours.trim() ? (
                                    entry.serviceHours
                                  ) : (
                                    <span className="text-slate-500">
                                      Não preenchido na planilha (atendimento nos intervalos entre reuniões)
                                    </span>
                                  )}
                                </span>
                              </p>

                              {entry.notes && (
                                <p className="text-[11px] text-slate-500 pl-5">
                                  Obs.: {entry.notes}
                                </p>
                              )}
                            </div>

                            {/* Catedral de Bauru (21 pastores) ou Sede com múltiplos pastores */}
                            {(isCatedralBauru(entry) ||
                              (isSelected &&
                                selectedChurchPastorOptions.length > 1)) && (
                              <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50/70 p-3 space-y-2">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <label className="text-xs font-semibold text-blue-950">
                                    {isCatedralBauru(entry)
                                      ? `Catedral de Bauru · Escolha o Pastor para encaminhar (${
                                          getChurchPastorsOptions(entry, directory).length
                                        } pastores):`
                                      : `Escolha o Pastor desta unidade (${
                                          getChurchPastorsOptions(entry, directory).length
                                        } disponíveis):`}
                                  </label>
                                </div>
                                <select
                                  value={
                                    isSelected &&
                                    atendimento.selectedPastorOverride
                                      ? atendimento.selectedPastorOverride.id
                                      : getChurchPastorsOptions(
                                          entry,
                                          directory
                                        )[0]?.id ?? ""
                                  }
                                  onChange={(e) => {
                                    const opts = getChurchPastorsOptions(
                                      entry,
                                      directory
                                    );
                                    const picked = opts.find(
                                      (o) => o.id === e.target.value
                                    );
                                    if (!picked) return;
                                    const nextStatus: AtendimentoStatus =
                                      atendimento.status === "Novo" ||
                                      atendimento.status === "Em Acolhimento"
                                        ? "Igreja Definida"
                                        : atendimento.status;
                                    applySyncedUpdates({
                                      selectedChurch: entry,
                                      selectedChurchDistanceKm: distanceKm,
                                      selectedChurchMatchReason: matchReason,
                                      selectedPastorOverride: picked,
                                      status: nextStatus,
                                      personMessageCustom: false,
                                      pastorMessageCustom: false,
                                      reportCustom: false,
                                    });
                                  }}
                                  className="w-full rounded-lg border border-blue-200 bg-white px-2.5 py-2 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                                >
                                  {getChurchPastorsOptions(
                                    entry,
                                    directory
                                  ).map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.name} — {opt.role} (
                                      {formatPhoneDisplay(opt.phone)})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {/* Optional quick worship schedule editor on selected church */}
                            {isEditingHours && (
                              <div className="mt-3 flex flex-col gap-2 rounded-lg border border-slate-200 bg-white p-2.5 sm:flex-row sm:items-center">
                                <label className="text-[11px] font-semibold text-slate-700 whitespace-nowrap">
                                  Ajustar horários p/ mensagem:
                                </label>
                                <input
                                  type="text"
                                  value={customHoursDraft}
                                  onChange={(e) =>
                                    setCustomHoursDraft(e.target.value)
                                  }
                                  placeholder="Ex.: Seg a Sáb 8h, 15h e 19h30 · Dom 7h, 9h30 e 18h"
                                  className="flex-1 rounded border border-slate-200 px-2.5 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                                />
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!atendimento.selectedChurch) return;
                                    handleSelectChurch(
                                      {
                                        ...atendimento.selectedChurch,
                                        serviceHours: customHoursDraft.trim(),
                                      },
                                      atendimento.selectedChurchDistanceKm,
                                      atendimento.selectedChurchMatchReason
                                    );
                                  }}
                                  className="rounded bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-white hover:bg-slate-800 whitespace-nowrap"
                                >
                                  Aplicar Horários
                                </button>
                              </div>
                            )}
                          </div>

                          {/* Card Quick Actions */}
                          <div className="grid shrink-0 grid-cols-2 gap-2 sm:flex sm:flex-col sm:items-stretch">
                            <button
                              type="button"
                              onClick={() =>
                                handleSelectChurch(
                                  entry,
                                  distanceKm,
                                  matchReason
                                )
                              }
                              className={`col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl px-4 py-2.5 text-xs font-semibold transition-colors active:scale-[0.98] sm:min-h-0 sm:rounded-lg whitespace-nowrap ${
                                isSelected
                                  ? "bg-emerald-700 text-white hover:bg-emerald-800"
                                  : "bg-blue-700 text-white hover:bg-blue-800"
                              }`}
                            >
                              {isSelected ? (
                                <>
                                  <Check className="h-4 w-4" />
                                  Igreja Selecionada
                                </>
                              ) : (
                                "Selecionar esta Igreja"
                              )}
                            </button>

                            <a
                              href={mapsUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                            >
                              <ExternalLink className="h-3.5 w-3.5 text-blue-700" />
                              <span className="sm:hidden">Google Maps</span>
                              <span className="hidden sm:inline">Abrir Google Maps</span>
                            </a>

                            <button
                              type="button"
                              onClick={() =>
                                handleCopy(
                                  `addr-${entry.id}`,
                                  entry.fullAddress ||
                                    `${entry.church}, ${entry.city}`
                                )
                              }
                              className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                            >
                              {copiedKey === `addr-${entry.id}` ? (
                                <>
                                  <Check className="h-3.5 w-3.5 text-emerald-600" />
                                  Copiado
                                </>
                              ) : (
                                <>
                                  <Copy className="h-3.5 w-3.5" />
                                  <span className="sm:hidden">Copiar</span>
                                  <span className="hidden sm:inline">Copiar Endereço</span>
                                </>
                              )}
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Expandable Full Bloco Bauru Spreadsheet Picker */}
                <div className="border-t border-slate-100 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowFullDirectory((prev) => !prev)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-700 hover:text-blue-700"
                  >
                    {showFullDirectory ? (
                      <ChevronUp className="h-4 w-4" />
                    ) : (
                      <ChevronDown className="h-4 w-4" />
                    )}
                    {showFullDirectory
                      ? "Ocultar lista completa da planilha"
                      : `Escolher outra unidade manualmente (ver todas as ${directory.length})`}
                  </button>

                  {showFullDirectory && (
                    <div className="mt-3 space-y-3 rounded-lg border border-slate-200 bg-slate-50 p-3">
                      <input
                        type="search"
                        value={fullDirFilter}
                        onChange={(e) => setFullDirFilter(e.target.value)}
                        placeholder="Filtrar por cidade, igreja, bairro, região ou pastor..."
                        className="w-full rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                      <div className="custom-scrollbar max-h-64 overflow-y-auto divide-y divide-slate-200 rounded-lg border border-slate-200 bg-white">
                        {filteredAllChurches.map((entry) => {
                          const isSelected =
                            atendimento.selectedChurch?.id === entry.id;
                          return (
                            <div
                              key={entry.id}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 text-xs hover:bg-slate-50"
                            >
                              <div className="min-w-0 flex-1">
                                <p className="font-semibold text-slate-900">
                                  {entry.church}{" "}
                                  <span className="font-normal text-slate-500">
                                    · {entry.city} ({entry.neighborhood})
                                  </span>
                                </p>
                                <p className="truncate text-[11px] text-slate-500">
                                  {entry.fullAddress} · Pr.{" "}
                                  {entry.pastorName || "Regional"}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  handleSelectChurch(
                                    entry,
                                    undefined,
                                    "Seleção manual na planilha"
                                  )
                                }
                                className={`rounded-lg px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                                  isSelected
                                    ? "bg-emerald-700 text-white"
                                    : "border border-slate-200 bg-white text-slate-700 hover:bg-slate-100"
                                }`}
                              >
                                {isSelected ? "Selecionada" : "Selecionar"}
                              </button>
                            </div>
                          );
                        })}
                      </div>
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <button
                  type="button"
                  onClick={() => applySyncedUpdates({ activeStep: 1 })}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:min-h-0 sm:rounded-lg"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Voltar para Etapa 1
                </button>
                <button
                  type="button"
                  onClick={() => applySyncedUpdates({ activeStep: 3 })}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 active:scale-[0.98] sm:min-h-0 sm:rounded-lg"
                >
                  Avançar: Mensagens (Etapa 3)
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* ================= ETAPA 3 ================= */}
          {atendimento.activeStep === 3 && (
            <section className="space-y-5">
              {/* Active WhatsApp Sender Banner */}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-700">
                  <Phone className="h-4 w-4 text-emerald-700 shrink-0" />
                  <span>
                    <strong className="font-semibold text-slate-900">
                      WhatsApp de Envio Ativo:
                    </strong>{" "}
                    {senderConfig.channelName.trim() ||
                      "Plantão Acolhimento Bloco Bauru"}
                    {senderConfig.senderWhatsapp.trim()
                      ? ` · ${formatPhoneWithCountryCode(senderConfig.senderWhatsapp)}`
                      : " · Número remetente não informado"}
                  </span>
                  <span className="text-slate-300" aria-hidden="true">
                    ·
                  </span>
                  <span
                    className={
                      cloudStatus.configured
                        ? "font-semibold text-emerald-700"
                        : "text-slate-500"
                    }
                  >
                    {cloudStatus.configured
                      ? "API Cloud Conectada (envio e retorno ao vivo)"
                      : "Modo WA Business + registro contínuo"}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-3">
                  <button
                    type="button"
                    onClick={() => onOpenSettings("templates")}
                    className="text-xs font-semibold text-blue-700 hover:underline whitespace-nowrap"
                  >
                    Editar Textos Padrão
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenSettings("whatsapp")}
                    className="text-xs font-semibold text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap"
                  >
                    Configurar WhatsApp de Envio
                  </button>
                </div>
              </div>

              {!atendimento.selectedChurch && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                  <div className="flex items-center gap-2">
                    <AlertCircle className="h-4 w-4 shrink-0 text-amber-700" />
                    <span>
                      Nenhuma igreja selecionada ainda na Etapa 2. Selecione uma unidade para preencher endereço, link do Google Maps e pastor automaticamente.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => applySyncedUpdates({ activeStep: 2 })}
                    className="rounded-lg bg-amber-700 px-3 py-1.5 font-semibold text-white hover:bg-amber-800 whitespace-nowrap"
                  >
                    Selecionar Igreja
                  </button>
                </div>
              )}

              {/* Mobile-only Pessoa / Pastor Segmented Switcher */}
              <div
                role="tablist"
                aria-label="Selecionar conversa"
                className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 bg-slate-100 p-1 lg:hidden"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileChannel === "person"}
                  onClick={() => setMobileChannel("person")}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                    mobileChannel === "person"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <User className="h-3.5 w-3.5" />
                  <span className="truncate">Pessoa</span>
                  {(atendimento.unreadPersonCount ?? 0) > 0 && (
                    <span className="font-bold text-emerald-700 tabular-nums">
                      ({atendimento.unreadPersonCount})
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileChannel === "pastor"}
                  onClick={() => setMobileChannel("pastor")}
                  className={`flex min-h-[42px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                    mobileChannel === "pastor"
                      ? "bg-white text-slate-900 shadow-xs"
                      : "text-slate-600"
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span className="truncate">Pastor</span>
                  {(atendimento.unreadPastorCount ?? 0) > 0 && (
                    <span className="font-bold text-emerald-700 tabular-nums">
                      ({atendimento.unreadPastorCount})
                    </span>
                  )}
                </button>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2 lg:gap-5">
                {/* Conversa 1: Pessoa Atendida */}
                <div className={mobileChannel === "person" ? "block" : "hidden lg:block"}>
                <ConversationThreadPanel
                  channel="person"
                  title="1. Conversa com a Pessoa Atendida"
                  recipientName={atendimento.personName.trim() || "Pessoa Atendida"}
                  recipientPhone={atendimento.personPhone}
                  missingPhoneHint="Informe o WhatsApp na Etapa 1"
                  messages={atendimento.personThread ?? []}
                  unreadCount={atendimento.unreadPersonCount ?? 0}
                  draftMessage={atendimento.personMessage}
                  onDraftChange={(text) =>
                    applySyncedUpdates({
                      personMessage: text,
                      personMessageCustom: true,
                    })
                  }
                  whatsAppLink={personWhatsAppLink}
                  cloudStatus={cloudStatus}
                  quickActions={[
                    {
                      id: "welcome",
                      label: "1º Contato",
                      icon: "refresh",
                      onClick: () => {
                        setPersonTemplateKind("welcome");
                        applySyncedUpdates({
                          personMessageCustom: false,
                          personMessage: buildPersonWelcomeMessage({
                            personName: atendimento.personName,
                            church: atendimento.selectedChurch,
                            senderConfig,
                          }),
                        });
                      },
                    },
                    ...(atendimento.selectedChurch
                      ? [
                          {
                            id: "address",
                            label: "+ Endereço da Igreja",
                            icon: "map" as const,
                            variant: "blue" as const,
                            onClick: () => {
                              setPersonTemplateKind("address");
                              applySyncedUpdates({
                                personMessageCustom: true,
                                personMessage: buildPersonChurchAddressMessage({
                                  personName: atendimento.personName,
                                  church: atendimento.selectedChurch,
                                  senderConfig,
                                }),
                              });
                            },
                          },
                        ]
                      : []),
                    {
                      id: "confirm-time",
                      label: "Confirmar Horário",
                      icon: "clock",
                      onClick: () => {
                        applySyncedUpdates({
                          personMessageCustom: true,
                          personMessage: buildPersonConfirmTimeMessage({
                            personName: atendimento.personName,
                            church: atendimento.selectedChurch,
                            senderConfig,
                          }),
                        });
                      },
                    },
                  ]}
                  onSaveAsDefaultTemplate={() => {
                    const currentTemplates =
                      resolveEffectiveTemplates(senderConfig);
                    const extracted =
                      personTemplateKind === "address"
                        ? extractPersonChurchAddressTemplate({
                            message: atendimento.personMessage,
                            personName: atendimento.personName,
                            church: atendimento.selectedChurch,
                            senderConfig,
                          })
                        : extractPersonWelcomeTemplate({
                            message: atendimento.personMessage,
                            personName: atendimento.personName,
                            church: atendimento.selectedChurch,
                            senderConfig,
                          });
                    const nextSenderConfig: SenderConfig = {
                      ...senderConfig,
                      templates: {
                        ...currentTemplates,
                        ...(personTemplateKind === "address"
                          ? { personChurchAddress: extracted }
                          : { personWelcome: extracted }),
                      },
                    };
                    onUpdateSenderConfig(nextSenderConfig);
                    applySyncedUpdates(
                      {
                        personMessageCustom: personTemplateKind === "address",
                      },
                      nextSenderConfig
                    );
                    setSavedTemplateKey("person");
                    window.setTimeout(() => {
                      setSavedTemplateKey((prev) =>
                        prev === "person" ? null : prev
                      );
                    }, 2500);
                  }}
                  templateSavedFeedback={savedTemplateKey === "person"}
                  onAppendMessage={(msg, clearDraft) =>
                    handleAppendThreadMessage("person", msg, clearDraft)
                  }
                  onMarkRead={() => applySyncedUpdates({ unreadPersonCount: 0 })}
                  onZoomImage={(url) => setZoomImageUrl(url)}
                />
                </div>

                {/* Conversa 2: Pastor Responsável */}
                <div className={mobileChannel === "pastor" ? "block" : "hidden lg:block"}>
                <ConversationThreadPanel
                  channel="pastor"
                  title="2. Conversa com o Pastor Responsável"
                  recipientName={
                    selectedPastorContact
                      ? selectedPastorContact.pastorName
                      : "Pastor Responsável"
                  }
                  recipientPhone={selectedPastorContact?.phone ?? ""}
                  missingPhoneHint={
                    atendimento.selectedChurch
                      ? "Telefone do pastor indisponível"
                      : "Selecione a igreja na Etapa 2"
                  }
                  messages={atendimento.pastorThread ?? []}
                  unreadCount={atendimento.unreadPastorCount ?? 0}
                  draftMessage={atendimento.pastorMessage}
                  onDraftChange={(text) =>
                    applySyncedUpdates({
                      pastorMessage: text,
                      pastorMessageCustom: true,
                    })
                  }
                  whatsAppLink={pastorWhatsAppLink}
                  cloudStatus={cloudStatus}
                  headerExtra={
                    selectedChurchPastorOptions.length > 1 ? (
                      <div className="rounded-lg border border-blue-200 bg-blue-50/70 p-2.5 space-y-1.5">
                        <label className="block text-[11px] font-semibold text-blue-950">
                          {isCatedralBauru(atendimento.selectedChurch)
                            ? `Catedral de Bauru · Escolher pastor (${selectedChurchPastorOptions.length} disponíveis):`
                            : `Escolher pastor (${selectedChurchPastorOptions.length} disponíveis):`}
                        </label>
                        <select
                          value={
                            atendimento.selectedPastorOverride?.id ??
                            selectedChurchPastorOptions[0]?.id ??
                            ""
                          }
                          onChange={(e) => {
                            const picked = selectedChurchPastorOptions.find(
                              (o) => o.id === e.target.value
                            );
                            if (picked) handleSelectPastorOption(picked);
                          }}
                          className="w-full rounded-lg border border-blue-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-900 focus:border-blue-600 focus:outline-none"
                        >
                          {selectedChurchPastorOptions.map((opt) => (
                            <option key={opt.id} value={opt.id}>
                              {opt.name} — {opt.role} (
                              {formatPhoneDisplay(opt.phone)})
                            </option>
                          ))}
                        </select>
                      </div>
                    ) : undefined
                  }
                  quickActions={[
                    {
                      id: "referral",
                      label: "Encaminhamento",
                      icon: "refresh",
                      onClick: () =>
                        applySyncedUpdates({
                          pastorMessageCustom: false,
                          pastorMessage: buildPastorReferralMessage({
                            personName: atendimento.personName,
                            personPhone: atendimento.personPhone,
                            locationLabel: [
                              atendimento.personAddress,
                              cityNeighborhoodDisplay,
                            ]
                              .filter(Boolean)
                              .join(", "),
                            summary: atendimento.initialSummary,
                            church: atendimento.selectedChurch,
                            selectedPastor: atendimento.selectedPastorOverride,
                            senderConfig,
                            directory,
                          }),
                        }),
                    },
                    {
                      id: "ask-photo",
                      label: "Pedir Foto/Relato",
                      icon: "camera",
                      variant: "blue",
                      onClick: () =>
                        applySyncedUpdates({
                          pastorMessageCustom: true,
                          pastorMessage: buildPastorFollowUpPhotoMessage({
                            personName: atendimento.personName,
                            pastorName: selectedPastorContact?.pastorName,
                            church: atendimento.selectedChurch,
                            senderConfig,
                          }),
                        }),
                    },
                  ]}
                  onSaveAsDefaultTemplate={() => {
                    const currentTemplates =
                      resolveEffectiveTemplates(senderConfig);
                    const extracted = extractPastorReferralTemplate({
                      message: atendimento.pastorMessage,
                      personName: atendimento.personName,
                      personPhone: atendimento.personPhone,
                      locationLabel: [
                        atendimento.personAddress,
                        cityNeighborhoodDisplay,
                      ]
                        .filter(Boolean)
                        .join(", "),
                      summary: atendimento.initialSummary,
                      church: atendimento.selectedChurch,
                      selectedPastor: atendimento.selectedPastorOverride,
                      senderConfig,
                      directory,
                    });
                    const nextSenderConfig: SenderConfig = {
                      ...senderConfig,
                      templates: {
                        ...currentTemplates,
                        pastorReferral: extracted,
                      },
                    };
                    onUpdateSenderConfig(nextSenderConfig);
                    applySyncedUpdates(
                      { pastorMessageCustom: false },
                      nextSenderConfig
                    );
                    setSavedTemplateKey("pastor");
                    window.setTimeout(() => {
                      setSavedTemplateKey((prev) =>
                        prev === "pastor" ? null : prev
                      );
                    }, 2500);
                  }}
                  templateSavedFeedback={savedTemplateKey === "pastor"}
                  onAppendMessage={(msg, clearDraft) =>
                    handleAppendThreadMessage("pastor", msg, clearDraft)
                  }
                  onMarkRead={() => applySyncedUpdates({ unreadPastorCount: 0 })}
                  onZoomImage={(url) => setZoomImageUrl(url)}
                />
                </div>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <button
                  type="button"
                  onClick={() => applySyncedUpdates({ activeStep: 2 })}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:min-h-0 sm:rounded-lg"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Voltar para Etapa 2
                </button>
                <button
                  type="button"
                  onClick={() => applySyncedUpdates({ activeStep: 4 })}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-blue-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-blue-800 active:scale-[0.98] sm:min-h-0 sm:rounded-lg"
                >
                  Avançar: Relato (Etapa 4)
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </section>
          )}

          {/* ================= ETAPA 4 ================= */}
          {atendimento.activeStep === 4 && (
            <section className="space-y-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
                {/* Entrada: Print da Conversa e/ou Texto Bruto */}
                <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-5">
                  <div>
                    <h2 className="text-base font-bold text-slate-900">
                      Etapa 4 — Relato do Atendimento (Print + Organização)
                    </h2>
                    <p className="text-xs text-slate-500">
                      Envie ou cole (Ctrl+V) o print da conversa e/ou cole o texto bruto abaixo para gerar o relato padronizado.
                    </p>
                  </div>

                  {/* Upload / Ctrl+V dropzone */}
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDraggingReport(true);
                    }}
                    onDragLeave={() => setIsDraggingReport(false)}
                    onDrop={async (e) => {
                      e.preventDefault();
                      setIsDraggingReport(false);
                      const file = e.dataTransfer.files?.[0];
                      if (!file || !file.type.startsWith("image/")) return;
                      const dataUrl = await resizeImageFileToDataUrl(file);
                      await handleOrganizeReport({
                        dataUrl,
                        fileName: file.name || "conversa.png",
                      });
                    }}
                    className={`rounded-xl border-2 border-dashed p-4 text-center transition-colors ${
                      isDraggingReport
                        ? "border-blue-600 bg-blue-50/70"
                        : "border-slate-300 bg-slate-50/60"
                    }`}
                  >
                    {atendimento.reportScreenshotDataUrl ? (
                      <div className="flex items-center justify-between gap-3 text-left">
                        <div className="flex items-center gap-3 min-w-0">
                          <button
                            type="button"
                            onClick={() =>
                              setZoomImageUrl(
                                atendimento.reportScreenshotDataUrl ?? null
                              )
                            }
                            className="h-16 w-16 shrink-0 overflow-hidden rounded-lg border border-slate-200 bg-white"
                            title="Ampliar print da conversa"
                          >
                            <img
                              src={atendimento.reportScreenshotDataUrl}
                              alt="Print da conversa"
                              className="h-full w-full object-cover"
                            />
                          </button>
                          <div className="min-w-0">
                            <p className="truncate text-xs font-semibold text-slate-900">
                              {atendimento.reportScreenshotFileName ||
                                "Print da conversa anexado"}
                            </p>
                            <p className="text-[11px] text-slate-500">
                              Ctrl+V substitui o print automaticamente
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => reportFileInputRef.current?.click()}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
                          >
                            Trocar
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              applySyncedUpdates({
                                reportScreenshotDataUrl: undefined,
                                reportScreenshotFileName: undefined,
                              })
                            }
                            className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-500 hover:text-red-600"
                            title="Remover print"
                          >
                            <X className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="py-3 space-y-2">
                        <p className="text-xs font-semibold text-slate-800">
                          Cole o print da conversa com Ctrl+V aqui na Etapa 4
                        </p>
                        <p className="text-[11px] text-slate-500">
                          Ou arraste e solte uma imagem PNG, JPG ou WebP
                        </p>
                        <button
                          type="button"
                          onClick={() => reportFileInputRef.current?.click()}
                          className="mt-1 inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-100"
                        >
                          <Upload className="h-3.5 w-3.5 text-blue-700" />
                          Selecionar Print da Conversa
                        </button>
                      </div>
                    )}

                    <input
                      ref={reportFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        const dataUrl = await resizeImageFileToDataUrl(file);
                        await handleOrganizeReport({
                          dataUrl,
                          fileName: file.name || "conversa.png",
                        });
                        e.target.value = "";
                      }}
                    />
                  </div>

                  {/* Texto bruto da conversa */}
                  <div>
                    <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
                      <label className="text-xs font-semibold text-slate-700">
                        Ou cole o texto bruto da conversa do WhatsApp (opcional)
                      </label>
                      {totalThreadMessages > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            const transcript = formatThreadTranscript({
                              personThread: atendimento.personThread,
                              pastorThread: atendimento.pastorThread,
                              personName: atendimento.personName,
                              pastorName: selectedPastorContact?.pastorName,
                            });
                            if (transcript) {
                              applySyncedUpdates({
                                rawConversationText: transcript,
                              });
                            }
                          }}
                          className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-blue-50 px-2.5 py-1 text-[11px] font-semibold text-blue-800 hover:bg-blue-100 whitespace-nowrap"
                        >
                          <MessageCircle className="h-3 w-3" />
                          Importar Conversas da Etapa 3 ({totalThreadMessages})
                        </button>
                      )}
                    </div>
                    <textarea
                      rows={5}
                      value={atendimento.rawConversationText}
                      onChange={(e) =>
                        applySyncedUpdates({
                          rawConversationText: e.target.value,
                        })
                      }
                      placeholder="Cole aqui mensagens da conversa ou clique acima para importar as conversas da Etapa 3..."
                      className="custom-scrollbar w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none sm:rounded-lg sm:py-2 sm:text-xs"
                    />
                  </div>

                  {/* Resumo editável */}
                  <div>
                    <label className="mb-1.5 block text-xs font-semibold text-slate-700">
                      Resumo organizado para o relatório
                    </label>
                    <textarea
                      rows={3}
                      value={atendimento.organizedSummary}
                      onChange={(e) =>
                        applySyncedUpdates({
                          organizedSummary: e.target.value,
                          reportCustom: false,
                        })
                      }
                      placeholder="Resumo consolidado (se vazio, usa o motivo da Etapa 1)"
                      className="w-full rounded-xl border border-slate-200 px-3 py-2.5 text-base leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none sm:rounded-lg sm:py-2 sm:text-xs"
                    />
                  </div>

                  {reportError && (
                    <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                      <span>{reportError}</span>
                    </div>
                  )}

                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      disabled={isOrganizingReport}
                      onClick={() => handleOrganizeReport()}
                      className="inline-flex flex-1 items-center justify-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-xs font-semibold text-white hover:bg-blue-800 disabled:opacity-60 whitespace-nowrap"
                    >
                      {isOrganizingReport ? (
                        <>
                          <Loader2 className="h-4 w-4 animate-spin" />
                          Lendo e organizando relato...
                        </>
                      ) : (
                        <>
                          <Sparkles className="h-4 w-4" />
                          {atendimento.reportScreenshotDataUrl ||
                          atendimento.rawConversationText.trim()
                            ? "Analisar Print/Texto e Organizar Relato"
                            : "Atualizar Relato Oficial"}
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {/* Saída: Relato Oficial Formatado para WhatsApp */}
                <div className="flex flex-col space-y-4 rounded-xl border border-slate-200 bg-white p-5">
                  <div className="flex items-center justify-between gap-2 border-b border-slate-100 pb-3">
                    <div className="flex items-center gap-2">
                      <FileText className="h-4 w-4 text-blue-700" />
                      <h3 className="text-sm font-bold text-slate-900">
                        Relato Oficial Formatado (WhatsApp)
                      </h3>
                    </div>
                    <button
                      type="button"
                      onClick={() =>
                        applySyncedUpdates({ reportCustom: false })
                      }
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-50 whitespace-nowrap"
                    >
                      <RefreshCw className="h-3 w-3" />
                      Regerar
                    </button>
                  </div>

                  {/* Visual WhatsApp Preview */}
                  <div className="rounded-lg border border-emerald-200 bg-emerald-50/50 p-3.5 text-xs text-slate-800">
                    {renderWhatsAppFormattedPreview(
                      atendimento.formattedWhatsappReport
                    )}
                  </div>

                  {/* Editable raw text */}
                  <div>
                    <label className="mb-1 block text-[11px] font-semibold text-slate-600">
                      Editar texto do relato manualmente (se desejar):
                    </label>
                    <textarea
                      rows={8}
                      value={atendimento.formattedWhatsappReport}
                      onChange={(e) =>
                        applySyncedUpdates({
                          formattedWhatsappReport: e.target.value,
                          reportCustom: true,
                        })
                      }
                      className="custom-scrollbar w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-[11px] leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none"
                    />
                  </div>

                  <div className="flex flex-col gap-2 sm:flex-row">
                    <button
                      type="button"
                      onClick={() =>
                        handleCopy(
                          "official-report",
                          atendimento.formattedWhatsappReport
                        )
                      }
                      className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-xs font-semibold text-white hover:bg-slate-800 active:scale-[0.98] sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                    >
                      {copiedKey === "official-report" ? (
                        <>
                          <Check className="h-4 w-4 text-emerald-400" />
                          Relato Copiado!
                        </>
                      ) : (
                        <>
                          <Copy className="h-4 w-4" />
                          Copiar Relato Formatado
                        </>
                      )}
                    </button>

                    <a
                      href={shareReportWhatsAppLink.url}
                      target={
                        shareReportWhatsAppLink.isNativeScheme
                          ? undefined
                          : "_blank"
                      }
                      rel={
                        shareReportWhatsAppLink.isNativeScheme
                          ? undefined
                          : "noopener noreferrer"
                      }
                      onClick={() =>
                        applySyncedUpdates({ status: "Concluído" })
                      }
                      className="inline-flex min-h-[46px] flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-700 px-4 py-3 text-xs font-semibold text-white hover:bg-emerald-800 active:scale-[0.98] sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                    >
                      <MessageCircle className="h-4 w-4" />
                      {shareReportWhatsAppLink.buttonLabel}
                    </a>
                  </div>
                </div>
              </div>

              <div className="flex flex-col-reverse gap-2 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between sm:gap-3">
                <button
                  type="button"
                  onClick={() => applySyncedUpdates({ activeStep: 3 })}
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 sm:min-h-0 sm:rounded-lg"
                >
                  <ArrowLeft className="h-4 w-4" />
                  Voltar para Etapa 3
                </button>

                <button
                  type="button"
                  onClick={() => {
                    applySyncedUpdates({ status: "Concluído" });
                    onCreateFresh();
                  }}
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-blue-200 bg-blue-50 px-5 py-2.5 text-sm font-semibold text-blue-800 hover:bg-blue-100 active:scale-[0.98] sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                >
                  <CheckCircle2 className="h-4 w-4" />
                  <span className="sm:hidden">Concluir e Novo Atendimento</span>
                  <span className="hidden sm:inline">
                    Concluir e Limpar para Novo Atendimento
                  </span>
                </button>
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Screenshot Zoom Modal */}
      {zoomImageUrl && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4"
          onClick={() => setZoomImageUrl(null)}
        >
          <div
            className="relative max-h-[92vh] max-w-4xl overflow-auto rounded-xl bg-white p-2 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <button
              type="button"
              onClick={() => setZoomImageUrl(null)}
              className="absolute right-3 top-3 rounded-lg bg-slate-900/80 p-2 text-white hover:bg-slate-900"
              aria-label="Fechar imagem ampliada"
            >
              <X className="h-5 w-5" />
            </button>
            <img
              src={zoomImageUrl}
              alt="Print ampliado"
              className="max-h-[86vh] w-auto rounded-lg object-contain"
            />
          </div>
        </div>
      )}
    </div>
  );
};
