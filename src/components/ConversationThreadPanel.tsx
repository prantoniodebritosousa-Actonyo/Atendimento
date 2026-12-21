import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  CheckCheck,
  Clock,
  Copy,
  Loader2,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquarePlus,
  RefreshCw,
  Save,
  Send,
} from "lucide-react";
import type {
  ConversationChannel,
  ConversationMessage,
  WhatsAppCloudStatus,
} from "../types";
import { safeFetchJson } from "../utils/api";
import {
  formatPhoneWithCountryCode,
  type WhatsAppLinkInfo,
  type WhatsAppTemplatePayload,
} from "../utils/whatsapp";

interface ConversationThreadPanelProps {
  channel: ConversationChannel;
  title: string;
  recipientName: string;
  recipientPhone: string;
  missingPhoneHint: string;
  messages: ConversationMessage[];
  unreadCount: number;
  draftMessage: string;
  onDraftChange: (text: string) => void;
  whatsAppLink: WhatsAppLinkInfo | null;
  cloudStatus: WhatsAppCloudStatus;
  quickActions: Array<{
    id: string;
    label: string;
    icon: "refresh" | "map" | "clock" | "camera";
    variant?: "default" | "blue";
    onClick: () => void;
  }>;
  onSaveAsDefaultTemplate: () => void;
  templateSavedFeedback: boolean;
  onAppendMessage: (
    msg: ConversationMessage,
    clearDraftAfterSend?: boolean
  ) => void;
  onMarkRead: () => void;
  onRefreshInbox?: () => Promise<void>;
  onZoomImage: (dataUrl: string) => void;
  headerExtra?: React.ReactNode;
  templatePayload?: WhatsAppTemplatePayload;
  preferTemplateSend?: boolean;
}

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

function getDeliveryModeShort(
  mode: ConversationMessage["deliveryMode"]
): string {
  switch (mode) {
    case "cloud_api":
      return "API";
    case "whatsapp_business":
      return "WA";
    case "manual_log":
      return "Reg.";
  }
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
  cloudStatus,
  quickActions,
  onSaveAsDefaultTemplate,
  templateSavedFeedback,
  onAppendMessage,
  onMarkRead,
  onRefreshInbox,
  onZoomImage,
  headerExtra,
  templatePayload,
  preferTemplateSend = false,
}) => {
  const [copied, setCopied] = useState(false);
  const [isSendingApi, setIsSendingApi] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages.length]);

  const handleManualRefresh = async () => {
    if (!onRefreshInbox || isRefreshing) return;
    setIsRefreshing(true);
    try {
      await onRefreshInbox();
    } finally {
      window.setTimeout(() => setIsRefreshing(false), 300);
    }
  };

  const handleCopyDraft = async () => {
    if (!draftMessage.trim()) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const makeOutboundMessage = (
    deliveryMode: ConversationMessage["deliveryMode"],
    extra?: {
      wamid?: string;
      deliveryStatus?: ConversationMessage["deliveryStatus"];
      recipientWaId?: string;
    }
  ): ConversationMessage => ({
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    channel,
    direction: "outbound",
    text: draftMessage.trim(),
    timestamp: new Date().toISOString(),
    deliveryMode,
    wamid: extra?.wamid,
    deliveryStatus: extra?.deliveryStatus,
    recipientWaId: extra?.recipientWaId,
    senderLabel: "Você",
  });

  const hasRecentInboundWithin24h = messages.some((m) => {
    if (m.direction !== "inbound") return false;
    const ts = new Date(m.timestamp).getTime();
    return Number.isFinite(ts) && Date.now() - ts < 24 * 60 * 60 * 1000;
  });

  const shouldUseTemplate = Boolean(
    templatePayload && (preferTemplateSend || !hasRecentInboundWithin24h)
  );

  const handleSendViaCloudApi = async () => {
    const cleanText = draftMessage.trim();
    if ((!cleanText && !shouldUseTemplate) || !recipientPhone.trim()) return;
    setIsSendingApi(true);
    setSendError(null);
    setSendNotice(null);
    try {
      const requestBody =
        shouldUseTemplate && templatePayload
          ? {
              toPhone: recipientPhone,
              templateName: templatePayload.name,
              templateLanguage: templatePayload.language,
              templateComponents: templatePayload.components,
              text: cleanText,
            }
          : {
              toPhone: recipientPhone,
              text: cleanText,
            };
      const { ok, data } = await safeFetchJson<{
        ok?: boolean;
        messageId?: string;
        waId?: string;
        messageStatus?: string;
        timestamp?: string;
      }>("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(requestBody),
      });
      if (!ok) {
        throw new Error(
          data.error || "Não foi possível enviar pela API do WhatsApp."
        );
      }
      const rawStatus = (data.messageStatus || "accepted").toLowerCase();
      const initialStatus: ConversationMessage["deliveryStatus"] =
        rawStatus === "sent" ||
        rawStatus === "delivered" ||
        rawStatus === "read" ||
        rawStatus === "failed"
          ? rawStatus
          : "accepted";
      const recordedMsg = makeOutboundMessage("cloud_api", {
        wamid: data.messageId,
        deliveryStatus: initialStatus,
        recipientWaId: data.waId,
      });
      if (shouldUseTemplate && templatePayload && !recordedMsg.text) {
        recordedMsg.text = `[Modelo ${templatePayload.name}]`;
      }
      onAppendMessage(recordedMsg, true);
      setSendNotice(
        shouldUseTemplate && templatePayload
          ? `Modelo "${templatePayload.name}" enviado e registrado na conversa.`
          : "Enviada e registrada na conversa."
      );
      window.setTimeout(() => setSendNotice(null), 3500);
    } catch (err) {
      setSendError(
        err instanceof Error
          ? err.message
          : "Erro ao enviar pela API do WhatsApp."
      );
    } finally {
      setIsSendingApi(false);
    }
  };

  const handleRecordManualOutbound = () => {
    if (!draftMessage.trim()) return;
    setSendError(null);
    onAppendMessage(makeOutboundMessage("manual_log"), true);
    setSendNotice("Registrada no histórico.");
    window.setTimeout(() => setSendNotice(null), 2500);
  };

  const handleOpenWhatsAppBusiness = () => {
    if (!draftMessage.trim()) return;
    setSendError(null);
    onAppendMessage(makeOutboundMessage("whatsapp_business"), true);
    setSendNotice("Salva no histórico e aberta no WA Business.");
    window.setTimeout(() => setSendNotice(null), 3000);
  };

  const renderQuickIcon = (icon: "refresh" | "map" | "clock" | "camera") => {
    switch (icon) {
      case "refresh":
        return <RefreshCw className="h-3 w-3" />;
      case "map":
        return <MapPin className="h-3 w-3" />;
      case "clock":
        return <MessageSquarePlus className="h-3 w-3" />;
      case "camera":
        return <Camera className="h-3 w-3" />;
    }
  };

  const renderDeliveryTick = (msg: ConversationMessage) => {
    if (msg.direction !== "outbound") return null;
    if (msg.deliveryMode !== "cloud_api") {
      return <Check className="h-3 w-3 text-[#667781]" />;
    }
    switch (msg.deliveryStatus) {
      case "read":
        return (
          <CheckCheck
            className="h-3.5 w-3.5 text-[#53bdeb]"
            aria-label="Lida"
          />
        );
      case "delivered":
        return (
          <CheckCheck
            className="h-3.5 w-3.5 text-[#667781]"
            aria-label="Entregue"
          />
        );
      case "sent":
        return (
          <Check className="h-3 w-3 text-[#667781]" aria-label="Enviada" />
        );
      case "failed":
        return (
          <AlertCircle
            className="h-3.5 w-3.5 text-red-600"
            aria-label="Falha na entrega"
          />
        );
      default:
        return (
          <Clock
            className="h-3 w-3 text-amber-600"
            aria-label="Aguardando entrega"
          />
        );
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-[#d1d7db] lg:shadow-xs">
      {/* WhatsApp-style Chat Header */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#e9edef] bg-[#f0f2f5] px-3 py-2 sm:px-3.5">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="truncate text-sm font-semibold text-[#111b21]">
              {title}
            </h3>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkRead}
                className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[10px] font-bold text-white tabular-nums"
                title="Marcar como lida"
              >
                {unreadCount}
              </button>
            )}
          </div>
          <p className="truncate text-[11px] text-[#667781]">
            {recipientName || (channel === "person" ? "Pessoa" : "Pastor")} ·{" "}
            <span className="font-mono tabular-nums">
              {recipientPhone.trim()
                ? formatPhoneWithCountryCode(recipientPhone)
                : missingPhoneHint}
            </span>
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {onRefreshInbox && (
            <button
              type="button"
              onClick={handleManualRefresh}
              disabled={isRefreshing}
              title="Atualizar respostas recebidas"
              aria-label="Atualizar respostas recebidas"
              className="inline-flex h-8 w-8 items-center justify-center rounded-full text-[#54656f] transition-colors hover:bg-[#e2e6e9] disabled:opacity-60"
            >
              <RefreshCw
                className={`h-4 w-4 ${isRefreshing ? "animate-spin text-[#008069]" : ""}`}
              />
            </button>
          )}
        </div>
      </div>

      {/* Optional Pastor Selector */}
      {headerExtra && (
        <div className="shrink-0 border-b border-[#e9edef] bg-white px-3 py-1.5 sm:px-3.5">
          {headerExtra}
        </div>
      )}

      {/* WhatsApp Wallpaper Chat History (only this section scrolls) */}
      <div className="wa-chat-bg custom-scrollbar flex-1 min-h-0 space-y-2 overflow-y-auto overscroll-contain px-3 py-2.5 sm:px-4">
        {messages.length === 0 ? (
          <div className="flex h-32 items-center justify-center">
            <div className="rounded-xl bg-white/90 px-4 py-2.5 text-center text-xs text-[#54656f] shadow-2xs">
              Nenhuma mensagem registrada ainda.
              <div className="mt-0.5 text-[11px] text-[#667781]">
                Envie abaixo ou registre respostas recebidas.
              </div>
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
                  <div className="flex justify-center py-1">
                    <span className="rounded-lg bg-white/90 px-2.5 py-0.5 text-[10px] font-medium text-[#54656f] shadow-2xs">
                      {dateLabel}
                    </span>
                  </div>
                )}

                <div
                  className={`flex ${isOutbound ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl px-3 py-2 text-[13px] shadow-2xs ${
                      isOutbound
                        ? "rounded-tr-sm bg-[#d9fdd3] text-[#111b21]"
                        : "rounded-tl-sm bg-white text-[#111b21]"
                    }`}
                  >
                    {!isOutbound && (
                      <div className="mb-0.5 text-[11px] font-semibold text-[#008069]">
                        {msg.senderLabel ||
                          (channel === "person" ? "Pessoa" : "Pastor")}
                      </div>
                    )}

                    {msg.imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => onZoomImage(msg.imageDataUrl!)}
                        className="group relative mb-1.5 block overflow-hidden rounded-lg bg-black/5"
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

                    <p className="whitespace-pre-wrap leading-relaxed break-words">
                      {msg.text}
                    </p>

                    <div className="mt-1 flex items-center justify-end gap-1 text-[10px] text-[#667781] tabular-nums">
                      <span>{getDeliveryModeShort(msg.deliveryMode)}</span>
                      <span>·</span>
                      <span>{formatMessageTime(msg.timestamp)}</span>
                      {renderDeliveryTick(msg)}
                    </div>

                    {isOutbound &&
                      msg.deliveryMode === "cloud_api" &&
                      msg.deliveryStatus === "failed" && (
                        <div className="mt-1.5 space-y-1 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-900">
                          <p className="font-semibold">
                            Não entregue
                            {msg.deliveryErrorCode
                              ? ` (${msg.deliveryErrorCode})`
                              : ""}
                          </p>
                          <p className="leading-snug text-red-800">
                            {msg.deliveryError ||
                              "A Meta recusou ou não conseguiu entregar esta mensagem."}
                          </p>
                          {whatsAppLink && (
                            <a
                              href={whatsAppLink.url}
                              target={
                                whatsAppLink.isNativeScheme
                                  ? undefined
                                  : "_blank"
                              }
                              rel={
                                whatsAppLink.isNativeScheme
                                  ? undefined
                                  : "noopener noreferrer"
                              }
                              className="inline-flex items-center gap-1 font-semibold text-red-900 underline"
                            >
                              <MessageCircle className="h-3 w-3" />
                              Enviar pelo WA Business
                            </a>
                          )}
                        </div>
                      )}
                  </div>
                </div>
              </React.Fragment>
            );
          })
        )}
        <div ref={threadEndRef} />
      </div>

      {/* WhatsApp-style Composer (always pinned at bottom of screen) */}
      <div className="shrink-0 space-y-1.5 border-t border-[#e9edef] bg-[#f0f2f5] px-2.5 py-2 pb-safe sm:px-3.5 sm:py-2.5">
        {/* Quick templates row */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto">
          {quickActions.map((act) => (
            <button
              key={act.id}
              type="button"
              onClick={act.onClick}
              className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                act.variant === "blue"
                  ? "bg-[#e7fce3] text-[#008069] hover:bg-[#d1f7c8]"
                  : "bg-white text-[#54656f] hover:text-[#111b21]"
              }`}
            >
              {renderQuickIcon(act.icon)}
              {act.label}
            </button>
          ))}
          <button
            type="button"
            onClick={onSaveAsDefaultTemplate}
            title="Salvar texto atual como modelo padrão"
            className={`inline-flex min-h-[28px] items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
              templateSavedFeedback
                ? "bg-[#e7fce3] text-[#008069]"
                : "bg-white text-[#54656f] hover:text-[#111b21]"
            }`}
          >
            {templateSavedFeedback ? (
              <>
                <Check className="h-3 w-3" />
                Salvo
              </>
            ) : (
              <>
                <Save className="h-3 w-3" />
                Padrão
              </>
            )}
          </button>
        </div>

        <textarea
          rows={2}
          value={draftMessage}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={
            channel === "person"
              ? "Digite a mensagem..."
              : "Digite para o pastor..."
          }
          className="custom-scrollbar w-full resize-none rounded-xl bg-white px-3 py-2 text-base leading-snug text-[#111b21] placeholder:text-[#8696a0] focus:outline-none focus:ring-1 focus:ring-[#008069] sm:text-xs"
        />

        {cloudStatus.configured &&
          recipientPhone.trim() &&
          (shouldUseTemplate && templatePayload ? (
            <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1 text-[11px] leading-snug text-[#008069]">
              <Check className="h-3.5 w-3.5 shrink-0" />
              <span className="truncate">
                Modelo oficial:{" "}
                <strong className="font-mono">{templatePayload.name}</strong>
              </span>
            </div>
          ) : !hasRecentInboundWithin24h ? (
            <div className="flex items-start gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1.5 text-[11px] leading-snug text-amber-900">
              <Clock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber-700" />
              <span>
                Sem resposta nas últimas 24h: a Meta pode não entregar texto
                livre pela API. Use <strong>WA Business</strong> se precisar.
              </span>
            </div>
          ) : null)}

        {sendError && (
          <div className="flex items-start gap-1.5 rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
            <span>{sendError}</span>
          </div>
        )}

        {sendNotice && (
          <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1.5 text-[11px] font-medium text-[#008069]">
            <Check className="h-3.5 w-3.5 shrink-0" />
            <span>{sendNotice}</span>
          </div>
        )}

        {/* Composer Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {cloudStatus.configured && recipientPhone.trim() ? (
            <>
              <button
                type="button"
                disabled={
                  isSendingApi || (!draftMessage.trim() && !shouldUseTemplate)
                }
                onClick={handleSendViaCloudApi}
                className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#008069] px-4 py-2 text-xs font-semibold text-white hover:bg-[#016a57] disabled:opacity-50 whitespace-nowrap"
              >
                {isSendingApi ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Enviando...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4" />
                    Enviar Direto (API)
                  </>
                )}
              </button>
              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                title="Copiar mensagem"
                aria-label="Copiar mensagem"
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-medium text-[#54656f] hover:text-[#111b21] disabled:opacity-50 whitespace-nowrap"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-[#008069]" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                <span className="hidden sm:inline">
                  {copied ? "Copiada" : "Copiar"}
                </span>
              </button>
              {whatsAppLink && (
                <a
                  href={whatsAppLink.url}
                  target={whatsAppLink.isNativeScheme ? undefined : "_blank"}
                  rel={
                    whatsAppLink.isNativeScheme
                      ? undefined
                      : "noopener noreferrer"
                  }
                  onClick={handleOpenWhatsAppBusiness}
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-white px-3 text-xs font-semibold text-[#008069] hover:bg-[#e7fce3] whitespace-nowrap"
                >
                  <MessageCircle className="h-4 w-4" />
                  WA
                </a>
              )}
            </>
          ) : whatsAppLink ? (
            <>
              <a
                href={whatsAppLink.url}
                target={whatsAppLink.isNativeScheme ? undefined : "_blank"}
                rel={
                  whatsAppLink.isNativeScheme
                    ? undefined
                    : "noopener noreferrer"
                }
                onClick={handleOpenWhatsAppBusiness}
                className={`inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#008069] px-4 py-2 text-xs font-semibold text-white hover:bg-[#016a57] whitespace-nowrap ${
                  !draftMessage.trim() ? "pointer-events-none opacity-50" : ""
                }`}
              >
                <MessageCircle className="h-4 w-4" />
                {whatsAppLink.buttonLabel}
              </a>
              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                aria-label="Copiar mensagem"
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-medium text-[#54656f] hover:text-[#111b21] disabled:opacity-50 whitespace-nowrap"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-[#008069]" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleRecordManualOutbound}
                title="Registrar envio no histórico"
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-medium text-[#111b21] hover:bg-[#e7fce3] disabled:opacity-50 whitespace-nowrap"
              >
                <Check className="h-4 w-4 text-[#008069]" />
                Registrar
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-semibold text-[#111b21] disabled:opacity-50 whitespace-nowrap"
              >
                {copied ? (
                  <Check className="h-4 w-4 text-[#008069]" />
                ) : (
                  <Copy className="h-4 w-4" />
                )}
                {copied ? "Copiada" : "Copiar"}
              </button>
              <span className="flex-1 text-center text-[11px] font-medium text-[#667781]">
                {missingPhoneHint}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
