import React, {
  useEffect,
  useLayoutEffect,
  useMemo,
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
  Copy,
  FileUp,
  ImagePlus,
  Maximize2,
  MessageCircle,
  MessageSquarePlus,
  MapPin,
  RefreshCw,
  Save,
  Upload,
  X,
} from "lucide-react";
import type {
  ConversationChannel,
  ConversationMessage,
} from "../types";
import {
  formatPhoneWithCountryCode,
  parseWhatsAppChatExport,
  type WhatsAppLinkInfo,
} from "../utils/whatsapp";
import { resizeImageFileToDataUrl } from "./ScreenshotModal";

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
    variant?: "default" | "blue";
    onClick: () => void;
  }>;
  onSaveAsDefaultTemplate: () => void;
  templateSavedFeedback: boolean;
  onAppendMessage: (
    msg: ConversationMessage,
    clearDraftAfterSend?: boolean
  ) => void;
  onClearDraftIfMatches?: (expectedText: string) => void;
  onImportMessages: (msgs: ConversationMessage[]) => void;
  onMarkRead: () => void;
  onZoomImage: (dataUrl: string) => void;
  onComposerFocusChange?: (focused: boolean) => void;
  headerExtra?: React.ReactNode;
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
  senderNameHint,
  messages,
  unreadCount,
  draftMessage,
  onDraftChange,
  whatsAppLink,
  quickActions,
  onSaveAsDefaultTemplate,
  templateSavedFeedback,
  onAppendMessage,
  onClearDraftIfMatches,
  onImportMessages,
  onMarkRead,
  onZoomImage,
  onComposerFocusChange,
  headerExtra,
}) => {
  const [composerMode, setComposerMode] = useState<"outbound" | "inbound">(
    "outbound"
  );
  const [copied, setCopied] = useState(false);
  const [sendNotice, setSendNotice] = useState<string | null>(null);
  const [sendError, setSendError] = useState<string | null>(null);
  const [isComposerFocused, setIsComposerFocused] = useState(false);

  // Inbound reply state (copied from WhatsApp Business + optional photo/print)
  const [replyText, setReplyText] = useState("");
  const [replyImageUrl, setReplyImageUrl] = useState<string | null>(null);

  // Bulk WhatsApp chat export/paste importer
  const [isImportOpen, setIsImportOpen] = useState(false);
  const [importText, setImportText] = useState("");
  const [importMyName, setImportMyName] = useState(senderNameHint ?? "");
  const [importError, setImportError] = useState<string | null>(null);

  const threadEndRef = useRef<HTMLDivElement>(null);
  const replyFileInputRef = useRef<HTMLInputElement>(null);
  const importFileInputRef = useRef<HTMLInputElement>(null);
  const outboundTextareaRef = useRef<HTMLTextAreaElement>(null);
  const inboundTextareaRef = useRef<HTMLTextAreaElement>(null);
  const blurTimeoutRef = useRef<number | undefined>(undefined);
  const noticeTimeoutRef = useRef<number | undefined>(undefined);
  const draftClearTimeoutRef = useRef<number | undefined>(undefined);
  const composerInteractingRef = useRef(false);

  useEffect(() => {
    setImportMyName((prev) => prev || senderNameHint || "");
  }, [senderNameHint]);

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

  // Auto-grow message textareas so users can always read what they are typing
  useLayoutEffect(() => {
    const el =
      composerMode === "outbound"
        ? outboundTextareaRef.current
        : inboundTextareaRef.current;
    if (!el) return;
    el.style.height = "auto";
    const maxPx = isComposerFocused ? 176 : 116;
    const minPx = isComposerFocused ? 68 : 48;
    const nextHeight = Math.max(minPx, Math.min(el.scrollHeight, maxPx));
    el.style.height = `${nextHeight}px`;
  }, [draftMessage, replyText, composerMode, isComposerFocused]);

  useEffect(() => {
    threadEndRef.current?.scrollIntoView({
      behavior: "smooth",
      block: "nearest",
    });
  }, [messages.length]);

  const showTempNotice = (text: string, ms = 2800) => {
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

  const handleCopyDraft = async () => {
    if (!draftMessage.trim()) return;
    try {
      await navigator.clipboard.writeText(draftMessage);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setSendError("Não foi possível copiar automaticamente. Selecione o texto.");
    }
  };

  const handlePasteReply = async () => {
    setSendError(null);
    try {
      if (!navigator.clipboard?.readText) {
        setSendError(
          "Toque e segure no campo abaixo para colar a resposta do WhatsApp."
        );
        return;
      }
      const clip = await navigator.clipboard.readText();
      if (!clip.trim()) {
        setSendError("Nada copiado ainda. Copie a mensagem no WhatsApp Business.");
        return;
      }
      setReplyText((prev) => (prev.trim() ? `${prev.trim()}\n${clip.trim()}` : clip.trim()));
    } catch {
      setSendError(
        "Permissão de leitura bloqueada. Toque e segure no campo abaixo para colar."
      );
    }
  };

  const makeOutboundMessage = (
    deliveryMode: ConversationMessage["deliveryMode"]
  ): ConversationMessage => ({
    id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    channel,
    direction: "outbound",
    text: draftMessage.trim(),
    timestamp: new Date().toISOString(),
    deliveryMode,
    senderLabel: "Você",
  });

  const handleOpenWhatsAppBusiness = (
    e: React.MouseEvent<HTMLAnchorElement>
  ) => {
    const textToSend = draftMessage.trim();
    if (!textToSend) {
      e.preventDefault();
      setSendError("Digite uma mensagem antes de abrir no WhatsApp.");
      return;
    }
    // Save immediately in history WITHOUT synchronously clearing the draft or
    // mutating href/pointer-events while the browser processes the <a> navigation.
    onAppendMessage(makeOutboundMessage("whatsapp_business"), false);
    showTempNotice("Mensagem salva! Abrindo no WhatsApp...", 3400);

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

  const handleRecordManualOutbound = () => {
    if (!draftMessage.trim()) return;
    onAppendMessage(makeOutboundMessage("manual_log"), true);
    showTempNotice("Envio registrado na conversa.");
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
    showTempNotice("Resposta salva na conversa e sincronizada na nuvem.", 3200);
  };

  const parsedImportMessages = useMemo(() => {
    if (!importText.trim()) return [];
    return parseWhatsAppChatExport(importText, {
      channel,
      myNameHint: importMyName,
      contactName: recipientName,
    });
  }, [importText, channel, importMyName, recipientName]);

  const importOutboundCount = parsedImportMessages.filter(
    (m) => m.direction === "outbound"
  ).length;
  const importInboundCount = parsedImportMessages.length - importOutboundCount;

  const handleConfirmImport = () => {
    setImportError(null);
    if (parsedImportMessages.length === 0) {
      setImportError(
        "Não foi possível reconhecer o formato. Use 'Exportar conversa' no WhatsApp Business (.txt) ou cole linhas no formato: 24/12/2026 14:32 - Nome: mensagem."
      );
      return;
    }
    onImportMessages(parsedImportMessages);
    setIsImportOpen(false);
    setImportText("");
    showTempNotice(
      `${parsedImportMessages.length} mensagens importadas e sincronizadas na nuvem.`,
      3500
    );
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

  return (
    <div className="flex h-full min-h-0 flex-1 flex-col overflow-hidden bg-white lg:rounded-2xl lg:border lg:border-[#d1d7db] lg:shadow-xs">
      {/* WhatsApp-style Chat Header (compact on mobile, avoids duplicate Pessoa/Pastor label) */}
      <div className="shrink-0 flex items-center justify-between gap-2 border-b border-[#e9edef] bg-[#f0f2f5] px-3 py-1.5 sm:px-3.5 sm:py-2">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h3 className="hidden truncate text-sm font-semibold text-[#111b21] lg:block">
              {title}
            </h3>
            <h3 className="truncate text-[13px] font-semibold text-[#111b21] lg:hidden">
              {recipientName || (channel === "person" ? "Pessoa" : "Pastor")}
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
            <span className="hidden lg:inline">
              {recipientName || (channel === "person" ? "Pessoa" : "Pastor")} ·{" "}
            </span>
            <span className="font-mono tabular-nums">
              {recipientPhone.trim()
                ? formatPhoneWithCountryCode(recipientPhone)
                : missingPhoneHint}
            </span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setImportError(null);
            setIsImportOpen((prev) => !prev);
          }}
          title="Importar conversa exportada do WhatsApp Business"
          aria-label="Importar conversa do WhatsApp Business"
          className={`inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap sm:min-h-[32px] sm:px-2 ${
            isImportOpen
              ? "border-[#008069] bg-[#e7fce3] text-[#008069]"
              : "border-[#d1d7db] bg-white text-[#54656f] hover:text-[#111b21]"
          }`}
        >
          <FileUp className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Importar conversa</span>
          <span className="sm:hidden">Importar</span>
        </button>
      </div>

      {/* Inline WhatsApp Business Chat Importer (bounded height so composer stays reachable) */}
      {isImportOpen && (
        <div className="custom-scrollbar shrink-0 max-h-[55vh] overflow-y-auto space-y-2 border-b border-[#d1d7db] bg-[#f7f8fa] px-3 py-2.5 text-xs sm:px-3.5">
          <div className="flex items-start justify-between gap-2">
            <div>
              <p className="font-semibold text-[#111b21]">
                Importar conversa do WhatsApp Business
              </p>
              <p className="text-[11px] text-[#667781]">
                No WhatsApp Business, abra a conversa → <strong>⋮ → Mais → Exportar conversa → Sem mídia</strong> e envie o arquivo <strong>.txt</strong> aqui (ou cole o texto).
              </p>
            </div>
            <button
              type="button"
              onClick={() => setIsImportOpen(false)}
              className="rounded p-1 text-[#667781] hover:bg-white"
              aria-label="Fechar importador"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <input
              type="text"
              value={importMyName}
              onChange={(e) => setImportMyName(e.target.value)}
              placeholder="Seu nome no WhatsApp (ex.: Atendimento Web)"
              className="min-h-[36px] rounded-lg border border-[#d1d7db] bg-white px-2.5 text-xs text-[#111b21] focus:border-[#008069] focus:outline-none"
            />
            <button
              type="button"
              onClick={() => importFileInputRef.current?.click()}
              className="inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg border border-[#d1d7db] bg-white px-3 text-xs font-semibold text-[#008069] hover:bg-[#e7fce3]/60 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Selecionar arquivo .txt exportado
            </button>
            <input
              ref={importFileInputRef}
              type="file"
              accept=".txt,text/plain"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (!file) return;
                try {
                  const content = await file.text();
                  setImportText(content);
                  setImportError(null);
                } catch {
                  setImportError("Não foi possível ler o arquivo selecionado.");
                }
                e.target.value = "";
              }}
            />
          </div>

          <textarea
            rows={3}
            value={importText}
            onChange={(e) => {
              setImportText(e.target.value);
              setImportError(null);
            }}
            placeholder="Ou cole aqui as mensagens exportadas/copiadas do WhatsApp Business..."
            className="custom-scrollbar w-full rounded-lg border border-[#d1d7db] bg-white px-2.5 py-2 text-[11px] text-[#111b21] focus:border-[#008069] focus:outline-none"
          />

          {importError && (
            <p className="text-[11px] font-medium text-red-700">{importError}</p>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-[#54656f]">
              {parsedImportMessages.length > 0
                ? `${parsedImportMessages.length} mensagens detectadas (${importOutboundCount} enviadas · ${importInboundCount} recebidas)`
                : "Nenhuma mensagem detectada ainda."}
            </span>
            <button
              type="button"
              disabled={parsedImportMessages.length === 0}
              onClick={handleConfirmImport}
              className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-[#008069] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#016a57] disabled:opacity-50 whitespace-nowrap"
            >
              <Check className="h-3.5 w-3.5" />
              Salvar {parsedImportMessages.length > 0 ? parsedImportMessages.length : ""} na conversa
            </button>
          </div>
        </div>
      )}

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
              Nenhuma mensagem salva ainda.
              <div className="mt-0.5 text-[11px] text-[#667781]">
                Envie pelo WhatsApp Business ou salve a resposta recebida abaixo.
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
                    className={`max-w-[90%] rounded-xl px-3 py-2 text-[14px] shadow-2xs sm:max-w-[88%] sm:text-[13px] ${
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

      {/* WhatsApp Business Composer (Send OR Save Received Reply) */}
      <div
        className="shrink-0 space-y-1.5 border-t border-[#e9edef] bg-[#f0f2f5] px-2.5 py-2 pb-safe sm:px-3.5 sm:py-2.5"
        onPointerDown={() => {
          composerInteractingRef.current = true;
        }}
        onPointerUp={() => {
          window.setTimeout(() => {
            composerInteractingRef.current = false;
          }, 260);
        }}
      >
        {/* Top row: mode switch (hides on mobile focus in favor of compact hide-keyboard button) */}
        <div className={isComposerFocused ? "hidden lg:grid lg:grid-cols-2 lg:gap-1 lg:rounded-xl lg:bg-white/80 lg:p-1" : "grid grid-cols-2 gap-1 rounded-xl bg-white/80 p-1"}>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setComposerMode("outbound");
              setSendError(null);
            }}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[30px] sm:text-[11px] ${
              composerMode === "outbound"
                ? "bg-[#d9fdd3] text-[#008069]"
                : "text-[#54656f] hover:text-[#111b21]"
            }`}
          >
            <ArrowUpRight className="h-3.5 w-3.5 shrink-0" />
            <span className="hidden sm:inline">Enviar (WA Business)</span>
            <span className="sm:hidden">Enviar msg</span>
          </button>
          <button
            type="button"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => {
              setComposerMode("inbound");
              setSendError(null);
            }}
            className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-lg px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap sm:min-h-[30px] sm:text-[11px] ${
              composerMode === "inbound"
                ? "bg-white text-[#111b21] shadow-2xs ring-1 ring-[#d1d7db]"
                : "text-[#54656f] hover:text-[#111b21]"
            }`}
          >
            <ArrowDownLeft className="h-3.5 w-3.5 shrink-0 text-[#008069]" />
            <span className="hidden sm:inline">Registrar resposta</span>
            <span className="sm:hidden">Resposta recebida</span>
          </button>
        </div>

        {/* Focused mobile utility bar: quick hide-keyboard so typing & reading stay spacious */}
        {isComposerFocused && (
          <div className="flex items-center justify-between gap-2 lg:hidden">
            <span className="truncate text-[11px] font-semibold text-[#008069]">
              {composerMode === "outbound"
                ? "Escrevendo mensagem"
                : "Registrando resposta recebida"}
            </span>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={dismissComposerKeyboard}
              className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-white px-2.5 text-[11px] font-semibold text-[#54656f] shadow-2xs whitespace-nowrap"
            >
              <ChevronDown className="h-3.5 w-3.5" />
              Fechar teclado
            </button>
          </div>
        )}

        {composerMode === "outbound" ? (
          <>
            {/* Quick templates row (collapses while actively typing on mobile) */}
            <div
              className={`no-scrollbar flex-nowrap items-center gap-1.5 overflow-x-auto ${
                isComposerFocused ? "hidden lg:flex" : "flex"
              }`}
            >
              {quickActions.map((act) => (
                <button
                  key={act.id}
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={act.onClick}
                  className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors sm:min-h-[28px] sm:px-2 ${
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
                onMouseDown={(e) => e.preventDefault()}
                onClick={onSaveAsDefaultTemplate}
                title="Salvar texto atual como modelo padrão"
                className={`inline-flex min-h-[34px] items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors sm:min-h-[28px] sm:px-2 ${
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
              ref={outboundTextareaRef}
              rows={2}
              value={draftMessage}
              onFocus={handleComposerFocus}
              onBlur={handleComposerBlur}
              onChange={(e) => onDraftChange(e.target.value)}
              placeholder={
                channel === "person"
                  ? "Digite a mensagem para enviar..."
                  : "Digite a mensagem para o pastor..."
              }
              className="custom-scrollbar w-full resize-none overflow-y-auto rounded-xl bg-white px-3 py-2.5 text-[16px] leading-relaxed text-[#111b21] placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#008069]/60 sm:py-2 sm:text-xs sm:leading-snug"
            />

            {sendError && (
              <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
                {sendError}
              </p>
            )}

            {sendNotice && (
              <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1.5 text-[11px] font-medium text-[#008069]">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{sendNotice}</span>
              </div>
            )}

            <div className="flex items-center gap-2">
              {whatsAppLink ? (
                <>
                  <a
                    href={whatsAppLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleOpenWhatsAppBusiness}
                    aria-disabled={!draftMessage.trim()}
                    className={`inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#008069] px-3 py-2 text-xs font-semibold text-white hover:bg-[#016a57] sm:min-h-[42px] sm:px-4 whitespace-nowrap ${
                      !draftMessage.trim()
                        ? "opacity-50"
                        : ""
                    }`}
                  >
                    <MessageCircle className="h-4 w-4 shrink-0" />
                    <span className="hidden sm:inline">{whatsAppLink.buttonLabel}</span>
                    <span className="sm:hidden">{whatsAppLink.mobileLabel}</span>
                  </a>
                  <button
                    type="button"
                    disabled={!draftMessage.trim()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCopyDraft}
                    aria-label="Copiar mensagem"
                    className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl bg-white text-[#54656f] hover:text-[#111b21] disabled:opacity-50 sm:min-h-[42px] sm:min-w-[42px]"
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
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleRecordManualOutbound}
                    title="Salvar no histórico sem abrir o WhatsApp"
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-[#111b21] hover:bg-[#e7fce3] disabled:opacity-50 sm:min-h-[42px] whitespace-nowrap"
                  >
                    <Check className="h-4 w-4 text-[#008069]" />
                    <span className="hidden sm:inline">Registrar</span>
                    <span className="sm:hidden">Salvar</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={!draftMessage.trim()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleCopyDraft}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl bg-white px-3.5 text-xs font-semibold text-[#111b21] disabled:opacity-50 sm:min-h-[42px] whitespace-nowrap"
                  >
                    {copied ? (
                      <Check className="h-4 w-4 text-[#008069]" />
                    ) : (
                      <Copy className="h-4 w-4" />
                    )}
                    {copied ? "Copiada" : "Copiar"}
                  </button>
                  <button
                    type="button"
                    disabled={!draftMessage.trim()}
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={handleRecordManualOutbound}
                    className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1 rounded-xl bg-white px-3 text-xs font-semibold text-[#111b21] hover:bg-[#e7fce3] disabled:opacity-50 sm:min-h-[42px] whitespace-nowrap"
                  >
                    <Check className="h-4 w-4 text-[#008069]" />
                    Salvar
                  </button>
                  <span className="min-w-0 flex-1 truncate text-right text-[11px] font-medium text-[#667781]">
                    {missingPhoneHint}
                  </span>
                </>
              )}
            </div>
          </>
        ) : (
          <>
            {/* Inbound reply helper actions */}
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => void handlePasteReply()}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-semibold text-[#008069] hover:bg-[#e7fce3] sm:min-h-[28px] whitespace-nowrap"
              >
                <ClipboardPaste className="h-3.5 w-3.5" />
                Colar do WhatsApp
              </button>
              <button
                type="button"
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => replyFileInputRef.current?.click()}
                className="inline-flex min-h-[34px] items-center gap-1 rounded-lg bg-white px-2.5 py-1 text-[11px] font-medium text-[#54656f] hover:text-[#111b21] sm:min-h-[28px] whitespace-nowrap"
              >
                <ImagePlus className="h-3.5 w-3.5 text-[#008069]" />
                {replyImageUrl ? "Trocar foto/print" : "Anexar foto/print"}
              </button>
              <input
                ref={replyFileInputRef}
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
                    setSendError(
                      "Não foi possível carregar essa imagem. Tente outra foto (JPG ou PNG)."
                    );
                  }
                  e.target.value = "";
                }}
              />
            </div>

            {replyImageUrl && (
              <div className="flex items-center justify-between gap-2 rounded-xl bg-white px-2.5 py-1.5">
                <div className="flex min-w-0 items-center gap-2">
                  <img
                    src={replyImageUrl}
                    alt="Foto anexada"
                    className="h-10 w-10 rounded-lg object-cover"
                  />
                  <span className="truncate text-[11px] font-medium text-[#111b21]">
                    Foto/print pronto para salvar na conversa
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
                      try {
                        const dataUrl = await resizeImageFileToDataUrl(blob);
                        setReplyImageUrl(dataUrl);
                        setSendError(null);
                      } catch {
                        setSendError("Não foi possível colar a imagem.");
                      }
                      return;
                    }
                  }
                }
              }}
              placeholder={
                channel === "person"
                  ? "Cole aqui a resposta que a pessoa mandou no WhatsApp..."
                  : "Cole aqui o relato ou resposta do pastor..."
              }
              className="custom-scrollbar w-full resize-none overflow-y-auto rounded-xl bg-white px-3 py-2.5 text-[16px] leading-relaxed text-[#111b21] placeholder:text-[#8696a0] focus:outline-none focus:ring-2 focus:ring-[#008069]/60 sm:py-2 sm:text-xs sm:leading-snug"
            />

            {sendError && (
              <p className="rounded-lg bg-red-50 px-2.5 py-1.5 text-[11px] text-red-800">
                {sendError}
              </p>
            )}

            {sendNotice && (
              <div className="flex items-center gap-1.5 rounded-lg bg-[#e7fce3] px-2.5 py-1.5 text-[11px] font-medium text-[#008069]">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{sendNotice}</span>
              </div>
            )}

            <button
              type="button"
              disabled={!replyText.trim() && !replyImageUrl}
              onMouseDown={(e) => e.preventDefault()}
              onClick={handleSaveInboundReply}
              className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#008069] px-4 py-2 text-xs font-semibold text-white hover:bg-[#016a57] disabled:opacity-50 sm:min-h-[42px] whitespace-nowrap"
            >
              <Check className="h-4 w-4" />
              Salvar resposta recebida
            </button>
          </>
        )}
      </div>
    </div>
  );
};
