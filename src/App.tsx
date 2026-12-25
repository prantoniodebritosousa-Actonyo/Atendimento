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
import {
  type AppSettings,
  type Atendimento,
  type AtendimentoProgressKey,
  type AtendimentoStatus,
  type BackupPayload,
  type ChurchDirectoryEntry,
  type ConversationMessage,
  type SenderConfig,
} from "./types";
import { safeFetchJson } from "./utils/api";
import {
  getChurchPastorsOptions,
  rankNearestChurches,
} from "./utils/blocoBauruSearch";
import {
  computeDirectoryHash,
  fetchDirectoryFromSheetUrl,
} from "./utils/directorySync";
import {
  DEFAULT_SETTINGS,
  DEFAULT_WHATSAPP_AVATAR_URL,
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
  CONVERSATION_RETENTION_DAYS,
  deleteCloudAtendimento,
  isAtendimentoSyncedInCloud,
  isOlderThanRetention,
  loadCloudAtendimentoMessages,
  loadCloudAtendimentos,
  mergeLocalAndCloudAtendimentos,
  resetCloudSyncCache,
  sanitizeFirestoreId,
  subscribeCloudAtendimentos,
  subscribeCloudMessages,
  syncAtendimentoToCloud,
} from "./utils/cloudSync";
import {
  buildOfficialWhatsappReport,
  buildPastorReferralMessage,
  buildPersonWelcomeMessage,
  extractPastorReportFromThread,
  formatPhoneDisplay,
  formatPhoneMask,
  formatThreadTranscript,
  getLatestPastorPhoto,
  mergeConversationThreads,
} from "./utils/whatsapp";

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
  const [statusFilter, setStatusFilter] = useState<
    AtendimentoProgressKey | "Todos"
  >("Todos");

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

  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;

  const directoryRef = useRef<ChurchDirectoryEntry[]>(directory);
  directoryRef.current = directory;
  const settingsRef = useRef<AppSettings>(settings);
  settingsRef.current = settings;
  const [isSyncingDirectory, setIsSyncingDirectory] = useState(false);
  const isSyncingDirectoryRef = useRef(false);
  const lastDirAutoCheckRef = useRef(0);

  // Firebase Cloud Persistence (90-day / 3-month minimum retention)
  const [cloudUser, setCloudUser] = useState<FirebaseUser | null>(null);
  const [cloudAuthReady, setCloudAuthReady] = useState(false);
  const [isSyncingCloud, setIsSyncingCloud] = useState(false);
  const [lastCloudSyncAt, setLastCloudSyncAt] = useState<string | null>(null);
  const [cloudSyncError, setCloudSyncError] = useState<string | null>(null);
  const [cloudSyncEpoch, setCloudSyncEpoch] = useState(0);

  const cloudUserRef = useRef<FirebaseUser | null>(null);
  cloudUserRef.current = cloudUser;
  const atendimentosRef = useRef<Atendimento[]>(atendimentos);
  atendimentosRef.current = atendimentos;
  const syncTimersRef = useRef<Map<string, number>>(new Map());
  const pendingSyncRecordsRef = useRef<Map<string, Atendimento>>(new Map());
  const lastFullCloudSyncRef = useRef(0);
  const initialCloudMergeDoneRef = useRef<string | null>(null);

  const runSingleCloudSync = useCallback(async (record: Atendimento) => {
    const currentUid = cloudUserRef.current?.uid;
    if (!currentUid || isBlankAtendimento(record)) return;
    try {
      await syncAtendimentoToCloud(currentUid, record);
      if (pendingSyncRecordsRef.current.get(record.id) === record) {
        pendingSyncRecordsRef.current.delete(record.id);
      }
      setLastCloudSyncAt(new Date().toISOString());
      setCloudSyncError(null);
      setCloudSyncEpoch((n) => n + 1);
    } catch (err) {
      console.warn("Cloud sync failed:", err);
      setCloudSyncError(
        "Não foi possível sincronizar na nuvem agora. Os dados seguem salvos localmente."
      );
    }
  }, []);

  const scheduleCloudSync = useCallback(
    (record: Atendimento, delayMs = 600) => {
      const uid = cloudUserRef.current?.uid;
      if (!uid || isBlankAtendimento(record)) return;
      pendingSyncRecordsRef.current.set(record.id, record);
      const prevTimer = syncTimersRef.current.get(record.id);
      if (prevTimer !== undefined) {
        window.clearTimeout(prevTimer);
      }
      if (delayMs <= 0) {
        syncTimersRef.current.delete(record.id);
        void runSingleCloudSync(record);
        return;
      }
      const timer = window.setTimeout(() => {
        syncTimersRef.current.delete(record.id);
        const latest = pendingSyncRecordsRef.current.get(record.id) ?? record;
        void runSingleCloudSync(latest);
      }, delayMs);
      syncTimersRef.current.set(record.id, timer);
    },
    [runSingleCloudSync]
  );

  const flushPendingCloudSyncs = useCallback(() => {
    const uid = cloudUserRef.current?.uid;
    if (!uid) return;
    for (const [id, timer] of syncTimersRef.current.entries()) {
      window.clearTimeout(timer);
      syncTimersRef.current.delete(id);
    }
    const entries = Array.from(pendingSyncRecordsRef.current.values());
    for (const rec of entries) {
      void runSingleCloudSync(rec);
    }
  }, [runSingleCloudSync]);

  const performFullCloudSync = useCallback(async (user: FirebaseUser) => {
    lastFullCloudSyncRef.current = Date.now();
    setIsSyncingCloud(true);
    setCloudSyncError(null);
    try {
      // Flush any unsent local changes first
      const pendingEntries = Array.from(pendingSyncRecordsRef.current.values());
      for (const rec of pendingEntries) {
        if (!isBlankAtendimento(rec)) {
          await syncAtendimentoToCloud(user.uid, rec);
          if (pendingSyncRecordsRef.current.get(rec.id) === rec) {
            pendingSyncRecordsRef.current.delete(rec.id);
          }
        }
      }
      const cloudList = await loadCloudAtendimentos(
        user.uid,
        directoryRef.current
      );
      const { merged, needsUpload } = mergeLocalAndCloudAtendimentos(
        atendimentosRef.current,
        cloudList
      );
      atendimentosRef.current = merged;
      setAtendimentos(merged);
      setSelectedId((prev) => {
        if (prev && merged.some((a) => a.id === prev && !a.archived)) return prev;
        return merged.find((a) => !a.archived)?.id ?? null;
      });
      if (merged.length > 0) {
        await saveAtendimentosBatch(merged);
      }
      for (const rec of needsUpload) {
        if (!isBlankAtendimento(rec)) {
          await syncAtendimentoToCloud(user.uid, rec);
        }
      }
      setLastCloudSyncAt(new Date().toISOString());
      setCloudSyncEpoch((n) => n + 1);
    } catch (err) {
      console.warn("Full cloud sync error:", err);
      const raw = err instanceof Error ? err.message : String(err);
      let friendly =
        "Falha ao carregar ou enviar o histórico na nuvem. Tente novamente.";
      if (/quota exceeded|resource-exhausted/i.test(raw)) {
        friendly =
          "Limite diário gratuito do banco na nuvem atingido. Os dados seguem salvos no aparelho e a cota reinicia amanhã.";
      } else if (/offline|unavailable|network/i.test(raw)) {
        friendly =
          "Sem conexão com a nuvem no momento. Verifique sua internet e tente novamente.";
      } else if (/permission|insufficient/i.test(raw)) {
        friendly =
          "Sem permissão para acessar ou enviar este registro na nuvem. Saia e entre novamente com sua conta Google.";
      } else if (/unauthenticated/i.test(raw)) {
        friendly =
          "Sua sessão expirou. Saia e entre novamente com sua conta Google.";
      }
      setCloudSyncError(friendly);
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
        setCloudSyncEpoch((n) => n + 1);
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

  // Flush pending writes when switching/closing app on mobile & refresh when returning
  useEffect(() => {
    if (!isLoaded || !cloudAuthReady || !cloudUser) return;

    const handleVisibility = () => {
      if (document.visibilityState === "hidden") {
        flushPendingCloudSyncs();
        return;
      }
      if (
        cloudUserRef.current &&
        Date.now() - lastFullCloudSyncRef.current >= 15_000
      ) {
        void performFullCloudSync(cloudUserRef.current);
      }
    };

    const handleOnline = () => {
      flushPendingCloudSyncs();
      if (cloudUserRef.current) {
        void performFullCloudSync(cloudUserRef.current);
      }
    };

    const handlePageHide = () => {
      flushPendingCloudSyncs();
    };

    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("online", handleOnline);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handlePageHide);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handlePageHide);
    };
  }, [
    isLoaded,
    cloudAuthReady,
    cloudUser,
    flushPendingCloudSyncs,
    performFullCloudSync,
  ]);

  // Real-time multi-device listener for atendimentos collection
  useEffect(() => {
    if (!isLoaded || !cloudAuthReady || !cloudUser?.uid) return;
    const uid = cloudUser.uid;

    const unsubscribe = subscribeCloudAtendimentos(
      uid,
      () => directoryRef.current,
      {
        onChanges: ({ upserts, removedIds }) => {
          const currentList = atendimentosRef.current;
          const removedSet = new Set(removedIds);
          const localIdsToRemove = currentList
            .filter((item) => removedSet.has(sanitizeFirestoreId(item.id)))
            .map((item) => item.id);
          let nextList = currentList.filter(
            (item) => !removedSet.has(sanitizeFirestoreId(item.id))
          );
          const changedToSave: Atendimento[] = [];
          const existingBySafeId = new Map(
            nextList.map((item) => [sanitizeFirestoreId(item.id), item])
          );

          for (const remote of upserts) {
            const safeId = sanitizeFirestoreId(remote.id);
            const local = existingBySafeId.get(safeId);
            if (!local) {
              nextList.unshift(remote);
              existingBySafeId.set(safeId, remote);
              changedToSave.push(remote);
              continue;
            }

            const isLocalDirty =
              syncTimersRef.current.has(local.id) ||
              pendingSyncRecordsRef.current.has(local.id);
            const localMs = new Date(local.updatedAt).getTime() || 0;
            const remoteMs = new Date(remote.updatedAt).getTime() || 0;
            // Trust the server snapshot unless this exact record has an unsent local edit
            const shouldApplyMeta = !isLocalDirty || remoteMs >= localMs;

            const merged: Atendimento = shouldApplyMeta
              ? {
                  ...local,
                  ...remote,
                  id: local.id,
                  screenshotDataUrl: local.screenshotDataUrl,
                  screenshotFileName: local.screenshotFileName,
                  reportScreenshotDataUrl: local.reportScreenshotDataUrl,
                  reportScreenshotFileName: local.reportScreenshotFileName,
                  selectedChurch: remote.selectedChurch || local.selectedChurch,
                  selectedPastorOverride:
                    remote.selectedPastorOverride || local.selectedPastorOverride,
                  personThread: local.personThread ?? [],
                  pastorThread: local.pastorThread ?? [],
                }
              : local;

            if (shouldApplyMeta) {
              nextList = nextList.map((item) =>
                item.id === local.id ? merged : item
              );
              existingBySafeId.set(safeId, merged);
              changedToSave.push(merged);
            }
          }

          if (changedToSave.length > 0 || localIdsToRemove.length > 0) {
            nextList.sort((a, b) => {
              const ta = new Date(b.updatedAt || b.createdAt).getTime() || 0;
              const tb = new Date(a.updatedAt || a.createdAt).getTime() || 0;
              return ta - tb;
            });
            atendimentosRef.current = nextList;
            setAtendimentos(nextList);
            if (localIdsToRemove.length > 0) {
              for (const rid of localIdsToRemove) {
                pendingSyncRecordsRef.current.delete(rid);
                void deleteAtendimento(rid);
              }
            }
            const nextActive = nextList.filter((a) => !a.archived);
            setSelectedId((prev) => {
              if (!prev) return prev;
              const match = nextList.find((a) => a.id === prev);
              if (!match || match.archived) {
                return nextActive[0]?.id ?? null;
              }
              return prev;
            });
            if (changedToSave.length > 0) {
              void saveAtendimentosBatch(changedToSave);
            }
            setLastCloudSyncAt(new Date().toISOString());
            setCloudSyncEpoch((n) => n + 1);
          }
        },
        onError: (err) => {
          console.warn("Realtime atendimentos sync error:", err);
          setCloudSyncError(
            "Conexão em tempo real com a nuvem interrompida. Os dados continuam salvos localmente."
          );
        },
      }
    );

    return () => unsubscribe();
  }, [isLoaded, cloudAuthReady, cloudUser?.uid]);

  // Real-time multi-device listener ONLY for the currently open atendimento's messages
  useEffect(() => {
    if (!isLoaded || !cloudAuthReady || !cloudUser?.uid || !selectedId) return;
    if (!isAtendimentoSyncedInCloud(selectedId)) return;

    const uid = cloudUser.uid;
    const targetId = selectedId;

    const unsubscribe = subscribeCloudMessages(uid, targetId, {
      onMessages: ({ personMessages, pastorMessages }) => {
        const currentList = atendimentosRef.current;
        const target = currentList.find((item) => item.id === targetId);
        if (!target) return;

        const mergedPerson = mergeConversationThreads(
          target.personThread,
          personMessages
        );
        const mergedPastor = mergeConversationThreads(
          target.pastorThread,
          pastorMessages
        );

        const threadSignature = (list?: ConversationMessage[]) =>
          (list ?? [])
            .map((m) => `${m.wamid || m.id}:${m.deliveryStatus ?? ""}:${m.deliveryError ?? ""}`)
            .join("|");

        const changed =
          threadSignature(mergedPerson) !== threadSignature(target.personThread) ||
          threadSignature(mergedPastor) !== threadSignature(target.pastorThread);

        if (!changed) return;

        const updated: Atendimento = {
          ...target,
          personThread: mergedPerson,
          pastorThread: mergedPastor,
        };
        const nextList = currentList.map((item) =>
          item.id === targetId ? updated : item
        );
        atendimentosRef.current = nextList;
        setAtendimentos(nextList);
        void saveAtendimento(updated);
        setLastCloudSyncAt(new Date().toISOString());
      },
      onError: (err) => {
        console.warn("Realtime messages sync error:", err);
      },
    });

    return () => unsubscribe();
  }, [isLoaded, cloudAuthReady, cloudUser?.uid, selectedId, cloudSyncEpoch]);

  useEffect(() => {
    let active = true;
    loadAllData().then((data) => {
      if (!active) return;
      const loadedDir =
        data.directory.length > 0 ? data.directory : BLOCO_BAURU_DIRECTORY;
      const syncedAtendimentos = data.atendimentos.map((item) =>
        syncNonCustomMessages(item, data.settings.senderConfig, loadedDir)
      );
      atendimentosRef.current = syncedAtendimentos;
      setAtendimentos(syncedAtendimentos);
      setDirectory(loadedDir);
      setSettings(data.settings);
      const firstActive = syncedAtendimentos.find((a) => !a.archived);
      if (firstActive) {
        setSelectedId(firstActive.id);
      }
      setIsLoaded(true);
    });
    return () => {
      active = false;
    };
  }, []);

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
    const current = atendimentosRef.current.find(
      (item) => item.id === selectedIdRef.current
    );
    if (current && isBlankAtendimento(current)) {
      const reset = buildFreshAtendimento({
        id: current.id,
        createdAt: current.createdAt,
      });
      const nextList = atendimentosRef.current.map((item) =>
        item.id === current.id ? reset : item
      );
      atendimentosRef.current = nextList;
      setAtendimentos(nextList);
      setMobileShowDetail(true);
      await saveAtendimento(reset);
      return;
    }

    const fresh = buildFreshAtendimento();
    const nextList = [fresh, ...atendimentosRef.current];
    atendimentosRef.current = nextList;
    setAtendimentos(nextList);
    setSelectedId(fresh.id);
    setMobileShowDetail(true);
    await saveAtendimento(fresh);
  }, [buildFreshAtendimento]);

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

        const nextList = [
          ...createdRecords,
          ...(removeBlankId
            ? atendimentosRef.current.filter((item) => item.id !== removeBlankId)
            : atendimentosRef.current),
        ];
        atendimentosRef.current = nextList;
        setAtendimentos(nextList);
        setSelectedId(createdRecords[0].id);
        setMobileShowDetail(true);

        if (removeBlankId) {
          await deleteAtendimento(removeBlankId);
        }
        await saveAtendimentosBatch(createdRecords);
        for (const rec of createdRecords) {
          scheduleCloudSync(rec, 0);
        }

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
    [atendimentos, buildFreshAtendimento, scheduleCloudSync, selectedId]
  );

  const activeAtendimentos = useMemo(
    () => atendimentos.filter((item) => !item.archived),
    [atendimentos]
  );

  const archivedAtendimentos = useMemo(
    () =>
      atendimentos
        .filter((item) => Boolean(item.archived))
        .sort(
          (a, b) =>
            (new Date(b.archivedAt || b.updatedAt || b.createdAt).getTime() || 0) -
            (new Date(a.archivedAt || a.updatedAt || a.createdAt).getTime() || 0)
        ),
    [atendimentos]
  );

  // Global Ctrl+V listener (when modals are closed AND not on Etapa 4 which has its own paste handler)
  const selectedAtendimento =
    activeAtendimentos.find((item) => item.id === selectedId) ?? null;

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

  const handleUpdateAtendimento = useCallback(
    async (updated: Atendimento) => {
      const currentList = atendimentosRef.current;
      let safeRecord = updated;
      const nextList = currentList.map((item) => {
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
      });
      atendimentosRef.current = nextList;
      setAtendimentos(nextList);
      await saveAtendimento(safeRecord);
      scheduleCloudSync(safeRecord, 600);
    },
    [scheduleCloudSync]
  );


  const handleDeleteAtendimento = async (id: string) => {
    const prevTimer = syncTimersRef.current.get(id);
    if (prevTimer !== undefined) {
      window.clearTimeout(prevTimer);
      syncTimersRef.current.delete(id);
    }
    pendingSyncRecordsRef.current.delete(id);
    const nextAfterDelete = atendimentosRef.current.filter(
      (item) => item.id !== id
    );
    atendimentosRef.current = nextAfterDelete;
    setAtendimentos(nextAfterDelete);
    if (selectedId === id) {
      const nextActive = nextAfterDelete.filter((item) => !item.archived);
      setSelectedId(nextActive[0]?.id ?? null);
      setMobileShowDetail(false);
    }
    await deleteAtendimento(id);
    if (cloudUserRef.current?.uid) {
      try {
        await deleteCloudAtendimento(cloudUserRef.current.uid, id);
      } catch (err) {
        console.warn("Failed deleting cloud atendimento:", err);
      }
    }
  };

  const handleArchiveAtendimento = useCallback(
    async (id: string) => {
      const target = atendimentosRef.current.find((item) => item.id === id);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const archivedRecord: Atendimento = {
        ...target,
        status: "Concluído",
        archived: true,
        archivedAt: nowIso,
        updatedAt: nowIso,
        unreadPersonCount: 0,
        unreadPastorCount: 0,
      };
      const nextList = atendimentosRef.current.map((item) =>
        item.id === id ? archivedRecord : item
      );
      atendimentosRef.current = nextList;
      setAtendimentos(nextList);

      if (selectedIdRef.current === id) {
        const nextActive = nextList.filter((item) => !item.archived);
        setSelectedId(nextActive[0]?.id ?? null);
        setMobileShowDetail(false);
      }

      await saveAtendimento(archivedRecord);
      scheduleCloudSync(archivedRecord, 0);
    },
    [scheduleCloudSync]
  );

  const handleRestoreArchivedAtendimento = useCallback(
    async (id: string) => {
      const target = atendimentosRef.current.find((item) => item.id === id);
      if (!target) return;
      const nowIso = new Date().toISOString();
      const restoredRecord: Atendimento = {
        ...target,
        archived: false,
        archivedAt: undefined,
        updatedAt: nowIso,
      };
      const nextList = atendimentosRef.current.map((item) =>
        item.id === id ? restoredRecord : item
      );
      atendimentosRef.current = nextList;
      setAtendimentos(nextList);
      setSelectedId(restoredRecord.id);
      await saveAtendimento(restoredRecord);
      scheduleCloudSync(restoredRecord, 0);
    },
    [scheduleCloudSync]
  );

  const hydrateRecordWithCloudMessages = useCallback(
    async (item: Atendimento): Promise<Atendimento> => {
      const uid = cloudUserRef.current?.uid;
      if (!uid) return item;
      try {
        const cloudThreads = await loadCloudAtendimentoMessages(uid, item.id);
        return {
          ...item,
          personThread: mergeConversationThreads(
            item.personThread,
            cloudThreads.personThread
          ),
          pastorThread: mergeConversationThreads(
            item.pastorThread,
            cloudThreads.pastorThread
          ),
        };
      } catch (err) {
        console.warn("Could not hydrate archived messages from cloud:", err);
        return item;
      }
    },
    []
  );

  const triggerBlobDownload = (content: string, mime: string, filename: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    // Delay revocation so mobile browsers finish reading the Blob before cleanup
    window.setTimeout(() => {
      URL.revokeObjectURL(url);
    }, 1500);
  };

  const safeFileSlug = (name: string) =>
    (name || "atendimento")
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40) || "atendimento";

  const handleDownloadArchivedJson = useCallback(
    async (item: Atendimento) => {
      const hydrated = await hydrateRecordWithCloudMessages(item);
      const dateStr = (hydrated.archivedAt || hydrated.createdAt || new Date().toISOString()).slice(0, 10);
      triggerBlobDownload(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            atendimento: hydrated,
          },
          null,
          2
        ),
        "application/json",
        `atendimento-${safeFileSlug(hydrated.personName)}-${dateStr}.json`
      );
    },
    [hydrateRecordWithCloudMessages]
  );

  const handleDownloadArchivedTxt = useCallback(
    async (item: Atendimento) => {
      const hydrated = await hydrateRecordWithCloudMessages(item);
      const dateStr = (hydrated.archivedAt || hydrated.createdAt || new Date().toISOString()).slice(0, 10);
      const pastorName =
        hydrated.selectedPastorOverride?.name ||
        hydrated.selectedChurch?.pastorName ||
        "Pastor";
      const transcript = formatThreadTranscript({
        personThread: hydrated.personThread,
        pastorThread: hydrated.pastorThread,
        personName: hydrated.personName,
        pastorName,
      });
      const lines = [
        "=== ATENDIMENTO · BLOCO BAURU ===",
        `Nome: ${hydrated.personName || "—"}`,
        `WhatsApp: ${hydrated.personPhone || "—"}`,
        `Cidade/Bairro: ${[hydrated.personCity, hydrated.personNeighborhood].filter(Boolean).join(" · ") || hydrated.personLocationQuery || "—"}`,
        `Igreja: ${hydrated.selectedChurch?.church || "—"}`,
        `Pastor: ${pastorName}`,
        `Criado em: ${new Date(hydrated.createdAt).toLocaleString("pt-BR")}`,
        `Guardado em: ${new Date(hydrated.archivedAt || hydrated.updatedAt).toLocaleString("pt-BR")}`,
        "",
        "--- RELATO FINAL ---",
        hydrated.formattedWhatsappReport || hydrated.organizedSummary || hydrated.initialSummary || "—",
        "",
        "--- HISTÓRICO DE CONVERSAS ---",
        transcript || "(Sem mensagens registradas)",
      ];
      triggerBlobDownload(
        lines.join("\n"),
        "text/plain;charset=utf-8",
        `relato-${safeFileSlug(hydrated.personName)}-${dateStr}.txt`
      );
    },
    [hydrateRecordWithCloudMessages]
  );

  const handleDownloadAllArchived = useCallback(async () => {
    const items = atendimentosRef.current.filter((a) => Boolean(a.archived));
    const hydratedAll: Atendimento[] = [];
    for (const item of items) {
      hydratedAll.push(await hydrateRecordWithCloudMessages(item));
    }
    triggerBlobDownload(
      JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          total: hydratedAll.length,
          atendimentos: hydratedAll,
        },
        null,
        2
      ),
      "application/json",
      `atendimentos-guardados-${new Date().toISOString().slice(0, 10)}.json`
    );
  }, [hydrateRecordWithCloudMessages]);

  const handleCloudSignIn = async () => {
    setCloudSyncError(null);
    setIsSyncingCloud(true);
    try {
      const cred = await signInWithGoogleCloud();
      initialCloudMergeDoneRef.current = cred.user.uid;
      await performFullCloudSync(cred.user);
    } catch (err) {
      setIsSyncingCloud(false);
      const code =
        typeof err === "object" && err !== null && "code" in err
          ? String((err as { code?: unknown }).code ?? "")
          : "";
      const rawMessage = err instanceof Error ? err.message : "";
      if (
        code === "auth/unauthorized-domain" ||
        rawMessage.includes("auth/unauthorized-domain")
      ) {
        const host =
          typeof window !== "undefined" ? window.location.hostname : "seu domínio";
        setCloudSyncError(
          `O endereço "${host}" ainda não está autorizado no Firebase. No Console do Firebase (projeto mindful-analyzer-tg33w), vá em Authentication → Settings → Authorized domains e adicione "${host}".`
        );
      } else if (
        code === "auth/popup-blocked" ||
        rawMessage.includes("auth/popup-blocked")
      ) {
        setCloudSyncError(
          "O navegador bloqueou a janela de login do Google. Permita pop-ups para este site e tente novamente."
        );
      } else if (
        code === "auth/popup-closed-by-user" ||
        rawMessage.includes("auth/popup-closed-by-user")
      ) {
        setCloudSyncError("Login cancelado antes de concluir.");
      } else {
        setCloudSyncError(
          rawMessage || "Não foi possível entrar com o Google."
        );
      }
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
    () =>
      atendimentos.filter((item) =>
        isOlderThanRetention(item, CONVERSATION_RETENTION_DAYS)
      ).length,
    [atendimentos]
  );

  const handlePruneOlderThan90Days = async () => {
    const toRemove = atendimentos.filter((item) =>
      isOlderThanRetention(item, CONVERSATION_RETENTION_DAYS)
    );
    if (toRemove.length === 0) return;
    const removeIds = new Set(toRemove.map((r) => r.id));
    setAtendimentos((prev) => {
      const next = prev.filter((item) => !removeIds.has(item.id));
      atendimentosRef.current = next;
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
      ...settingsRef.current,
      senderConfig: nextSender,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    const updatedList: Atendimento[] = [];
    const nextAtendimentos = atendimentosRef.current.map((item) => {
      const synced = syncNonCustomMessages(
        item,
        nextSender,
        directoryRef.current
      );
      if (synced !== item) updatedList.push(synced);
      return synced;
    });
    atendimentosRef.current = nextAtendimentos;
    setAtendimentos(nextAtendimentos);
    await saveSettings(nextSettings);
    if (updatedList.length > 0) {
      await Promise.all(updatedList.map((rec) => saveAtendimento(rec)));
    }
  };

  const handleSaveDirectory = async (
    nextDir: ChurchDirectoryEntry[],
    label: string
  ) => {
    const isRestoreOfficial = label === BLOCO_BAURU_DIRECTORY_LABEL;
    directoryRef.current = nextDir;
    setDirectory(nextDir);
    const nextSettings: AppSettings = {
      ...settingsRef.current,
      directorySourceLabel: label,
      directoryUpdatedAt: new Date().toISOString(),
      directoryContentHash: computeDirectoryHash(nextDir),
      ...(isRestoreOfficial
        ? { directorySheetUrl: undefined, directoryAutoSync: false }
        : {}),
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    await Promise.all([saveDirectory(nextDir), saveSettings(nextSettings)]);
  };

  const syncDirectoryFromSheetUrl = useCallback(
    async (
      rawUrl: string,
      options?: { silent?: boolean; forceSaveMeta?: boolean }
    ): Promise<{ updated: boolean; count: number; format: "csv" | "xlsx" } | null> => {
      const cleanUrl = rawUrl.trim();
      if (!cleanUrl || isSyncingDirectoryRef.current) return null;
      isSyncingDirectoryRef.current = true;
      lastDirAutoCheckRef.current = Date.now();
      setIsSyncingDirectory(true);
      try {
        const result = await fetchDirectoryFromSheetUrl(cleanUrl);
        const currentSettings = settingsRef.current;
        const hasChanged =
          options?.forceSaveMeta ||
          result.hash !== currentSettings.directoryContentHash ||
          result.entries.length !== directoryRef.current.length;

        const nowIso = new Date().toISOString();
        const sourceTag = result.format === "xlsx" ? "Google Drive" : "Google Sheets";
        const nextSettings: AppSettings = {
          ...currentSettings,
          directorySheetUrl: cleanUrl,
          directoryAutoSync: true,
          directoryUpdatedAt: nowIso,
          directoryContentHash: result.hash,
          directorySourceLabel: `${sourceTag} (${result.entries.length} registros · auto)`,
        };

        if (hasChanged) {
          directoryRef.current = result.entries;
          setDirectory(result.entries);
          settingsRef.current = nextSettings;
          setSettings(nextSettings);
          await Promise.all([
            saveDirectory(result.entries),
            saveSettings(nextSettings),
          ]);
          return { updated: true, count: result.entries.length, format: result.format };
        }

        // Content unchanged — still update check timestamp quietly
        settingsRef.current = nextSettings;
        setSettings(nextSettings);
        await saveSettings(nextSettings);
        return { updated: false, count: result.entries.length, format: result.format };
      } catch (err) {
        if (!options?.silent) {
          throw err;
        }
        console.warn("Auto directory sync skipped:", err);
        return null;
      } finally {
        isSyncingDirectoryRef.current = false;
        setIsSyncingDirectory(false);
      }
    },
    []
  );

  const handleToggleDirectoryAutoSync = async (enabled: boolean) => {
    const nextSettings: AppSettings = {
      ...settingsRef.current,
      directoryAutoSync: enabled,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    await saveSettings(nextSettings);
  };

  const handleDisconnectDirectoryUrl = async () => {
    const nextSettings: AppSettings = {
      ...settingsRef.current,
      directorySheetUrl: undefined,
      directoryAutoSync: false,
      directorySourceLabel: `${directoryRef.current.length} registros (local)`,
    };
    settingsRef.current = nextSettings;
    setSettings(nextSettings);
    await saveSettings(nextSettings);
  };

  // Automatic background sync from shared Google Sheets / Drive URL
  useEffect(() => {
    if (!isLoaded) return;
    const sheetUrl = settings.directorySheetUrl?.trim();
    if (!sheetUrl || settings.directoryAutoSync === false) return;

    const AUTO_MIN_INTERVAL_MS = 60_000;
    const triggerCheck = (ignoreThrottle = false) => {
      if (
        !ignoreThrottle &&
        Date.now() - lastDirAutoCheckRef.current < AUTO_MIN_INTERVAL_MS
      ) {
        return;
      }
      if (typeof navigator !== "undefined" && !navigator.onLine) return;
      void syncDirectoryFromSheetUrl(sheetUrl, { silent: true });
    };

    // Initial check when app opens (or URL is first loaded)
    triggerCheck(false);

    const onVisibility = () => {
      if (document.visibilityState === "visible") triggerCheck(false);
    };
    const onFocus = () => triggerCheck(false);
    const onOnline = () => triggerCheck(true);

    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", onFocus);
    window.addEventListener("online", onOnline);
    const intervalId = window.setInterval(() => {
      if (document.visibilityState === "visible") triggerCheck(true);
    }, 5 * 60_000);

    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", onFocus);
      window.removeEventListener("online", onOnline);
      window.clearInterval(intervalId);
    };
  }, [
    isLoaded,
    settings.directorySheetUrl,
    settings.directoryAutoSync,
    syncDirectoryFromSheetUrl,
  ]);

  const handleExportBackup = () => {
    const payload: BackupPayload = {
      version: 2,
      exportedAt: new Date().toISOString(),
      settings: settingsRef.current,
      directory: directoryRef.current,
      atendimentos: atendimentosRef.current,
    };
    triggerBlobDownload(
      JSON.stringify(payload, null, 2),
      "application/json",
      `backup-bloco-bauru-${new Date().toISOString().slice(0, 10)}.json`
    );
  };

  const handleImportBackup = async (payload: BackupPayload) => {
    const restored = await restoreBackup(payload);
    atendimentosRef.current = restored.atendimentos;
    directoryRef.current = restored.directory;
    settingsRef.current = restored.settings;
    setAtendimentos(restored.atendimentos);
    setDirectory(restored.directory);
    setSettings(restored.settings);
    setSelectedId(restored.atendimentos.find((a) => !a.archived)?.id ?? null);
  };

  const openSettings = (tab: SettingsModalTab = "whatsapp") => {
    setSettingsTab(tab);
    setIsSettingsOpen(true);
  };

  const sender = settings.senderConfig;
  const senderAvatar = sender.avatarUrl || DEFAULT_WHATSAPP_AVATAR_URL;
  const senderName = sender.channelName.trim() || "Atendimento Web";
  const appModeTag =
    (sender.whatsappAppMode ?? "business") === "business"
      ? "WA Business"
      : sender.whatsappAppMode === "web"
        ? "WA Web"
        : "WhatsApp";
  const senderLabel = sender.senderWhatsapp.trim()
    ? `${senderName} · ${formatPhoneDisplay(sender.senderWhatsapp)} (${appModeTag})`
    : `${senderName} · ${appModeTag}`;

  const isMobileDetailOpen = Boolean(mobileShowDetail && selectedAtendimento);
  const totalUnreadGlobal = activeAtendimentos.reduce(
    (sum, item) =>
      sum + (item.unreadPersonCount ?? 0) + (item.unreadPastorCount ?? 0),
    0
  );

  // Keep root height synced with visualViewport so Android/iOS keyboard never hides inputs
  useEffect(() => {
    let lastHeight = 0;
    const syncViewportHeight = () => {
      const vv = window.visualViewport;
      if (vv && (vv.scale ?? 1) > 1.02) return;
      const height = vv ? Math.round(vv.height) : window.innerHeight;
      if (!height || height === lastHeight) return;
      lastHeight = height;
      document.documentElement.style.setProperty("--app-height", `${height}px`);
    };
    syncViewportHeight();
    const vv = window.visualViewport;
    window.addEventListener("resize", syncViewportHeight);
    window.addEventListener("orientationchange", syncViewportHeight);
    vv?.addEventListener("resize", syncViewportHeight);
    return () => {
      window.removeEventListener("resize", syncViewportHeight);
      window.removeEventListener("orientationchange", syncViewportHeight);
      vv?.removeEventListener("resize", syncViewportHeight);
    };
  }, []);

  // Update browser tab title with live unread count
  useEffect(() => {
    document.title =
      totalUnreadGlobal > 0
        ? `(${totalUnreadGlobal}) Atendimento · Bloco Bauru`
        : "Atendimento · Bloco Bauru";
  }, [totalUnreadGlobal]);

  return (
    <div className="flex h-[var(--app-height,100dvh)] flex-col overflow-hidden bg-[#f0f2f5] text-[#111b21]">
      {/* Clean WhatsApp-Inspired Top Bar (hidden on mobile detail view to maximize vertical workspace) */}
      <header
        className={`${
          isMobileDetailOpen ? "hidden lg:flex" : "flex"
        } h-14 shrink-0 items-center justify-between gap-3 border-b border-slate-200 bg-white px-4 sm:h-15 sm:px-6 pt-safe`}
      >
        {/* Zone 1: Brand Title + Avatar */}
        <div className="flex min-w-0 items-center gap-2.5">
          <img
            src={senderAvatar}
            alt={senderName}
            className="h-8 w-8 shrink-0 rounded-full object-cover ring-1 ring-slate-200"
          />
          <span className="truncate text-base font-bold tracking-tight text-[#111b21] sm:text-lg whitespace-nowrap">
            Atendimento <span className="text-[#008069]">· Bloco Bauru</span>
          </span>
        </div>

        {/* Zone 2: Clean single-line links (Desktop) */}
        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600">
          <button
            type="button"
            onClick={() => openSettings("whatsapp")}
            className="inline-flex items-center gap-2 text-slate-700 hover:text-[#008069] hover:underline underline-offset-4 transition-colors whitespace-nowrap shrink-0"
          >
            <img
              src={senderAvatar}
              alt=""
              className="h-5 w-5 shrink-0 rounded-full object-cover ring-1 ring-[#00a884]/30"
            />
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
              atendimentos={activeAtendimentos}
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
              cloudUserEmail={cloudUser?.email ?? null}
              isSyncingCloud={isSyncingCloud}
              cloudSyncError={cloudSyncError}
              onOpenCloudSettings={() => openSettings("backup")}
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
                onUpdate={handleUpdateAtendimento}
                onUpdateSenderConfig={handleUpdateSenderConfig}
                onDelete={handleDeleteAtendimento}
                onArchive={handleArchiveAtendimento}
                onCreateFresh={handleCreateFreshAtendimento}
                onOpenPrintModalForCurrent={() => {
                  setOcrError(null);
                  setIsScreenshotModalOpen(true);
                }}
                onOpenSettings={openSettings}
                onBackMobile={() => setMobileShowDetail(false)}
                isMobileDetailOpen={isMobileDetailOpen}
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
              <Phone className="h-5 w-5 text-[#008069]" />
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
          const nextList = [rec, ...atendimentosRef.current];
          atendimentosRef.current = nextList;
          setAtendimentos(nextList);
          setSelectedId(rec.id);
          setMobileShowDetail(true);
          await saveAtendimento(rec);
          scheduleCloudSync(rec, 0);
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
        onUpdateSenderConfig={handleUpdateSenderConfig}
        directory={directory}
        onSaveDirectory={handleSaveDirectory}
        isSyncingDirectory={isSyncingDirectory}
        onSyncDirectoryUrl={(url, forceSaveMeta) =>
          syncDirectoryFromSheetUrl(url, { silent: false, forceSaveMeta })
        }
        onToggleDirectoryAutoSync={handleToggleDirectoryAutoSync}
        onDisconnectDirectoryUrl={handleDisconnectDirectoryUrl}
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
        archivedAtendimentos={archivedAtendimentos}
        onRestoreArchived={handleRestoreArchivedAtendimento}
        onDownloadArchivedJson={handleDownloadArchivedJson}
        onDownloadArchivedTxt={handleDownloadArchivedTxt}
        onDownloadAllArchived={handleDownloadAllArchived}
      />
    </div>
  );
}
