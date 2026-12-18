import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Clipboard,
  ImagePlus,
  Loader2,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";

interface ScreenshotModalProps {
  isOpen: boolean;
  onClose: () => void;
  onImageReady: (dataUrl: string, fileName: string) => Promise<void>;
  onCreateFallbackWithImage: (dataUrl: string, fileName: string) => Promise<void>;
  externalPendingImage?: { dataUrl: string; fileName: string } | null;
  isProcessing: boolean;
  error: string | null;
}

function blobToRawDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("Erro ao ler o arquivo de imagem."));
    reader.onload = () => resolve(String(reader.result ?? ""));
    reader.readAsDataURL(file);
  });
}

export function resizeImageFileToDataUrl(file: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onerror = async () => {
      URL.revokeObjectURL(objectUrl);
      try {
        resolve(await blobToRawDataUrl(file));
      } catch (err) {
        reject(err);
      }
    };

    img.onload = async () => {
      URL.revokeObjectURL(objectUrl);
      const maxWidth = 1100;
      const maxHeight = 4800;
      let { width, height } = img;

      const needsResize = width > maxWidth || height > maxHeight;
      const isLargeOrPng =
        file.size > 240_000 || file.type === "image/png" || needsResize;

      if (!isLargeOrPng && file.type === "image/jpeg") {
        try {
          resolve(await blobToRawDataUrl(file));
          return;
        } catch {
          // fallback to canvas below
        }
      }

      if (needsResize) {
        const ratio = Math.min(maxWidth / width, maxHeight / height);
        width = Math.max(1, Math.round(width * ratio));
        height = Math.max(1, Math.round(height * ratio));
      }

      const canvas = document.createElement("canvas");
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext("2d");
      if (!ctx) {
        try {
          resolve(await blobToRawDataUrl(file));
        } catch (err) {
          reject(err);
        }
        return;
      }

      // Fill white background so transparent PNGs convert cleanly to JPEG
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);
      let dataUrl = canvas.toDataURL("image/jpeg", 0.84);

      // Keep payload safely under serverless body limits (e.g. Vercel 4.5MB)
      if (dataUrl.length > 3_000_000) {
        dataUrl = canvas.toDataURL("image/jpeg", 0.65);
      }
      if (dataUrl.length > 3_000_000) {
        const scale = 0.78;
        const smallCanvas = document.createElement("canvas");
        smallCanvas.width = Math.max(1, Math.round(width * scale));
        smallCanvas.height = Math.max(1, Math.round(height * scale));
        const sCtx = smallCanvas.getContext("2d");
        if (sCtx) {
          sCtx.fillStyle = "#ffffff";
          sCtx.fillRect(0, 0, smallCanvas.width, smallCanvas.height);
          sCtx.drawImage(canvas, 0, 0, smallCanvas.width, smallCanvas.height);
          dataUrl = smallCanvas.toDataURL("image/jpeg", 0.62);
        }
      }

      resolve(dataUrl);
    };

    img.src = objectUrl;
  });
}

export const ScreenshotModal: React.FC<ScreenshotModalProps> = ({
  isOpen,
  onClose,
  onImageReady,
  onCreateFallbackWithImage,
  externalPendingImage,
  isProcessing,
  error,
}) => {
  const [isDragging, setIsDragging] = useState(false);
  const [isPreparing, setIsPreparing] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [pendingImage, setPendingImage] = useState<{
    dataUrl: string;
    fileName: string;
  } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) {
      setPendingImage(null);
      setIsPreparing(false);
      setLocalError(null);
    }
  }, [isOpen]);

  const effectivePending = pendingImage ?? externalPendingImage ?? null;
  const busy = isPreparing || isProcessing;
  const effectiveError = localError || error;

  const processImage = useCallback(
    async (dataUrl: string, fileName: string) => {
      setPendingImage({ dataUrl, fileName });
      await onImageReady(dataUrl, fileName);
    },
    [onImageReady]
  );

  const handleFile = useCallback(
    async (file: File) => {
      if (!file.type.startsWith("image/")) {
        setLocalError("Selecione um arquivo de imagem válido (PNG, JPG ou WebP).");
        return;
      }
      setLocalError(null);
      setIsPreparing(true);
      try {
        const dataUrl = await resizeImageFileToDataUrl(file);
        setIsPreparing(false);
        await processImage(dataUrl, file.name || "print-atendimento.jpg");
      } catch (err) {
        setIsPreparing(false);
        setLocalError(
          err instanceof Error
            ? err.message
            : "Não foi possível preparar a imagem selecionada."
        );
      }
    },
    [processImage]
  );

  useEffect(() => {
    if (!isOpen) return;
    const onPaste = async (e: ClipboardEvent) => {
      if (busy) return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith("image/")) {
          const blob = item.getAsFile();
          if (blob) {
            e.preventDefault();
            setLocalError(null);
            setIsPreparing(true);
            try {
              const dataUrl = await resizeImageFileToDataUrl(blob);
              setIsPreparing(false);
              await processImage(dataUrl, "print-colado.jpg");
            } catch (err) {
              setIsPreparing(false);
              setLocalError(
                err instanceof Error
                  ? err.message
                  : "Não foi possível ler o print da área de transferência."
              );
            }
            return;
          }
        }
      }
    };
    window.addEventListener("paste", onPaste);
    return () => window.removeEventListener("paste", onPaste);
  }, [isOpen, busy, processImage]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="screenshot-modal-title"
    >
      <div className="w-full max-w-xl rounded-xl border border-slate-200 bg-white shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-200 px-6 py-4">
          <div>
            <h2
              id="screenshot-modal-title"
              className="text-lg font-semibold text-slate-900"
            >
              Novo Atendimento por Print
            </h2>
            <p className="text-sm text-slate-500">
              Cole, arraste ou envie o print (inclusive prints estendidos com vários cards) para criar cards individuais automaticamente.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            className="rounded-lg p-2 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700 disabled:opacity-50"
            aria-label="Fechar janela"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="p-6">
          {effectiveError && (
            <div className="mb-4 space-y-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800">
              <div className="flex items-start gap-2.5">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                <span>{effectiveError}</span>
              </div>
              {effectivePending && !busy && (
                <div className="flex flex-wrap items-center gap-2 pl-6">
                  <button
                    type="button"
                    onClick={() =>
                      onImageReady(
                        effectivePending.dataUrl,
                        effectivePending.fileName
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-800"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Tentar Novamente
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      onCreateFallbackWithImage(
                        effectivePending.dataUrl,
                        effectivePending.fileName
                      )
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-900 hover:bg-red-100"
                  >
                    Criar Card com Print Mesmo Assim
                  </button>
                </div>
              )}
            </div>
          )}

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={async (e) => {
              e.preventDefault();
              setIsDragging(false);
              if (busy) return;
              const file = e.dataTransfer.files?.[0];
              if (file) await handleFile(file);
            }}
            className={`flex flex-col items-center justify-center rounded-xl border-2 border-dashed px-6 py-12 text-center transition-colors ${
              isDragging
                ? "border-blue-600 bg-blue-50/70"
                : "border-slate-300 bg-slate-50/60 hover:border-slate-400"
            }`}
          >
            {busy ? (
              <div className="flex flex-col items-center gap-3">
                <Loader2 className="h-9 w-9 animate-spin text-blue-700" />
                <div className="space-y-1">
                  <p className="text-base font-semibold text-slate-900">
                    {isPreparing
                      ? "Otimizando imagem do print..."
                      : "Analisando print e extraindo dados..."}
                  </p>
                  <p className="text-sm text-slate-500">
                    Identificando nome, WhatsApp, localização em SP e relato inicial.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="mb-4 flex h-12 w-12 items-center justify-center rounded-xl border border-slate-200 bg-white text-blue-700">
                  <ImagePlus className="h-6 w-6" />
                </div>
                <p className="text-base font-semibold text-slate-900">
                  Pressione Ctrl+V para colar o print aqui
                </p>
                <p className="mt-1 text-sm text-slate-500">
                  Ou arraste e solte uma imagem PNG, JPG ou WebP do seu computador ou celular.
                </p>

                <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
                  <button
                    type="button"
                    onClick={() => fileInputRef.current?.click()}
                    className="inline-flex items-center gap-2 rounded-lg bg-blue-700 px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
                  >
                    <Upload className="h-4 w-4" />
                    Selecionar Arquivo
                  </button>
                  <span className="inline-flex items-center gap-1.5 text-xs text-slate-500">
                    <Clipboard className="h-3.5 w-3.5" />
                    Ctrl+V direto na tela também funciona
                  </span>
                </div>
              </>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp"
              className="hidden"
              onChange={async (e) => {
                const file = e.target.files?.[0];
                if (file) await handleFile(file);
                e.target.value = "";
              }}
            />
          </div>
        </div>
      </div>
    </div>
  );
};
