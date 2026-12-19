import React from "react";
import {
  CheckCircle2,
  Clock,
  ImagePlus,
  MapPin,
  MessageSquare,
  Plus,
  Search,
  Send,
  User,
} from "lucide-react";
import {
  ATENDIMENTO_STATUSES,
  type Atendimento,
  type AtendimentoStatus,
} from "../types";
import { getLatestConversationMessage } from "../utils/whatsapp";

interface AtendimentoListProps {
  atendimentos: Atendimento[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: AtendimentoStatus | "Todos";
  onStatusFilterChange: (status: AtendimentoStatus | "Todos") => void;
  onNewManual: () => void;
  onOpenScreenshotModal: () => void;
}

function getStatusMeta(status: AtendimentoStatus): {
  colorClass: string;
  Icon: React.ComponentType<{ className?: string }>;
} {
  switch (status) {
    case "Novo":
      return { colorClass: "text-blue-700", Icon: MessageSquare };
    case "Em Acolhimento":
      return { colorClass: "text-amber-700", Icon: Clock };
    case "Igreja Definida":
      return { colorClass: "text-indigo-700", Icon: MapPin };
    case "Pastor Acionado":
      return { colorClass: "text-emerald-700", Icon: Send };
    case "Concluído":
      return { colorClass: "text-slate-600", Icon: CheckCircle2 };
  }
}

function formatDateTimeShort(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  });
}

function formatTimeOnly(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

export const AtendimentoList: React.FC<AtendimentoListProps> = ({
  atendimentos,
  selectedId,
  onSelect,
  searchQuery,
  onSearchChange,
  statusFilter,
  onStatusFilterChange,
  onNewManual,
  onOpenScreenshotModal,
}) => {
  const filtered = atendimentos.filter((item) => {
    if (statusFilter !== "Todos" && item.status !== statusFilter) return false;
    if (!searchQuery.trim()) return true;
    const q = searchQuery.toLowerCase();
    const latestMsg = getLatestConversationMessage(item);
    return (
      item.personName.toLowerCase().includes(q) ||
      item.personCity.toLowerCase().includes(q) ||
      item.personNeighborhood.toLowerCase().includes(q) ||
      item.personLocationQuery.toLowerCase().includes(q) ||
      item.personPhone.toLowerCase().includes(q) ||
      item.initialSummary.toLowerCase().includes(q) ||
      (item.selectedChurch?.church ?? "").toLowerCase().includes(q) ||
      (latestMsg?.text ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <aside className="flex h-full w-full flex-col border-r border-slate-200 bg-white lg:w-[340px] xl:w-[370px] lg:shrink-0">
      {/* Header & Search */}
      <div className="space-y-2.5 border-b border-slate-200 px-3.5 py-3 sm:space-y-3 sm:p-4">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Atendimentos ({atendimentos.length})
            </h2>
            <p className="text-xs text-slate-500">
              Casos isolados · Bloco Bauru
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={onOpenScreenshotModal}
              title="Ler Print (Ctrl+V)"
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 transition-colors hover:bg-slate-50 active:bg-slate-100 sm:min-h-0 sm:px-2.5 whitespace-nowrap shrink-0"
            >
              <ImagePlus className="h-4 w-4 text-blue-700 sm:h-3.5 sm:w-3.5" />
              Print
            </button>
            <button
              type="button"
              onClick={onNewManual}
              className="hidden lg:inline-flex items-center gap-1 rounded-lg bg-blue-700 px-2.5 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-800 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5" />
              Novo
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar nome, cidade, igreja ou msg..."
            className="min-h-[42px] w-full rounded-xl border border-slate-200 bg-slate-50 py-2 pl-9 pr-3 text-base text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none sm:min-h-0 sm:rounded-lg sm:text-sm"
          />
        </div>

        {/* Status Filter Tabs (single-row horizontal scroll on mobile) */}
        <div className="no-scrollbar flex flex-nowrap items-center gap-1 overflow-x-auto rounded-xl bg-slate-100 p-1 sm:flex-wrap sm:rounded-lg">
          <button
            type="button"
            onClick={() => onStatusFilterChange("Todos")}
            className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:rounded-md sm:px-2 sm:py-1 whitespace-nowrap shrink-0 ${
              statusFilter === "Todos"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-600 hover:text-slate-900"
            }`}
          >
            Todos
          </button>
          {ATENDIMENTO_STATUSES.map((status) => (
            <button
              key={status}
              type="button"
              onClick={() => onStatusFilterChange(status)}
              className={`min-h-[34px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors sm:min-h-0 sm:rounded-md sm:px-2 sm:py-1 whitespace-nowrap shrink-0 ${
                statusFilter === status
                  ? "bg-white text-slate-900 shadow-xs"
                  : "text-slate-600 hover:text-slate-900"
              }`}
            >
              {status === "Em Acolhimento"
                ? "Acolhimento"
                : status === "Igreja Definida"
                  ? "Igreja"
                  : status === "Pastor Acionado"
                    ? "Pastor"
                    : status}
            </button>
          ))}
        </div>
      </div>

      {/* Scrollable Isolated Cases */}
      <div className="custom-scrollbar flex-1 divide-y divide-slate-100 overflow-y-auto overscroll-contain pb-24 lg:pb-0">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-2xl border border-slate-200 bg-slate-50 text-slate-400">
              <User className="h-5 w-5" />
            </div>
            <p className="text-sm font-medium text-slate-900">
              {atendimentos.length === 0
                ? "Nenhum atendimento no plantão"
                : "Nenhum atendimento encontrado"}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {atendimentos.length === 0
                ? "Inicie um novo atendimento ou leia um print da galeria."
                : "Ajuste a busca ou o filtro acima."}
            </p>
            {atendimentos.length === 0 && (
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                <button
                  type="button"
                  onClick={onNewManual}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-blue-700 px-4 py-2 text-xs font-semibold text-white hover:bg-blue-800 whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  Novo Atendimento
                </button>
              </div>
            )}
          </div>
        ) : (
          filtered.map((item) => {
            const isSelected = item.id === selectedId;
            const { colorClass, Icon } = getStatusMeta(item.status);
            const locText =
              [item.personCity, item.personNeighborhood]
                .filter(Boolean)
                .join(" · ") ||
              item.personLocationQuery.trim() ||
              "Localidade pendente";

            const latestMsg = getLatestConversationMessage(item);
            const unreadTotal =
              (item.unreadPersonCount ?? 0) + (item.unreadPastorCount ?? 0);

            const latestSenderPrefix = latestMsg
              ? latestMsg.direction === "inbound"
                ? latestMsg.channel === "person"
                  ? "Pessoa"
                  : "Pastor"
                : latestMsg.channel === "person"
                  ? "Você → Pessoa"
                  : "Você → Pastor"
              : "";

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`flex min-h-[72px] w-full items-start gap-3 px-3.5 py-3.5 text-left transition-colors active:bg-slate-100 sm:px-4 ${
                  isSelected ? "bg-blue-50/70" : "bg-white hover:bg-slate-50"
                }`}
              >
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-xl border border-slate-200 bg-slate-100 sm:h-11 sm:w-11 sm:rounded-lg">
                  {item.screenshotDataUrl || item.reportScreenshotDataUrl ? (
                    <img
                      src={
                        item.screenshotDataUrl || item.reportScreenshotDataUrl
                      }
                      alt={`Print de ${item.personName || "atendimento"}`}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-slate-400">
                      <User className="h-5 w-5" />
                    </div>
                  )}
                </div>

                <div className="min-w-0 flex-1 space-y-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span
                      className={`truncate text-sm font-semibold ${
                        isSelected ? "text-blue-950" : "text-slate-900"
                      }`}
                    >
                      {item.personName.trim() || "Novo Atendimento"}
                    </span>
                    <span className="shrink-0 font-mono text-[11px] text-slate-400 tabular-nums">
                      {formatDateTimeShort(item.createdAt)}
                    </span>
                  </div>

                  <p className="truncate text-xs text-slate-600">{locText}</p>

                  <div className="flex items-center gap-1.5 text-xs">
                    <Icon className={`h-3.5 w-3.5 shrink-0 ${colorClass}`} />
                    <span className={`font-medium ${colorClass}`}>
                      {item.status}
                    </span>
                    <span className="text-slate-300" aria-hidden="true">
                      ·
                    </span>
                    <span className="truncate text-[11px] text-slate-500">
                      {item.selectedChurch
                        ? item.selectedChurch.church
                        : `Etapa ${item.activeStep}/4`}
                    </span>
                    {unreadTotal > 0 && (
                      <>
                        <span className="text-slate-300" aria-hidden="true">
                          ·
                        </span>
                        <span className="shrink-0 text-[11px] font-bold text-emerald-700 tabular-nums whitespace-nowrap">
                          {unreadTotal} nova{unreadTotal > 1 ? "s" : ""}
                        </span>
                      </>
                    )}
                  </div>

                  {latestMsg && (
                    <div className="flex items-baseline justify-between gap-2 pt-0.5 text-[11px]">
                      <span
                        className={`truncate ${
                          latestMsg.direction === "inbound"
                            ? "font-semibold text-slate-800"
                            : "text-slate-500"
                        }`}
                      >
                        <span className="text-slate-500 font-medium">
                          {latestSenderPrefix}:
                        </span>{" "}
                        {latestMsg.text.replace(/\s+/g, " ")}
                      </span>
                      <span className="shrink-0 font-mono text-[10px] text-slate-400 tabular-nums">
                        {formatTimeOnly(latestMsg.timestamp)}
                      </span>
                    </div>
                  )}
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
