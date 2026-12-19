import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User as FirebaseUser } from "firebase/auth";
import {
  Archive,
  CheckCircle2,
  Clipboard,
  FileSpreadsheet,
  ImagePlus,
  List,
  Loader2,
  MessageSquarePlus,
  Phone,
  Plus,
  X,
} from "lucide-react";
import { AtendimentoList } from "./components/AtendimentoList";
import { AtendimentoWorkspace } from "./components/AtendimentoWorkspace";
import {
  resizeImageFileToDataUrl,
  ScreenshotModal,
} from "./components/ScreenshotModal";
import { SettingsModal, type SettingsModalTab } from "./components/SettingsModal";
import {
  BLOCO_BAURU_DIRECTORY,
  BLOCO_BAURU_DIRECTORY_LABEL,
} from "./data/blocoBauruDirectory";
import type {
  AppSettings,
  Atendimento,
  AtendimentoStatus,
  BackupPayload,
  ChurchDirectoryEntry,
  ConversationMessage,
  SenderConfig,
  WhatsAppCloudStatus,
  WhatsAppStatusEvent,
} from "./types";
import { safeFetchJson } from "./utils/api";
import {
  getChurchPastorsOptions,
  rankNearestChurches,
  resolvePastorContact,
} from "./utils/blocoBauruSearch";
import {
  DEFAULT_SETTINGS,
  deleteAtendimento,
  loadAllData,
  restoreBackup,
  saveAtendimento,
  saveAtendimentosBatch,
  saveDirectory,
  saveSenderConfigToLocalStorage,
  saveSettings,
} from "./utils/storage";
import { auth, signInWithGoogleCloud, signOutCloud } from "./firebase";
import {
  deleteCloudAtendimento,
  isOlderThanRetention,
  loadCloudAtendimentos,
  mergeLocalAndCloudAtendimentos,
  resetCloudSyncCache,
  syncAtendimentoToCloud,
} from "./utils/cloudSync";
import {
  buildOfficialWhatsappReport,
  buildPastorReferralMessage,
  buildPersonWelcomeMessage,
  extractPastorReportFromThread,
  formatPhoneDisplay,
  formatPhoneMask,
  getLatestPastorPhoto,
  mergeConversationThreads,
  phonesMatch,
} from "./utils/whatsapp";

interface IncomingWhatsAppEvent {
  id: string;
  fromDigits: string;
  contactName?: string;
  text: string;
  timestamp: string;
  receivedAt: string;
  mediaType?: string;
}

function isBlankAtendimento(item: Atendimento): boolean {
  return (
    !item.personName.trim() &&
    !item.personPhone.trim() &&
    !item.personCity.trim() &&
    !item.personNeighborhood.trim() &&
    !item.personAddress.trim() &&
    !item.personLocationQuery.trim() &&
    !item.initialSummary.trim() &&
    !item.screenshotDataUrl &&
    !item.reportScreenshotDataUrl &&
    !item.rawConversationText.trim() &&
    (item.personThread?.length ?? 0) === 0 &&
    (item.pastorThread?.length ?? 0) === 0
  );
}

function syncNonCustomMessages(
  item: Atendimento,
  senderConfig: SenderConfig,
  directory: ChurchDirectoryEntry[]
): Atendimento {
  const locDisplay =
    [item.personCity, item.personNeighborhood]
      .map((s) => s.trim())
      .filter(Boolean)
      .join(" - ") ||
    item.personLocationQuery.trim() ||
    item.selectedChurch?.city ||
    "";

  const nextPersonMessage = item.personMessageCustom
    ? item.personMessage
    : buildPersonWelcomeMessage({
        personName: item.personName,
        church: item.selectedChurch,
        senderConfig,
      });

  const nextPastorMessage = item.pastorMessageCustom
    ? item.pastorMessage
    : buildPastorReferralMessage({
        personName: item.personName,
        personPhone: item.personPhone,
        locationLabel: [item.personAddress, locDisplay]
          .filter(Boolean)
          .join(", "),
        summary: item.initialSummary,
        church: item.selectedChurch,
        selectedPastor: item.selectedPastorOverride,
        senderConfig,
        directory,
      });

  const nextReport = item.reportCustom
    ? item.formattedWhatsappReport
    : buildOfficialWhatsappReport({
        createdAt: item.createdAt,
        personName: item.personName,
        personPhone: item.personPhone,
        cityNeighborhood: locDisplay,
        church: item.selectedChurch,
        selectedPastor: item.selectedPastorOverride,
        summary: item.organizedSummary.trim() || item.initialSummary,
        pastorReport: extractPastorReportFromThread(item.pastorThread),
        hasPastorPhoto: Boolean(
          getLatestPastorPhoto(item.pastorThread) || item.reportScreenshotDataUrl
        ),
        status: item.status,
        senderConfig,
        directory,
      });

  if (
    nextPersonMessage === item.personMessage &&
    nextPastorMessage === item.pastorMessage &&
    nextReport === item.formattedWhatsappReport
  ) {
    return item;
  }

  return {
    ...item,
    personMessage: nextPersonMessage,
    pastorMessage: nextPastorMessage,
    formattedWhatsappReport: nextReport,
  };
}

export default function App() {
  const [isLoaded, setIsLoaded] = useState(false);
  const [atendimentos, setAtendimentos] = useState<Atendimento[]>([]);
  const [directory, setDirectory] = useState<ChurchDirectoryEntry[]>(
    BLOCO_BAURU_DIRECTORY
  );
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<AtendimentoStatus | "Todos">(
    "Todos"
  );

  // Screenshot OCR modal state
  const [isScreenshotModalOpen, setIsScreenshotModalOpen] = useState(false);
  const [isProcessingOcr, setIsProcessingOcr] = useState(false);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [multiCardNotice, setMultiCardNotice] = useState<string | null>(null);
  const [pendingPrintForRetry, setPendingPrintForRetry] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);

  // Settings modal state
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [settingsTab, setSettingsTab] = useState<SettingsModalTab>("whatsapp");

  // WhatsApp Cloud API live status
  const [cloudStatus, setCloudStatus] = useState<WhatsAppCloudStatus>({
    configured: false,
    webhookConfigured: false,
  });

  const directoryRef = useRef<ChurchDirectoryEntry[]>(directory);
  directoryRef.current = directory;

  // Firebase Cloud Persistence (90-day / 3-month minimum retention)
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);

  const cloudUserRef = useRef<FirebaseUser | null>(null);
  cloudUserRef.current = cloudUser;
  const atendimentosRef = useRef<Atendimento[]>(atendimentos);
  atendimentosRef.current = atendimentos;
  const syncTimersRef = useRef<Map<string, number>>(new Map());
  const initialCloudMergeDoneRef = useRef<string | null>(null);

  const scheduleCloudSync = useCallback((record: Atendimento, delayMs = 1500) => {
    const uid = cloudUserRef.current?.uid;
    if (!uid || isBlankAtendimento(record)) return;
    const prevTimer = syncTimersRef.current.get(record.id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
    }
    const timer = window.setTimeout(async () => {
      syncTimersRef.current.delete(record.id);
      const currentUid = cloudUserRef.current?.uid;
      if (!currentUid) return;
      try {
        await syncAtendimentoToCloud(currentUid, record);
        setLastCloudSyncAt(new Date().toISOString());
        setCloudSyncError(null);
      } catch (err) {
        console.warn("Cloud sync failed:", err);
        setCloudSyncError(
          "Não foi possível sincronizar na nuvem agora. Os dados seguem salvos localmente."
        );
      }
    }, delayMs);
    syncTimersRef.current.set(record.id, timer);
  }, []);

  const performFullCloudSync = useCallback(async (user: FirebaseUser) => {
    setIsSyncingCloud(true);
    setCloudSyncError(null);
    try {
      const cloudList = await loadCloudAtendimentos(
        user.uid,
        directoryRef.current
      );
      const { merged, needsUpload } = mergeLocalAndCloudAtendimentos(
        atendimentosRef.current,
        cloudList
      );
      setAtendimentos(merged);
      setSelectedId((prev) => prev ?? merged[0]?.id ?? null);
      if (merged.length > 0) {
        await saveAtendimentosBatch(merged);
      }
      for (const rec of needsUpload) {
        if (!isBlankAtendimento(rec)) {
          await syncAtendimentoToCloud(user.uid, rec);
        }
      }
      setLastCloudSyncAt(new Date().toISOString());
    } catch (err) {
      console.warn("Full cloud sync error:", err);
      setCloudSyncError(
        "Falha ao carregar ou enviar o histórico na nuvem. Tente novamente."
      );
    } finally {
      setIsSyncingCloud(false);
    }
  }, []);

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setCloudAuthReady(true);
      if (!user) {
        initialCloudMergeDoneRef.current = null;
        resetCloudSyncCache();
      }
    });
    return () => {
      unsubscribe();
      for (const timer of syncTimersRef.current.values()) {
        window.clearTimeout(timer);
      }
      syncTimersRef.current.clear();
    };
  }, []);

  useEffect(() => {
    if (!isLoaded || !cloudAuthReady || !cloudUser) return;
    if (initialCloudMergeDoneRef.current === cloudUser.uid) return;
    initialCloudMergeDoneRef.current = cloudUser.uid;
    void performFullCloudSync(cloudUser);
  }, [isLoaded, cloudAuthReady, cloudUser, performFullCloudSync]);

  const applyIncomingWhatsAppEvents = useCallback(
    (events: IncomingWhatsAppEvent[]) => {
      if (!events.length) return;
      const changedRecords: Atendimento[] = [];

      setAtendimentos((prev) => {
        let anyModified = false;
        const nextList = prev.map((item) => {
          let updatedItem = item;
          let itemChanged = false;

          const pastorPhone =
            item.selectedPastorOverride?.phone ||
            (item.selectedChurch
              ? resolvePastorContact(item.selectedChurch, directoryRef.current)
                  .phone
              : "");

          for (const evt of events) {
            if (!evt.id || !evt.fromDigits || !evt.text) continue;

            const isPersonMatch =
              Boolean(item.personPhone.trim()) &&
              phonesMatch(evt.fromDigits, item.personPhone);
            const isPastorMatch =
              !isPersonMatch &&
              Boolean(pastorPhone.trim()) &&
              phonesMatch(evt.fromDigits, pastorPhone);

            if (isPersonMatch) {
              const currentThread = updatedItem.personThread ?? [];
              const alreadySaved = currentThread.some(
                (m) => m.wamid === evt.id || m.id === evt.id
              );
              if (!alreadySaved) {
                const msg: ConversationMessage = {
                  id: evt.id,
                  channel: "person",
                  direction: "inbound",
                  text: evt.text,
                  timestamp: evt.timestamp || evt.receivedAt,
                  deliveryMode: "cloud_api",
                  wamid: evt.id,
                  senderLabel:
                    evt.contactName ||
                    updatedItem.personName.trim() ||
                    "Pessoa Atendida",
                };
                updatedItem = {
                  ...updatedItem,
                  updatedAt: new Date().toISOString(),
                  personThread: mergeConversationThreads(currentThread, [msg]),
                  unreadPersonCount: (updatedItem.unreadPersonCount ?? 0) + 1,
                  status:
                    updatedItem.status === "Novo"
                      ? "Em Acolhimento"
                      : updatedItem.status,
                };
                itemChanged = true;
              }
            } else if (isPastorMatch) {
              const currentThread = updatedItem.pastorThread ?? [];
              const alreadySaved = currentThread.some(
                (m) => m.wamid === evt.id || m.id === evt.id
              );
              if (!alreadySaved) {
                const msg: ConversationMessage = {
                  id: evt.id,
                  channel: "pastor",
                  direction: "inbound",
                  text: evt.text,
                  timestamp: evt.timestamp || evt.receivedAt,
                  deliveryMode: "cloud_api",
                  wamid: evt.id,
                  senderLabel:
                    evt.contactName ||
                    updatedItem.selectedPastorOverride?.name ||
                    "Pastor",
                };
                updatedItem = {
                  ...updatedItem,
                  updatedAt: new Date().toISOString(),
                  pastorThread: mergeConversationThreads(currentThread, [msg]),
                  unreadPastorCount: (updatedItem.unreadPastorCount ?? 0) + 1,
                };
                itemChanged = true;
              }
            }
          }

          if (itemChanged) {
            anyModified = true;
            changedRecords.push(updatedItem);
            return updatedItem;
          }
          return item;
        });

        return anyModified ? nextList : prev;
      });

      if (changedRecords.length > 0) {
        void saveAtendimentosBatch(changedRecords);
        for (const rec of changedRecords) {
          scheduleCloudSync(rec, 300);
        }
      }
    },
    [scheduleCloudSync]
  );

  const applyWhatsAppStatusEvents = useCallback(
    (statuses: WhatsAppStatusEvent[]) => {
      if (!statuses.length) return;
      const statusMap = new Map<string, WhatsAppStatusEvent>();
      const rank: Record<WhatsAppStatusEvent["status"], number> = {
        accepted: 1,
        sent: 2,
        delivered: 3,
        read: 4,
        failed: 5,
      };
      for (const st of statuses) {
        if (!st?.wamid) continue;
        const prev = statusMap.get(st.wamid);
        if (!prev || rank[st.status] >= rank[prev.status]) {
          statusMap.set(st.wamid, st);
        }
      }
      if (statusMap.size === 0) return;

      const changedRecords: Atendimento[] = [];

      const updateThread = (
        thread?: ConversationMessage[]
      ): { next: ConversationMessage[]; changed: boolean } => {
        if (!thread || thread.length === 0) {
          return { next: thread ?? [], changed: false };
        }
        let changed = false;
        const next = thread.map((msg) => {
          if (!msg.wamid || msg.direction !== "outbound") return msg;
          const st = statusMap.get(msg.wamid);
          if (!st) return msg;
          const currentRank = msg.deliveryStatus ? rank[msg.deliveryStatus] : 0;
          const nextRank = rank[st.status];
          if (
            nextRank > currentRank ||
            (st.status === "failed" && msg.deliveryError !== st.errorMessage)
          ) {
            changed = true;
            return {
              ...msg,
              deliveryStatus: st.status,
              deliveryError: st.errorMessage,
              deliveryErrorCode: st.errorCode,
              recipientWaId: st.recipientDigits || msg.recipientWaId,
            };
          }
          return msg;
        });
        return { next, changed };
      };

      setAtendimentos((prev) => {
        let anyModified = false;
        const nextList = prev.map((item) => {
          const p = updateThread(item.personThread);
          const pa = updateThread(item.pastorThread);
          if (!p.changed && !pa.changed) return item;
          anyModified = true;
          const updated: Atendimento = {
            ...item,
            ...(p.changed ? { personThread: p.next } : {}),
            ...(pa.changed ? { pastorThread: pa.next } : {}),
          };
          changedRecords.push(updated);
          return updated;
        });
        return anyModified ? nextList : prev;
      });

      if (changedRecords.length > 0) {
        void saveAtendimentosBatch(changedRecords);
        for (const rec of changedRecords) {
          scheduleCloudSync(rec, 400);
        }
      }
    },
    [scheduleCloudSync]
  );

  useEffect(() => {
    let active = true;
    loadAllData().then(async (data) => {
      if (!active) return;
      const loadedDir =
        data.directory.length > 0 ? data.directory : BLOCO_BAURU_DIRECTORY;
      const syncedAtendimentos = data.atendimentos.map((item) =>
        syncNonCustomMessages(item, data.settings.senderConfig, loadedDir)
      );
      setAtendimentos(syncedAtendimentos);
      setDirectory(loadedDir);
      setSettings(data.settings);
      if (syncedAtendimentos.length > 0) {
        setSelectedId(syncedAtendimentos[0].id);
      }
      setIsLoaded(true);

      // Fetch WhatsApp Cloud status & persisted inbox replies / delivery statuses
      const [statusRes, inboxRes] = await Promise.all([
        safeFetchJson<WhatsAppCloudStatus>("/api/whatsapp/status"),
        safeFetchJson<{
          messages?: IncomingWhatsAppEvent[];
          statuses?: WhatsAppStatusEvent[];
        }>("/api/whatsapp/inbox"),
      ]);
      if (!active) return;
      if (statusRes.ok && typeof statusRes.data.configured === "boolean") {
        setCloudStatus(statusRes.data);
      }
      if (inboxRes.ok && Array.isArray(inboxRes.data.messages)) {
        applyIncomingWhatsAppEvents(inboxRes.data.messages);
      }
      if (inboxRes.ok && Array.isArray(inboxRes.data.statuses)) {
        applyWhatsAppStatusEvents(inboxRes.data.statuses);
      }
    });
    return () => {
      active = false;
    };
  }, [applyIncomingWhatsAppEvents, applyWhatsAppStatusEvents]);

  const refreshWhatsAppInbox = useCallback(async () => {
    const inboxRes = await safeFetchJson<{
      messages?: IncomingWhatsAppEvent[];
      statuses?: WhatsAppStatusEvent[];
    }>("/api/whatsapp/inbox");
    if (inboxRes.ok && Array.isArray(inboxRes.data.messages)) {
      applyIncomingWhatsAppEvents(inboxRes.data.messages);
    }
    if (inboxRes.ok && Array.isArray(inboxRes.data.statuses)) {
      applyWhatsAppStatusEvents(inboxRes.data.statuses);
    }
  }, [applyIncomingWhatsAppEvents, applyWhatsAppStatusEvents]);

  // Real-time SSE stream + serverless polling fallback for incoming replies and delivery statuses
  useEffect(() => {
    if (!isLoaded) return;
    let es: EventSource | null = null;
    if (typeof EventSource !== "undefined") {
      es = new EventSource("/api/whatsapp/stream");
      es.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as Record<string, unknown>;
          if (!parsed) return;
          if (parsed.eventType === "status" && typeof parsed.wamid === "string") {
            applyWhatsAppStatusEvents([parsed as unknown as WhatsAppStatusEvent]);
          } else if (typeof parsed.id === "string") {
            applyIncomingWhatsAppEvents([parsed as unknown as IncomingWhatsAppEvent]);
          }
        } catch {
          // ignore malformed SSE payloads
        }
      };
    }

    const pollTimer = cloudStatus.configured
      ? window.setInterval(() => {
          void refreshWhatsAppInbox();
        }, 8000)
      : undefined;

    return () => {
      es?.close();
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
    };
  }, [
    isLoaded,
    cloudStatus.configured,
    applyIncomingWhatsAppEvents,
    applyWhatsAppStatusEvents,
    refreshWhatsAppInbox,
  ]);

  const buildFreshAtendimento = useCallback(
    (params?: {
      id?: string;
      createdAt?: string;
      screenshotDataUrl?: string;
      screenshotFileName?: string;
      name?: string;
      phone?: string;
      city?: string;
      neighborhood?: string;
      address?: string;
      cep?: string;
      locationQuery?: string;
      summary?: string;
      notes?: string;
    }): Atendimento => {
      const now = params?.createdAt ?? new Date().toISOString();
      const name = params?.name?.trim() ?? "";
      const phone = params?.phone ? formatPhoneMask(params.phone) : "";
      const city = params?.city?.trim() ?? "";
      const neighborhood = params?.neighborhood?.trim() ?? "";
      const address = params?.address?.trim() ?? "";
      const cep = params?.cep?.trim() ?? "";
      const locationQuery = params?.locationQuery?.trim() ?? "";
      const summary = params?.summary?.trim() ?? "";

      const combinedQuery =
        [address, neighborhood, city, cep].filter(Boolean).join(", ") ||
        locationQuery;

      // Instant local ranking from Bloco Bauru official spreadsheet if location exists
      const topMatch = combinedQuery
        ? rankNearestChurches(combinedQuery, directory, 1)[0]
        : undefined;
      const selectedChurch =
        combinedQuery && topMatch && topMatch.score >= 120
          ? topMatch.entry
          : undefined;

      const churchPastorOptions = selectedChurch
        ? getChurchPastorsOptions(selectedChurch, directory)
        : [];
      const selectedPastorOverride =
        churchPastorOptions.length > 1 ? churchPastorOptions[0] : undefined;

      const status: AtendimentoStatus = selectedChurch
        ? "Igreja Definida"
        : "Novo";

      const locDisplay =
        [city, neighborhood].filter(Boolean).join(" - ") ||
        locationQuery ||
        selectedChurch?.city ||
        "";

      return {
        id:
          params?.id ??
          `atend-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        createdAt: now,
        updatedAt: now,
        status,
        activeStep: 1,
        screenshotDataUrl: params?.screenshotDataUrl,
        screenshotFileName: params?.screenshotFileName,
        ocrNotes: params?.notes,
        personName: name,
        personPhone: phone,
        personCity: city,
        personNeighborhood: neighborhood,
        personAddress: address,
        personCep: cep,
        personLocationQuery: locationQuery,
        initialSummary: summary,
        searchQueryUsed: "",
        selectedChurch,
        selectedChurchDistanceKm: selectedChurch
          ? topMatch?.distanceKm
          : undefined,
        selectedChurchMatchReason: selectedChurch
          ? topMatch?.matchReason
          : undefined,
        selectedPastorOverride,
        personMessage: buildPersonWelcomeMessage({
          personName: name,
          church: selectedChurch,
          senderConfig: settings.senderConfig,
        }),
        pastorMessage: buildPastorReferralMessage({
          personName: name,
          personPhone: phone,
          locationLabel: [address, locDisplay].filter(Boolean).join(", "),
          summary,
          church: selectedChurch,
          selectedPastor: selectedPastorOverride,
          senderConfig: settings.senderConfig,
          directory,
        }),
        rawConversationText: "",
        organizedSummary: "",
        formattedWhatsappReport: buildOfficialWhatsappReport({
          createdAt: now,
          personName: name,
          personPhone: phone,
          cityNeighborhood: locDisplay,
          church: selectedChurch,
          selectedPastor: selectedPastorOverride,
          summary,
          status,
          senderConfig: settings.senderConfig,
          directory,
        }),
      };
    },
    [directory, settings.senderConfig]
  );

  const handleCreateFreshAtendimento = useCallback(async () => {
    const current = atendimentos.find((item) => item.id === selectedId);
    if (current && isBlankAtendimento(current)) {
      const reset = buildFreshAtendimento({
        id: current.id,
        createdAt: current.createdAt,
      });
      setAtendimentos((prev) =>
        prev.map((item) => (item.id === current.id ? reset : item))
      );
      setMobileShowDetail(true);
      await saveAtendimento(reset);
      return;
    }

    const fresh = buildFreshAtendimento();
    setAtendimentos((prev) => [fresh, ...prev]);
    setSelectedId(fresh.id);
    setMobileShowDetail(true);
    await saveAtendimento(fresh);
  }, [atendimentos, buildFreshAtendimento, selectedId]);

  const handleAnalyzeAndCreateFromImage = useCallback(
    async (dataUrl: string, fileName: string) => {
      setIsProcessingOcr(true);
      setOcrError(null);
      setMultiCardNotice(null);
      setPendingPrintForRetry({ dataUrl, fileName });
      try {
        const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,/);
        const mimeType = mimeMatch?.[1] ?? "image/png";
        const { ok, data } = await safeFetchJson<{
          cards?: Array<{
            name?: string;
            phone?: string;
            city?: string;
            neighborhood?: string;
            address?: string;
            cep?: string;
            location?: string;
            summary?: string;
            notes?: string;
          }>;
          name?: string;
          phone?: string;
          city?: string;
          neighborhood?: string;
          address?: string;
          cep?: string;
          location?: string;
          summary?: string;
          notes?: string;
        }>("/api/analyze-screenshot", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ imageBase64: dataUrl, mimeType }),
          timeoutMs: 40000,
        });

        if (!ok) {
          throw new Error(data.error || "Não foi possível ler o print.");
        }

        const extractedCards =
          Array.isArray(data.cards) && data.cards.length > 0
            ? data.cards
            : [
                {
                  name: data.name || "",
                  phone: data.phone || "",
                  city: data.city || "",
                  neighborhood: data.neighborhood || "",
                  address: data.address || "",
                  cep: data.cep || "",
                  location: data.location || "",
                  summary: data.summary || "",
                  notes: data.notes || "",
                },
              ];

        const baseNow = Date.now();
        const createdRecords = extractedCards.map((card, idx) => {
          const hasAnyField = Boolean(
            card.name?.trim() ||
              card.phone?.trim() ||
              card.city?.trim() ||
              card.address?.trim() ||
              card.location?.trim() ||
              card.summary?.trim()
          );
          return buildFreshAtendimento({
            id: `atend-${baseNow}-${idx}-${Math.random()
              .toString(36)
              .slice(2, 7)}`,
            createdAt: new Date(baseNow - idx * 1000).toISOString(),
            screenshotDataUrl: dataUrl,
            screenshotFileName: fileName,
            name: card.name,
            phone: card.phone,
            city: card.city,
            neighborhood: card.neighborhood,
            address: card.address,
            cep: card.cep,
            locationQuery: card.location,
            summary: card.summary,
            notes:
              card.notes?.trim() ||
              (!hasAnyField
                ? "Print anexado — preencha ou confira os campos manualmente."
                : ""),
          });
        });

        // If currently viewing an empty draft, remove that empty draft so list stays tidy
        const currentSelected = atendimentos.find((a) => a.id === selectedId);
        const removeBlankId =
          currentSelected && isBlankAtendimento(currentSelected)
            ? currentSelected.id
            : null;

        setAtendimentos((prev) => [
          ...createdRecords,
          ...(removeBlankId
            ? prev.filter((item) => item.id !== removeBlankId)
            : prev),
        ]);
        setSelectedId(createdRecords[0].id);
        setMobileShowDetail(true);

        if (removeBlankId) {
          await deleteAtendimento(removeBlankId);
        }
        await saveAtendimentosBatch(createdRecords);

        if (createdRecords.length > 1) {
          setMultiCardNotice(
            `${createdRecords.length} atendimentos extraídos do print e cruzados automaticamente com a planilha Bloco Bauru.`
          );
        }
        setPendingPrintForRetry(null);
        setIsScreenshotModalOpen(false);
      } catch (err) {
        setOcrError(
          err instanceof Error
            ? err.message
            : "Erro ao processar a imagem. Tente novamente ou preencha manualmente."
        );
      } finally {
        setIsProcessingOcr(false);
      }
    },
    [atendimentos, buildFreshAtendimento, selectedId]
  );

  // Global Ctrl+V listener (when modals are closed AND not on Etapa 4 which has its own paste handler)
  const selectedAtendimento =
    atendimentos.find((item) => item.id === selectedId) ?? null;

  useEffect(() => {
    const handleGlobalPaste = async (e: ClipboardEvent) => {
      if (isScreenshotModalOpen || isSettingsOpen || isProcessingOcr) return;
      if (selectedAtendimento?.activeStep === 4) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            setIsScreenshotModalOpen(true);
            setIsProcessingOcr(true);
            setOcrError(null);
            setPendingPrintForRetry(null);
            try {
              const dataUrl = await resizeImageFileToDataUrl(blob);
              await handleAnalyzeAndCreateFromImage(dataUrl, "print-colado.jpg");
            } catch (err) {
              setIsProcessingOcr(false);
              setOcrError(
                err instanceof Error
                  ? err.message
                  : "Não foi possível preparar a imagem colada."
              );
            }
            return;
          }
        }
      }
    };
    window.addEventListener("paste", handleGlobalPaste);
    return () => window.removeEventListener("paste", handleGlobalPaste);
  }, [
    isScreenshotModalOpen,
    isSettingsOpen,
    isProcessingOcr,
    selectedAtendimento?.activeStep,
    handleAnalyzeAndCreateFromImage,
  ]);

  const handleUpdateAtendimento = async (updated: Atendimento) => {
    let safeRecord = updated;
    setAtendimentos((prev) =>
      prev.map((item) => {
        if (item.id !== updated.id) return item;
        // Merge threads so concurrent webhook replies/statuses are never overwritten by stale edits
        safeRecord = {
          ...updated,
          personThread: mergeConversationThreads(
            item.personThread,
            updated.personThread
          ),
          pastorThread: mergeConversationThreads(
            item.pastorThread,
            updated.pastorThread
          ),
        };
        return safeRecord;
      })
    );
    await saveAtendimento(safeRecord);
    scheduleCloudSync(safeRecord, 1500);
  };

  const handleDeleteAtendimento = async (id: string) => {
    const prevTimer = syncTimersRef.current.get(id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      syncTimersRef.current.delete(id);
    }
    setAtendimentos((prev) => {
      const next = prev.filter((item) => item.id !== id);
      if (selectedId === id) {
        setSelectedId(next[0]?.id ?? null);
        setMobileShowDetail(false);
      }
      return next;
    });
    await deleteAtendimento(id);
    if (cloudUserRef.current?.uid) {
      try {
        await deleteCloudAtendimento(cloudUserRef.current.uid, id);
      } catch (err) {
        console.warn("Failed deleting cloud atendimento:", err);
      }
    }
  };

  const handleCloudSignIn = async () => {
    setCloudSyncError(null);
    setIsSyncingCloud(true);
    try {
      const cred = await signInWithGoogleCloud();
      initialCloudMergeDoneRef.current = cred.user.uid;
      await performFullCloudSync(cred.user);
    } catch (err) {
      setIsSyncingCloud(false);
      setCloudSyncError(
        err instanceof Error
          ? err.message
          : "Não foi possível entrar com o Google."
      );
    }
  };

  const handleCloudSignOut = async () => {
    setCloudSyncError(null);
    await signOutCloud();
    resetCloudSyncCache();
    setLastCloudSyncAt(null);
  };

  const handleCloudSyncNow = async () => {
    if (!cloudUserRef.current) return;
    await performFullCloudSync(cloudUserRef.current);
  };

  const olderThan90DaysCount = useMemo(
    () => atendimentos.filter((item) => isOlderThanRetention(item, 90)).length,
    [atendimentos]
  );

  const handlePruneOlderThan90Days = async () => {
    const toRemove = atendimentos.filter((item) => isOlderThanRetention(item, 90));
    if (toRemove.length === 0) return;
    const removeIds = new Set(toRemove.map((r) => r.id));
    setAtendimentos((prev) => {
      const next = prev.filter((item) => !removeIds.has(item.id));
      if (selectedId && removeIds.has(selectedId)) {
        setSelectedId(next[0]?.id ?? null);
      }
      return next;
    });
    for (const rec of toRemove) {
      await deleteAtendimento(rec.id);
      if (cloudUserRef.current?.uid) {
        try {
          await deleteCloudAtendimento(cloudUserRef.current.uid, rec.id);
        } catch (err) {
          console.warn("Failed pruning cloud record:", err);
        }
      }
    }
  };

  const handleUpdateSenderConfig = async (nextSender: SenderConfig) => {
    saveSenderConfigToLocalStorage(nextSender);
    const nextSettings: AppSettings = {
      ...settings,
      senderConfig: nextSender,
    };
    setSettings(nextSettings);
    const updatedList: Atendimento[] = [];
    setAtendimentos((prev) =>
      prev.map((item) => {
        const synced = syncNonCustomMessages(item, nextSender, directory);
        if (synced !== item) updatedList.push(synced);
        return synced;
      })
    );
    await saveSettings(nextSettings);
    if (updatedList.length > 0) {
      await Promise.all(updatedList.map((rec) => saveAtendimento(rec)));
    }
  };

  const handleSaveDirectory = async (
    nextDir: ChurchDirectoryEntry[],
    label: string
  ) => {
    setDirectory(nextDir);
    const nextSettings: AppSettings = {
      ...settings,
      directorySourceLabel: label,
      directoryUpdatedAt: new Date().toISOString(),
    };
    setSettings(nextSettings);
    await Promise.all([saveDirectory(nextDir), saveSettings(nextSettings)]);
  };

  const handleExportBackup = () => {
    const payload: BackupPayload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      settings,
      directory,
      atendimentos,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `backup-bloco-bauru-${new Date()
      .toISOString()
      .slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportBackup = async (payload: BackupPayload) => {
    const restored = await restoreBackup(payload);
    setAtendimentos(restored.atendimentos);
    setDirectory(restored.directory);
    setSettings(restored.settings);
    setSelectedId(restored.atendimentos[0]?.id ?? null);
  };

  const openSettings = (tab: SettingsModalTab = "whatsapp") => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  };

  const sender = settings.senderConfig;
  const appModeTag =
    (sender.whatsappAppMode ?? "business") === "business"
      ? "WA Business"
      : sender.whatsappAppMode === "web"
        ? "WA Web"
        : "WhatsApp";
  const senderLabel = sender.senderWhatsapp.trim()
    ? `${sender.channelName.trim() || appModeTag} · ${formatPhoneDisplay(sender.senderWhatsapp)} (${appModeTag})`
    : `${sender.channelName.trim() || "Plantão Bloco Bauru"} · ${appModeTag}`;

  const isMobileDetailOpen = Boolean(mobileShowDetail && selectedAtendimento);
  const totalUnreadGlobal = atendimentos.reduce(
    (sum, item) =>
      sum + (item.unreadPersonCount ?? 0) + (item.unreadPastorCount ?? 0),
    0
  );

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#f0f2f5] text-[#111b21]">
      {/* Clean WhatsApp-Inspired Top Bar (hidden on mobile detail view to maximize vertical workspace) */}
      <header
        className={`${
          isMobileDetailOpen ? "hidden lg:flex" : "flex"
        } h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:h-15 sm:px-6 pt-safe`}
      >
        {/* Zone 1: Single-line Brand Title */}
        <span className="truncate text-base font-bold tracking-tight text-[#111b21] sm:text-lg whitespace-nowrap shrink-0">
          Acolhimento <span className="text-[#008069]">· Bloco Bauru</span>
        </span>

        {/* Zone 2: Clean single-line links (Desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => openSettings("whatsapp")}
            className="inline-flex items-center gap-1.5 text-slate-700 hover:text-[#008069] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            <Phone className="h-3.5 w-3.5 text-[#008069]" />
            <span className="tabular-nums">{senderLabel}</span>
          </button>
          <button
            type="button"
            onClick={() => openSettings("directory")}
            className="hover:text-[#111b21] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Planilha ({directory.length})
          </button>
          <button
            type="button"
            onClick={() => openSettings("backup")}
            className="hover:text-[#111b21] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            Nuvem & Backup
          </button>
        </nav>

        {/* Zone 3: Keep header clean (primary Enviar Print button lives in the center workspace) */}
        <div className="flex items-center gap-2 shrink-0 md:hidden">
          <button
            type="button"
            onClick={() => openSettings("whatsapp")}
            className="inline-flex h-9 w-9 items-center justify-center rounded-full text-[#008069] hover:bg-[#e7fce3]"
            aria-label="Configurações de WhatsApp"
          >
            <Phone className="h-4 w-4" />
          </button>
        </div>
      </header>

      {multiCardNotice && (
        <div className="flex items-center justify-between gap-3 border-b border-emerald-200 bg-emerald-50 px-4 py-2 text-xs font-medium text-emerald-900 sm:px-6">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-700" />
            <span>{multiCardNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setMultiCardNotice(null)}
            className="rounded p-1 text-emerald-700 hover:bg-emerald-100"
            aria-label="Fechar aviso"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Main Split Workspace */}
      {!isLoaded ? (
        <div className="flex flex-1 items-center justify-center">
          <div className="flex items-center gap-2.5 text-sm text-slate-500">
            <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
            Carregando atendimentos do Bloco Bauru...
          </div>
        </div>
      ) : (
        <main className="flex flex-1 overflow-hidden">
          {/* Left Panel: Isolated Atendimento Cards */}
          <div
            className={`${
              mobileShowDetail && selectedAtendimento
                ? "hidden lg:flex"
                : "flex w-full lg:w-auto"
            } h-full shrink-0`}
          >
            <AtendimentoList
              atendimentos={atendimentos}
              selectedId={selectedId}
              onSelect={(id) => {
                setSelectedId(id);
                setMobileShowDetail(true);
              }}
              searchQuery={searchQuery}
              onSearchChange={setSearchQuery}
              statusFilter={statusFilter}
              onStatusFilterChange={setStatusFilter}
              onNewManual={handleCreateFreshAtendimento}
              onOpenScreenshotModal={() => {
                setOcrError(null);
                setIsScreenshotModalOpen(true);
              }}
            />
          </div>

          {/* Right Panel: 4-Step Workspace */}
          <div
            className={`${
              mobileShowDetail && selectedAtendimento
                ? "flex w-full"
                : "hidden lg:flex flex-1"
            } h-full min-w-0 overflow-hidden`}
          >
            {selectedAtendimento ? (
              <AtendimentoWorkspace
                atendimento={selectedAtendimento}
                directory={directory}
                senderConfig={settings.senderConfig}
                cloudStatus={cloudStatus}
                onUpdate={handleUpdateAtendimento}
                onUpdateSenderConfig={handleUpdateSenderConfig}
                onDelete={handleDeleteAtendimento}
                onCreateFresh={handleCreateFreshAtendimento}
                onOpenPrintModalForCurrent={() => {
                  setOcrError(null);
                  setIsScreenshotModalOpen(true);
                }}
                onOpenSettings={openSettings}
                onRefreshInbox={refreshWhatsAppInbox}
                onBackMobile={() => setMobileShowDetail(false)}
              />
            ) : (
              <div className="wa-chat-bg flex flex-1 flex-col items-center justify-center p-8 text-center">
                <div className="max-w-md space-y-5 rounded-2xl border border-slate-200/80 bg-white/95 p-7 shadow-xs backdrop-blur-xs">
                  <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-[#e7f8f3] text-[#008069]">
                    <MessageSquarePlus className="h-7 w-7" />
                  </div>
                  <div className="space-y-1.5">
                    <h1 className="text-xl font-bold text-[#111b21]">
                      Atendimentos · Bloco Bauru
                    </h1>
                    <p className="text-sm leading-relaxed text-slate-600">
                      Envie o print do atendimento para começar automaticamente, ou selecione uma conversa na lista ao lado.
                    </p>
                  </div>

                  <div className="flex flex-col items-stretch justify-center gap-2.5 pt-1">
                    <button
                      type="button"
                      onClick={() => {
                        setOcrError(null);
                        setIsScreenshotModalOpen(true);
                      }}
                      className="inline-flex min-h-[48px] items-center justify-center gap-2 rounded-xl bg-[#008069] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#016a57] active:scale-[0.98] whitespace-nowrap"
                    >
                      <ImagePlus className="h-5 w-5" />
                      Enviar Print
                    </button>
                    <button
                      type="button"
                      onClick={handleCreateFreshAtendimento}
                      className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium text-slate-700 transition-colors hover:bg-slate-50 active:scale-[0.98] whitespace-nowrap"
                    >
                      <Plus className="h-4 w-4" />
                      Preencher Manualmente
                    </button>
                  </div>

                  <div className="flex flex-wrap items-center justify-center gap-3 pt-2 text-xs text-slate-500">
                    <span className="hidden items-center gap-1 sm:inline-flex">
                      <Clipboard className="h-3.5 w-3.5" />
                      Ctrl+V lê prints
                    </span>
                    <span className="hidden sm:inline" aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => openSettings("whatsapp")}
                      className="inline-flex items-center gap-1 text-[#008069] hover:underline"
                    >
                      <Phone className="h-3.5 w-3.5" />
                      WhatsApp
                    </button>
                    <span aria-hidden="true">·</span>
                    <button
                      type="button"
                      onClick={() => openSettings("directory")}
                      className="inline-flex items-center gap-1 text-[#008069] hover:underline"
                    >
                      <FileSpreadsheet className="h-3.5 w-3.5" />
                      {BLOCO_BAURU_DIRECTORY_LABEL}
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </main>
      )}

      {/* Mobile Bottom Navigation Bar (only on list/home view to preserve workspace height) */}
      {isLoaded && !isMobileDetailOpen && (
        <nav
          aria-label="Navegação rápida"
          className="fixed bottom-0 left-0 right-0 z-30 border-t border-slate-200 bg-white/95 backdrop-blur-md pb-safe lg:hidden"
        >
          <div className="grid h-15 grid-cols-5 items-center">
            <button
              type="button"
              onClick={() => setMobileShowDetail(false)}
              className="relative flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-[#008069] active:bg-slate-50"
            >
              <div className="relative">
                <List className="h-5 w-5" />
                {totalUnreadGlobal > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#25d366] px-1 text-[9px] font-bold text-white tabular-nums">
                    {totalUnreadGlobal > 9 ? "9+" : totalUnreadGlobal}
                  </span>
                )}
              </div>
              <span className="text-[10px] font-semibold tracking-tight">
                Casos
              </span>
            </button>

            <button
              type="button"
              onClick={() => {
                setOcrError(null);
                setIsScreenshotModalOpen(true);
              }}
              className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-slate-600 active:bg-slate-50 active:text-[#008069]"
            >
              <ImagePlus className="h-5 w-5 text-[#008069]" />
              <span className="text-[10px] font-medium tracking-tight">
                Print
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSettings("directory")}
              className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-slate-600 active:bg-slate-50 active:text-blue-700"
            >
              <FileSpreadsheet className="h-5 w-5" />
              <span className="text-[10px] font-medium tracking-tight">
                Planilha
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSettings("whatsapp")}
              className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-slate-600 active:bg-slate-50 active:text-emerald-700"
            >
              <Phone
                className={`h-5 w-5 ${
                  cloudStatus.configured ? "text-emerald-600" : ""
                }`}
              />
              <span className="text-[10px] font-medium tracking-tight">
                WhatsApp
              </span>
            </button>

            <button
              type="button"
              onClick={() => openSettings("backup")}
              className="flex min-h-[48px] flex-col items-center justify-center gap-0.5 text-slate-600 active:bg-slate-50 active:text-blue-700"
            >
              <Archive className="h-5 w-5" />
              <span className="text-[10px] font-medium tracking-tight">
                Backup
              </span>
            </button>
          </div>
        </nav>
      )}

      {/* Screenshot Upload / Paste Modal */}
      <ScreenshotModal
        isOpen={isScreenshotModalOpen}
        onClose={() => {
          if (!isProcessingOcr) {
            setPendingPrintForRetry(null);
            setIsScreenshotModalOpen(false);
          }
        }}
        onImageReady={handleAnalyzeAndCreateFromImage}
        onCreateFallbackWithImage={async (dataUrl, fileName) => {
          const rec = buildFreshAtendimento({
            screenshotDataUrl: dataUrl,
            screenshotFileName: fileName,
          });
          setAtendimentos((prev) => [rec, ...prev]);
          setSelectedId(rec.id);
          setMobileShowDetail(true);
          await saveAtendimento(rec);
          setOcrError(null);
          setPendingPrintForRetry(null);
          setIsScreenshotModalOpen(false);
        }}
        externalPendingImage={pendingPrintForRetry}
        isProcessing={isProcessingOcr}
        error={ocrError}
      />

      {/* WhatsApp de Envio, Planilha Bloco Bauru & Backup Modal */}
      <SettingsModal
        isOpen={isSettingsOpen}
        initialTab={settingsTab}
        onClose={() => setIsSettingsOpen(false)}
        settings={settings}
        cloudStatus={cloudStatus}
        onUpdateSenderConfig={handleUpdateSenderConfig}
        directory={directory}
        onSaveDirectory={handleSaveDirectory}
        onExportBackup={handleExportBackup}
        onImportBackup={handleImportBackup}
        cloudUserEmail={cloudUser?.email ?? null}
        cloudAuthReady={cloudAuthReady}
        isSyncingCloud={isSyncingCloud}
        lastCloudSyncAt={lastCloudSyncAt}
        cloudSyncError={cloudSyncError}
        totalAtendimentosCount={atendimentos.length}
        olderThan90DaysCount={olderThan90DaysCount}
        onCloudSignIn={handleCloudSignIn}
        onCloudSignOut={handleCloudSignOut}
        onCloudSyncNow={handleCloudSyncNow}
        onPruneOlderThan90Days={handlePruneOlderThan90Days}
      />
    </div>
  );
}
