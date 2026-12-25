import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  Timestamp,
  updateDoc,
  where,
  writeBatch,
} from "firebase/firestore";
import { db, handleFirestoreError, OperationType } from "../firebase";
import type {
  Atendimento,
  AtendimentoStatus,
  ChurchDirectoryEntry,
  ConversationMessage,
  MessageDeliveryStatus,
  WorkflowStep,
} from "../types";

export const CONVERSATION_RETENTION_DAYS = 365;
const RETENTION_MS = CONVERSATION_RETENTION_DAYS * 24 * 60 * 60 * 1000;

const DELIVERY_RANK: Record<MessageDeliveryStatus, number> = {
  accepted: 1,
  sent: 2,
  delivered: 3,
  read: 4,
  failed: 5,
};

const VALID_STATUSES: AtendimentoStatus[] = [
  "Novo",
  "Em Acolhimento",
  "Igreja Definida",
  "Pastor Acionado",
  "Concluído",
];

function fnv1aHash(str: string): string {
  let hash = 2166136261;
  for (let i = 0; i < str.length; i += 1) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

export function sanitizeFirestoreId(raw: string): string {
  const trimmed = raw.trim();
  const isClean =
    trimmed.length >= 1 &&
    trimmed.length <= 120 &&
    /^[a-zA-Z0-9_-]+$/.test(trimmed);
  if (isClean) return trimmed;
  const cleaned = trimmed.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 96) || "id";
  return `${cleaned}_${fnv1aHash(trimmed)}`;
}

function clampStr(value: string | undefined, maxLen: number): string {
  return (value ?? "").slice(0, maxLen);
}

function toIsoStringSafe(value: unknown, fallback: string): string {
  if (typeof value === "string" && value.length >= 10) return value;
  if (value instanceof Timestamp) return value.toDate().toISOString();
  return fallback;
}

export function isOlderThanRetention(
  record: Atendimento,
  days = CONVERSATION_RETENTION_DAYS
): boolean {
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;
  const latestActivity = getRecordLatestTimestampMs(record);
  return latestActivity > 0 && latestActivity < cutoff;
}

export function getRecordLatestTimestampMs(record: Atendimento): number {
  let maxMs =
    new Date(record.updatedAt).getTime() ||
    new Date(record.createdAt).getTime() ||
    0;
  for (const m of [...(record.personThread ?? []), ...(record.pastorThread ?? [])]) {
    const ms = new Date(m.timestamp).getTime() || 0;
    if (ms > maxMs) maxMs = ms;
  }
  return maxMs;
}

interface CloudAtendimentoDoc {
  ownerId: string;
  personName: string;
  personPhone: string;
  personCity: string;
  personNeighborhood: string;
  personAddress: string;
  personCep: string;
  personLocationQuery: string;
  initialSummary: string;
  status: AtendimentoStatus;
  activeStep: WorkflowStep;
  churchId?: string;
  churchName?: string;
  churchCity?: string;
  churchFullAddress?: string;
  pastorName?: string;
  pastorPhone?: string;
  personMessage: string;
  pastorMessage: string;
  rawConversationText: string;
  organizedSummary: string;
  formattedWhatsappReport: string;
  unreadPersonCount: number;
  unreadPastorCount: number;
  retentionDays: number;
  archived?: boolean;
  archivedAt?: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

interface CloudMessageDoc {
  ownerId: string;
  atendimentoId: string;
  channel: "person" | "pastor";
  direction: "outbound" | "inbound";
  text: string;
  deliveryMode: "cloud_api" | "whatsapp_business" | "manual_log";
  deliveryStatus?: MessageDeliveryStatus;
  deliveryError?: string;
  deliveryErrorCode?: number;
  wamid?: string;
  recipientWaId?: string;
  senderLabel?: string;
  sentAtIso: string;
  createdAt?: unknown;
  updatedAt?: unknown;
}

function buildAtendimentoPayload(
  record: Atendimento,
  ownerId: string,
  includeCreatedAt: boolean
): CloudAtendimentoDoc {
  const status: AtendimentoStatus = VALID_STATUSES.includes(record.status)
    ? record.status
    : "Novo";
  const activeStep: WorkflowStep =
    record.activeStep === 1 ||
    record.activeStep === 2 ||
    record.activeStep === 3 ||
    record.activeStep === 4
      ? record.activeStep
      : 1;

  const payload: CloudAtendimentoDoc = {
    ownerId,
    personName: clampStr(record.personName, 160),
    personPhone: clampStr(record.personPhone, 40),
    personCity: clampStr(record.personCity, 120),
    personNeighborhood: clampStr(record.personNeighborhood, 120),
    personAddress: clampStr(record.personAddress, 260),
    personCep: clampStr(record.personCep, 20),
    personLocationQuery: clampStr(record.personLocationQuery, 260),
    initialSummary: clampStr(record.initialSummary, 4000),
    status,
    activeStep,
    personMessage: clampStr(record.personMessage, 4000),
    pastorMessage: clampStr(record.pastorMessage, 4000),
    rawConversationText: clampStr(record.rawConversationText, 8000),
    organizedSummary: clampStr(record.organizedSummary, 4000),
    formattedWhatsappReport: clampStr(record.formattedWhatsappReport, 8000),
    unreadPersonCount: Math.max(0, Math.min(100000, Math.floor(record.unreadPersonCount ?? 0))),
    unreadPastorCount: Math.max(0, Math.min(100000, Math.floor(record.unreadPastorCount ?? 0))),
    retentionDays: CONVERSATION_RETENTION_DAYS,
    archived: Boolean(record.archived),
    ...(record.archived && record.archivedAt
      ? { archivedAt: clampStr(record.archivedAt, 40) }
      : {}),
    updatedAt: serverTimestamp(),
  };

  if (includeCreatedAt) {
    payload.createdAt = serverTimestamp();
  }

  if (record.selectedChurch?.id) {
    payload.churchId = clampStr(record.selectedChurch.id, 120);
  }
  if (record.selectedChurch?.church) {
    payload.churchName = clampStr(record.selectedChurch.church, 200);
  }
  if (record.selectedChurch?.city) {
    payload.churchCity = clampStr(record.selectedChurch.city, 120);
  }
  if (record.selectedChurch?.fullAddress) {
    payload.churchFullAddress = clampStr(record.selectedChurch.fullAddress, 300);
  }

  const pastorName =
    record.selectedPastorOverride?.name || record.selectedChurch?.pastorName;
  const pastorPhone =
    record.selectedPastorOverride?.phone || record.selectedChurch?.pastorPhone;
  if (pastorName) payload.pastorName = clampStr(pastorName, 160);
  if (pastorPhone) payload.pastorPhone = clampStr(pastorPhone, 40);

  return payload;
}

function buildMessageCreatePayload(
  msg: ConversationMessage,
  atendimentoDocId: string,
  ownerId: string
): CloudMessageDoc {
  const safeText = clampStr(msg.text?.trim() || "[Mensagem sem texto]", 4096);
  const safeSentAt = clampStr(
    msg.timestamp && msg.timestamp.length >= 10
      ? msg.timestamp
      : new Date().toISOString(),
    40
  );

  const payload: CloudMessageDoc = {
    ownerId,
    atendimentoId: atendimentoDocId,
    channel: msg.channel === "pastor" ? "pastor" : "person",
    direction: msg.direction === "inbound" ? "inbound" : "outbound",
    text: safeText,
    deliveryMode:
      msg.deliveryMode === "cloud_api" ||
      msg.deliveryMode === "whatsapp_business" ||
      msg.deliveryMode === "manual_log"
        ? msg.deliveryMode
        : "manual_log",
    sentAtIso: safeSentAt,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
  };

  if (
    msg.deliveryStatus === "accepted" ||
    msg.deliveryStatus === "sent" ||
    msg.deliveryStatus === "delivered" ||
    msg.deliveryStatus === "read" ||
    msg.deliveryStatus === "failed"
  ) {
    payload.deliveryStatus = msg.deliveryStatus;
  }
  if (msg.deliveryError) {
    payload.deliveryError = clampStr(msg.deliveryError, 600);
  }
  if (
    typeof msg.deliveryErrorCode === "number" &&
    Number.isFinite(msg.deliveryErrorCode) &&
    msg.deliveryErrorCode >= 0
  ) {
    payload.deliveryErrorCode = Math.min(
      9999999,
      Math.floor(msg.deliveryErrorCode)
    );
  }
  if (msg.wamid) {
    payload.wamid = clampStr(msg.wamid, 200);
  }
  if (msg.recipientWaId) {
    payload.recipientWaId = clampStr(msg.recipientWaId, 40);
  }
  if (msg.senderLabel) {
    payload.senderLabel = clampStr(msg.senderLabel, 120);
  }

  return payload;
}

// Track which docs and message status hashes have already been synced this session
const syncedAtendimentoIds = new Set<string>();
const syncedMessageState = new Map<string, string>();

export function resetCloudSyncCache(): void {
  syncedAtendimentoIds.clear();
  syncedMessageState.clear();
}

export function isAtendimentoSyncedInCloud(atendimentoId: string): boolean {
  return syncedAtendimentoIds.has(sanitizeFirestoreId(atendimentoId));
}

export async function syncAtendimentoToCloud(
  userId: string,
  record: Atendimento
): Promise<void> {
  const safeAtendId = sanitizeFirestoreId(record.id);
  const atendPath = `users/${userId}/atendimentos/${safeAtendId}`;
  const atendRef = doc(db, "users", userId, "atendimentos", safeAtendId);

  try {
    let existsRemote = syncedAtendimentoIds.has(safeAtendId);
    if (!existsRemote) {
      const snap = await getDoc(atendRef);
      existsRemote = snap.exists();
      if (existsRemote) syncedAtendimentoIds.add(safeAtendId);
    }

    if (existsRemote) {
      try {
        await updateDoc(
          atendRef,
          buildAtendimentoPayload(record, userId, false) as unknown as Record<string, unknown>
        );
      } catch (updateErr) {
        const msg = updateErr instanceof Error ? updateErr.message : String(updateErr);
        if (msg.includes("not-found") || msg.includes("No document to update")) {
          await setDoc(
            atendRef,
            buildAtendimentoPayload(record, userId, true) as unknown as Record<string, unknown>
          );
          syncedAtendimentoIds.add(safeAtendId);
        } else {
          throw updateErr;
        }
      }
    } else {
      await setDoc(
        atendRef,
        buildAtendimentoPayload(record, userId, true) as unknown as Record<string, unknown>
      );
      syncedAtendimentoIds.add(safeAtendId);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, atendPath);
  }

  // Sync messages subcollection (person + pastor)
  const allMessages = [
    ...(record.personThread ?? []),
    ...(record.pastorThread ?? []),
  ];
  let firstMsgError: unknown = null;
  for (const msg of allMessages) {
    if (!msg.text?.trim() && !msg.imageDataUrl) continue;
    const safeMsgId = sanitizeFirestoreId(msg.wamid || msg.id);
    const cacheKey = `${safeAtendId}/${safeMsgId}`;
    const fingerprint = `${msg.deliveryStatus ?? ""}|${msg.deliveryError ?? ""}|${msg.deliveryErrorCode ?? ""}|${msg.recipientWaId ?? ""}`;
    if (syncedMessageState.get(cacheKey) === fingerprint) continue;

    const msgPath = `users/${userId}/atendimentos/${safeAtendId}/messages/${safeMsgId}`;
    const msgRef = doc(
      db,
      "users",
      userId,
      "atendimentos",
      safeAtendId,
      "messages",
      safeMsgId
    );
    try {
      const clampedCode =
        typeof msg.deliveryErrorCode === "number" &&
        Number.isFinite(msg.deliveryErrorCode) &&
        msg.deliveryErrorCode >= 0
          ? Math.min(9999999, Math.floor(msg.deliveryErrorCode))
          : undefined;
      const updatePatch = {
        ...(msg.deliveryStatus ? { deliveryStatus: msg.deliveryStatus } : {}),
        ...(msg.deliveryError ? { deliveryError: clampStr(msg.deliveryError, 600) } : {}),
        ...(clampedCode !== undefined ? { deliveryErrorCode: clampedCode } : {}),
        ...(msg.recipientWaId ? { recipientWaId: clampStr(msg.recipientWaId, 40) } : {}),
        updatedAt: serverTimestamp(),
      };
      const alreadySynced = syncedMessageState.has(cacheKey);
      if (alreadySynced) {
        await updateDoc(msgRef, updatePatch);
      } else {
        const snap = await getDoc(msgRef);
        if (snap.exists()) {
          await updateDoc(msgRef, updatePatch);
        } else {
          await setDoc(
            msgRef,
            buildMessageCreatePayload(msg, safeAtendId, userId) as unknown as Record<string, unknown>
          );
        }
      }
      syncedMessageState.set(cacheKey, fingerprint);
    } catch (err) {
      try {
        handleFirestoreError(err, OperationType.WRITE, msgPath);
      } catch (wrapped) {
        if (!firstMsgError) firstMsgError = wrapped;
      }
    }
  }
  if (firstMsgError) {
    throw firstMsgError;
  }
}

export async function loadCloudAtendimentos(
  userId: string,
  directory: ChurchDirectoryEntry[]
): Promise<Atendimento[]> {
  const atendColPath = `users/${userId}/atendimentos`;
  const cutoffMs = Date.now() - RETENTION_MS;
  let atendDocs;
  try {
    const q = query(
      collection(db, "users", userId, "atendimentos"),
      where("ownerId", "==", userId),
      limit(150)
    );
    atendDocs = await getDocs(q);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, atendColPath);
  }

  const results: Atendimento[] = [];

  for (const docSnap of atendDocs.docs) {
    const data = docSnap.data() as CloudAtendimentoDoc;
    const safeAtendId = docSnap.id;
    syncedAtendimentoIds.add(safeAtendId);

    const createdAtIso = toIsoStringSafe(
      data.createdAt,
      new Date().toISOString()
    );
    const updatedAtIso = toIsoStringSafe(data.updatedAt, createdAtIso);

    // Load messages subcollection bounded to 250 per atendimento
    const msgColPath = `users/${userId}/atendimentos/${safeAtendId}/messages`;
    const personThread: ConversationMessage[] = [];
    const pastorThread: ConversationMessage[] = [];

    try {
      const msgQuery = query(
        collection(db, "users", userId, "atendimentos", safeAtendId, "messages"),
        where("ownerId", "==", userId),
        limit(250)
      );
      const msgSnaps = await getDocs(msgQuery);
      for (const mSnap of msgSnaps.docs) {
        const m = mSnap.data() as CloudMessageDoc;
        const convMsg: ConversationMessage = {
          id: m.wamid || mSnap.id,
          channel: m.channel,
          direction: m.direction,
          text: m.text,
          timestamp: m.sentAtIso || toIsoStringSafe(m.createdAt, createdAtIso),
          deliveryMode: m.deliveryMode,
          ...(m.deliveryStatus ? { deliveryStatus: m.deliveryStatus } : {}),
          ...(m.deliveryError ? { deliveryError: m.deliveryError } : {}),
          ...(typeof m.deliveryErrorCode === "number"
            ? { deliveryErrorCode: m.deliveryErrorCode }
            : {}),
          ...(m.wamid ? { wamid: m.wamid } : {}),
          ...(m.recipientWaId ? { recipientWaId: m.recipientWaId } : {}),
          ...(m.senderLabel ? { senderLabel: m.senderLabel } : {}),
        };
        const cacheKey = `${safeAtendId}/${mSnap.id}`;
        const fp = `${m.deliveryStatus ?? ""}|${m.deliveryError ?? ""}|${m.deliveryErrorCode ?? ""}|${m.recipientWaId ?? ""}`;
        syncedMessageState.set(cacheKey, fp);

        if (convMsg.channel === "pastor") {
          pastorThread.push(convMsg);
        } else {
          personThread.push(convMsg);
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, msgColPath);
    }

    const sortAsc = (a: ConversationMessage, b: ConversationMessage) =>
      (new Date(a.timestamp).getTime() || 0) -
      (new Date(b.timestamp).getTime() || 0);
    personThread.sort(sortAsc);
    pastorThread.sort(sortAsc);

    const matchedChurch = resolveCloudChurch(data, directory);
    const pastorOverride = resolveCloudPastorOverride(data, matchedChurch);

    const record: Atendimento = {
      id: safeAtendId,
      createdAt: createdAtIso,
      updatedAt: updatedAtIso,
      status: data.status,
      activeStep: data.activeStep,
      personName: data.personName,
      personPhone: data.personPhone,
      personCity: data.personCity,
      personNeighborhood: data.personNeighborhood,
      personAddress: data.personAddress,
      personCep: data.personCep,
      personLocationQuery: data.personLocationQuery,
      initialSummary: data.initialSummary,
      selectedChurch: matchedChurch,
      ...(pastorOverride ? { selectedPastorOverride: pastorOverride } : {}),
      personMessage: data.personMessage,
      pastorMessage: data.pastorMessage,
      rawConversationText: data.rawConversationText,
      organizedSummary: data.organizedSummary,
      formattedWhatsappReport: data.formattedWhatsappReport,
      unreadPersonCount: data.unreadPersonCount,
      unreadPastorCount: data.unreadPastorCount,
      ...(data.archived ? { archived: true } : { archived: false }),
      ...(data.archivedAt ? { archivedAt: data.archivedAt } : {}),
      personThread,
      pastorThread,
    };

    // Always include records within at least 90 days (and keep older ones visible until manually pruned)
    if (getRecordLatestTimestampMs(record) >= cutoffMs || results.length < 150) {
      results.push(record);
    }
  }

  results.sort(
    (a, b) => getRecordLatestTimestampMs(b) - getRecordLatestTimestampMs(a)
  );
  return results;
}

function mergeThreads(
  localThread: ConversationMessage[] = [],
  cloudThread: ConversationMessage[] = []
): ConversationMessage[] {
  const byKey = new Map<string, ConversationMessage>();
  const keyOf = (m: ConversationMessage) => m.wamid || m.id;

  for (const m of [...cloudThread, ...localThread]) {
    const key = keyOf(m);
    const prev = byKey.get(key);
    if (!prev) {
      byKey.set(key, m);
      continue;
    }
    const prevRank = prev.deliveryStatus ? DELIVERY_RANK[prev.deliveryStatus] : 0;
    const nextRank = m.deliveryStatus ? DELIVERY_RANK[m.deliveryStatus] : 0;
    const winner = nextRank >= prevRank ? m : prev;
    byKey.set(key, {
      ...prev,
      ...winner,
      imageDataUrl: m.imageDataUrl || prev.imageDataUrl,
    });
  }

  return Array.from(byKey.values()).sort(
    (a, b) =>
      (new Date(a.timestamp).getTime() || 0) -
      (new Date(b.timestamp).getTime() || 0)
  );
}

export function mergeLocalAndCloudAtendimentos(
  localList: Atendimento[],
  cloudList: Atendimento[]
): { merged: Atendimento[]; needsUpload: Atendimento[] } {
  const byId = new Map<string, Atendimento>();
  const cloudById = new Map<string, Atendimento>();
  for (const c of cloudList) {
    cloudById.set(sanitizeFirestoreId(c.id), c);
    byId.set(sanitizeFirestoreId(c.id), c);
  }

  const needsUpload: Atendimento[] = [];

  for (const loc of localList) {
    const safeId = sanitizeFirestoreId(loc.id);
    const cloud = cloudById.get(safeId);
    if (!cloud) {
      byId.set(safeId, loc);
      needsUpload.push(loc);
      continue;
    }

    const locMs = new Date(loc.updatedAt).getTime() || 0;
    const cloudMs = new Date(cloud.updatedAt).getTime() || 0;
    const base = locMs >= cloudMs ? loc : cloud;

    const mergedPerson = mergeThreads(loc.personThread, cloud.personThread);
    const mergedPastor = mergeThreads(loc.pastorThread, cloud.pastorThread);

    const mergedItem: Atendimento = {
      ...cloud,
      ...base,
      id: loc.id,
      screenshotDataUrl: loc.screenshotDataUrl,
      screenshotFileName: loc.screenshotFileName,
      reportScreenshotDataUrl: loc.reportScreenshotDataUrl,
      reportScreenshotFileName: loc.reportScreenshotFileName,
      selectedChurch:
        base.selectedChurch || cloud.selectedChurch || loc.selectedChurch,
      selectedPastorOverride:
        base.selectedPastorOverride ||
        cloud.selectedPastorOverride ||
        loc.selectedPastorOverride,
      personThread: mergedPerson,
      pastorThread: mergedPastor,
    };

    byId.set(safeId, mergedItem);

    const localHasNewerMessages =
      mergedPerson.length > (cloud.personThread?.length ?? 0) ||
      mergedPastor.length > (cloud.pastorThread?.length ?? 0);
    if (locMs > cloudMs || localHasNewerMessages) {
      needsUpload.push(mergedItem);
    }
  }

  const merged = Array.from(byId.values()).sort(
    (a, b) => getRecordLatestTimestampMs(b) - getRecordLatestTimestampMs(a)
  );
  return { merged, needsUpload };
}

export async function deleteCloudAtendimento(
  userId: string,
  atendimentoId: string
): Promise<void> {
  const safeAtendId = sanitizeFirestoreId(atendimentoId);
  const atendPath = `users/${userId}/atendimentos/${safeAtendId}`;
  try {
    const msgQuery = query(
      collection(db, "users", userId, "atendimentos", safeAtendId, "messages"),
      where("ownerId", "==", userId),
      limit(400)
    );
    const msgSnaps = await getDocs(msgQuery);
    if (!msgSnaps.empty) {
      const batch = writeBatch(db);
      for (const mDoc of msgSnaps.docs) {
        batch.delete(mDoc.ref);
      }
      await batch.commit();
    }
    await deleteDoc(doc(db, "users", userId, "atendimentos", safeAtendId));
    syncedAtendimentoIds.delete(safeAtendId);
    for (const k of Array.from(syncedMessageState.keys())) {
      if (k.startsWith(`${safeAtendId}/`)) syncedMessageState.delete(k);
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, atendPath);
  }
}

export async function deleteCloudMessage(
  userId: string,
  atendimentoId: string,
  candidateIds: string[]
): Promise<void> {
  const safeAtendId = sanitizeFirestoreId(atendimentoId);
  const uniqueMsgIds = Array.from(
    new Set(
      candidateIds
        .map((id) => (id ?? "").trim())
        .filter(Boolean)
        .map((id) => sanitizeFirestoreId(id))
    )
  );
  if (uniqueMsgIds.length === 0) return;

  for (const safeMsgId of uniqueMsgIds) {
    const cacheKey = `${safeAtendId}/${safeMsgId}`;
    syncedMessageState.delete(cacheKey);
    const msgPath = `users/${userId}/atendimentos/${safeAtendId}/messages/${safeMsgId}`;
    try {
      await deleteDoc(
        doc(
          db,
          "users",
          userId,
          "atendimentos",
          safeAtendId,
          "messages",
          safeMsgId
        )
      );
    } catch (err) {
      const code = (err as { code?: string })?.code ?? "";
      if (code === "not-found") continue;
      handleFirestoreError(err, OperationType.DELETE, msgPath);
    }
  }
}

function normalizeKey(value?: string): string {
  return (value ?? "")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function resolveCloudChurch(
  data: CloudAtendimentoDoc,
  directory: ChurchDirectoryEntry[]
): ChurchDirectoryEntry | undefined {
  if (data.churchId) {
    const byId = directory.find((c) => c.id === data.churchId);
    if (byId) return byId;
  }

  const nameNorm = normalizeKey(data.churchName);
  const cityNorm = normalizeKey(data.churchCity);
  if (nameNorm) {
    const byNameAndCity = directory.find(
      (c) =>
        normalizeKey(c.church) === nameNorm &&
        (!cityNorm || normalizeKey(c.city) === cityNorm)
    );
    if (byNameAndCity) return byNameAndCity;
  }

  if (data.churchName?.trim()) {
    return {
      id: data.churchId || `cloud-${sanitizeFirestoreId(data.churchName)}`,
      region: "",
      church: data.churchName,
      type: data.churchName.toLowerCase().includes("sede") ||
        data.churchName.toLowerCase().includes("catedral")
        ? "Sede Regional"
        : "Igreja Local",
      city: data.churchCity || "",
      neighborhood: "",
      fullAddress: data.churchFullAddress || "",
      serviceHours: "",
      pastorName: data.pastorName || "",
      pastorPhone: data.pastorPhone || "",
      notes: "",
    };
  }

  return undefined;
}

function resolveCloudPastorOverride(
  data: CloudAtendimentoDoc,
  church?: ChurchDirectoryEntry
): Atendimento["selectedPastorOverride"] | undefined {
  const pName = data.pastorName?.trim() || "";
  const pPhone = data.pastorPhone?.trim() || "";
  if (!pName && !pPhone) return undefined;
  if (
    church &&
    normalizeKey(church.pastorName) === normalizeKey(pName) &&
    normalizeKey(church.pastorPhone) === normalizeKey(pPhone)
  ) {
    return undefined;
  }
  return {
    id: `cloud-pastor-${sanitizeFirestoreId(pName || pPhone)}`,
    name: pName || church?.pastorName || "Pastor",
    phone: pPhone || church?.pastorPhone || "",
    role: "Pastor selecionado",
  };
}

function mapCloudAtendimentoDoc(
  safeAtendId: string,
  data: CloudAtendimentoDoc,
  directory: ChurchDirectoryEntry[]
): Atendimento {
  const createdAtIso = toIsoStringSafe(data.createdAt, new Date().toISOString());
  const updatedAtIso = toIsoStringSafe(data.updatedAt, createdAtIso);
  const matchedChurch = resolveCloudChurch(data, directory);
  const pastorOverride = resolveCloudPastorOverride(data, matchedChurch);

  return {
    id: safeAtendId,
    createdAt: createdAtIso,
    updatedAt: updatedAtIso,
    status: data.status,
    activeStep: data.activeStep,
    personName: data.personName,
    personPhone: data.personPhone,
    personCity: data.personCity,
    personNeighborhood: data.personNeighborhood,
    personAddress: data.personAddress,
    personCep: data.personCep,
    personLocationQuery: data.personLocationQuery,
    initialSummary: data.initialSummary,
    selectedChurch: matchedChurch,
    ...(pastorOverride ? { selectedPastorOverride: pastorOverride } : {}),
    personMessage: data.personMessage,
    pastorMessage: data.pastorMessage,
    rawConversationText: data.rawConversationText,
    organizedSummary: data.organizedSummary,
    formattedWhatsappReport: data.formattedWhatsappReport,
    unreadPersonCount: data.unreadPersonCount,
    unreadPastorCount: data.unreadPastorCount,
    ...(data.archived ? { archived: true } : { archived: false }),
    ...(data.archivedAt ? { archivedAt: data.archivedAt } : {}),
    personThread: [],
    pastorThread: [],
  };
}

function mapCloudMessageDoc(
  safeAtendId: string,
  msgId: string,
  m: CloudMessageDoc
): ConversationMessage {
  const fallbackIso = new Date().toISOString();
  const convMsg: ConversationMessage = {
    id: m.wamid || msgId,
    channel: m.channel,
    direction: m.direction,
    text: m.text,
    timestamp: m.sentAtIso || toIsoStringSafe(m.createdAt, fallbackIso),
    deliveryMode: m.deliveryMode,
    ...(m.deliveryStatus ? { deliveryStatus: m.deliveryStatus } : {}),
    ...(m.deliveryError ? { deliveryError: m.deliveryError } : {}),
    ...(typeof m.deliveryErrorCode === "number"
      ? { deliveryErrorCode: m.deliveryErrorCode }
      : {}),
    ...(m.wamid ? { wamid: m.wamid } : {}),
    ...(m.recipientWaId ? { recipientWaId: m.recipientWaId } : {}),
    ...(m.senderLabel ? { senderLabel: m.senderLabel } : {}),
  };
  const cacheKey = `${safeAtendId}/${msgId}`;
  const fp = `${m.deliveryStatus ?? ""}|${m.deliveryError ?? ""}|${m.deliveryErrorCode ?? ""}|${m.recipientWaId ?? ""}`;
  syncedMessageState.set(cacheKey, fp);
  return convMsg;
}

/**
 * Listener em tempo real para a lista de atendimentos do usuário.
 * Sincroniza criação, edição, troca de etapa/igreja/status, rascunhos,
 * relato final e exclusões entre múltiplos celulares sem polling.
 */
export function subscribeCloudAtendimentos(
  userId: string,
  getDirectory: () => ChurchDirectoryEntry[],
  callbacks: {
    onChanges: (payload: {
      upserts: Atendimento[];
      removedIds: string[];
    }) => void;
    onError: (err: unknown) => void;
  }
): () => void {
  const atendColPath = `users/${userId}/atendimentos`;
  const q = query(
    collection(db, "users", userId, "atendimentos"),
    where("ownerId", "==", userId),
    limit(150)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const upserts: Atendimento[] = [];
      const removedIds: string[] = [];
      const dir = getDirectory();

      for (const change of snapshot.docChanges()) {
        const safeAtendId = change.doc.id;
        if (change.type === "removed") {
          syncedAtendimentoIds.delete(safeAtendId);
          for (const k of Array.from(syncedMessageState.keys())) {
            if (k.startsWith(`${safeAtendId}/`)) syncedMessageState.delete(k);
          }
          removedIds.push(safeAtendId);
          continue;
        }

        // Ignore pure local echoes while write is still pending locally
        if (change.doc.metadata.hasPendingWrites) {
          syncedAtendimentoIds.add(safeAtendId);
          continue;
        }

        syncedAtendimentoIds.add(safeAtendId);
        const data = change.doc.data() as CloudAtendimentoDoc;
        upserts.push(mapCloudAtendimentoDoc(safeAtendId, data, dir));
      }

      if (upserts.length > 0 || removedIds.length > 0) {
        callbacks.onChanges({ upserts, removedIds });
      }
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, atendColPath);
      } catch (wrapped) {
        callbacks.onError(wrapped);
      }
    }
  );
}

/**
 * Listener em tempo real focado apenas no atendimento aberto no momento
 * (uso eficiente de cota: 1 subcoleção ativa por dispositivo).
 */
export function subscribeCloudMessages(
  userId: string,
  atendimentoId: string,
  callbacks: {
    onMessages: (payload: {
      atendimentoId: string;
      personMessages: ConversationMessage[];
      pastorMessages: ConversationMessage[];
    }) => void;
    onError: (err: unknown) => void;
  }
): () => void {
  const safeAtendId = sanitizeFirestoreId(atendimentoId);
  const msgColPath = `users/${userId}/atendimentos/${safeAtendId}/messages`;
  const q = query(
    collection(db, "users", userId, "atendimentos", safeAtendId, "messages"),
    where("ownerId", "==", userId),
    limit(250)
  );

  return onSnapshot(
    q,
    (snapshot) => {
      const personMessages: ConversationMessage[] = [];
      const pastorMessages: ConversationMessage[] = [];

      for (const docSnap of snapshot.docs) {
        const m = docSnap.data() as CloudMessageDoc;
        const convMsg = mapCloudMessageDoc(safeAtendId, docSnap.id, m);
        if (convMsg.channel === "pastor") {
          pastorMessages.push(convMsg);
        } else {
          personMessages.push(convMsg);
        }
      }

      const sortAsc = (a: ConversationMessage, b: ConversationMessage) =>
        (new Date(a.timestamp).getTime() || 0) -
        (new Date(b.timestamp).getTime() || 0);
      personMessages.sort(sortAsc);
      pastorMessages.sort(sortAsc);

      callbacks.onMessages({
        atendimentoId,
        personMessages,
        pastorMessages,
      });
    },
    (err) => {
      try {
        handleFirestoreError(err, OperationType.LIST, msgColPath);
      } catch (wrapped) {
        callbacks.onError(wrapped);
      }
    }
  );
}

/**
 * Busca sob demanda todas as mensagens de um atendimento guardado na nuvem
 * para exportação/download completo mesmo em outro celular.
 */
export async function loadCloudAtendimentoMessages(
  userId: string,
  atendimentoId: string
): Promise<{
  personThread: ConversationMessage[];
  pastorThread: ConversationMessage[];
}> {
  const safeAtendId = sanitizeFirestoreId(atendimentoId);
  const msgColPath = `users/${userId}/atendimentos/${safeAtendId}/messages`;
  const personThread: ConversationMessage[] = [];
  const pastorThread: ConversationMessage[] = [];

  try {
    const q = query(
      collection(db, "users", userId, "atendimentos", safeAtendId, "messages"),
      where("ownerId", "==", userId),
      limit(400)
    );
    const snap = await getDocs(q);
    for (const docSnap of snap.docs) {
      const m = docSnap.data() as CloudMessageDoc;
      const convMsg = mapCloudMessageDoc(safeAtendId, docSnap.id, m);
      if (convMsg.channel === "pastor") {
        pastorThread.push(convMsg);
      } else {
        personThread.push(convMsg);
      }
    }
    const sortAsc = (a: ConversationMessage, b: ConversationMessage) =>
      (new Date(a.timestamp).getTime() || 0) -
      (new Date(b.timestamp).getTime() || 0);
    personThread.sort(sortAsc);
    pastorThread.sort(sortAsc);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, msgColPath);
  }

  return { personThread, pastorThread };
}
