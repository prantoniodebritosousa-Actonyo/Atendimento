import {
  BLOCO_BAURU_DIRECTORY,
  BLOCO_BAURU_DIRECTORY_LABEL,
} from "../data/blocoBauruDirectory";
import type {
  AppSettings,
  Atendimento,
  BackupPayload,
  ChurchDirectoryEntry,
  SenderConfig,
} from "../types";
import {
  DEFAULT_MESSAGE_TEMPLATES,
  resolveEffectiveTemplates,
} from "./whatsapp";

const DB_NAME = "bloco-bauru-acolhimento-db";
const DB_VERSION = 1;
const STORE_ATENDIMENTOS = "atendimentos";
const STORE_DIRECTORY = "directory";
const STORE_SETTINGS = "settings";

const LS_SENDER_CONFIG = "bloco_bauru_sender_config_v1";
const LS_SETTINGS_META = "bloco_bauru_settings_meta_v1";
const LS_FALLBACK_ATENDIMENTOS = "bloco_bauru_atendimentos_v1";
const LS_FALLBACK_DIRECTORY = "bloco_bauru_directory_v1";

export const DEFAULT_WHATSAPP_CHANNEL_NAME = "Atendimento Web";
export const DEFAULT_WHATSAPP_NUMBER = "(14) 99730-8626";
export const DEFAULT_WHATSAPP_AVATAR_URL =
  "/assets/aistudio/1798143963390_e136ee9b.jpg";
const LEGACY_DEFAULT_CHANNEL_NAMES = new Set([
  "plantão atendimento bloco bauru",
  "plantao atendimento bloco bauru",
  "plantão bloco bauru",
  "plantao bloco bauru",
]);

export const DEFAULT_SENDER_CONFIG: SenderConfig = {
  channelName: DEFAULT_WHATSAPP_CHANNEL_NAME,
  senderWhatsapp: DEFAULT_WHATSAPP_NUMBER,
  signature: "",
  whatsappAppMode: "business",
  avatarUrl: DEFAULT_WHATSAPP_AVATAR_URL,
  templates: DEFAULT_MESSAGE_TEMPLATES,
};

export const DEFAULT_SETTINGS: AppSettings = {
  senderConfig: DEFAULT_SENDER_CONFIG,
  directorySourceLabel: BLOCO_BAURU_DIRECTORY_LABEL,
};

export function normalizeSenderConfig(
  parsed?: Partial<SenderConfig> | null
): SenderConfig {
  const rawName =
    typeof parsed?.channelName === "string" ? parsed.channelName.trim() : "";
  const channelName =
    !rawName || LEGACY_DEFAULT_CHANNEL_NAMES.has(rawName.toLowerCase())
      ? DEFAULT_WHATSAPP_CHANNEL_NAME
      : rawName;
  const rawPhone =
    typeof parsed?.senderWhatsapp === "string"
      ? parsed.senderWhatsapp.trim()
      : "";
  const senderWhatsapp = rawPhone || DEFAULT_WHATSAPP_NUMBER;
  const rawAvatar =
    typeof parsed?.avatarUrl === "string" ? parsed.avatarUrl.trim() : "";
  const avatarUrl = rawAvatar || DEFAULT_WHATSAPP_AVATAR_URL;
  const whatsappAppMode =
    parsed?.whatsappAppMode === "web" ||
    parsed?.whatsappAppMode === "standard" ||
    parsed?.whatsappAppMode === "business"
      ? parsed.whatsappAppMode
      : "business";
  return {
    channelName,
    senderWhatsapp,
    signature: typeof parsed?.signature === "string" ? parsed.signature : "",
    whatsappAppMode,
    avatarUrl,
    templates: resolveEffectiveTemplates(parsed ?? undefined),
  };
}

function loadSenderConfigFromLocalStorage(): SenderConfig {
  try {
    const raw = localStorage.getItem(LS_SENDER_CONFIG);
    if (!raw) return DEFAULT_SENDER_CONFIG;
    const parsed = JSON.parse(raw) as Partial<SenderConfig>;
    return normalizeSenderConfig(parsed);
  } catch {
    return DEFAULT_SENDER_CONFIG;
  }
}

export function saveSenderConfigToLocalStorage(config: SenderConfig): void {
  try {
    localStorage.setItem(LS_SENDER_CONFIG, JSON.stringify(config));
  } catch {
    // Ignore storage quota issues gracefully
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === "undefined") {
      reject(new Error("IndexedDB unavailable"));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_ATENDIMENTOS)) {
        db.createObjectStore(STORE_ATENDIMENTOS, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_DIRECTORY)) {
        db.createObjectStore(STORE_DIRECTORY, { keyPath: "id" });
      }
      if (!db.objectStoreNames.contains(STORE_SETTINGS)) {
        db.createObjectStore(STORE_SETTINGS, { keyPath: "key" });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("Failed to open IndexedDB"));
  });
}

export async function loadAllData(): Promise<{
  atendimentos: Atendimento[];
  directory: ChurchDirectoryEntry[];
  settings: AppSettings;
}> {
  const localSender = loadSenderConfigFromLocalStorage();

  try {
    const db = await openDb();
    const [atendimentos, storedDirectory, settingsWrap] = await Promise.all([
      getAllFromStore<Atendimento>(db, STORE_ATENDIMENTOS),
      getAllFromStore<ChurchDirectoryEntry>(db, STORE_DIRECTORY),
      getByKeyFromStore<{ key: string; value: AppSettings }>(
        db,
        STORE_SETTINGS,
        "app_settings"
      ),
    ]);
    db.close();

    atendimentos.sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

    const directory =
      storedDirectory.length > 0 ? storedDirectory : BLOCO_BAURU_DIRECTORY;

    const hasCustomLocalSender =
      localSender.senderWhatsapp !== DEFAULT_SENDER_CONFIG.senderWhatsapp ||
      Boolean(localSender.signature) ||
      localSender.channelName !== DEFAULT_SENDER_CONFIG.channelName ||
      localSender.whatsappAppMode !== "business" ||
      localSender.avatarUrl !== DEFAULT_SENDER_CONFIG.avatarUrl ||
      JSON.stringify(localSender.templates) !==
        JSON.stringify(DEFAULT_MESSAGE_TEMPLATES);

    const mergedSettings: AppSettings = {
      ...DEFAULT_SETTINGS,
      ...(settingsWrap?.value ?? {}),
      senderConfig: hasCustomLocalSender
        ? localSender
        : normalizeSenderConfig(
            settingsWrap?.value?.senderConfig ?? localSender
          ),
    };

    return {
      atendimentos,
      directory,
      settings: mergedSettings,
    };
  } catch {
    const safeParse = <T,>(raw: string | null, fallback: T): T => {
      if (!raw) return fallback;
      try {
        return JSON.parse(raw) as T;
      } catch {
        return fallback;
      }
    };
    const atendimentos = safeParse<Atendimento[]>(
      localStorage.getItem(LS_FALLBACK_ATENDIMENTOS),
      []
    );
    const directory = safeParse<ChurchDirectoryEntry[]>(
      localStorage.getItem(LS_FALLBACK_DIRECTORY),
      BLOCO_BAURU_DIRECTORY
    );
    const meta = safeParse<Partial<AppSettings>>(
      localStorage.getItem(LS_SETTINGS_META),
      {}
    );

    return {
      atendimentos: Array.isArray(atendimentos) ? atendimentos : [],
      directory:
        Array.isArray(directory) && directory.length > 0
          ? directory
          : BLOCO_BAURU_DIRECTORY,
      settings: {
        ...DEFAULT_SETTINGS,
        ...meta,
        senderConfig: localSender,
      },
    };
  }
}

export async function saveAtendimento(record: Atendimento): Promise<void> {
  try {
    const db = await openDb();
    await putInStore(db, STORE_ATENDIMENTOS, record);
    db.close();
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_ATENDIMENTOS);
      const list: Atendimento[] = raw ? JSON.parse(raw) : [];
      const idx = list.findIndex((item) => item.id === record.id);
      if (idx >= 0) list[idx] = record;
      else list.unshift(record);
      localStorage.setItem(LS_FALLBACK_ATENDIMENTOS, JSON.stringify(list));
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}

export async function saveAtendimentosBatch(
  records: Atendimento[]
): Promise<void> {
  if (records.length === 0) return;
  try {
    const db = await openDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_ATENDIMENTOS, "readwrite");
      const store = tx.objectStore(STORE_ATENDIMENTOS);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    db.close();
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_ATENDIMENTOS);
      const list: Atendimento[] = raw ? JSON.parse(raw) : [];
      const byId = new Map(list.map((item) => [item.id, item]));
      for (const rec of records) {
        byId.set(rec.id, rec);
      }
      localStorage.setItem(
        LS_FALLBACK_ATENDIMENTOS,
        JSON.stringify(Array.from(byId.values()))
      );
    } catch {
      // Ignore storage quota errors gracefully
    }
  }
}

export async function deleteAtendimento(id: string): Promise<void> {
  try {
    const db = await openDb();
    await deleteFromStore(db, STORE_ATENDIMENTOS, id);
    db.close();
  } catch {
    try {
      const raw = localStorage.getItem(LS_FALLBACK_ATENDIMENTOS);
      const list: Atendimento[] = raw ? JSON.parse(raw) : [];
      localStorage.setItem(
        LS_FALLBACK_ATENDIMENTOS,
        JSON.stringify(list.filter((item) => item.id !== id))
      );
    } catch {
      // ignore
    }
  }
}

export async function saveDirectory(
  directory: ChurchDirectoryEntry[]
): Promise<void> {
  try {
    const db = await openDb();
    await replaceStoreItems(db, STORE_DIRECTORY, directory);
    db.close();
  } catch {
    try {
      localStorage.setItem(LS_FALLBACK_DIRECTORY, JSON.stringify(directory));
    } catch {
      // ignore
    }
  }
}

export async function saveSettings(settings: AppSettings): Promise<void> {
  saveSenderConfigToLocalStorage(settings.senderConfig);
  try {
    localStorage.setItem(
      LS_SETTINGS_META,
      JSON.stringify({
        directoryUpdatedAt: settings.directoryUpdatedAt,
        directorySourceLabel: settings.directorySourceLabel,
        directorySheetUrl: settings.directorySheetUrl,
        directoryAutoSync: settings.directoryAutoSync,
        directoryContentHash: settings.directoryContentHash,
      })
    );
  } catch {
    // ignore
  }
  try {
    const db = await openDb();
    await putInStore(db, STORE_SETTINGS, {
      key: "app_settings",
      value: settings,
    });
    db.close();
  } catch {
    // already mirrored in localStorage
  }
}

export async function restoreBackup(payload: BackupPayload): Promise<{
  atendimentos: Atendimento[];
  directory: ChurchDirectoryEntry[];
  settings: AppSettings;
}> {
  const settings: AppSettings = {
    ...DEFAULT_SETTINGS,
    ...(payload.settings ?? {}),
    senderConfig: normalizeSenderConfig(payload.settings?.senderConfig),
  };
  saveSenderConfigToLocalStorage(settings.senderConfig);

  const directory: ChurchDirectoryEntry[] =
    Array.isArray(payload.directory) && payload.directory.length > 0
      ? payload.directory
      : BLOCO_BAURU_DIRECTORY;

  const atendimentos: Atendimento[] = Array.isArray(payload.atendimentos)
    ? payload.atendimentos
    : [];

  try {
    const db = await openDb();
    await replaceStoreItems(db, STORE_ATENDIMENTOS, atendimentos);
    await replaceStoreItems(db, STORE_DIRECTORY, directory);
    await putInStore(db, STORE_SETTINGS, {
      key: "app_settings",
      value: settings,
    });
    db.close();
  } catch {
    localStorage.setItem(LS_FALLBACK_ATENDIMENTOS, JSON.stringify(atendimentos));
    localStorage.setItem(LS_FALLBACK_DIRECTORY, JSON.stringify(directory));
  }

  return {
    atendimentos: [...atendimentos].sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    ),
    directory,
    settings,
  };
}

function getAllFromStore<T>(db: IDBDatabase, storeName: string): Promise<T[]> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.getAll();
    req.onsuccess = () => resolve((req.result as T[]) ?? []);
    req.onerror = () => reject(req.error);
  });
}

function getByKeyFromStore<T>(
  db: IDBDatabase,
  storeName: string,
  key: string
): Promise<T | undefined> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readonly");
    const store = tx.objectStore(storeName);
    const req = store.get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

function putInStore<T>(
  db: IDBDatabase,
  storeName: string,
  item: T
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).put(item);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function deleteFromStore(
  db: IDBDatabase,
  storeName: string,
  key: string
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    tx.objectStore(storeName).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

function replaceStoreItems<T>(
  db: IDBDatabase,
  storeName: string,
  items: T[]
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(storeName, "readwrite");
    const store = tx.objectStore(storeName);
    store.clear();
    for (const item of items) {
      store.put(item);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
