import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { onAuthStateChanged, type User as FirebaseUser } from "firebase/auth";
import {
  Archive,
  Bell,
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
  hasPastorReport,
  type AppSettings,
  type Atendimento,
  type AtendimentoProgressKey,
  type AtendimentoStatus,
  type BackupPayload,
  type ChurchDirectoryEntry,
  type ConversationMessage,
  type SenderConfig,
  type WhatsAppCloudStatus,
  type WhatsAppStatusEvent,
} from "./types";
import { safeFetchJson } from "./utils/api";
import {
  getChurchPastorsOptions,
  rankNearestChurches,
  resolvePastorContact,
} from "./utils/blocoBauruSearch";
import {
  computeDirectoryHash,
  fetchDirectoryFromSheetUrl,
} from "./utils/directorySync";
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
  phonesMatch,
} from "./utils/whatsapp";
import {
  getNotificationPermission,
  loadNotificationPrefs,
  playMessageAlertChime,
  registerNotificationServiceWorker,
  requestBrowserNotificationPermission,
  saveNotificationPrefs,
  showSystemNotification,
  triggerAlertVibration,
  unlockNotificationAudio,
  type IncomingAlertPayload,
  type NotificationPermissionState,
  type NotificationPreferences,
} from "./utils/notifications";

interface IncomingWhatsAppEvent {
  id: string;
  fromDigits: string;
  contactName?: string;
  text: string;
  timestamp: string;
  receivedAt: string;
  mediaType?: string;
  mediaId?: string;
  mediaMimeType?: string;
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

  // WhatsApp Cloud API live status
  const [cloudStatus, setCloudStatus] = useState<WhatsAppCloudStatus>({
    configured: false,
    webhookConfigured: false,
  });

  // Notifications & real-time incoming alert banner
  const [notificationPrefs, setNotificationPrefs] =
    useState<NotificationPreferences>(() => loadNotificationPrefs());
  const [notificationPermission, setNotificationPermission] =
    useState<NotificationPermissionState>(() => getNotificationPermission());
  const [incomingBanner, setIncomingBanner] =
    useState<IncomingAlertPayload | null>(null);
  const [workspaceChannelRequest, setWorkspaceChannelRequest] = useState<{
    id: number;
    channel: "person" | "pastor";
  } | null>(null);

  const notificationPrefsRef = useRef<NotificationPreferences>(notificationPrefs);
  notificationPrefsRef.current = notificationPrefs;
  const selectedIdRef = useRef<string | null>(selectedId);
  selectedIdRef.current = selectedId;
  const mobileShowDetailRef = useRef<boolean>(mobileShowDetail);
  mobileShowDetailRef.current = mobileShowDetail;
  const activeWorkspaceViewRef = useRef<{
    atendimentoId: string;
    step: number;
    mobileChannel: "person" | "pastor";
  } | null>(null);
  const seenInboxIdsRef = useRef<Set<string>>(new Set());
  const inboxArmedRef = useRef(false);
  const isRefreshingInboxRef = useRef(false);
  const lastInboxCursorRef = useRef<string>("");
  const bannerTimerRef = useRef<number | undefined>(undefined);
  const channelReqCounterRef = useRef(0);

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

  const showIncomingBanner = useCallback((alert: IncomingAlertPayload) => {
    setIncomingBanner(alert);
    if (bannerTimerRef.current !== undefined) {
      window.clearTimeout(bannerTimerRef.current);
    }
    bannerTimerRef.current = window.setTimeout(() => {
      setIncomingBanner(null);
      bannerTimerRef.current = undefined;
    }, 6500);
  }, []);

  const dispatchIncomingAlerts = useCallback(
    (alerts: IncomingAlertPayload[]) => {
      if (!alerts.length) return;
      const prefs = notificationPrefsRef.current;
      const latest = alerts[alerts.length - 1];
      const isPageVisible =
        typeof document !== "undefined" &&
        document.visibilityState === "visible";

      const isCurrentlyViewing =
        isPageVisible &&
        Boolean(latest.atendimentoId) &&
        selectedIdRef.current === latest.atendimentoId &&
        (window.innerWidth >= 1024 || mobileShowDetailRef.current);

      if (!isCurrentlyViewing) {
        showIncomingBanner(latest);
      }

      if (prefs.enabled) {
        if (prefs.soundEnabled) {
          playMessageAlertChime();
        }
        if (prefs.vibrationEnabled && (!isPageVisible || !isCurrentlyViewing)) {
          triggerAlertVibration();
        }
        if (!isPageVisible || !isCurrentlyViewing) {
          void showSystemNotification(latest, {
            vibrate: prefs.vibrationEnabled,
          });
        }
      }
    },
    [showIncomingBanner]
  );

  const applyIncomingWhatsAppEvents = useCallback(
    (events: IncomingWhatsAppEvent[], options?: { silent?: boolean }) => {
      if (!events.length) return;

      // Track newest cursor timestamp for ultra-lightweight delta polling
      let newestMs = lastInboxCursorRef.current
        ? new Date(lastInboxCursorRef.current).getTime() || 0
        : 0;
      for (const evt of events) {
        const ms = Math.max(
          new Date(evt.receivedAt).getTime() || 0,
          new Date(evt.timestamp).getTime() || 0
        );
        if (ms > newestMs) newestMs = ms;
      }
      if (newestMs > 0) {
        // 15s overlap prevents clock-skew gaps while client dedupes by message id
        lastInboxCursorRef.current = new Date(
          Math.max(0, newestMs - 15000)
        ).toISOString();
      }

      const allowAlerts = !options?.silent && inboxArmedRef.current;
      const newAlerts: IncomingAlertPayload[] = [];
      const changedRecords: Atendimento[] = [];
      const currentList = atendimentosRef.current;
      const matchedEventIds = new Set<string>();
      const newlySeenEventIds = new Set<string>();

      const nextList = currentList.map((item) => {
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

          if (!isPersonMatch && !isPastorMatch) continue;
          matchedEventIds.add(evt.id);

          const mediaUrl =
            evt.mediaId &&
            (evt.mediaType === "image" || evt.mediaType === "sticker")
              ? `/api/whatsapp/media/${encodeURIComponent(evt.mediaId)}`
              : undefined;

          if (isPersonMatch) {
            const currentThread = updatedItem.personThread ?? [];
            const existing = currentThread.find(
              (m) => m.wamid === evt.id || m.id === evt.id
            );
            if (!existing || (mediaUrl && !existing.imageDataUrl)) {
              const msg: ConversationMessage = {
                ...(existing ?? {}),
                id: evt.id,
                channel: "person",
                direction: "inbound",
                text: evt.text,
                timestamp: evt.timestamp || evt.receivedAt,
                deliveryMode: "cloud_api",
                wamid: evt.id,
                ...(mediaUrl ? { imageDataUrl: mediaUrl } : {}),
                senderLabel:
                  evt.contactName ||
                  updatedItem.personName.trim() ||
                  "Pessoa Atendida",
              };
              const isNewMsg = !existing;
              const isPageVisibleNow =
                typeof document !== "undefined" &&
                document.visibilityState === "visible";
              const isDesktopNow =
                typeof window !== "undefined" && window.innerWidth >= 1024;
              const viewNow = activeWorkspaceViewRef.current;
              const isViewingPersonChannel =
                isPageVisibleNow &&
                (isDesktopNow || mobileShowDetailRef.current) &&
                viewNow?.atendimentoId === updatedItem.id &&
                viewNow.step === 3 &&
                (isDesktopNow || viewNow.mobileChannel === "person");
              updatedItem = {
                ...updatedItem,
                updatedAt: new Date().toISOString(),
                personThread: mergeConversationThreads(currentThread, [msg]),
                unreadPersonCount: isViewingPersonChannel
                  ? 0
                  : isNewMsg
                    ? (updatedItem.unreadPersonCount ?? 0) + 1
                    : (updatedItem.unreadPersonCount ?? 0),
                status:
                  updatedItem.status === "Novo"
                    ? "Em Acolhimento"
                    : updatedItem.status,
              };
              itemChanged = true;

              if (
                allowAlerts &&
                isNewMsg &&
                !seenInboxIdsRef.current.has(evt.id) &&
                !newlySeenEventIds.has(evt.id)
              ) {
                newlySeenEventIds.add(evt.id);
                newAlerts.push({
                  id: evt.id,
                  title:
                    updatedItem.personName.trim() ||
                    evt.contactName ||
                    "Pessoa Atendida",
                  body: evt.text,
                  atendimentoId: updatedItem.id,
                  channel: "person",
                  fromDigits: evt.fromDigits,
                  contactName: evt.contactName,
                });
              }
            }
          } else if (isPastorMatch) {
            const currentThread = updatedItem.pastorThread ?? [];
            const existing = currentThread.find(
              (m) => m.wamid === evt.id || m.id === evt.id
            );
            if (!existing || (mediaUrl && !existing.imageDataUrl)) {
              const msg: ConversationMessage = {
                ...(existing ?? {}),
                id: evt.id,
                channel: "pastor",
                direction: "inbound",
                text: evt.text,
                timestamp: evt.timestamp || evt.receivedAt,
                deliveryMode: "cloud_api",
                wamid: evt.id,
                ...(mediaUrl ? { imageDataUrl: mediaUrl } : {}),
                senderLabel:
                  evt.contactName ||
                  updatedItem.selectedPastorOverride?.name ||
                  "Pastor",
              };
              const isNewMsg = !existing;
              const isPageVisibleNow =
                typeof document !== "undefined" &&
                document.visibilityState === "visible";
              const isDesktopNow =
                typeof window !== "undefined" && window.innerWidth >= 1024;
              const viewNow = activeWorkspaceViewRef.current;
              const isViewingPastorChannel =
                isPageVisibleNow &&
                (isDesktopNow || mobileShowDetailRef.current) &&
                viewNow?.atendimentoId === updatedItem.id &&
                viewNow.step === 3 &&
                (isDesktopNow || viewNow.mobileChannel === "pastor");
              const nextPastorThread = mergeConversationThreads(currentThread, [msg]);
              const candidate: Atendimento = {
                ...updatedItem,
                updatedAt: new Date().toISOString(),
                pastorThread: nextPastorThread,
                unreadPastorCount: isViewingPastorChannel
                  ? 0
                  : isNewMsg
                    ? (updatedItem.unreadPastorCount ?? 0) + 1
                    : (updatedItem.unreadPastorCount ?? 0),
              };
              if (
                candidate.status !== "Concluído" &&
                hasPastorReport(candidate)
              ) {
                candidate.status = "Concluído";
              }
              updatedItem = candidate;
              itemChanged = true;

              if (
                allowAlerts &&
                isNewMsg &&
                !seenInboxIdsRef.current.has(evt.id) &&
                !newlySeenEventIds.has(evt.id)
              ) {
                newlySeenEventIds.add(evt.id);
                newAlerts.push({
                  id: evt.id,
                  title: `Pr. ${
                    updatedItem.selectedPastorOverride?.name ||
                    updatedItem.selectedChurch?.pastorName ||
                    evt.contactName ||
                    "Pastor"
                  }`,
                  body: evt.text,
                  atendimentoId: updatedItem.id,
                  channel: "pastor",
                  fromDigits: evt.fromDigits,
                  contactName: evt.contactName,
                });
              }
            }
          }
        }

        if (itemChanged) {
          changedRecords.push(updatedItem);
          return updatedItem;
        }
        return item;
      });

      // Notify even when a new person writes before a card is created
      for (const evt of events) {
        if (!evt.id || !evt.fromDigits || !evt.text) continue;
        if (
          allowAlerts &&
          !matchedEventIds.has(evt.id) &&
          !seenInboxIdsRef.current.has(evt.id) &&
          !newlySeenEventIds.has(evt.id)
        ) {
          newlySeenEventIds.add(evt.id);
          newAlerts.push({
            id: evt.id,
            title: evt.contactName
              ? `Nova mensagem: ${evt.contactName}`
              : `Nova mensagem (+${evt.fromDigits})`,
            body: evt.text,
            fromDigits: evt.fromDigits,
            contactName: evt.contactName,
          });
        }
        seenInboxIdsRef.current.add(evt.id);
      }

      if (changedRecords.length > 0) {
        atendimentosRef.current = nextList;
        setAtendimentos(nextList);
        void saveAtendimentosBatch(changedRecords);
        for (const rec of changedRecords) {
          scheduleCloudSync(rec, 300);
        }
      }

      if (newAlerts.length > 0) {
        dispatchIncomingAlerts(newAlerts);
      }
    },
    [dispatchIncomingAlerts, scheduleCloudSync]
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

      const currentList = atendimentosRef.current;
      let anyModified = false;
      const nextList = currentList.map((item) => {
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

      if (anyModified) {
        atendimentosRef.current = nextList;
        setAtendimentos(nextList);
      }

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
      atendimentosRef.current = syncedAtendimentos;
      setAtendimentos(syncedAtendimentos);
      setDirectory(loadedDir);
      setSettings(data.settings);
      const firstActive = syncedAtendimentos.find((a) => !a.archived);
      if (firstActive) {
        setSelectedId(firstActive.id);
      }
      setIsLoaded(true);

      // Register SW quietly if browser permission is already granted
      if (getNotificationPermission() === "granted") {
        void registerNotificationServiceWorker();
      }

      // Fetch WhatsApp Cloud status & persisted inbox replies / delivery statuses
      const [statusRes, inboxRes] = await Promise.all([
        safeFetchJson<WhatsAppCloudStatus>("/api/whatsapp/status", {
          cache: "no-store",
        }),
        safeFetchJson<{
          messages?: IncomingWhatsAppEvent[];
          statuses?: WhatsAppStatusEvent[];
        }>("/api/whatsapp/inbox", { cache: "no-store" }),
      ]);
      if (!active) return;
      if (statusRes.ok && typeof statusRes.data.configured === "boolean") {
        setCloudStatus(statusRes.data);
      }
      if (inboxRes.ok && Array.isArray(inboxRes.data.messages)) {
        // Hydrate history silently so boot never spams old notifications
        applyIncomingWhatsAppEvents(inboxRes.data.messages, { silent: true });
      }
      if (inboxRes.ok && Array.isArray(inboxRes.data.statuses)) {
        applyWhatsAppStatusEvents(inboxRes.data.statuses);
      }
      inboxArmedRef.current = true;
    });
    return () => {
      active = false;
    };
  }, [applyIncomingWhatsAppEvents, applyWhatsAppStatusEvents]);

  const refreshWhatsAppInbox = useCallback(
    async (options?: { full?: boolean }) => {
      if (isRefreshingInboxRef.current) return;
      isRefreshingInboxRef.current = true;
      try {
        const useSince = !options?.full && Boolean(lastInboxCursorRef.current);
        const query = useSince
          ? `?since=${encodeURIComponent(lastInboxCursorRef.current)}`
          : "";
        const inboxRes = await safeFetchJson<{
          messages?: IncomingWhatsAppEvent[];
          statuses?: WhatsAppStatusEvent[];
        }>(`/api/whatsapp/inbox${query}`, {
          cache: "no-store",
          timeoutMs: 12000,
        });
        if (inboxRes.ok && Array.isArray(inboxRes.data.messages)) {
          applyIncomingWhatsAppEvents(inboxRes.data.messages);
        }
        if (inboxRes.ok && Array.isArray(inboxRes.data.statuses)) {
          applyWhatsAppStatusEvents(inboxRes.data.statuses);
        }
      } finally {
        isRefreshingInboxRef.current = false;
      }
    },
    [applyIncomingWhatsAppEvents, applyWhatsAppStatusEvents]
  );

  // Real-time SSE stream (<50ms) + fast 2s delta polling fallback + instant focus/visibility sync
  useEffect(() => {
    if (!isLoaded) return;
    let es: EventSource | null = null;
    let mode: "unknown" | "sse" | "poll" = "unknown";
    let pollTimer: number | undefined;

    const schedulePolling = () => {
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      const isVisible =
        typeof document === "undefined" ||
        document.visibilityState === "visible";
      // Fast 2s polling when visible (in serverless poll mode), 4s safety-net when SSE is live, 5s when hidden
      const intervalMs = !isVisible ? 5000 : mode === "sse" ? 4000 : 2000;
      pollTimer = window.setInterval(() => {
        void refreshWhatsAppInbox();
      }, intervalMs);
    };

    if (typeof EventSource !== "undefined") {
      es = new EventSource("/api/whatsapp/stream");
      es.addEventListener("mode", (ev) => {
        const nextMode = String((ev as MessageEvent).data ?? "").trim();
        if (nextMode === "poll") {
          mode = "poll";
          // Stop EventSource so Vercel serverless never wastes reconnect cycles
          es?.close();
          es = null;
          schedulePolling();
        } else if (nextMode === "sse") {
          mode = "sse";
          schedulePolling();
        }
      });
      es.onopen = () => {
        void refreshWhatsAppInbox();
      };
      es.onmessage = (event) => {
        try {
          const parsed = JSON.parse(event.data) as Record<string, unknown>;
          if (!parsed) return;
          if (
            parsed.eventType === "status" &&
            typeof parsed.wamid === "string"
          ) {
            applyWhatsAppStatusEvents([
              parsed as unknown as WhatsAppStatusEvent,
            ]);
          } else if (typeof parsed.id === "string") {
            applyIncomingWhatsAppEvents([
              parsed as unknown as IncomingWhatsAppEvent,
            ]);
          }
        } catch {
          // ignore malformed SSE payloads
        }
      };
    }

    schedulePolling();

    const handleVisibilityChange = () => {
      schedulePolling();
      if (document.visibilityState === "visible") {
        void refreshWhatsAppInbox();
      }
    };
    const handleFocusOrOnline = () => {
      void refreshWhatsAppInbox();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocusOrOnline);
    window.addEventListener("online", handleFocusOrOnline);

    return () => {
      es?.close();
      if (pollTimer !== undefined) window.clearInterval(pollTimer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocusOrOnline);
      window.removeEventListener("online", handleFocusOrOnline);
    };
  }, [
    isLoaded,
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
    const nextList = [fresh, ...atendimentosRef.current];
    atendimentosRef.current = nextList;
    setAtendimentos(nextList);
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

  const handleViewingChannelChange = useCallback(
    (info: {
      atendimentoId: string;
      step: number;
      mobileChannel: "person" | "pastor";
    }) => {
      activeWorkspaceViewRef.current = info;
    },
    []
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
    URL.revokeObjectURL(url);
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
    const isRestoreOfficial = label === BLOCO_BAURU_DIRECTORY_LABEL;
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
    setSelectedId(restored.atendimentos.find((a) => !a.archived)?.id ?? null);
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
  const totalUnreadGlobal = activeAtendimentos.reduce(
    (sum, item) =>
      sum + (item.unreadPersonCount ?? 0) + (item.unreadPastorCount ?? 0),
    0
  );

  // Update browser tab title with live unread count
  useEffect(() => {
    document.title =
      totalUnreadGlobal > 0
        ? `(${totalUnreadGlobal}) Atendimento · Bloco Bauru`
        : "Atendimento · Bloco Bauru";
  }, [totalUnreadGlobal]);

  const handleUpdateNotificationPrefs = useCallback(
    (next: NotificationPreferences) => {
      setNotificationPrefs(next);
      saveNotificationPrefs(next);
    },
    []
  );

  const handleToggleNotificationsQuick = useCallback(async () => {
    unlockNotificationAudio();
    if (notificationPrefs.enabled && notificationPermission === "granted") {
      handleUpdateNotificationPrefs({ ...notificationPrefs, enabled: false });
      return;
    }
    const perm = await requestBrowserNotificationPermission();
    setNotificationPermission(perm);
    if (perm === "granted") {
      const next: NotificationPreferences = {
        ...notificationPrefs,
        enabled: true,
      };
      handleUpdateNotificationPrefs(next);
      if (next.soundEnabled) playMessageAlertChime();
      showIncomingBanner({
        id: `notif-on-${Date.now()}`,
        title: "Notificações ativadas",
        body: "Você será avisado assim que uma nova mensagem chegar.",
      });
    } else if (perm === "denied") {
      openSettings("whatsapp");
      showIncomingBanner({
        id: `notif-denied-${Date.now()}`,
        title: "Permissão bloqueada no navegador",
        body: "Ative as notificações nas configurações do navegador/celular.",
      });
    } else {
      // Fallback: enable in-app sound & banner even where OS Notification API is unsupported
      const next: NotificationPreferences = {
        ...notificationPrefs,
        enabled: true,
      };
      handleUpdateNotificationPrefs(next);
      if (next.soundEnabled) playMessageAlertChime();
      showIncomingBanner({
        id: `notif-inapp-${Date.now()}`,
        title: "Alertas no app ativados",
        body: "Você receberá banner e som assim que uma mensagem chegar.",
      });
    }
  }, [
    handleUpdateNotificationPrefs,
    notificationPermission,
    notificationPrefs,
    showIncomingBanner,
  ]);

  const handleTestNotification = useCallback(async () => {
    unlockNotificationAudio();
    const perm = await requestBrowserNotificationPermission();
    setNotificationPermission(perm);
    if (notificationPrefs.soundEnabled) playMessageAlertChime();
    if (notificationPrefs.vibrationEnabled) triggerAlertVibration();
    if (perm === "granted") {
      await showSystemNotification(
        {
          id: `test-${Date.now()}`,
          title: "Teste · Atendimento Bloco Bauru",
          body: "As notificações de novas mensagens estão funcionando!",
        },
        { vibrate: notificationPrefs.vibrationEnabled }
      );
    }
    showIncomingBanner({
      id: `test-banner-${Date.now()}`,
      title: "Teste de notificação",
      body:
        perm === "granted"
          ? "Notificação enviada ao aparelho com sucesso."
          : "Alerta no app ativo. Permita notificações no navegador para avisos fora do app.",
    });
  }, [notificationPrefs, showIncomingBanner]);

  const openAlertConversation = useCallback(
    async (data: {
      atendimentoId?: string | null;
      channel?: "person" | "pastor" | null;
      fromDigits?: string | null;
      contactName?: string | null;
    }) => {
      setIncomingBanner(null);
      if (data.atendimentoId) {
        const target = atendimentosRef.current.find(
          (a) => a.id === data.atendimentoId
        );
        if (target) {
          setSelectedId(target.id);
          setMobileShowDetail(true);
          if (target.activeStep !== 3) {
            const updated: Atendimento = {
              ...target,
              activeStep: 3,
              updatedAt: new Date().toISOString(),
            };
            atendimentosRef.current = atendimentosRef.current.map((a) =>
              a.id === updated.id ? updated : a
            );
            setAtendimentos(atendimentosRef.current);
            void saveAtendimento(updated);
          }
          channelReqCounterRef.current += 1;
          setWorkspaceChannelRequest({
            id: channelReqCounterRef.current,
            channel: data.channel === "pastor" ? "pastor" : "person",
          });
          return;
        }
      }
      if (data.fromDigits) {
        const formatted = formatPhoneMask(
          data.fromDigits.startsWith("55") && data.fromDigits.length >= 12
            ? data.fromDigits.slice(2)
            : data.fromDigits
        );
        const rec = buildFreshAtendimento({
          name: data.contactName ?? "",
          phone: formatted,
        });
        rec.activeStep = 3;
        const next = [rec, ...atendimentosRef.current];
        atendimentosRef.current = next;
        setAtendimentos(next);
        setSelectedId(rec.id);
        setMobileShowDetail(true);
        await saveAtendimento(rec);
        void refreshWhatsAppInbox({ full: true });
      }
    },
    [buildFreshAtendimento, refreshWhatsAppInbox]
  );

  // Listen to notification click events from Service Worker & desktop Notification fallback
  useEffect(() => {
    const handleSwMessage = (event: MessageEvent) => {
      const data = event.data as Record<string, unknown> | undefined;
      if (data?.type === "OPEN_ATENDIMENTO") {
        void openAlertConversation({
          atendimentoId:
            typeof data.atendimentoId === "string" ? data.atendimentoId : null,
          channel:
            data.channel === "person" || data.channel === "pastor"
              ? data.channel
              : null,
          fromDigits:
            typeof data.fromDigits === "string" ? data.fromDigits : null,
          contactName:
            typeof data.contactName === "string" ? data.contactName : null,
        });
      }
    };
    const handleFallbackClick = (event: Event) => {
      const detail = (event as CustomEvent).detail as
        | Record<string, unknown>
        | undefined;
      if (!detail) return;
      void openAlertConversation({
        atendimentoId:
          typeof detail.atendimentoId === "string"
            ? detail.atendimentoId
            : null,
        channel:
          detail.channel === "person" || detail.channel === "pastor"
            ? detail.channel
            : null,
        fromDigits:
          typeof detail.fromDigits === "string" ? detail.fromDigits : null,
        contactName:
          typeof detail.contactName === "string" ? detail.contactName : null,
      });
    };

    if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
      navigator.serviceWorker.addEventListener("message", handleSwMessage);
    }
    window.addEventListener(
      "atendimento-notification-click",
      handleFallbackClick
    );
    return () => {
      if (typeof navigator !== "undefined" && "serviceWorker" in navigator) {
        navigator.serviceWorker.removeEventListener("message", handleSwMessage);
      }
      window.removeEventListener(
        "atendimento-notification-click",
        handleFallbackClick
      );
      if (bannerTimerRef.current !== undefined) {
        window.clearTimeout(bannerTimerRef.current);
      }
    };
  }, [openAlertConversation]);

  return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-[#f0f2f5] text-[#111b21]">
      {/* Incoming Message Floating Notification Banner (tap to open exact chat) */}
      {incomingBanner && (
        <div className="fixed left-3 right-3 top-3 z-50 mx-auto flex max-w-md items-start gap-3 rounded-2xl border border-[#00a884]/30 bg-white/95 p-3 shadow-lg backdrop-blur-md">
          <button
            type="button"
            onClick={() =>
              void openAlertConversation({
                atendimentoId: incomingBanner.atendimentoId,
                channel: incomingBanner.channel,
                fromDigits: incomingBanner.fromDigits,
                contactName: incomingBanner.contactName,
              })
            }
            className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
          >
            <div className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-[#e7fce3] text-[#008069]">
              <Bell className="h-4 w-4" />
            </div>
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-bold text-[#111b21]">
                {incomingBanner.title}
              </p>
              <p className="line-clamp-2 text-xs text-[#54656f]">
                {incomingBanner.body}
              </p>
              {(incomingBanner.atendimentoId || incomingBanner.fromDigits) && (
                <p className="mt-0.5 text-[11px] font-semibold text-[#008069]">
                  {incomingBanner.atendimentoId
                    ? "Toque para responder agora"
                    : "Toque para abrir atendimento"}
                </p>
              )}
            </div>
          </button>
          <button
            type="button"
            onClick={() => setIncomingBanner(null)}
            className="rounded-lg p-1 text-[#667781] hover:bg-[#f0f2f5]"
            aria-label="Fechar notificação"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}
      {/* Clean WhatsApp-Inspired Top Bar (hidden on mobile detail view to maximize vertical workspace) */}
      <header
        className={`${
          isMobileDetailOpen ? "hidden lg:flex" : "flex"
        } h-14 shrink-0 items-center justify-between gap-4 border-b border-slate-200 bg-white px-4 sm:h-15 sm:px-6 pt-safe`}
      >
        {/* Zone 1: Single-line Brand Title */}
        <span className="truncate text-base font-bold tracking-tight text-[#111b21] sm:text-lg whitespace-nowrap shrink-0">
          Atendimento <span className="text-[#008069]">· Bloco Bauru</span>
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
              notificationsEnabled={notificationPrefs.enabled}
              notificationPermission={notificationPermission}
              onToggleNotifications={() => void handleToggleNotificationsQuick()}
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
                cloudStatus={cloudStatus}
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
                onRefreshInbox={() => refreshWhatsAppInbox({ full: true })}
                onBackMobile={() => setMobileShowDetail(false)}
                channelRequest={workspaceChannelRequest}
                onViewingChannelChange={handleViewingChannelChange}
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
        cloudStatus={cloudStatus}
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
        notificationPrefs={notificationPrefs}
        notificationPermission={notificationPermission}
        onUpdateNotificationPrefs={handleUpdateNotificationPrefs}
        onToggleNotifications={handleToggleNotificationsQuick}
        onTestNotification={handleTestNotification}
      />
    </div>
  );
}
