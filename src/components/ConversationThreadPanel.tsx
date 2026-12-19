import React, { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Camera,
  Check,
  Copy,
  ImagePlus,
  Loader2,
  MapPin,
  Maximize2,
  MessageCircle,
  MessageSquarePlus,
  RefreshCw,
  Save,
  Send,
  X,
} from "lucide-react";
import type {
  ConversationChannel,
  ConversationMessage,
  WhatsAppCloudStatus,
} from "../types";
import { safeFetchJson } from "../utils/api";
import { formatPhoneWithCountryCode, type WhatsAppLinkInfo } from "../utils/whatsapp";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";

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
  onAppendMessage: (msg: ConversationMessage, clearDraftAfterSend?: boolean) => void;
  onMarkRead: () => void;
  onZoomImage: (dataUrl: string) => void;
  headerExtra?: React.ReactNode;
}

function formatMessageTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return d.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function getDeliveryModeLabel(mode: ConversationMessage["deliveryMode"]): string {
  switch (mode) {
    case "cloud_api":
      return "API Business";
    case "whatsapp_business":
      return "WA Business";
    case "manual_log":
      return "Registrado";
  }
}

export const ConversationThreadPanel: React.FC<ConversationThreadPanelProps> = ({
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
  onZoomImage,
  headerExtra,
}) => {
  const [copied, setCopied] = useState(false);
  const [isSendingApi, setIsSendingApi] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [sendNotice, setSendNotice] = useState<string | null>(null);

  // Inbound reply recorder state
  const [isReplyBoxOpen, setIsReplyBoxOpen] = useState(false);
  const [replyText, setReplyText] = useState("");
  const [replyImageUrl, setReplyImageUrl] = useState<string | null>(null);
  const [isExtractingReply, setIsExtractingReply] = useState(false);
  const [replyError, setReplyError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const replyImageInputRef = useRef<HTMLInputElement>(null);
  const ocrReplyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({ behavior: "smooth", block: "nearest" });
  }, [messages.length]);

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
    wamid?: string
  ): ConversationMessage => ({
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    channel,
    direction: "outbound",
    text: draftMessage.trim(),
    timestamp: new Date().toISOString(),
    deliveryMode,
    wamid,
    senderLabel: "Você",
  });

  const handleSendViaCloudApi = async () => {
    const cleanText = draftMessage.trim();
    if (!cleanText || !recipientPhone.trim()) return;
    setIsSendingApi(true);
    setSendError(null);
    setSendNotice(null);
    try {
      const { ok, data } = await safeFetchJson<{
        ok?: boolean;
        messageId?: string;
        timestamp?: string;
      }>("/api/whatsapp/send", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          toPhone: recipientPhone,
          text: cleanText,
        }),
      });
      if (!ok) {
        throw new Error(
          data.error || "Não foi possível enviar pela API do WhatsApp."
        );
      }
      onAppendMessage(makeOutboundMessage("cloud_api", data.messageId), true);
      setSendNotice("Mensagem enviada pelo WhatsApp Business API e salva no histórico.");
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
    setSendNotice("Envio registrado na linha do tempo.");
    window.setTimeout(() => setSendNotice(null), 3000);
  };

  const handleOpenWhatsAppBusiness = () => {
    if (!draftMessage.trim()) return;
    setSendError(null);
    onAppendMessage(makeOutboundMessage("whatsapp_business"), true);
    setSendNotice("Aberto no WhatsApp Business e salvo no histórico.");
    window.setTimeout(() => setSendNotice(null), 3000);
  };

  const handleSaveInboundReply = () => {
    const cleanText = replyText.trim();
    if (!cleanText && !replyImageUrl) {
      setReplyError("Digite/cole a resposta recebida ou anexe uma imagem.");
      return;
    }
    setReplyError(null);
    onAppendMessage(
      {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        channel,
        direction: "inbound",
        text:
          cleanText ||
          (channel === "pastor"
            ? "[Foto do atendimento enviada pelo pastor]"
            : "[Imagem recebida]"),
        timestamp: new Date().toISOString(),
        deliveryMode: "manual_log",
        imageDataUrl: replyImageUrl || undefined,
        senderLabel:
          channel === "person"
            ? recipientName || "Pessoa Atendida"
            : recipientName || "Pastor",
      },
      false
    );
    setReplyText("");
    setReplyImageUrl(null);
    setIsReplyBoxOpen(false);
  };

  const handleExtractReplyFromPrint = async (blob: Blob) => {
    setIsExtractingReply(true);
    setReplyError(null);
    try {
      const dataUrl = await resizeImageFileToDataUrl(blob);
      const mimeMatch = dataUrl.match(/^data:(image\/[a-zA-Z+]+);base64,/);
      const mimeType = mimeMatch?.[1] ?? "image/jpeg";
      const { ok, data } = await safeFetchJson<{ replyText?: string }>(
        "/api/whatsapp/extract-reply",
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            imageBase64: dataUrl,
            mimeType,
            senderHint:
              channel === "person"
                ? recipientName || "pessoa atendida"
                : recipientName || "pastor",
          }),
        }
      );
      if (!ok) {
        throw new Error(data.error || "Não foi possível ler o print.");
      }
      if (data.replyText?.trim()) {
        setReplyText((prev) =>
          prev.trim() ? `${prev.trim()}\n${data.replyText?.trim()}` : data.replyText?.trim() ?? ""
        );
      } else {
        setReplyError("Nenhuma mensagem recebida identificada no print.");
      }
    } catch (err) {
      setReplyError(
        err instanceof Error ? err.message : "Erro ao extrair texto do print."
      );
    } finally {
      setIsExtractingReply(false);
    }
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

  const lastMessage = messages[messages.length - 1];

  return (
    <div className="flex flex-col rounded-2xl border border-slate-200 bg-white p-3.5 sm:rounded-xl sm:p-5 space-y-3 sm:space-y-3.5">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-2 border-b border-slate-100 pb-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-sm font-bold text-slate-900">{title}</h3>
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkRead}
                className="text-[11px] font-semibold text-emerald-700 hover:underline whitespace-nowrap"
                title="Clique para marcar como lida"
              >
                · {unreadCount} {unreadCount === 1 ? "nova resposta" : "novas respostas"}
              </button>
            )}
          </div>
          <p className="truncate text-xs text-slate-500">
            {recipientName || (channel === "person" ? "Pessoa" : "Pastor")} ·{" "}
            <span className="font-mono tabular-nums">
              {recipientPhone.trim()
                ? formatPhoneWithCountryCode(recipientPhone)
                : missingPhoneHint}
            </span>
          </p>
        </div>

        {lastMessage && (
          <div className="text-right text-[11px] text-slate-500 tabular-nums shrink-0">
            <div>Última: {formatMessageTime(lastMessage.timestamp)}</div>
            <div className="font-medium text-slate-700">
              {lastMessage.direction === "inbound"
                ? `Resposta (${channel === "person" ? "Pessoa" : "Pastor"})`
                : "Enviada por você"}
            </div>
          </div>
        )}
      </div>

      {/* Optional Pastor Selector Slot */}
      {headerExtra}

      {/* Chronological Thread History */}
      <div className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
            Histórico da Conversa ({messages.length})
          </span>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <button
                type="button"
                onClick={onMarkRead}
                className="text-[11px] font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap"
              >
                Marcar como lida
              </button>
            )}
            <button
              type="button"
              onClick={() => setIsReplyBoxOpen((v) => !v)}
              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition-colors whitespace-nowrap ${
                isReplyBoxOpen
                  ? "border-blue-600 bg-blue-50 text-blue-800"
                  : "border-slate-200 bg-white text-slate-700 hover:bg-slate-50"
              }`}
            >
              <MessageSquarePlus className="h-3 w-3" />
              {isReplyBoxOpen ? "Fechar registro" : "+ Registrar resposta"}
            </button>
          </div>
        </div>

        <div className="custom-scrollbar max-h-[42vh] min-h-[112px] space-y-2 overflow-y-auto overscroll-contain rounded-xl border border-slate-200 bg-slate-50/70 p-3 sm:max-h-60 sm:rounded-lg">
          {messages.length === 0 ? (
            <div className="flex h-20 flex-col items-center justify-center text-center text-xs text-slate-500">
              <p>Nenhuma mensagem trocada neste atendimento ainda.</p>
              <p className="mt-0.5 text-[11px] text-slate-400">
                Envie a mensagem abaixo ou clique em "+ Registrar resposta" para acompanhar tudo aqui.
              </p>
            </div>
          ) : (
            messages.map((msg) => {
              const isOutbound = msg.direction === "outbound";
              return (
                <div
                  key={msg.id}
                  className={`flex ${isOutbound ? "justify-end" : "justify-start"}`}
                >
                  <div
                    className={`max-w-[88%] rounded-xl border px-3 py-2 text-xs shadow-2xs ${
                      isOutbound
                        ? "border-emerald-200 bg-emerald-50 text-slate-900"
                        : "border-slate-200 bg-white text-slate-900"
                    }`}
                  >
                    <div className="mb-1 flex items-center justify-between gap-3 text-[10px] font-semibold text-slate-500">
                      <span
                        className={
                          isOutbound ? "text-emerald-800" : "text-blue-800"
                        }
                      >
                        {isOutbound
                          ? "Você"
                          : msg.senderLabel ||
                            (channel === "person" ? "Pessoa Atendida" : "Pastor")}
                      </span>
                      <span className="font-mono tabular-nums">
                        {formatMessageTime(msg.timestamp)} ·{" "}
                        {getDeliveryModeLabel(msg.deliveryMode)}
                      </span>
                    </div>

                    {msg.imageDataUrl && (
                      <button
                        type="button"
                        onClick={() => onZoomImage(msg.imageDataUrl!)}
                        className="group relative mb-2 block overflow-hidden rounded-lg border border-slate-200 bg-slate-100"
                        title="Ampliar foto/anexo"
                      >
                        <img
                          src={msg.imageDataUrl}
                          alt="Anexo da conversa"
                          className="max-h-36 w-auto object-cover"
                        />
                        <span className="absolute right-1.5 top-1.5 rounded bg-slate-900/70 p-1 text-white opacity-0 transition-opacity group-hover:opacity-100">
                          <Maximize2 className="h-3 w-3" />
                        </span>
                      </button>
                    )}

                    <p className="whitespace-pre-wrap leading-relaxed text-slate-800">
                      {msg.text}
                    </p>
                  </div>
                </div>
              );
            })
          )}
          <div ref={threadEndRef} />
        </div>

        {/* Inline Inbound Reply Recorder (paste text, paste print OCR, or attach pastor photo) */}
        {isReplyBoxOpen && (
          <div className="space-y-2.5 rounded-lg border border-blue-200 bg-blue-50/50 p-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-blue-950">
                Registrar resposta recebida ({channel === "person" ? "Pessoa" : "Pastor"})
              </span>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={isExtractingReply}
                  onClick={() => ocrReplyInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-blue-200 bg-white px-2 py-1 text-[11px] font-medium text-blue-800 hover:bg-blue-50 disabled:opacity-60 whitespace-nowrap"
                >
                  {isExtractingReply ? (
                    <>
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Lendo print...
                    </>
                  ) : (
                    <>
                      <ImagePlus className="h-3 w-3" />
                      Ler Print da Resposta
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => replyImageInputRef.current?.click()}
                  className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                >
                  <Camera className="h-3 w-3" />
                  {channel === "pastor" ? "Anexar Foto" : "Anexar Imagem"}
                </button>
              </div>
              <input
                ref={ocrReplyInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (file) await handleExtractReplyFromPrint(file);
                  e.target.value = "";
                }}
              />
              <input
                ref={replyImageInputRef}
                type="file"
                accept="image/png,image/jpeg,image/webp"
                className="hidden"
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  const dataUrl = await resizeImageFileToDataUrl(file);
                  setReplyImageUrl(dataUrl);
                  e.target.value = "";
                }}
              />
            </div>

            <textarea
              rows={3}
              value={replyText}
              onChange={(e) => setReplyText(e.target.value)}
              onPaste={async (e) => {
                const items = e.clipboardData?.items;
                if (!items) return;
                for (const item of items) {
                  if (item.type.startsWith("image/")) {
                    const blob = item.getAsFile();
                    if (blob) {
                      e.preventDefault();
                      if (channel === "pastor" && !replyImageUrl) {
                        const dataUrl = await resizeImageFileToDataUrl(blob);
                        setReplyImageUrl(dataUrl);
                      } else {
                        await handleExtractReplyFromPrint(blob);
                      }
                      return;
                    }
                  }
                }
              }}
              placeholder={
                channel === "person"
                  ? "Cole aqui a resposta da pessoa ou use Ler Print acima..."
                  : "Cole aqui a resposta do pastor ou anexe a foto acima..."
              }
              className="w-full rounded-xl border border-blue-200 bg-white px-3 py-2.5 text-base leading-relaxed text-slate-900 focus:border-blue-600 focus:outline-none sm:rounded-lg sm:py-2 sm:text-xs"
            />

            {replyImageUrl && (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white p-2">
                <div className="flex items-center gap-2 min-w-0">
                  <img
                    src={replyImageUrl}
                    alt="Foto anexada"
                    className="h-10 w-10 rounded object-cover border border-slate-200"
                  />
                  <span className="truncate text-[11px] font-medium text-slate-700">
                    Imagem anexada à resposta
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => setReplyImageUrl(null)}
                  className="rounded p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-700"
                  aria-label="Remover imagem"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            )}

            {replyError && (
              <div className="flex items-center gap-1.5 text-[11px] text-red-700">
                <AlertCircle className="h-3.5 w-3.5 shrink-0" />
                <span>{replyError}</span>
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  setIsReplyBoxOpen(false);
                  setReplyError(null);
                }}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleSaveInboundReply}
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-800"
              >
                <Check className="h-3.5 w-3.5" />
                Salvar na Conversa
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Composer Section */}
      <div className="space-y-2.5 border-t border-slate-100 pt-3">
        <div className="space-y-1.5 sm:flex sm:flex-wrap sm:items-center sm:justify-between sm:gap-2 sm:space-y-0">
          <span className="block text-[11px] font-semibold text-slate-600">
            Nova mensagem / Acompanhamento:
          </span>
          <div className="no-scrollbar flex flex-nowrap items-center gap-1.5 overflow-x-auto pb-0.5 sm:flex-wrap sm:pb-0">
            {quickActions.map((act) => (
              <button
                key={act.id}
                type="button"
                onClick={act.onClick}
                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 sm:min-h-0 sm:px-2 ${
                  act.variant === "blue"
                    ? "border-blue-200 bg-blue-50 text-blue-800 hover:bg-blue-100"
                    : "border-slate-200 text-slate-600 hover:bg-slate-50"
                }`}
              >
                {renderQuickIcon(act.icon)}
                {act.label}
              </button>
            ))}
            <button
              type="button"
              onClick={onSaveAsDefaultTemplate}
              className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 sm:min-h-0 sm:px-2 ${
                templateSavedFeedback
                  ? "border-emerald-300 bg-emerald-50 text-emerald-800"
                  : "border-slate-200 text-slate-700 hover:bg-slate-50"
              }`}
            >
              {templateSavedFeedback ? (
                <>
                  <Check className="h-3 w-3 text-emerald-700" />
                  Padrão Salvo!
                </>
              ) : (
                <>
                  <Save className="h-3 w-3" />
                  Salvar como padrão
                </>
              )}
            </button>
          </div>
        </div>

        <textarea
          rows={5}
          value={draftMessage}
          onChange={(e) => onDraftChange(e.target.value)}
          placeholder={
            channel === "person"
              ? "Digite a mensagem para a pessoa ou toque em 1º Contato / + Endereço..."
              : "Digite a mensagem para o pastor ou toque em Encaminhamento..."
          }
          className="custom-scrollbar w-full rounded-xl border border-slate-200 bg-slate-50/50 px-3 py-2.5 text-base leading-relaxed text-slate-900 focus:border-blue-600 focus:bg-white focus:outline-none sm:rounded-lg sm:py-2 sm:text-xs"
        />

        {sendError && (
          <div className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
            <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-red-600" />
            <span>{sendError}</span>
          </div>
        )}

        {sendNotice && (
          <div className="flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-medium text-emerald-800">
            <Check className="h-3.5 w-3.5 shrink-0 text-emerald-700" />
            <span>{sendNotice}</span>
          </div>
        )}

        {/* Action Buttons: Full-width primary + evenly paired secondary buttons on mobile */}
        <div className="grid grid-cols-2 gap-2 pt-0.5 sm:flex sm:flex-wrap sm:items-center">
          {cloudStatus.configured && recipientPhone.trim() ? (
            <>
              <button
                type="button"
                disabled={isSendingApi || !draftMessage.trim()}
                onClick={handleSendViaCloudApi}
                className="col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 active:scale-[0.98] disabled:opacity-50 sm:order-2 sm:min-h-0 sm:flex-1 sm:rounded-lg sm:py-2 whitespace-nowrap"
              >
                {isSendingApi ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin sm:h-3.5 sm:w-3.5" />
                    Enviando...
                  </>
                ) : (
                  <>
                    <Send className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                    Enviar Direto (API)
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 sm:order-1 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copiada
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar
                  </>
                )}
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
                  className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-semibold text-emerald-900 hover:bg-emerald-100 active:bg-emerald-200 sm:order-3 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
                >
                  <MessageCircle className="h-3.5 w-3.5" />
                  WA Business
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
                className={`col-span-2 inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl bg-emerald-700 px-3.5 py-2.5 text-xs font-semibold text-white hover:bg-emerald-800 active:scale-[0.98] sm:order-2 sm:min-h-0 sm:flex-1 sm:rounded-lg sm:py-2 whitespace-nowrap ${
                  !draftMessage.trim() ? "pointer-events-none opacity-50" : ""
                }`}
              >
                <MessageCircle className="h-4 w-4 sm:h-3.5 sm:w-3.5" />
                {whatsAppLink.buttonLabel}
              </a>

              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 sm:order-1 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copiada
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleRecordManualOutbound}
                title="Registrar envio no histórico sem abrir o WhatsApp"
                className="inline-flex min-h-[42px] items-center justify-center gap-1 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 active:bg-slate-100 disabled:opacity-50 sm:order-3 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
              >
                <Check className="h-3.5 w-3.5 text-emerald-700" />
                Só Registrar
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                disabled={!draftMessage.trim()}
                onClick={handleCopyDraft}
                className="inline-flex min-h-[42px] items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-50 sm:min-h-0 sm:rounded-lg whitespace-nowrap"
              >
                {copied ? (
                  <>
                    <Check className="h-3.5 w-3.5 text-emerald-600" />
                    Copiada
                  </>
                ) : (
                  <>
                    <Copy className="h-3.5 w-3.5" />
                    Copiar
                  </>
                )}
              </button>
              <span className="inline-flex min-h-[42px] items-center justify-center rounded-xl border border-slate-200 bg-slate-100 px-3 py-2 text-center text-[11px] font-medium text-slate-500 sm:min-h-0 sm:flex-1 sm:rounded-lg sm:text-xs">
                {missingPhoneHint}
              </span>
            </>
          )}
        </div>
      </div>
    </div>
  );
};
