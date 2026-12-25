import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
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
  getAtendimentoProgress,
  getStatusDisplayLabel,
  hasPastorReport,
  type Atendimento,
  type AtendimentoStatus,
  type ChurchDirectoryEntry,
  type ConversationChannel,
  type ConversationMessage,
  type PastorOption,
  type SenderConfig,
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
  extractPastorReportFromThread,
  extractPersonChurchAddressTemplate,
  extractPersonWelcomeTemplate,
  formatPhoneDisplay,
  formatPhoneMask,
  formatPhoneWithCountryCode,
  formatThreadTranscript,
  getLatestConversationMessage,
  getLatestPastorPhoto,
  mergeConversationThreads,
  normalizePhoneDigits,
  resolveEffectiveTemplates,
} from "../utils/whatsapp";
import { ConversationThreadPanel } from "./ConversationThreadPanel";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";
import type { SettingsModalTab } from "./SettingsModal";

interface AtendimentoWorkspaceProps {
  atendimento: Atendimento;
  directory: ChurchDirectoryEntry[];
  senderConfig: SenderConfig;
  onUpdate: (updated: Atendimento) => void;
  onUpdateSenderConfig: (next: SenderConfig) => void;
  onDelete: (id: string) => void;
  onArchive?: (id: string) => void;
  onCreateFresh: () => void;
  onOpenPrintModalForCurrent: () => void;
  onOpenSettings: (tab?: SettingsModalTab) => void;
  onBackMobile: () => void;
  channelRequest?: { id: number; channel: ConversationChannel } | null;
  onViewingChannelChange?: (info: {
    atendimentoId: string;
    step: WorkflowStep;
    mobileChannel: ConversationChannel;
  }) => void;
  isMobileDetailOpen?: boolean;
}

const STEPS: Array<{
  step: WorkflowStep;
  mobileTitle: string;
  shortTitle: string;
  title: string;
}> = [
  { step: 1, mobileTitle: "Dados", shortTitle: "1. Dados", title: "Dados" },
  { step: 2, mobileTitle: "Igreja", shortTitle: "2. Igreja", title: "Igreja" },
  { step: 3, mobileTitle: "Conversas", shortTitle: "3. Conversas", title: "Conversas" },
  { step: 4, mobileTitle: "Relato", shortTitle: "4. Relato", title: "Relato" },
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
  onUpdate,
  onUpdateSenderConfig,
  onDelete,
  onArchive,
  onCreateFresh,
  onOpenPrintModalForCurrent,
  onOpenSettings,
  onBackMobile,
  channelRequest,
  onViewingChannelChange,
  isMobileDetailOpen = false,
}) => {
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [zoomImageUrl, setZoomImageUrl] = useState<string | null>(null);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const [personTemplateKind, setPersonTemplateKind] = useState<
    "welcome" | "address" | "custom"
  >("welcome");
  const [pastorTemplateKind, setPastorTemplateKind] = useState<
    "referral" | "followup" | "custom"
  >("referral");
  const [mobileChannel, setMobileChannel] = useState<ConversationChannel>("person");
  const [isChatFocused, setIsChatFocused] = useState(false);
  const [savedTemplateKey, setSavedTemplateKey] = useState<
    "person" | "pastor" | null
  >(null);

  // Etapa 2 local search & progressive disclosure UI
  const [manualSearchText, setManualSearchText] = useState(
    atendimento.searchQueryUsed ?? ""
  );
  const [expandedChurchId, setExpandedChurchId] = useState<string | null>(null);
  const [showFullDirectory, setShowFullDirectory] = useState(false);
  const [fullDirFilter, setFullDirFilter] = useState("");
  const [customHoursDraft, setCustomHoursDraft] = useState(
    atendimento.selectedChurch?.serviceHours ?? ""
  );

  // Etapa 4 report AI organizing state (tucked inside collapsible toggle)
  const [showAiReportPanel, setShowAiReportPanel] = useState(false);
  const [isOrganizingReport, setIsOrganizingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [isDraggingReport, setIsDraggingReport] = useState(false);

  const reportFileInputRef = useRef<HTMLInputElement>(null);
  const atendimentoRef = useRef<Atendimento>(atendimento);
  atendimentoRef.current = atendimento;
  const deferredStatusTimerRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    return () => {
      if (deferredStatusTimerRef.current !== undefined) {
        window.clearTimeout(deferredStatusTimerRef.current);
      }
    };
  }, []);

  // Reset transient UI state strictly when switching atendimento.id
  useEffect(() => {
    setConfirmDelete(false);
    setZoomImageUrl(null);
    setPersonTemplateKind("welcome");
    setPastorTemplateKind("referral");
    setMobileChannel(
      (atendimento.unreadPastorCount ?? 0) > 0 &&
        (atendimento.unreadPersonCount ?? 0) === 0
        ? "pastor"
        : "person"
    );
    setSavedTemplateKey(null);
    setManualSearchText(atendimento.searchQueryUsed ?? "");
    setExpandedChurchId(null);
    setShowFullDirectory(false);
    setFullDirFilter("");
    setCustomHoursDraft(atendimento.selectedChurch?.serviceHours ?? "");
    setShowAiReportPanel(false);
    setReportError(null);
    setIsOrganizingReport(false);
    setIsChatFocused(false);
  }, [atendimento.id]);

  useEffect(() => {
    if (atendimento.activeStep !== 3) {
      setIsChatFocused(false);
    }
  }, [atendimento.activeStep]);

  useEffect(() => {
    setCustomHoursDraft(atendimento.selectedChurch?.serviceHours ?? "");
  }, [atendimento.selectedChurch?.id, atendimento.selectedChurch?.serviceHours]);

  useEffect(() => {
    if (channelRequest?.channel) {
      setMobileChannel(channelRequest.channel);
    }
  }, [channelRequest?.id, channelRequest?.channel]);

  const isDesktopNow = () =>
    typeof window !== "undefined" && window.innerWidth >= 1024;

  useEffect(() => {
    onViewingChannelChange?.({
      atendimentoId: atendimento.id,
      step: atendimento.activeStep,
      mobileChannel,
    });
  }, [
    atendimento.id,
    atendimento.activeStep,
    mobileChannel,
    onViewingChannelChange,
  ]);

  // Automatically clear unread badges when the user reads the active conversation in Etapa 3
  useEffect(() => {
    if (atendimento.activeStep !== 3) return;

    const clearVisibleUnread = () => {
      if (
        typeof document !== "undefined" &&
        document.visibilityState !== "visible"
      ) {
        return;
      }
      const isDesktop = isDesktopNow();
      if (!isDesktop && !isMobileDetailOpen) return;

      const shouldClearPerson =
        (isDesktop || mobileChannel === "person") &&
        (atendimento.unreadPersonCount ?? 0) > 0;
      const shouldClearPastor =
        (isDesktop || mobileChannel === "pastor") &&
        (atendimento.unreadPastorCount ?? 0) > 0;

      if (shouldClearPerson || shouldClearPastor) {
        onUpdate({
          ...atendimento,
          ...(shouldClearPerson ? { unreadPersonCount: 0 } : {}),
          ...(shouldClearPastor ? { unreadPastorCount: 0 } : {}),
        });
      }
    };

    clearVisibleUnread();

    document.addEventListener("visibilitychange", clearVisibleUnread);
    window.addEventListener("focus", clearVisibleUnread);
    window.addEventListener("resize", clearVisibleUnread);
    return () => {
      document.removeEventListener("visibilitychange", clearVisibleUnread);
      window.removeEventListener("focus", clearVisibleUnread);
      window.removeEventListener("resize", clearVisibleUnread);
    };
  }, [atendimento, isMobileDetailOpen, mobileChannel, onUpdate]);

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
    const latest = atendimentoRef.current;
    const next: Atendimento = {
      ...latest,
      ...patch,
      updatedAt: new Date().toISOString(),
    };
    atendimentoRef.current = next;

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
      const pastorReport = extractPastorReportFromThread(next.pastorThread);
      const hasPastorPhoto = Boolean(
        getLatestPastorPhoto(next.pastorThread) || next.reportScreenshotDataUrl
      );
      next.formattedWhatsappReport = buildOfficialWhatsappReport({
        createdAt: next.createdAt,
        personName: next.personName,
        personPhone: next.personPhone,
        cityNeighborhood: locDisplay,
        church: next.selectedChurch,
        selectedPastor: next.selectedPastorOverride,
        summary: next.organizedSummary.trim() || next.initialSummary,
        pastorReport,
        hasPastorPhoto,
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

    const hasConversation =
      (atendimento.personThread?.length ?? 0) > 0 ||
      (atendimento.pastorThread?.length ?? 0) > 0;

    applySyncedUpdates({
      selectedChurch: entry,
      selectedChurchDistanceKm: distanceKm,
      selectedChurchMatchReason: matchReason,
      selectedPastorOverride: nextPastorOverride,
      status: nextStatus,
      ...(hasConversation
        ? {}
        : {
            personMessageCustom: false,
            pastorMessageCustom: false,
          }),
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
            try {
              const dataUrl = await resizeImageFileToDataUrl(blob);
              await handleOrganizeReport({
                dataUrl,
                fileName: "conversa-colada.png",
              });
            } catch {
              setReportError(
                "Não foi possível ler a imagem colada. Tente enviar outro print (JPG ou PNG)."
              );
            }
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
      const nextThread = mergeConversationThreads(
        atendimento.personThread ?? [],
        [msg]
      );
      const nextStatus: AtendimentoStatus =
        atendimento.status === "Novo" ? "Em Acolhimento" : atendimento.status;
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
      const nextThread = mergeConversationThreads(
        atendimento.pastorThread ?? [],
        [msg]
      );
      const candidate: Atendimento = {
        ...atendimento,
        pastorThread: nextThread,
      };
      const isFinalized =
        atendimento.status === "Concluído" ||
        (msg.direction === "inbound" && hasPastorReport(candidate));
      const nextStatus: AtendimentoStatus = isFinalized
        ? "Concluído"
        : msg.direction === "outbound"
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
        reportCustom: false,
      });
    }
  };

  const handleImportThreadMessages = (
    channel: ConversationChannel,
    msgs: ConversationMessage[]
  ) => {
    if (msgs.length === 0) return;
    if (channel === "person") {
      const nextThread = mergeConversationThreads(
        atendimento.personThread ?? [],
        msgs
      );
      const latestOutbound = [...msgs]
        .reverse()
        .find((m) => m.direction === "outbound");
      applySyncedUpdates({
        personThread: nextThread,
        ...(latestOutbound
          ? { personMessageSentAt: latestOutbound.timestamp }
          : {}),
        unreadPersonCount: 0,
        status:
          atendimento.status === "Novo" ? "Em Acolhimento" : atendimento.status,
      });
    } else {
      const nextThread = mergeConversationThreads(
        atendimento.pastorThread ?? [],
        msgs
      );
      const latestOutbound = [...msgs]
        .reverse()
        .find((m) => m.direction === "outbound");
      const candidate: Atendimento = {
        ...atendimento,
        pastorThread: nextThread,
      };
      const nextStatus: AtendimentoStatus =
        atendimento.status === "Concluído" || hasPastorReport(candidate)
          ? "Concluído"
          : latestOutbound
            ? "Pastor Acionado"
            : atendimento.status;
      applySyncedUpdates({
        pastorThread: nextThread,
        ...(latestOutbound
          ? { pastorMessageSentAt: latestOutbound.timestamp }
          : {}),
        unreadPastorCount: 0,
        status: nextStatus,
        reportCustom: false,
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

  const pastorThreadPhoto = getLatestPastorPhoto(atendimento.pastorThread);
  const pastorExtractedReport = extractPastorReportFromThread(
    atendimento.pastorThread
  );
  const finalAttendancePhoto =
    pastorThreadPhoto || atendimento.reportScreenshotDataUrl || null;
  const progress = getAtendimentoProgress(atendimento);
  const canArchive = progress.key === "finalizado" && Boolean(onArchive);

  return (
    <div className="flex h-full flex-1 flex-col overflow-hidden bg-[#f0f2f5]">
      {/* Slim WhatsApp-style Workspace Header */}
      <div className="shrink-0 border-b border-[#e9edef] bg-white px-3 py-1.5 sm:px-5 sm:py-2.5 pt-safe">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 flex-1 items-center gap-1.5 sm:gap-2">
            <button
              type="button"
              onClick={onBackMobile}
              aria-label="Voltar para lista"
              className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-[#54656f] hover:bg-[#f0f2f5] lg:hidden"
            >
              <ArrowLeft className="h-5 w-5" />
            </button>

            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <h1 className="truncate text-[15px] font-semibold text-[#111b21] sm:text-base">
                  {atendimento.personName.trim() || "Novo Atendimento"}
                </h1>
                {atendimento.personPhone.trim() && (
                  <span className="hidden font-mono text-xs text-[#667781] tabular-nums sm:inline">
                    {formatPhoneDisplay(atendimento.personPhone)}
                  </span>
                )}
              </div>
              <div className="mt-0.5 flex items-center gap-1.5 overflow-hidden">
                <span
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-none ${progress.badgeClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${progress.dotClass}`}
                  />
                  {progress.label}
                </span>
                <p className="truncate text-[11px] text-[#667781]">
                  {cityNeighborhoodDisplay || "Preencha os dados"}
                  {atendimento.selectedChurch
                    ? ` · ${atendimento.selectedChurch.church}`
                    : ""}
                </p>
              </div>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {/* Keep manual status select on desktop or steps 1/4 so mobile chat header stays spacious */}
            <select
              aria-label="Status do atendimento"
              value={atendimento.status}
              onChange={(e) =>
                applySyncedUpdates({
                  status: e.target.value as AtendimentoStatus,
                })
              }
              className={`${
                atendimento.activeStep === 3 ? "hidden sm:block" : "block"
              } min-h-[36px] max-w-[110px] rounded-lg border border-[#d1d7db] bg-white px-2 py-1 text-[11px] font-medium text-[#111b21] focus:border-[#008069] focus:outline-none sm:min-h-[34px] sm:max-w-none sm:text-xs`}
            >
              {ATENDIMENTO_STATUSES.map((st) => (
                <option key={st} value={st}>
                  {getStatusDisplayLabel(st)}
                </option>
              ))}
            </select>

            {confirmDelete ? (
              <div className="flex items-center gap-1 rounded-lg bg-red-50 px-2 py-1">
                <button
                  type="button"
                  onClick={() => onDelete(atendimento.id)}
                  className="min-h-[32px] rounded bg-red-600 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-red-700"
                >
                  Excluir
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmDelete(false)}
                  className="min-h-[32px] rounded px-2 py-0.5 text-[11px] text-[#54656f] hover:bg-white"
                >
                  Não
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmDelete(true)}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-[#8696a0] hover:bg-red-50 hover:text-red-600 sm:h-8 sm:w-8"
                title="Excluir atendimento"
                aria-label="Excluir atendimento"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>
        </div>

        {/* Clean 4-step segmented tabs (auto-hidden on mobile while typing in chat) */}
        <nav
          aria-label="Etapas do atendimento"
          className={`mt-1.5 grid-cols-4 gap-1 sm:mt-2 sm:gap-1.5 ${
            atendimento.activeStep === 3 && isChatFocused
              ? "hidden lg:grid"
              : "grid"
          }`}
        >
          {STEPS.map((item) => {
            const isActive = atendimento.activeStep === item.step;
            const isDone = stepCompleted[item.step];
            return (
              <button
                key={item.step}
                type="button"
                onClick={() => applySyncedUpdates({ activeStep: item.step })}
                className={`flex min-h-[38px] items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold transition-colors sm:min-h-[36px] sm:px-2 sm:py-1.5 sm:text-xs whitespace-nowrap ${
                  isActive
                    ? "bg-[#008069] text-white"
                    : isDone
                      ? "bg-[#e7fce3] text-[#008069] hover:bg-[#d1f7c8]"
                      : "bg-[#f0f2f5] text-[#54656f] hover:bg-[#e9edef]"
                }`}
              >
                <span className="truncate">
                  {item.step}. {item.mobileTitle}
                </span>
                {item.step === 3 && totalUnreadReplies > 0 && (
                  <span
                    className={`inline-flex h-4 min-w-[16px] items-center justify-center rounded-full px-1 text-[10px] font-bold tabular-nums ${
                      isActive
                        ? "bg-white text-[#008069]"
                        : "bg-[#25d366] text-white"
                    }`}
                  >
                    {totalUnreadReplies}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        {/* Hide archive banner on Etapa 4 (already has Guardar button in footer) and on mobile Etapa 3 */}
        {canArchive && atendimento.activeStep !== 4 && (
          <div
            className={`mt-2 items-center justify-between gap-2 rounded-xl border border-[#00a884]/30 bg-[#e7fce3]/80 px-3 py-2 ${
              atendimento.activeStep === 3 ? "hidden lg:flex" : "flex"
            }`}
          >
            <div className="flex min-w-0 items-center gap-2">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#008069]" />
              <p className="truncate text-[11px] font-medium text-[#111b21] sm:text-xs">
                Atendimento finalizado · guarde na nuvem para limpar a tela.
              </p>
            </div>
            <button
              type="button"
              onClick={() => onArchive?.(atendimento.id)}
              className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-[#016a57] whitespace-nowrap"
            >
              <Archive className="h-3.5 w-3.5" />
              Guardar
            </button>
          </div>
        )}
      </div>

      {/* Main Step Content — full-viewport flex layout so primary buttons never hide off-screen */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* ================= ETAPA 1 ================= */}
          {atendimento.activeStep === 1 && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
                <section className="mx-auto max-w-4xl space-y-3 rounded-2xl border border-[#e9edef] bg-white p-3.5 sm:space-y-4 sm:p-5">
                  <div className="flex items-center justify-between gap-2 border-b border-[#f0f2f5] pb-2.5">
                    <h2 className="text-sm font-semibold text-[#111b21] sm:text-base">
                      Dados da Pessoa
                    </h2>

                    <button
                      type="button"
                      onClick={onOpenPrintModalForCurrent}
                      className="inline-flex min-h-[34px] items-center justify-center gap-1.5 rounded-lg border border-[#d1d7db] bg-white px-2.5 py-1 text-xs font-medium text-[#008069] hover:bg-[#e7fce3]/50 whitespace-nowrap"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      {atendimento.screenshotDataUrl ? "Trocar print" : "Ler print"}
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
                          href={`tel:+${normalizePhoneDigits(atendimento.personPhone)}`}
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
                  rows={3}
                  value={atendimento.initialSummary}
                  onChange={(e) =>
                    applySyncedUpdates({ initialSummary: e.target.value })
                  }
                  placeholder="Descreva brevemente o pedido de oração, situação familiar, emocional ou espiritual..."
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-base leading-relaxed text-slate-900 focus:border-[#008069] focus:outline-none sm:rounded-lg sm:text-sm"
                />
              </div>
                </section>
              </div>

              {/* Pinned Bottom Action Bar (Etapa 1) */}
              <div className="shrink-0 border-t border-[#e9edef] bg-white px-3 py-2.5 pb-safe sm:px-5">
                <div className="mx-auto flex max-w-4xl justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      setManualSearchText("");
                      applySyncedUpdates({
                        activeStep: 2,
                        searchQueryUsed: "",
                      });
                    }}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#008069] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#016a57] sm:w-auto whitespace-nowrap"
                  >
                    Próximo: Igreja
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= ETAPA 2 ================= */}
          {atendimento.activeStep === 2 && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
                <section className="mx-auto max-w-4xl space-y-4">
              <div className="rounded-2xl border border-[#e9edef] bg-white p-3.5 sm:p-5 space-y-3.5">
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

                {/* Top 3 Ranked Results (compact collapsible cards) */}
                <div className="space-y-2.5">
                  {top3Churches.map((item, idx) => {
                    const { entry, distanceKm, matchReason, mapsUrl } = item;
                    const isSelected =
                      atendimento.selectedChurch?.id === entry.id;
                    const isExpanded = expandedChurchId === entry.id;
                    const pastorContact = resolvePastorContact(entry, directory);
                    const pastorOpts = getChurchPastorsOptions(entry, directory);

                    return (
                      <div
                        key={entry.id}
                        className={`overflow-hidden rounded-xl border transition-colors ${
                          isSelected
                            ? "border-[#008069] bg-[#e7fce3]/35"
                            : "border-[#e9edef] bg-white hover:border-[#d1d7db]"
                        }`}
                      >
                        {/* Compact header row: click to reveal address, pastor & actions */}
                        <div className="flex items-center justify-between gap-2 p-3.5">
                          <button
                            type="button"
                            onClick={() =>
                              setExpandedChurchId((prev) =>
                                prev === entry.id ? null : entry.id
                              )
                            }
                            aria-expanded={isExpanded}
                            className="flex min-w-0 flex-1 items-center justify-between gap-2 text-left"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5">
                                <span className="font-mono text-xs font-bold text-[#008069] tabular-nums">
                                  #{idx + 1}
                                </span>
                                <span className="truncate text-sm font-semibold text-[#111b21]">
                                  {entry.church}
                                </span>
                              </div>
                              <p className="mt-0.5 truncate text-xs text-[#667781]">
                                {entry.city}
                                {distanceKm !== undefined
                                  ? ` · ~${distanceKm.toFixed(1)} km`
                                  : ""}
                                {" · "}
                                <span className="text-[#008069]">
                                  {isExpanded ? "Ocultar detalhes" : "Ver endereço"}
                                </span>
                              </p>
                            </div>
                            {isExpanded ? (
                              <ChevronUp className="h-4 w-4 shrink-0 text-[#54656f]" />
                            ) : (
                              <ChevronDown className="h-4 w-4 shrink-0 text-[#54656f]" />
                            )}
                          </button>

                          <button
                            type="button"
                            onClick={() =>
                              handleSelectChurch(entry, distanceKm, matchReason)
                            }
                            className={`inline-flex min-h-[38px] shrink-0 items-center justify-center gap-1 rounded-lg px-3.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                              isSelected
                                ? "bg-[#008069] text-white"
                                : "bg-[#f0f2f5] text-[#111b21] hover:bg-[#e7fce3] hover:text-[#008069]"
                            }`}
                          >
                            {isSelected ? (
                              <>
                                <Check className="h-3.5 w-3.5" />
                                Selecionada
                              </>
                            ) : (
                              "Selecionar"
                            )}
                          </button>
                        </div>

                        {/* Progressive Disclosure Details */}
                        {isExpanded && (
                          <div className="space-y-3 border-t border-[#e9edef] bg-white px-3.5 py-3 text-xs text-[#111b21]">
                            <div className="space-y-1.5">
                              <p className="flex items-start gap-2">
                                <MapPin className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#008069]" />
                                <span>
                                  <strong>{entry.city}</strong>
                                  {entry.neighborhood
                                    ? ` · ${entry.neighborhood}`
                                    : ""}
                                  {entry.fullAddress
                                    ? ` — ${entry.fullAddress}`
                                    : ""}
                                </span>
                              </p>

                              <p className="flex items-start gap-2">
                                <UserCheck className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#008069]" />
                                <span>
                                  <strong>Pastor:</strong>{" "}
                                  {pastorContact.pastorName}
                                  {pastorContact.phone && (
                                    <span className="ml-1.5 font-mono text-[#54656f] tabular-nums">
                                      {formatPhoneDisplay(pastorContact.phone)}
                                    </span>
                                  )}
                                  {pastorContact.isFallbackRegional && (
                                    <span className="ml-1 text-amber-700">
                                      (Regional)
                                    </span>
                                  )}
                                </span>
                              </p>

                              <p className="flex items-start gap-2">
                                <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#008069]" />
                                <span>
                                  {entry.serviceHours.trim() ||
                                    "Horários nos intervalos entre reuniões"}
                                </span>
                              </p>

                              {entry.notes && (
                                <p className="pl-5 text-[11px] text-[#667781]">
                                  Obs.: {entry.notes}
                                </p>
                              )}
                            </div>

                            {/* Multi-pastor selector */}
                            {(isCatedralBauru(entry) || pastorOpts.length > 1) && (
                              <div className="space-y-1 rounded-lg bg-[#f0f2f5] p-2.5">
                                <label className="block text-[11px] font-semibold text-[#111b21]">
                                  Escolher pastor ({pastorOpts.length}):
                                </label>
                                <select
                                  value={
                                    isSelected &&
                                    atendimento.selectedPastorOverride
                                      ? atendimento.selectedPastorOverride.id
                                      : pastorOpts[0]?.id ?? ""
                                  }
                                  onChange={(e) => {
                                    const picked = pastorOpts.find(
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
                                      reportCustom: false,
                                    });
                                  }}
                                  className="w-full rounded-lg border border-[#d1d7db] bg-white px-2.5 py-1.5 text-xs text-[#111b21] focus:border-[#008069] focus:outline-none"
                                >
                                  {pastorOpts.map((opt) => (
                                    <option key={opt.id} value={opt.id}>
                                      {opt.name} — {opt.role} (
                                      {formatPhoneDisplay(opt.phone)})
                                    </option>
                                  ))}
                                </select>
                              </div>
                            )}

                            {isSelected && (
                              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                                <input
                                  type="text"
                                  value={customHoursDraft}
                                  onChange={(e) =>
                                    setCustomHoursDraft(e.target.value)
                                  }
                                  placeholder="Ajustar horários de cultos..."
                                  className="flex-1 rounded-lg border border-[#d1d7db] px-2.5 py-1.5 text-xs text-[#111b21] focus:border-[#008069] focus:outline-none"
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
                                  className="rounded-lg bg-[#111b21] px-3 py-1.5 text-[11px] font-medium text-white hover:bg-[#2a3942] whitespace-nowrap"
                                >
                                  Aplicar
                                </button>
                              </div>
                            )}

                            <div className="flex flex-wrap gap-2 pt-1">
                              <a
                                href={mapsUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#d1d7db] bg-white px-3 text-xs font-medium text-[#111b21] hover:bg-[#f0f2f5] whitespace-nowrap"
                              >
                                <ExternalLink className="h-3.5 w-3.5 text-[#008069]" />
                                Google Maps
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
                                className="inline-flex min-h-[36px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#d1d7db] bg-white px-3 text-xs font-medium text-[#111b21] hover:bg-[#f0f2f5] whitespace-nowrap"
                              >
                                {copiedKey === `addr-${entry.id}` ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-[#008069]" />
                                    Copiado
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    Copiar endereço
                                  </>
                                )}
                              </button>
                            </div>
                          </div>
                        )}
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
                </section>
              </div>

              {/* Pinned Bottom Action Bar (Etapa 2) */}
              <div className="shrink-0 border-t border-[#e9edef] bg-white px-3 py-2.5 pb-safe sm:px-5">
                <div className="mx-auto flex max-w-4xl justify-end">
                  <button
                    type="button"
                    onClick={() => applySyncedUpdates({ activeStep: 3 })}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#008069] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#016a57] sm:w-auto whitespace-nowrap"
                  >
                    Próximo: Conversas
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* ================= ETAPA 3 (Full-screen WhatsApp-like chat, no outer scroll) ================= */}
          {atendimento.activeStep === 3 && (
            <section className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {/* Quiet 1-line toolbar: desktop only unless no church is chosen on mobile */}
              <div
                className={`shrink-0 items-center justify-between gap-2 border-b border-[#e9edef] bg-white px-3 py-1.5 text-[11px] text-[#667781] sm:px-5 ${
                  !atendimento.selectedChurch && !isChatFocused
                    ? "flex"
                    : "hidden lg:flex"
                }`}
              >
                <div className="flex min-w-0 items-center gap-2 truncate">
                  <span className="font-medium text-[#008069]">
                    WhatsApp Business
                  </span>
                  {!atendimento.selectedChurch && (
                    <button
                      type="button"
                      onClick={() => applySyncedUpdates({ activeStep: 2 })}
                      className="font-semibold text-amber-700 hover:underline whitespace-nowrap"
                    >
                      · Escolher igreja
                    </button>
                  )}
                </div>
                <div className="hidden shrink-0 items-center gap-3 lg:flex">
                  <button
                    type="button"
                    onClick={() => onOpenSettings("templates")}
                    className="font-medium text-[#008069] hover:underline whitespace-nowrap"
                  >
                    Textos
                  </button>
                  <button
                    type="button"
                    onClick={() => onOpenSettings("whatsapp")}
                    className="font-medium text-[#54656f] hover:text-[#111b21] hover:underline whitespace-nowrap"
                  >
                    Config
                  </button>
                </div>
              </div>

              {/* Mobile-only Pessoa / Pastor Segmented Switcher (auto-collapses while typing) */}
              <div
                role="tablist"
                aria-label="Selecionar conversa"
                className={`shrink-0 grid-cols-2 gap-1 border-b border-[#e9edef] bg-white p-1.5 lg:hidden ${
                  isChatFocused ? "hidden" : "grid"
                }`}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileChannel === "person"}
                  onClick={() => setMobileChannel("person")}
                  className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                    mobileChannel === "person"
                      ? "bg-[#e7fce3] text-[#008069]"
                      : "text-[#54656f]"
                  }`}
                >
                  <User className="h-3.5 w-3.5" />
                  <span className="truncate">Pessoa</span>
                  {(atendimento.unreadPersonCount ?? 0) > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#25d366] px-1 text-[10px] font-bold text-white tabular-nums">
                      {atendimento.unreadPersonCount}
                    </span>
                  )}
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mobileChannel === "pastor"}
                  onClick={() => setMobileChannel("pastor")}
                  className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-lg px-2 text-xs font-semibold transition-colors ${
                    mobileChannel === "pastor"
                      ? "bg-[#e7fce3] text-[#008069]"
                      : "text-[#54656f]"
                  }`}
                >
                  <UserCheck className="h-3.5 w-3.5" />
                  <span className="truncate">Pastor</span>
                  {(atendimento.unreadPastorCount ?? 0) > 0 && (
                    <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#25d366] px-1 text-[10px] font-bold text-white tabular-nums">
                      {atendimento.unreadPastorCount}
                    </span>
                  )}
                </button>
              </div>

              <div className="min-h-0 flex-1 grid grid-cols-1 overflow-hidden lg:grid-cols-2 lg:gap-4 lg:p-4">
                {/* Conversa 1: Pessoa Atendida */}
                <div
                  className={`${
                    mobileChannel === "person" ? "flex" : "hidden lg:flex"
                  } min-h-0 h-full flex-col overflow-hidden`}
                >
                <ConversationThreadPanel
                  channel="person"
                  title="Pessoa"
                  recipientName={atendimento.personName.trim() || "Pessoa Atendida"}
                  recipientPhone={atendimento.personPhone}
                  missingPhoneHint="Informe o WhatsApp na Etapa 1"
                  messages={atendimento.personThread ?? []}
                  unreadCount={atendimento.unreadPersonCount ?? 0}
                  draftMessage={atendimento.personMessage}
                  onDraftChange={(text) => {
                    setPersonTemplateKind("custom");
                    applySyncedUpdates({
                      personMessage: text,
                      personMessageCustom: true,
                    });
                  }}
                  whatsAppLink={personWhatsAppLink}
                  senderNameHint={senderConfig.channelName}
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
                        setPersonTemplateKind("custom");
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
                  onClearDraftIfMatches={(expectedText) => {
                    const latest = atendimentoRef.current;
                    if (latest.personMessage.trim() === expectedText.trim()) {
                      applySyncedUpdates({
                        personMessage: "",
                        personMessageCustom: true,
                      });
                    }
                  }}
                  onImportMessages={(msgs) =>
                    handleImportThreadMessages("person", msgs)
                  }
                  onMarkRead={() => applySyncedUpdates({ unreadPersonCount: 0 })}
                  onZoomImage={(url) => setZoomImageUrl(url)}
                  onComposerFocusChange={setIsChatFocused}
                />
                </div>

                {/* Conversa 2: Pastor Responsável */}
                <div
                  className={`${
                    mobileChannel === "pastor" ? "flex" : "hidden lg:flex"
                  } min-h-0 h-full flex-col overflow-hidden`}
                >
                <ConversationThreadPanel
                  channel="pastor"
                  title="Pastor"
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
                  onDraftChange={(text) => {
                    setPastorTemplateKind("custom");
                    applySyncedUpdates({
                      pastorMessage: text,
                      pastorMessageCustom: true,
                    });
                  }}
                  whatsAppLink={pastorWhatsAppLink}
                  senderNameHint={senderConfig.channelName}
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
                      onClick: () => {
                        setPastorTemplateKind("referral");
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
                        });
                      },
                    },
                    {
                      id: "ask-photo",
                      label: "Pedir Foto/Relato",
                      icon: "camera",
                      variant: "blue",
                      onClick: () => {
                        setPastorTemplateKind("followup");
                        applySyncedUpdates({
                          pastorMessageCustom: true,
                          pastorMessage: buildPastorFollowUpPhotoMessage({
                            personName: atendimento.personName,
                            pastorName: selectedPastorContact?.pastorName,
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
                  onClearDraftIfMatches={(expectedText) => {
                    const latest = atendimentoRef.current;
                    if (latest.pastorMessage.trim() === expectedText.trim()) {
                      applySyncedUpdates({
                        pastorMessage: "",
                        pastorMessageCustom: true,
                      });
                    }
                  }}
                  onImportMessages={(msgs) =>
                    handleImportThreadMessages("pastor", msgs)
                  }
                  onMarkRead={() => applySyncedUpdates({ unreadPastorCount: 0 })}
                  onZoomImage={(url) => setZoomImageUrl(url)}
                  onComposerFocusChange={setIsChatFocused}
                />
                </div>
              </div>
            </section>
          )}

          {/* ================= ETAPA 4 ================= */}
          {atendimento.activeStep === 4 && (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="custom-scrollbar flex-1 min-h-0 overflow-y-auto overscroll-contain p-3 sm:p-5">
                <section className="mx-auto max-w-4xl space-y-3.5">
                  {/* Compact Standard Closing Report Card */}
                  <div className="space-y-3 rounded-2xl border border-[#e9edef] bg-white p-3.5 sm:p-5">
                    <div className="flex items-center justify-between gap-2 border-b border-[#f0f2f5] pb-2.5">
                      <div className="flex items-center gap-2">
                        <FileText className="h-4 w-4 text-[#008069]" />
                        <h2 className="text-sm font-semibold text-[#111b21] sm:text-base">
                          Relato Final Padrão
                        </h2>
                      </div>
                      <button
                        type="button"
                        onClick={() => applySyncedUpdates({ reportCustom: false })}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#f0f2f5] px-2.5 py-1 text-xs font-medium text-[#111b21] hover:bg-[#e7fce3] hover:text-[#008069] whitespace-nowrap"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Atualizar
                      </button>
                    </div>

                    {/* Compact Photo + Summary Row */}
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                      <div className="flex items-center gap-3 rounded-xl border border-[#e9edef] bg-[#f7f8fa] p-2.5 sm:flex-col sm:items-start">
                        {finalAttendancePhoto ? (
                          <button
                            type="button"
                            onClick={() => setZoomImageUrl(finalAttendancePhoto)}
                            className="group relative h-14 w-14 shrink-0 overflow-hidden rounded-lg bg-white sm:h-24 sm:w-full"
                            title="Ampliar foto"
                          >
                            <img
                              src={finalAttendancePhoto}
                              alt="Foto do atendimento"
                              className="h-full w-full object-cover"
                            />
                          </button>
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-[#e9edef] text-[#667781] sm:h-20 sm:w-full">
                            <Camera className="h-5 w-5" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1 space-y-1">
                          <p className="text-xs font-semibold text-[#111b21]">
                            Foto do atendimento
                          </p>
                          <button
                            type="button"
                            onClick={() => reportFileInputRef.current?.click()}
                            className="inline-flex items-center gap-1 rounded-lg border border-[#d1d7db] bg-white px-2.5 py-1 text-[11px] font-semibold text-[#008069] hover:bg-[#e7fce3] whitespace-nowrap"
                          >
                            <Upload className="h-3 w-3" />
                            {finalAttendancePhoto ? "Trocar foto" : "Anexar foto"}
                          </button>
                        </div>
                      </div>

                      <div className="space-y-1.5 sm:col-span-2">
                        <div className="flex items-center justify-between gap-2">
                          <label className="text-xs font-semibold text-[#111b21]">
                            Resumo / Desfecho
                          </label>
                          {pastorExtractedReport && (
                            <button
                              type="button"
                              onClick={() =>
                                applySyncedUpdates({
                                  organizedSummary:
                                    atendimento.organizedSummary.trim()
                                      ? `${atendimento.organizedSummary.trim()}\n${pastorExtractedReport}`
                                      : pastorExtractedReport,
                                  reportCustom: false,
                                })
                              }
                              className="text-[11px] font-semibold text-[#008069] hover:underline whitespace-nowrap"
                            >
                              + Fala do pastor
                            </button>
                          )}
                        </div>
                        <textarea
                          rows={2}
                          value={atendimento.organizedSummary}
                          onChange={(e) =>
                            applySyncedUpdates({
                              organizedSummary: e.target.value,
                              reportCustom: false,
                            })
                          }
                          placeholder="Como foi o fim do atendimento..."
                          className="w-full rounded-xl border border-[#d1d7db] px-3 py-2 text-base leading-snug text-[#111b21] focus:border-[#008069] focus:outline-none sm:text-xs"
                        />
                      </div>
                    </div>

                    {/* Single editable WhatsApp-style report box (no duplicate preview + textarea) */}
                    <div className="wa-chat-bg rounded-xl p-2.5 sm:p-3.5">
                      <textarea
                        rows={8}
                        value={atendimento.formattedWhatsappReport}
                        onChange={(e) =>
                          applySyncedUpdates({
                            formattedWhatsappReport: e.target.value,
                            reportCustom: true,
                          })
                        }
                        aria-label="Texto do relato padrão"
                        className="custom-scrollbar w-full rounded-xl rounded-tr-sm bg-[#d9fdd3] px-3 py-2.5 text-[15px] leading-relaxed text-[#111b21] shadow-2xs focus:outline-none focus:ring-2 focus:ring-[#008069]/60 sm:text-xs"
                      />
                    </div>

                    <input
                      ref={reportFileInputRef}
                      type="file"
                      accept="image/png,image/jpeg,image/webp"
                      className="hidden"
                      onChange={async (e) => {
                        const file = e.target.files?.[0];
                        if (!file) return;
                        try {
                          const dataUrl = await resizeImageFileToDataUrl(file);
                          applySyncedUpdates({
                            reportScreenshotDataUrl: dataUrl,
                            reportScreenshotFileName:
                              file.name || "foto-atendimento.jpg",
                            reportCustom: false,
                          });
                          setReportError(null);
                        } catch {
                          setReportError(
                            "Não foi possível carregar essa foto. Tente outro arquivo JPG ou PNG."
                          );
                        }
                        e.target.value = "";
                      }}
                    />
                  </div>

                  {/* Collapsible AI Print/Text Organizer */}
                  <div className="rounded-2xl border border-[#e9edef] bg-white">
                    <button
                      type="button"
                      onClick={() => setShowAiReportPanel((v) => !v)}
                      className="flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left text-xs font-semibold text-[#54656f] hover:text-[#111b21]"
                    >
                      <span className="inline-flex items-center gap-2">
                        <Sparkles className="h-4 w-4 text-[#008069]" />
                        Resumir print ou texto automaticamente
                      </span>
                      {showAiReportPanel ? (
                        <ChevronUp className="h-4 w-4" />
                      ) : (
                        <ChevronDown className="h-4 w-4" />
                      )}
                    </button>

                    {showAiReportPanel && (
                      <div className="space-y-3 border-t border-[#f0f2f5] p-3.5">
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
                            try {
                              const dataUrl = await resizeImageFileToDataUrl(file);
                              await handleOrganizeReport({
                                dataUrl,
                                fileName: file.name || "conversa.png",
                              });
                            } catch {
                              setReportError(
                                "Não foi possível ler a imagem arrastada."
                              );
                            }
                          }}
                          className={`rounded-xl border-2 border-dashed p-3 text-center text-xs ${
                            isDraggingReport
                              ? "border-[#008069] bg-[#e7fce3]/40"
                              : "border-[#d1d7db] bg-[#f7f8fa]"
                          }`}
                        >
                          <p className="text-[#54656f]">
                            Cole um print (Ctrl+V) ou arraste uma imagem aqui.
                          </p>
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <label className="text-xs font-medium text-[#54656f]">
                              Texto da conversa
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
                                className="text-[11px] font-semibold text-[#008069] hover:underline whitespace-nowrap"
                              >
                                Importar ({totalThreadMessages})
                              </button>
                            )}
                          </div>
                          <textarea
                            rows={3}
                            value={atendimento.rawConversationText}
                            onChange={(e) =>
                              applySyncedUpdates({
                                rawConversationText: e.target.value,
                              })
                            }
                            placeholder="Cole o texto da conversa..."
                            className="w-full rounded-xl border border-[#d1d7db] px-3 py-2 text-xs text-[#111b21] focus:border-[#008069] focus:outline-none"
                          />
                        </div>

                        {reportError && (
                          <p className="text-xs text-red-700">{reportError}</p>
                        )}

                        <button
                          type="button"
                          disabled={isOrganizingReport}
                          onClick={() => handleOrganizeReport()}
                          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#008069] px-4 py-2 text-xs font-semibold text-white hover:bg-[#016a57] disabled:opacity-60"
                        >
                          {isOrganizingReport ? (
                            <>
                              <Loader2 className="h-4 w-4 animate-spin" />
                              Organizando...
                            </>
                          ) : (
                            <>
                              <Sparkles className="h-4 w-4" />
                              Gerar resumo
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </section>
              </div>

              {/* Pinned Bottom Action Bar (Etapa 4) */}
              <div className="shrink-0 border-t border-[#e9edef] bg-white px-3 py-2.5 pb-safe sm:px-5">
                <div className="mx-auto flex max-w-4xl items-center gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      handleCopy(
                        "official-report",
                        atendimento.formattedWhatsappReport
                      )
                    }
                    className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#111b21] px-3.5 text-xs font-semibold text-white hover:bg-[#2a3942] whitespace-nowrap"
                  >
                    {copiedKey === "official-report" ? (
                      <>
                        <Check className="h-4 w-4 text-[#25d366]" />
                        Copiado
                      </>
                    ) : (
                      <>
                        <Copy className="h-4 w-4" />
                        Copiar
                      </>
                    )}
                  </button>

                  <a
                    href={shareReportWhatsAppLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (deferredStatusTimerRef.current !== undefined) {
                        window.clearTimeout(deferredStatusTimerRef.current);
                      }
                      deferredStatusTimerRef.current = window.setTimeout(() => {
                        deferredStatusTimerRef.current = undefined;
                        applySyncedUpdates({ status: "Concluído" });
                      }, 500);
                    }}
                    className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#008069] px-4 text-xs font-semibold text-white hover:bg-[#016a57] whitespace-nowrap"
                  >
                    <MessageCircle className="h-4 w-4" />
                    Enviar WhatsApp
                  </a>

                  {canArchive ? (
                    <button
                      type="button"
                      title="Guardar atendimento na nuvem e retirar da tela"
                      onClick={() => onArchive?.(atendimento.id)}
                      className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-[#e7fce3] px-3 text-xs font-semibold text-[#008069] hover:bg-[#d1f7c8] whitespace-nowrap"
                    >
                      <Archive className="h-4 w-4" />
                      <span className="hidden sm:inline">Guardar atendimento</span>
                      <span className="sm:hidden">Guardar</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      title="Concluir e novo atendimento"
                      onClick={() => {
                        applySyncedUpdates({ status: "Concluído" });
                        window.setTimeout(() => onCreateFresh(), 0);
                      }}
                      className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-[#e7fce3] px-3 text-xs font-semibold text-[#008069] hover:bg-[#d1f7c8] whitespace-nowrap"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      <span className="hidden sm:inline">Concluir e Novo</span>
                      <span className="sm:hidden">Concluir</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}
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
