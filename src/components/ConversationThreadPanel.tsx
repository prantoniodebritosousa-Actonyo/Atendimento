import React, {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import {
  ArrowDownLeft,
  ArrowUpRight,
  Camera,
  Check,
  ChevronDown,
  ClipboardPaste,
  ImagePlus,
  Loader2,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquarePlus,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import type {
  ConversationChannel,
  ConversationMessage,
} from "../types";
import { safeFetchJson } from "../utils/api";
import {
  formatPhoneWithCountryCode,
  getWhatsAppLinkTarget,
  type WhatsAppLinkInfo,
} from "../utils/whatsapp";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";

export type QuickActionColor = "emerald" | "blue" | "amber" | "violet";

interface ConversationThreadPanelProps {
  channel: ConversationChannel;
  title: string;
  recipientName: string;
  recipientPhone: string;
  missingPhoneHint: string;
  senderNameHint?: string;
  messages: ConversationMessage[];
  unreadCount: number;
  draftMessage: string;
  onDraftChange: (text: string) => void;
  whatsAppLink: WhatsAppLinkInfo | null;
  quickActions: Array<{
    id: string;
    label: string;
    icon: "refresh" | "map" | "clock" | "camera";
    activeColor?: QuickActionColor;
    onClick: () => void;
  }>;
  activeQuickActionId?: string | null;
  onAppendMessage: (
    msg: ConversationMessage,
    clearDraftAfterSend?: boolean
  ) => void;
  onImportMessages: (msgs: ConversationMessage[]) => void;
  onDeleteMessage?: (messageId: string) => void;
  onClearDraftIfMatches?: (expectedText: string) => void;
  onMarkRead: () => void;
  onZoomImage: (dataUrl: string) => void;
  onComposerFocusChange?: (focused: boolean) => void;
  headerExtra?: React.ReactNode;
}

const ACTIVE_QUICK_CLASSES: Record<QuickActionColor, string> = {
  emerald: "bg-[#008069] text-white ring-1 ring-[#008069]",
  blue: "bg-blue-600 text-white ring-1 ring-blue-600",
  amber: "bg-amber-600 text-white ring-1 ring-amber-600",
  violet: "bg-violet-600 text-white ring-1 ring-violet-600",
};

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatMessageDateLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  const now = new Date();
  if (
    d.getDate() === now.getDate() &&
    d.getMonth() === now.getMonth() &&
    d.getFullYear() === now.getFullYear()
  ) {
    return "Hoje";
  }
  return d.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  });
}

function normalizeForDedup(text: string): string {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function buildIsoFromClock(hhmm: string, fallbackMs: number): string {
  const m = hhmm.match(/\b(\d{1,2}):(\d{2})\b/);
  if (!m) return new Date(fallbackMs).toISOString();
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h < 0 || h > 23 || min < 0 || min > 59) {
    return new Date(fallbackMs).toISOString();
  }
  const base = new Date(fallbackMs);
  base.setHours(h, min, 0, 0);
  // Keep extracted time slightly in the past if clock is ahead of now
  if (base.getTime() > Date.now() + 60_000) {
    return new Date(fallbackMs).toISOString();
  }
  return base.toISOString();
}

export const ConversationThreadPanel: React.FC<
  ConversationThreadPanelProps
> = ({
  channel,
  title,
  recipientName,
  recipientPhone,
  missingPhoneHint,
  messages,
  unreadCount,
  draftMessage,
  onDraftChange,
  whatsAppLink,
  quickActions,
  activeQuickActionId = null,
  onAppendMessage,
  onImportMessages,
  onDeleteMessage,
  onClearDraftIfMatches,
  onMarkRead,
  onZoomImage,
  onComposerFocusChange,
  headerExtra,
}) => {
  const [composerMode, setComposerMode] = useState<"outbound" | "inbound">(
    "outbound"
  );
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isComposerFocused, setIsComposerFocused] = useState(false);

  // Inbound reply state
  const [replyText, setReplyText] = useState("");
  const [replyImageUrl, setReplyImageUrl] = useState<string | null>(null);
  const [isReadingPrint, setIsReadingPrint] = useState(false);

  // Long-press delete confirmation state (sent messages)
  const [selectedDeleteMsg, setSelectedDeleteMsg] =
    useState<ConversationMessage | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const printInputRef = useRef<HTMLInputElement>(null);
  const photoInputRef = useRef<HTMLInputElement>(null);
  const outboundTextareaRef = useRef<HTMLTextAreaElement>(null);
  const inboundTextareaRef = useRef<HTMLTextAreaElement>(null);
  const blurTimeoutRef = useRef<number | undefined>(undefined);
  const noticeTimeoutRef = useRef<number | undefined>(undefined);
  const draftClearTimeoutRef = useRef<number | undefined>(undefined);
  const longPressTimerRef = useRef<number | undefined>(undefined);
  const longPressStartRef = useRef<{ x: number; y: number } | null>(null);
  const composerInteractingRef = useRef(false);

  const clearLongPressTimer = () => {
    if (longPressTimerRef.current !== undefined) {
      window.clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = undefined;
    }
    longPressStartRef.current = null;
  };

  useEffect(() => {
    return () => {
      if (blurTimeoutRef.current !== undefined) {
        window.clearTimeout(blurTimeoutRef.current);
      }
      if (noticeTimeoutRef.current !== undefined) {
        window.clearTimeout(noticeTimeoutRef.current);
      }
      if (draftClearTimeoutRef.current !== undefined) {
        window.clearTimeout(draftClearTimeoutRef.current);
      }
      clearLongPressTimer();
      onComposerFocusChange?.(false);
    };
  }, [onComposerFocusChange]);

  const handleComposerFocus = () => {
    if (blurTimeoutRef.current !== undefined) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = undefined;
    }
    setIsComposerFocused(true);
    onComposerFocusChange?.(true);
    window.setTimeout(() => {
      threadEndRef.current?.scrollIntoView({
        behavior: "smooth",
        block: "nearest",
      });
    }, 180);
  };

  const handleComposerBlur = () => {
    if (blurTimeoutRef.current !== undefined) {
      window.clearTimeout(blurTimeoutRef.current);
    }
    blurTimeoutRef.current = window.setTimeout(() => {
      if (composerInteractingRef.current) {
        composerInteractingRef.current = false;
        return;
      }
      setIsComposerFocused(false);
      onComposerFocusChange?.(false);
    }, 240);
  };

  const dismissComposerKeyboard = () => {
    composerInteractingRef.current = false;
    outboundTextareaRef.current?.blur();
    inboundTextareaRef.current?.blur();
    if (blurTimeoutRef.current !== undefined) {
      window.clearTimeout(blurTimeoutRef.current);
      blurTimeoutRef.current = undefined;
    }
    setIsComposerFocused(false);
    onComposerFocusChange?.(false);
  };

  // Compact auto-grow so the chat history keeps most of the screen
  useLayoutEffect(() => {
    const el =
      composerMode === "outbound"
        ? outboundTextareaRef.current
        : inboundTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxPx = isComposerFocused ? 148 : 88;
    const minPx = isComposerFocused ? 58 : 42;
    const nextHeight = Math.max(minPx, Math.min(el.scrollHeight, maxPx));
    el.style.height = `${nextHeight}px`;
  }, [draftMessage, replyText, composerMode, isComposerFocused]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages.length]);

  const showTempNotice = (text: string, ms = 3000) => {
    setSendError(null);
    setSendNotice(text);
    if (noticeTimeoutRef.current !== undefined) {
      window.clearTimeout(noticeTimeoutRef.current);
    }
    noticeTimeoutRef.current = window.setTimeout(() => {
      noticeTimeoutRef.current = undefined;
      setSendNotice((prev) => (prev === text ? null : prev));
    }, ms);
  };

  const handlePasteReply = async () => {
    setSendError(null);
    try {
      if (!navigator.clipboard?.readText) {
        setSendError("Toque e segure no campo abaixo para colar.");
        return;
      }
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setSendError("Nada copiado ainda.");
        return;
      }
      setReplyText((prev) =>
        prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()
      );
    } catch {
      setSendError("Toque e segure no campo abaixo para colar.");
    }
  };

  const extractMissingRepliesFromImage = async (file: Blob) => {
    setIsReadingPrint(true);
    setSendError(null);
    setSendNotice(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(file);
      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,/);
      const mimeType = mimeMatch?.[1] ?? "image/jpeg";

      const { ok, data } = await safeFetchJson<{
        replyText?: string;
        missingMessages?: Array<{ text?: string; time?: string }>;
      }>("/api/whatsapp/extract-reply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          imageBase64: dataUrl,
          mimeType,
          senderHint:
            recipientName.trim() ||
            (channel === "person" ? "Pessoa Atendida" : "Pastor"),
          existingMessages: messages.slice(-40).map((m) => ({
            direction: m.direction,
            text: m.text,
          })),
        }),
      });

      if (!ok) {
        throw new Error(
          data.error || "Não foi possível ler o print da conversa."
        );
      }

      const rawExtracted = Array.isArray(data.missingMessages)
        ? data.missingMessages
        : [];
      const candidates =
        rawExtracted.length > 0
          ? rawExtracted
              .map((item) => ({
                text: String(item?.text ?? "").trim(),
                time: String(item?.time ?? "").trim(),
              }))
              .filter((item) => item.text.length > 0)
          : data.replyText?.trim()
            ? [{ text: data.replyText.trim(), time: "" }]
            : [];

      // Deterministic client-side deduplication against already-saved inbound messages
      const seenKeys = new Set(
        messages
          .filter((m) => m.direction === "inbound")
          .map((m) => normalizeForDedup(m.text))
          .filter(Boolean)
      );

      const newMessages: ConversationMessage[] = [];
      const baseNow = Date.now();
      const senderLabel =
        recipientName.trim() ||
        (channel === "person" ? "Pessoa Atendida" : "Pastor");

      candidates.forEach((cand, idx) => {
        const key = normalizeForDedup(cand.text);
        if (!key || seenKeys.has(key)) return;
        seenKeys.add(key);
        newMessages.push({
          id: `in-print-${baseNow}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
          channel,
          direction: "inbound",
          text: cand.text,
          timestamp: buildIsoFromClock(cand.time, baseNow + idx),
          deliveryMode: "whatsapp_business",
          senderLabel,
        });
      });

      if (newMessages.length === 0) {
        showTempNotice("Nenhuma resposta nova encontrada neste print.", 3500);
        return;
      }

      onImportMessages(newMessages);
      showTempNotice(
        newMessages.length === 1
          ? "1 resposta nova adicionada à conversa."
          : `${newMessages.length} respostas novas adicionadas à conversa.`,
        3500
      );
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : "Não foi possível ler o print da conversa."
      );
    } finally {
      setIsReadingPrint(false);
    }
  };

  const makeOutboundMessage = (): ConversationMessage => ({
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    channel,
    direction: "outbound",
    text: draftMessage.trim(),
    timestamp: new Date().toISOString(),
    deliveryMode: "whatsapp_business",
    senderLabel: "Você",
  });

  const handleOpenWhatsAppBusiness = (
    e: React.MouseEvent<HTMLAnchorElement>
  ) => {
    const textToSend = draftMessage.trim();
    if (!textToSend) {
      e.preventDefault();
      setSendError("Digite ou escolha uma mensagem.");
      return;
    }
    // Save immediately in history WITHOUT synchronously clearing the draft or
    // mutating href while the browser processes the <a> navigation.
    onAppendMessage(makeOutboundMessage(), false);
    showTempNotice(
      whatsAppLink?.buttonLabel.includes("Business")
        ? "Salva! Abrindo WA Business..."
        : "Salva! Abrindo no WhatsApp...",
      3200
    );

    if (draftClearTimeoutRef.current !== undefined) {
      window.clearTimeout(draftClearTimeoutRef.current);
    }
    draftClearTimeoutRef.current = window.setTimeout(() => {
      draftClearTimeoutRef.current = undefined;
      if (onClearDraftIfMatches) {
        onClearDraftIfMatches(textToSend);
      } else {
        onDraftChange("");
      }
    }, 650);
  };

  const handleSaveInboundReply = () => {
    const cleanText = replyText.trim();
    if (!cleanText && !replyImageUrl) return;
    const inboundMsg: ConversationMessage = {
      id: `in-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      channel,
      direction: "inbound",
      text:
        cleanText ||
        (channel === "pastor"
          ? "[Foto/relato enviado pelo pastor]"
          : "[Imagem enviada pela pessoa]"),
      timestamp: new Date().toISOString(),
      deliveryMode: "whatsapp_business",
      ...(replyImageUrl ? { imageDataUrl: replyImageUrl } : {}),
      senderLabel:
        recipientName.trim() ||
        (channel === "person" ? "Pessoa Atendida" : "Pastor"),
    };
    onAppendMessage(inboundMsg, false);
    setReplyText("");
    setReplyImageUrl(null);
    showTempNotice("Resposta salva.", 2800);
  };

  const renderQuickIcon = (icon: "refresh" | "map" | "clock" | "camera") => {
    switch (icon) {
      case "refresh":
        return <RefreshCw className="h-3 w-3 shrink-0" />;
      case "map":
        return <MapPin className="h-3 w-3 shrink-0" />;
      case "clock":
        return <MessageSquarePlus className="h-3 w-3 shrink-0" />;
      case "camera":
        return <Camera className="h-3 w-3 shrink-0" />;
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-[#d1d7db] lg:shadow-xs">
      {/* Ultra-slim Chat Header (1 micro line on mobile, hides duplicate person name) */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#e9edef] bg-[#f0f2f5] px-2.5 py-0.5 lg:px-3 lg:py-1.5">
        <div className="flex min-w-0 flex-1 items-center gap-1.5 lg:gap-2">
          <h3 className="hidden truncate text-xs font-semibold text-[#111b21] lg:block">
            {title}:
          </h3>
          <span
            className={`truncate font-semibold text-[#111b21] lg:inline lg:text-[13px] ${
              channel === "person" ? "hidden" : "inline text-[10.5px]"
            }`}
          >
            {recipientName || (channel === "person" ? "Pessoa" : "Pastor")}
          </span>
          {channel === "pastor" && (
            <span className="text-[10.5px] text-[#8696a0] lg:hidden">·</span>
          )}
          <span className="truncate font-mono text-[10.5px] text-[#667781] tabular-nums lg:text-[11px]">
            {recipientPhone.trim()
              ? formatPhoneWithCountryCode(recipientPhone)
              : missingPhoneHint}
          </span>
        </div>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkRead}
            className="inline-flex h-4 min-w-[16px] shrink-0 items-center justify-center rounded-full bg-[#25d366] px-1 text-[9.5px] font-bold text-white tabular-nums lg:h-5 lg:min-w-[20px] lg:px-1.5 lg:text-[10px]"
            title="Marcar como lida"
          >
            {unreadCount}
          </button>
        )}
      </div>

      {/* Optional Pastor Selector */}
      {headerExtra && (
        <div className="shrink-0 border-b border-[#e9edef] bg-white px-2 py-1 lg:px-2.5 lg:py-1.5">
          {headerExtra}
        </div>
      )}

      {/* WhatsApp Wallpaper Chat History (maximizes vertical space) */}
      <div className="wa-chat-bg custom-scrollbar flex-1 min-h-0 space-y-1.5 overflow-y-auto overscroll-contain px-3 py-2 sm:px-3.5">
        {messages.length === 0 ? (
          <div className="flex h-24 items-center justify-center">
            <div className="rounded-xl bg-white/90 px-3.5 py-1.5 text-center text-xs text-[#54656f] shadow-2xs">
              Nenhuma mensagem ainda.
            </div>
          </div>
        ) : (
          messages.map((msg, idx) => {
            const isOutbound = msg.direction === "outbound";
            const dateLabel = formatMessageDateLabel(msg.timestamp);
            const prevDateLabel =
              idx > 0 ? formatMessageDateLabel(messages[idx - 1].timestamp) : "";
            const showDateChip = idx === 0 || dateLabel !== prevDateLabel;

            return (
              <React.Fragment key={msg.id}>
                {showDateChip && dateLabel && (
                  <div className="flex justify-center py-0.5">
                    <span className="rounded-md bg-white/90 px-2 py-0.5 text-[10px] font-medium text-[#54656f] shadow-2xs">
                      {dateLabel}
                    </span>
                  </div>
                )}

                <div
                  className={`flex ${isOutbound ? "justify-end" : "justify-start"}`}
                >
                  <div
                    onPointerDown={
                      isOutbound && onDeleteMessage
                        ? (e) => {
                            if (e.pointerType === "mouse" && e.button !== 0) {
                              return;
                            }
                            clearLongPressTimer();
                            longPressStartRef.current = {
                              x: e.clientX,
                              y: e.clientY,
                            };
                            longPressTimerRef.current = window.setTimeout(() => {
                              longPressTimerRef.current = undefined;
                              try {
                                navigator.vibrate?.(20);
                              } catch {
                                // vibration unsupported
                              }
                              setSelectedDeleteMsg(msg);
                            }, 520);
                          }
                        : undefined
                    }
                    onPointerMove={
                      isOutbound && onDeleteMessage
                        ? (e) => {
                            if (!longPressStartRef.current) return;
                            const dx = Math.abs(
                              e.clientX - longPressStartRef.current.x
                            );
                            const dy = Math.abs(
                              e.clientY - longPressStartRef.current.y
                            );
                            if (dx > 10 || dy > 10) {
                              clearLongPressTimer();
                            }
                          }
                        : undefined
                    }
                    onPointerUp={
                      isOutbound && onDeleteMessage
                        ? clearLongPressTimer
                        : undefined
                    }
                    onPointerCancel={
                      isOutbound && onDeleteMessage
                        ? clearLongPressTimer
                        : undefined
                    }
                    onPointerLeave={
                      isOutbound && onDeleteMessage
                        ? clearLongPressTimer
                        : undefined
                    }
                    onContextMenu={
                      isOutbound && onDeleteMessage
                        ? (e) => {
                            e.preventDefault();
                            clearLongPressTimer();
                            setSelectedDeleteMsg(msg);
                          }
                        : undefined
                    }
                    className={`max-w-[90%] rounded-xl px-2.5 py-1.5 text-[14px] shadow-2xs sm:max-w-[88%] sm:text-[13px] ${
                      isOutbound
                        ? `select-none touch-manipulation rounded-tr-sm bg-[#d9fdd3] text-[#111b21] ${
                            selectedDeleteMsg?.id === msg.id
                              ? "ring-2 ring-red-400"
                              : ""
                          }`
                        : "rounded-tl-sm bg-white text-[#111b21]"
                    }`}
                  >
                    {!isOutbound && (
                      <div className="mb-0.5 text-[10px] font-semibold text-[#008069]">
                        {msg.senderLabel ||
                          (channel === "person" ? "Pessoa" : "Pastor")}
                      </div>
                    )}

                    {msg.imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => onZoomImage(msg.imageDataUrl!)}
                        className="group relative mb-1 block overflow-hidden rounded-lg bg-black/5"
                        title="Ampliar foto"
                      >
                        <img
                          src={msg.imageDataUrl}
                          alt="Anexo da conversa"
                          className="max-h-44 w-auto object-cover"
                        />
                        <span className="absolute right-1.5 top-1.5 rounded-full bg-black/60 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Maximize2 className="h-3 w-3" />
                        </span>
                      </button>
                    )}

                    <p className="whitespace-pre-wrap leading-snug break-words">
                      {msg.text}
                    </p>

                    <div className="mt-0.5 flex items-center justify-end gap-1 text-[10px] text-[#667781] tabular-nums">
                      <span>{formatMessageTime(msg.timestamp)}</span>
                      {isOutbound && (
                        <Check className="h-3 w-3 text-[#667781]" />
                      )}
                    </div>
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={threadEndRef} />
      </div>

      {/* Long-press Delete Confirmation Modal (non-native, mobile-friendly) */}
      {selectedDeleteMsg && onDeleteMessage && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-slate-950/40 p-3 sm:items-center"
          onClick={() => setSelectedDeleteMsg(null)}
        >
          <div
            className="w-full max-w-sm space-y-3 rounded-2xl bg-white p-4 shadow-xl pb-safe"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="space-y-1">
              <h4 className="text-sm font-semibold text-[#111b21]">
                Apagar mensagem enviada?
              </h4>
              <p className="line-clamp-2 rounded-lg bg-[#d9fdd3]/70 px-2.5 py-1.5 text-xs text-[#111b21]">
                {selectedDeleteMsg.text}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setSelectedDeleteMsg(null)}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center rounded-xl bg-[#f0f2f5] px-3 text-xs font-semibold text-[#54656f] hover:bg-[#e9edef]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  const id = selectedDeleteMsg.id;
                  setSelectedDeleteMsg(null);
                  onDeleteMessage(id);
                  showTempNotice("Mensagem apagada.", 2400);
                }}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-red-600 px-3 text-xs font-semibold text-white hover:bg-red-700"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Apagar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Compact Composer */}
      <div
        className="shrink-0 space-y-1.5 border-t border-[#e9edef] bg-[#f0f2f5] px-2.5 py-1.5 pb-safe sm:px-3"
        onPointerDown={() => {
          composerInteractingRef.current = true;
        }}
        onPointerUp={() => {
          window.setTimeout(() => {
            composerInteractingRef.current = false;
          }, 260);
        }}
      >
        {/* Slim Enviar / Resposta switch (collapses on mobile focus) */}
        <div
          className={
            isComposerFocused
              ? "hidden lg:grid lg:grid-cols-2 lg:gap-1 lg:rounded-lg lg:bg-white/80 lg:p-0.5"
              : "grid grid-cols-2 gap-1 rounded-lg bg-white/80 p-0.5"
          }
        >
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setComposerMode("outbound");
              setSendError(null);
            }}
            className={`inline-flex min-h-[30px] items-center justify-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              composerMode === "outbound"
                ? "bg-[#d9fdd3] text-[#008069]"
                : "text-[#54656f] hover:text-[#111b21]"
            }`}
          >
            <ArrowUpRight className="h-3 w-3 shrink-0" />
            <span>Enviar</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setComposerMode("inbound");
              setSendError(null);
            }}
            className={`inline-flex min-h-[30px] items-center justify-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-semibold transition-colors whitespace-nowrap ${
              composerMode === "inbound"
                ? "bg-white text-[#111b21] shadow-2xs ring-1 ring-[#d1d7db]"
                : "text-[#54656f] hover:text-[#111b21]"
            }`}
          >
            <ArrowDownLeft className="h-3 w-3 shrink-0 text-[#008069]" />
            <span>Resposta</span>
          </button>
        </div>

        {/* Focused mobile utility bar (keeps Send/Save 1 tap away even with keyboard open) */}
        {isComposerFocused && (
          <div className="flex items-center justify-between gap-2 lg:hidden">
            <span className="truncate text-[11px] font-semibold text-[#008069]">
              {composerMode === "outbound" ? "Mensagem" : "Resposta recebida"}
            </span>
            <div className="flex shrink-0 items-center gap-1.5">
              {composerMode === "outbound" && whatsAppLink && (
                <a
                  href={whatsAppLink.url}
                  target={getWhatsAppLinkTarget(whatsAppLink)}
                  rel={
                    whatsAppLink.isNativeScheme
                      ? undefined
                      : "noopener noreferrer"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleOpenWhatsAppBusiness}
                  aria-disabled={!draftMessage.trim()}
                  className={`inline-flex min-h-[26px] items-center gap-1 rounded-md bg-[#008069] px-2.5 text-[11px] font-semibold text-white whitespace-nowrap ${
                    !draftMessage.trim() ? "opacity-50" : ""
                  }`}
                >
                  <MessageCircle className="h-3 w-3 shrink-0" />
                  Enviar
                </a>
              )}
              {composerMode === "inbound" && (
                <button
                  type="button"
                  disabled={(!replyText.trim() && !replyImageUrl) || isReadingPrint}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleSaveInboundReply}
                  className="inline-flex min-h-[26px] items-center gap-1 rounded-md bg-[#008069] px-2.5 text-[11px] font-semibold text-white disabled:opacity-50 whitespace-nowrap"
                >
                  <Check className="h-3 w-3 shrink-0" />
                  Salvar
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={dismissComposerKeyboard}
                className="inline-flex min-h-[26px] items-center gap-1 rounded-md bg-white px-2 text-[11px] font-semibold text-[#54656f] shadow-2xs whitespace-nowrap"
              >
                <ChevronDown className="h-3 w-3" />
                Fechar
              </button>
            </div>
          </div>
        )}

        {composerMode === "outbound" ? (
          <>
            {/* Single row: saved message selector pills on left + Send WhatsApp button on right */}
            <div
              className={`items-center gap-1.5 ${
                isComposerFocused ? "hidden lg:flex" : "flex"
              }`}
            >
              <div className="no-scrollbar flex min-w-0 flex-1 flex-nowrap items-center gap-1 overflow-x-auto py-0.5">
                {quickActions.map((act) => {
                  const isActive = activeQuickActionId === act.id;
                  const colorKey: QuickActionColor = act.activeColor ?? "emerald";
                  return (
                    <button
                      key={act.id}
                      type="button"
                      aria-pressed={isActive}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={act.onClick}
                      className={`inline-flex min-h-[30px] items-center gap-1 rounded-lg px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap shrink-0 transition-colors ${
                        isActive
                          ? ACTIVE_QUICK_CLASSES[colorKey]
                          : "bg-white text-[#54656f] ring-1 ring-[#e2e6ea] hover:text-[#111b21]"
                      }`}
                    >
                      {renderQuickIcon(act.icon)}
                      {act.label}
                    </button>
                  );
                })}
              </div>

              {whatsAppLink ? (
                <a
                  href={whatsAppLink.url}
                  target={getWhatsAppLinkTarget(whatsAppLink)}
                  rel={
                    whatsAppLink.isNativeScheme
                      ? undefined
                      : "noopener noreferrer"
                  }
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={handleOpenWhatsAppBusiness}
                  aria-disabled={!draftMessage.trim()}
                  title={whatsAppLink.buttonLabel}
                  className={`inline-flex min-h-[32px] shrink-0 items-center justify-center gap-1 rounded-lg bg-[#008069] px-3 text-[11px] font-semibold text-white transition-colors hover:bg-[#016a57] whitespace-nowrap ${
                    !draftMessage.trim() ? "opacity-50" : ""
                  }`}
                >
                  <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                  <span>Enviar</span>
                </a>
              ) : (
                <span className="shrink-0 text-[10px] font-medium text-[#667781]">
                  Sem nº
                </span>
              )}
            </div>

            <textarea
              ref={outboundTextareaRef}
              rows={2}
              value={draftMessage}
              onFocus={handleComposerFocus}
              onBlur={handleComposerBlur}
              onChange={(e) => onDraftChange(e.target.value)}
              placeholder={
                whatsAppLink
                  ? channel === "person"
                    ? "Mensagem para enviar..."
                    : "Mensagem para o pastor..."
                  : missingPhoneHint
              }
              className="custom-scrollbar w-full resize-none overflow-y-auto rounded-xl bg-white px-2.5 py-1.5 text-[16px] leading-snug text-[#111b21] placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#008069]/50 sm:text-xs"
            />

            {sendError && (
              <p className="rounded-lg bg-red-50 px-2.5 py-1 text-[11px] text-red-800">
                {sendError}
              </p>
            )}

            {sendNotice && (
              <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1 text-[11px] font-medium text-[#008069]">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{sendNotice}</span>
              </div>
            )}
          </>
        ) : (
          <>
            {/* Single row: Colar + Print (+ Foto on pastor) on left + Salvar on right */}
            <div className="flex items-center justify-between gap-1.5">
              <div className="no-scrollbar flex min-w-0 flex-1 items-center gap-1 overflow-x-auto">
                <button
                  type="button"
                  disabled={isReadingPrint}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => void handlePasteReply()}
                  className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-0.5 text-[11px] font-semibold text-[#008069] ring-1 ring-[#e2e6ea] hover:bg-[#e7fce3] disabled:opacity-50 whitespace-nowrap"
                >
                  <ClipboardPaste className="h-3.5 w-3.5" />
                  Colar
                </button>
                <button
                  type="button"
                  disabled={isReadingPrint}
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={() => printInputRef.current?.click()}
                  className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg bg-[#e7fce3] px-2.5 py-0.5 text-[11px] font-semibold text-[#008069] ring-1 ring-[#00a884]/25 hover:bg-[#d1f7c8] disabled:opacity-60 whitespace-nowrap"
                >
                  {isReadingPrint ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Lendo...
                    </>
                  ) : (
                    <>
                      <ImagePlus className="h-3.5 w-3.5" />
                      Print
                    </>
                  )}
                </button>
                {channel === "pastor" && (
                  <button
                    type="button"
                    disabled={isReadingPrint}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={() => photoInputRef.current?.click()}
                    className="inline-flex min-h-[30px] shrink-0 items-center gap-1 rounded-lg bg-white px-2.5 py-0.5 text-[11px] font-medium text-[#54656f] ring-1 ring-[#e2e6ea] hover:text-[#111b21] disabled:opacity-50 whitespace-nowrap"
                    title="Anexar foto do atendimento enviada pelo pastor"
                  >
                    <Camera className="h-3.5 w-3.5 text-[#008069]" />
                    {replyImageUrl ? "Trocar" : "Foto"}
                  </button>
                )}
              </div>

              <button
                type="button"
                disabled={(!replyText.trim() && !replyImageUrl) || isReadingPrint}
                onMouseDown={(e) => e.preventDefault()}
                onClick={handleSaveInboundReply}
                className="inline-flex min-h-[32px] shrink-0 items-center gap-1 rounded-lg bg-[#008069] px-3 text-[11px] font-semibold text-white hover:bg-[#016a57] disabled:opacity-50 whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5" />
                Salvar
              </button>

              <input
                ref={printInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) await extractMissingRepliesFromImage(file);
                  e.target.value = "";
                }}
              />
              {channel === "pastor" && (
                <input
                  ref={photoInputRef}
                  type="file"
                  accept="image/png,image/jpeg,image/webp"
                  className="hidden"
                  onChange={async (e) => {
                    const file = e.target.files?.[0];
                    if (!file) return;
                    try {
                      const dataUrl = await resizeImageFileToDataUrl(file);
                      setReplyImageUrl(dataUrl);
                      setSendError(null);
                    } catch {
                      setSendError("Não foi possível carregar essa foto.");
                    }
                    e.target.value = "";
                  }}
                />
              )}
            </div>

            {replyImageUrl && (
              <div className="flex items-center justify-between gap-2 rounded-lg bg-white px-2 py-1">
                <div className="flex min-w-0 items-center gap-2">
                  <img
                    src={replyImageUrl}
                    alt="Foto anexada"
                    className="h-8 w-8 rounded object-cover"
                  />
                  <span className="truncate text-[11px] font-medium text-[#111b21]">
                    Foto anexada
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyImageUrl(null)}
                  className="rounded-full p-1 text-[#667781] hover:bg-[#f0f2f5]"
                  aria-label="Remover foto"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            <textarea
              ref={inboundTextareaRef}
              rows={2}
              value={replyText}
              onFocus={handleComposerFocus}
              onBlur={handleComposerBlur}
              onChange={(e) => setReplyText(e.target.value)}
              onPaste={async (e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                for (const item of items) {
                  if (item.type.startsWith("image/")) {
                    const blob = item.getAsFile();
                    if (blob) {
                      e.preventDefault();
                      await extractMissingRepliesFromImage(blob);
                      return;
                    }
                  }
                }
              }}
              placeholder={
                channel === "person"
                  ? "Cole a resposta da pessoa..."
                  : "Cole a resposta ou relato do pastor..."
              }
              className="custom-scrollbar w-full resize-none overflow-y-auto rounded-xl bg-white px-2.5 py-1.5 text-[16px] leading-snug text-[#111b21] placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#008069]/50 sm:text-xs"
            />

            {sendError && (
              <p className="rounded-lg bg-red-50 px-2.5 py-1 text-[11px] text-red-800">
                {sendError}
              </p>
            )}

            {sendNotice && (
              <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1 text-[11px] font-medium text-[#008069]">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{sendNotice}</span>
              </div>
            )}
          </>
        )}
      </div>
    </div>
  );
};
