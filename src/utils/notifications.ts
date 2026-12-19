export interface NotificationPreferences {
  enabled: boolean;
  soundEnabled: boolean;
  vibrationEnabled: boolean;
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPreferences = {
  enabled: false,
  soundEnabled: true,
  vibrationEnabled: true,
};

const LS_NOTIFICATION_PREFS = "bloco_bauru_notification_prefs_v1";

export type NotificationPermissionState =
  | NotificationPermission
  | "unsupported";

export function getNotificationPermission(): NotificationPermissionState {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  return Notification.permission;
}

export function loadNotificationPrefs(): NotificationPreferences {
  try {
    const raw = localStorage.getItem(LS_NOTIFICATION_PREFS);
    if (!raw) return DEFAULT_NOTIFICATION_PREFS;
    const parsed = JSON.parse(raw) as Partial<NotificationPreferences>;
    return {
      enabled: Boolean(parsed.enabled),
      soundEnabled:
        typeof parsed.soundEnabled === "boolean" ? parsed.soundEnabled : true,
      vibrationEnabled:
        typeof parsed.vibrationEnabled === "boolean"
          ? parsed.vibrationEnabled
          : true,
    };
  } catch {
    return DEFAULT_NOTIFICATION_PREFS;
  }
}

export function saveNotificationPrefs(prefs: NotificationPreferences): void {
  try {
    localStorage.setItem(LS_NOTIFICATION_PREFS, JSON.stringify(prefs));
  } catch {
    // ignore storage quota errors gracefully
  }
}

let swRegistrationPromise: Promise<ServiceWorkerRegistration | null> | null =
  null;

export function registerNotificationServiceWorker(): Promise<ServiceWorkerRegistration | null> {
  if (
    typeof window === "undefined" ||
    typeof navigator === "undefined" ||
    !("serviceWorker" in navigator)
  ) {
    return Promise.resolve(null);
  }
  if (!swRegistrationPromise) {
    swRegistrationPromise = navigator.serviceWorker
      .register("/sw.js", { scope: "/" })
      .then((reg) => {
        void reg.update().catch(() => {});
        return reg;
      })
      .catch(() => null);
  }
  return swRegistrationPromise;
}

let sharedAudioCtx: AudioContext | null = null;

function getAudioContext(): AudioContext | null {
  if (typeof window === "undefined") return null;
  const Ctx =
    window.AudioContext ||
    (window as unknown as { webkitAudioContext?: typeof AudioContext })
      .webkitAudioContext;
  if (!Ctx) return null;
  if (!sharedAudioCtx) {
    try {
      sharedAudioCtx = new Ctx();
    } catch {
      return null;
    }
  }
  if (sharedAudioCtx.state === "suspended") {
    void sharedAudioCtx.resume().catch(() => {});
  }
  return sharedAudioCtx;
}

/**
 * Desbloqueia o áudio no navegador mobile após toque do usuário.
 */
export function unlockNotificationAudio(): void {
  getAudioContext();
}

/**
 * Toca um alerta sonoro discreto em estilo WhatsApp usando Web Audio API.
 */
export function playMessageAlertChime(): void {
  const ctx = getAudioContext();
  if (!ctx) return;
  try {
    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = "sine";
    osc1.frequency.setValueAtTime(587.33, now); // D5
    osc1.frequency.exponentialRampToValueAtTime(880, now + 0.08); // A5
    gain1.gain.setValueAtTime(0.001, now);
    gain1.gain.exponentialRampToValueAtTime(0.16, now + 0.015);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.25);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = "sine";
    osc2.frequency.setValueAtTime(880, now + 0.11); // A5
    osc2.frequency.exponentialRampToValueAtTime(1174.66, now + 0.2); // D6
    gain2.gain.setValueAtTime(0.001, now + 0.11);
    gain2.gain.exponentialRampToValueAtTime(0.12, now + 0.13);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.34);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.11);
    osc2.stop(now + 0.36);
  } catch {
    // ignore audio playback restrictions gracefully
  }
}

export function triggerAlertVibration(): void {
  if (typeof navigator !== "undefined" && typeof navigator.vibrate === "function") {
    try {
      navigator.vibrate([120, 60, 120]);
    } catch {
      // ignore if blocked
    }
  }
}

export async function requestBrowserNotificationPermission(): Promise<NotificationPermissionState> {
  if (typeof window === "undefined" || !("Notification" in window)) {
    return "unsupported";
  }
  unlockNotificationAudio();
  if (Notification.permission === "granted") {
    void registerNotificationServiceWorker();
    return "granted";
  }
  try {
    const result = await Notification.requestPermission();
    if (result === "granted") {
      void registerNotificationServiceWorker();
    }
    return result;
  } catch {
    return Notification.permission;
  }
}

export interface IncomingAlertPayload {
  id: string;
  title: string;
  body: string;
  atendimentoId?: string;
  channel?: "person" | "pastor";
  fromDigits?: string;
  contactName?: string;
}

export async function showSystemNotification(
  payload: IncomingAlertPayload,
  options?: { vibrate?: boolean }
): Promise<boolean> {
  if (getNotificationPermission() !== "granted") return false;

  const notificationOptions: NotificationOptions & {
    renotify?: boolean;
    vibrate?: number[];
  } = {
    body: payload.body,
    tag: payload.atendimentoId
      ? `atendimento-${payload.atendimentoId}-${payload.channel ?? "msg"}`
      : `msg-${payload.id}`,
    renotify: true,
    requireInteraction: false,
    silent: false,
    data: {
      atendimentoId: payload.atendimentoId ?? null,
      channel: payload.channel ?? null,
      fromDigits: payload.fromDigits ?? null,
      contactName: payload.contactName ?? null,
    },
    ...(options?.vibrate ? { vibrate: [120, 60, 120] } : {}),
  };

  try {
    const reg = await registerNotificationServiceWorker();
    if (reg && typeof reg.showNotification === "function") {
      await reg.showNotification(payload.title, notificationOptions);
      return true;
    }
  } catch {
    // Fallback to direct Notification API on desktop browsers
  }

  try {
    const notif = new Notification(payload.title, notificationOptions);
    notif.onclick = () => {
      try {
        window.focus();
      } catch {
        // ignore
      }
      notif.close();
      window.dispatchEvent(
        new CustomEvent("atendimento-notification-click", {
          detail: notificationOptions.data,
        })
      );
    };
    return true;
  } catch {
    return false;
  }
}
