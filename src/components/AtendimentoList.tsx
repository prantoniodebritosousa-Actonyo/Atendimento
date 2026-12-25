import React from "react";
import {
  Bell,
  BellOff,
  Cloud,
  CloudOff,
  ImagePlus,
  Loader2,
  Plus,
  Search,
  User,
} from "lucide-react";
import {
  ATENDIMENTO_PROGRESS_STAGES,
  getAtendimentoProgress,
  type Atendimento,
  type AtendimentoProgressKey,
} from "../types";
import type { NotificationPermissionState } from "../utils/notifications";
import { getLatestConversationMessage } from "../utils/whatsapp";

interface AtendimentoListProps {
  atendimentos: Atendimento[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  statusFilter: AtendimentoProgressKey | "Todos";
  onStatusFilterChange: (status: AtendimentoProgressKey | "Todos") => void;
  onNewManual: () => void;
  onOpenScreenshotModal: () => void;
  notificationsEnabled?: boolean;
  notificationPermission?: NotificationPermissionState;
  onToggleNotifications?: () => void;
  cloudUserEmail?: string | null;
  isSyncingCloud?: boolean;
  cloudSyncError?: string | null;
  onOpenCloudSettings?: () => void;
}

function formatRowTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const now = new Date();
  const isToday =
    date.getDate() === now.getDate() &&
    date.getMonth() === now.getMonth() &&
    date.getFullYear() === now.getFullYear();
  if (isToday) {
    return date.toLocaleTimeString("pt-BR", {
      hour: "2-digit",
      minute: "2-digit",
    });
  }
  return date.toLocaleDateString("pt-BR", {
    day: "2-digit",
    month: "2-digit",
  });
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "";
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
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
  notificationsEnabled = false,
  notificationPermission = "default",
  onToggleNotifications,
  cloudUserEmail,
  isSyncingCloud = false,
  cloudSyncError,
  onOpenCloudSettings,
}) => {
  const activeAtendimentos = atendimentos.filter((item) => !item.archived);

  const stageCounts: Record<AtendimentoProgressKey, number> = {
    nao_iniciado: 0,
    agendando: 0,
    agendado: 0,
    aguardando_pastor: 0,
    finalizado: 0,
  };
  const progressById = new Map(
    activeAtendimentos.map((item) => {
      const info = getAtendimentoProgress(item);
      stageCounts[info.key] += 1;
      return [item.id, info];
    })
  );

  const filtered = activeAtendimentos.filter((item) => {
    const info = progressById.get(item.id)!;
    if (statusFilter !== "Todos" && info.key !== statusFilter) return false;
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
      info.label.toLowerCase().includes(q) ||
      (latestMsg?.text ?? "").toLowerCase().includes(q)
    );
  });

  return (
    <aside className="flex h-full w-full flex-col border-r border-[#e9edef] bg-white lg:w-[348px] xl:w-[376px] lg:shrink-0">
      {/* Sidebar Header + Search */}
      <div className="space-y-2.5 border-b border-[#e9edef] px-3.5 py-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm font-semibold text-[#111b21]">
            Conversas ({activeAtendimentos.length})
          </h2>
          <div className="flex items-center gap-1.5">
            {onOpenCloudSettings && (
              <button
                type="button"
                onClick={onOpenCloudSettings}
                title={
                  cloudUserEmail
                    ? cloudSyncError
                      ? `Erro na sincronização (${cloudUserEmail})`
                      : isSyncingCloud
                        ? `Sincronizando ${cloudUserEmail}...`
                        : `Sincronização ativa: ${cloudUserEmail}`
                    : "Conectar conta Google para sincronizar entre aparelhos"
                }
                aria-label={
                  cloudUserEmail
                    ? "Status da sincronização na nuvem"
                    : "Conectar sincronização na nuvem"
                }
                className={`relative inline-flex h-10 w-10 items-center justify-center rounded-lg border transition-colors shrink-0 sm:h-[34px] sm:w-[34px] ${
                  cloudUserEmail
                    ? cloudSyncError
                      ? "border-red-300 bg-red-50 text-red-700"
                      : "border-[#00a884]/40 bg-[#e7fce3] text-[#008069]"
                    : "border-amber-300 bg-amber-50 text-amber-700 hover:bg-amber-100"
                }`}
              >
                {isSyncingCloud ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : cloudUserEmail ? (
                  <>
                    <Cloud className="h-4 w-4" />
                    <span
                      className={`absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full ${
                        cloudSyncError ? "bg-red-500" : "bg-[#25d366]"
                      }`}
                    />
                  </>
                ) : (
                  <CloudOff className="h-4 w-4" />
                )}
              </button>
            )}
            {onToggleNotifications && (
              <button
                type="button"
                onClick={onToggleNotifications}
                title={
                  notificationsEnabled
                    ? "Notificações ativadas (toque para silenciar)"
                    : notificationPermission === "denied"
                      ? "Notificações bloqueadas no navegador"
                      : "Ativar notificações de novas mensagens"
                }
                aria-label={
                  notificationsEnabled
                    ? "Desativar notificações"
                    : "Ativar notificações"
                }
                className={`relative inline-flex h-[34px] w-[34px] items-center justify-center rounded-lg border transition-colors shrink-0 ${
                  notificationsEnabled
                    ? "border-[#00a884]/40 bg-[#e7fce3] text-[#008069]"
                    : "border-[#d1d7db] bg-white text-[#54656f] hover:bg-[#f0f2f5]"
                }`}
              >
                {notificationsEnabled ? (
                  <>
                    <Bell className="h-4 w-4" />
                    <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-[#25d366]" />
                  </>
                ) : (
                  <BellOff className="h-4 w-4" />
                )}
              </button>
            )}
            <button
              type="button"
              onClick={onOpenScreenshotModal}
              title="Novo atendimento por print"
              aria-label="Novo atendimento por print"
              className="inline-flex min-h-[40px] items-center justify-center gap-1 rounded-lg border border-[#d1d7db] bg-white px-3 text-xs font-semibold text-[#111b21] transition-colors hover:bg-[#f0f2f5] active:bg-[#e9edef] sm:min-h-[34px] sm:px-2.5 whitespace-nowrap shrink-0"
            >
              <Plus className="h-3.5 w-3.5 text-[#008069]" />
              <span>Novo</span>
            </button>
          </div>
        </div>

        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#54656f]" />
          <input
            type="search"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Pesquisar conversa, cidade ou igreja"
            className="min-h-[40px] w-full rounded-xl bg-[#f0f2f5] py-2 pl-9 pr-3 text-base text-[#111b21] placeholder:text-[#667781] focus:bg-white focus:outline-none focus:ring-1 focus:ring-[#008069] sm:text-sm"
          />
        </div>

        {/* All progress filters visible at once in a clean 3x2 grid (no horizontal scroll) */}
        <div className="grid grid-cols-3 gap-1.5">
          <button
            type="button"
            onClick={() => onStatusFilterChange("Todos")}
            className={`inline-flex min-h-[34px] min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
              statusFilter === "Todos"
                ? "bg-[#e7fce3] text-[#008069] ring-1 ring-[#00a884]/30"
                : "bg-[#f0f2f5]/70 text-[#54656f] hover:bg-[#f0f2f5] hover:text-[#111b21]"
            }`}
          >
            <span className="truncate">Todos</span>
            <span className="shrink-0 tabular-nums opacity-80">
              {activeAtendimentos.length}
            </span>
          </button>
          {ATENDIMENTO_PROGRESS_STAGES.map((stage) => {
            const count = stageCounts[stage.key];
            return (
              <button
                key={stage.key}
                type="button"
                onClick={() => onStatusFilterChange(stage.key)}
                className={`inline-flex min-h-[34px] min-w-0 items-center justify-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  statusFilter === stage.key
                    ? `${stage.badgeClass} ring-1 ring-current/20`
                    : "bg-[#f0f2f5]/70 text-[#54656f] hover:bg-[#f0f2f5] hover:text-[#111b21]"
                }`}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full shrink-0 ${stage.dotClass}`}
                />
                <span className="truncate">{stage.shortLabel}</span>
                {count > 0 && (
                  <span className="shrink-0 tabular-nums font-semibold">
                    {count}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {/* WhatsApp-style Conversation List */}
      <div className="custom-scrollbar flex-1 divide-y divide-[#f0f2f5] overflow-y-auto overscroll-contain pb-safe lg:pb-0">
        {filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
            <div className="mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-[#e7fce3] text-[#008069]">
              <ImagePlus className="h-5 w-5" />
            </div>
            <p className="text-sm font-semibold text-[#111b21]">
              {activeAtendimentos.length === 0
                ? "Nenhum atendimento na tela"
                : "Nenhuma conversa encontrada"}
            </p>
            <p className="mt-1 text-xs text-[#667781]">
              {activeAtendimentos.length === 0
                ? "Toque em + Novo para enviar um print ou abra a engrenagem para ver os guardados."
                : "Tente outra busca ou filtro."}
            </p>
            {activeAtendimentos.length === 0 && (
              <div className="mt-4 flex flex-wrap justify-center gap-2 lg:hidden">
                <button
                  type="button"
                  onClick={onOpenScreenshotModal}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#008069] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#016a57] whitespace-nowrap"
                >
                  <ImagePlus className="h-4 w-4" />
                  Enviar Print
                </button>
              </div>
            )}
          </div>
        ) : (
          filtered.map((item) => {
            const isSelected = item.id === selectedId;
            const latestMsg = getLatestConversationMessage(item);
            const progress = progressById.get(item.id)!;
            const unreadTotal =
              (item.unreadPersonCount ?? 0) + (item.unreadPastorCount ?? 0);
            const initials = getInitials(item.personName);
            const displayTime = formatRowTime(
              latestMsg?.timestamp || item.updatedAt || item.createdAt
            );

            const previewText = latestMsg
              ? `${
                  latestMsg.direction === "outbound"
                    ? "Você: "
                    : latestMsg.channel === "pastor"
                      ? "Pastor: "
                      : ""
                }${latestMsg.text.replace(/\s+/g, " ")}`
              : [item.personCity, item.selectedChurch?.church]
                  .filter(Boolean)
                  .join(" · ") || "Toque para iniciar atendimento";

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelect(item.id)}
                className={`flex min-h-[70px] w-full items-center gap-3 px-3.5 py-2.5 text-left transition-colors active:bg-[#f0f2f5] ${
                  isSelected ? "bg-[#f0f2f5]" : "bg-white hover:bg-[#f5f6f6]"
                }`}
              >
                {/* Round Avatar */}
                <div className="h-12 w-12 shrink-0 overflow-hidden rounded-full bg-[#dfe5e7]">
                  {item.screenshotDataUrl || item.reportScreenshotDataUrl ? (
                    <img
                      src={
                        item.screenshotDataUrl || item.reportScreenshotDataUrl
                      }
                      alt={item.personName || "Atendimento"}
                      className="h-full w-full object-cover"
                    />
                  ) : initials ? (
                    <div className="flex h-full w-full items-center justify-center bg-[#d9fdd3] text-sm font-semibold text-[#008069]">
                      {initials}
                    </div>
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[#54656f]">
                      <User className="h-5 w-5" />
                    </div>
                  )}
                </div>

                {/* Chat row body */}
                <div className="min-w-0 flex-1 space-y-0.5">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="truncate text-[15px] font-medium text-[#111b21]">
                      {item.personName.trim() || "Novo Atendimento"}
                    </span>
                    <span
                      className={`shrink-0 text-[11px] tabular-nums ${
                        unreadTotal > 0
                          ? "font-semibold text-[#00a884]"
                          : "text-[#667781]"
                      }`}
                    >
                      {displayTime}
                    </span>
                  </div>

                  <div className="flex items-center justify-between gap-2">
                    <p
                      className={`truncate text-[13px] ${
                        unreadTotal > 0
                          ? "font-medium text-[#111b21]"
                          : "text-[#667781]"
                      }`}
                    >
                      {previewText}
                    </p>
                    {unreadTotal > 0 && (
                      <span className="inline-flex h-5 min-w-[20px] shrink-0 items-center justify-center rounded-full bg-[#25d366] px-1.5 text-[11px] font-bold text-white tabular-nums">
                        {unreadTotal}
                      </span>
                    )}
                  </div>

                  <div className="mt-0.5 flex items-center gap-2">
                    <span
                      className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-semibold leading-none ${progress.badgeClass}`}
                    >
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${progress.dotClass}`}
                      />
                      {progress.label}
                    </span>
                    <span className="truncate text-[11px] text-[#8696a0]">
                      {item.selectedChurch
                        ? item.selectedChurch.church
                        : item.personCity || "Localidade pendente"}
                    </span>
                  </div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </aside>
  );
};
