"use client";

import React, { useEffect, useMemo, useState } from "react";
import { formatDate, formatTime } from "@/lib/tz";
import { businessDateKey, addBusinessDays } from "@/lib/businessDay";
import { Eye, Search, Trash2, Clock, Calendar } from "lucide-react";
import { Order, OrderStatus } from "@/lib/api/restaurant/orderApi";
import { ReportSession } from "@/lib/api/restaurant/reportApi";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import {
  dashboardTableHeaderClass,
  dashboardTableHeadRowClass,
  dashboardTableHeadClass,
  dashboardTableBodyRowClass,
  dashboardTableCellClass,
  dashboardStatusBadgeClass,
  actionBtnView,
  actionBtnDelete,
} from "@/lib/dashboard-ui";
import { cn } from "@/lib/utils";
import { getOrderTitle } from "@/lib/kitchen-order-utils";

const HISTORY_STATUSES: OrderStatus[] = ["served", "paid", "cancelled"];

function getOrderType(order: Order) {
  return order.orderType || (order.table ? "dine-in" : "takeaway");
}

function getOrderTypeLabel(order: Order) {
  const type = getOrderType(order);
  if (type === "dine-in") return "Dine-in";
  if (type === "delivery") return "Delivery";
  return "Takeaway";
}

function getLocationLabel(order: Order) {
  const type = getOrderType(order);
  if (type === "dine-in" && order.table) {
    return `Table ${order.table.number}`;
  }
  if (type === "delivery" && order.address) {
    return [order.address.street, order.address.district].filter(Boolean).join(", ");
  }
  if (type === "takeaway") return "Takeaway";
  return "—";
}

/**
 * Parses an order's timestamp into separate date, time, and dayKey strings
 * using Somalia timezone (Africa/Mogadishu).
 */
function parseOrderDate(order: Order): { date: string; time: string; dayKey: string } {
  const raw = order.createdAt || order.updatedAt;
  if (!raw) return { date: "—", time: "", dayKey: "" };
  try {
    const dt = new Date(raw);
    return {
      date: dt.toLocaleDateString("en-GB", {
        timeZone: "Africa/Mogadishu",
        month: "short",
        day: "numeric",
        year: "numeric",
      }),
      time: formatTime(dt),
      // Group by business day (ends 04:00 AM), the same day the reports use.
      dayKey: order.businessDate ? String(order.businessDate).slice(0, 10) : businessDateKey(dt),
    };
  } catch {
    return { date: "—", time: "", dayKey: "" };
  }
}

/** Returns a human-friendly label for a day key relative to Somalia today */
function dayLabel(dayKey: string): string {
  if (!dayKey) return "Unknown Date";
  const today = businessDateKey();
  const yesterday = addBusinessDays(today, -1);
  if (dayKey === today) return "Today";
  if (dayKey === yesterday) return "Yesterday";
  try {
    const [y, m, d] = dayKey.split("-").map(Number);
    const date = new Date(Date.UTC(y, m - 1, d, 12, 0, 0));
    return date.toLocaleDateString("en-GB", {
      timeZone: "Africa/Mogadishu",
      weekday: "long",
      month: "short",
      day: "numeric",
      year: "numeric",
    });
  } catch {
    return dayKey;
  }
}

const STATUS_STYLE: Record<string, string> = {
  served: "bg-zinc-100 text-zinc-700",
  paid: "bg-emerald-50 text-emerald-700",
  cancelled: "bg-rose-50 text-rose-700",
};

interface OrdersHistoryPanelProps {
  orders: Order[];
  loading: boolean;
  onView: (order: Order) => void;
  onDelete?: (order: Order) => void;
  canDelete?: boolean;
  title?: string;
  sessions?: ReportSession[];
  selectedSessionId?: number | null;
  onSessionChange?: (sessionId: number | null) => void;
}

export default function OrdersHistoryPanel({
  orders,
  loading,
  onView,
  onDelete,
  canDelete = false,
  title = "Past Orders",
  sessions = [],
  selectedSessionId = null,
  onSessionChange,
}: OrdersHistoryPanelProps) {
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [typeFilter, setTypeFilter] = useState<string>("all");
  const [pageSize, setPageSize] = useState(10);
  const [currentPage, setCurrentPage] = useState(1);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return orders.filter((o) => {
      const matchesStatus = statusFilter === "all" || o.status === statusFilter;
      const matchesType = typeFilter === "all" || getOrderType(o) === typeFilter;
      const matchesSearch =
        !q ||
        String(o.id).includes(q) ||
        (o.customerName ?? "").toLowerCase().includes(q) ||
        (o.customerPhone ?? "").includes(q) ||
        getLocationLabel(o).toLowerCase().includes(q) ||
        getOrderTitle(o).toLowerCase().includes(q);
      return matchesStatus && matchesType && matchesSearch;
    }).sort((a, b) => {
      const aTime = new Date(a.createdAt || a.updatedAt || 0).getTime();
      const bTime = new Date(b.createdAt || b.updatedAt || 0).getTime();
      return bTime - aTime;
    });
  }, [orders, search, statusFilter, typeFilter]);

  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [search, statusFilter, typeFilter, pageSize, selectedSessionId]);

  return (
    <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden mx-4 mb-8">
      {/* ── Controls Bar ─────────────────────────────────────── */}
      <div className="px-8 py-4 flex flex-wrap items-center gap-6 border-b border-zinc-50">
        <div className="flex items-center gap-4 flex-wrap">
          {/* Page-size */}
          <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
            <span>Show</span>
            <select
              value={pageSize}
              onChange={(e) => setPageSize(Number(e.target.value))}
              className="w-16 h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary transition-colors bg-white cursor-pointer text-sm font-normal text-zinc-600"
            >
              <option value={10}>10</option>
              <option value={25}>25</option>
              <option value={50}>50</option>
              <option value={100}>100</option>
            </select>
          </div>

          {/* Shift / Session filter dropdown */}
          {sessions && sessions.length > 0 && (
            <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
              <span>Shift:</span>
              <select
                value={selectedSessionId ?? "all"}
                onChange={(e) => {
                  const val = e.target.value === "all" ? null : Number(e.target.value);
                  if (onSessionChange) onSessionChange(val);
                }}
                className="w-48 h-[42px] px-3 border border-zinc-200 rounded-md outline-none focus:border-primary transition-colors bg-white cursor-pointer text-sm font-normal text-zinc-700 truncate"
              >
                <option value="all">Dhammaan Shift-yada (All)</option>
                {sessions.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.status === "OPEN" ? "🟢 OPEN" : "Shift"} #{s.id} · {formatDate(s.sessionDate)}
                  </option>
                ))}
              </select>
            </div>
          )}

          {/* Status filter */}
          <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
            <span>Filter Status</span>
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="w-36 h-[42px] px-3 border border-zinc-200 rounded-md outline-none focus:border-primary transition-colors bg-white cursor-pointer text-sm font-normal text-zinc-600"
            >
              <option value="all">All Status</option>
              {HISTORY_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s.charAt(0).toUpperCase() + s.slice(1)}
                </option>
              ))}
            </select>
          </div>

          {/* Type filter */}
          <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
            <span>Filter Type</span>
            <select
              value={typeFilter}
              onChange={(e) => setTypeFilter(e.target.value)}
              className="w-36 h-[42px] px-3 border border-zinc-200 rounded-md outline-none focus:border-primary transition-colors bg-white cursor-pointer text-sm font-normal text-zinc-600"
            >
              <option value="all">All Types</option>
              <option value="dine-in">Dine-in</option>
              <option value="takeaway">Takeaway</option>
              <option value="delivery">Delivery</option>
            </select>
          </div>
        </div>

        <div className="flex-1" />

        {/* Search */}
        <div className="relative w-64 group">
          <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-primary transition-colors" />
          <input
            type="text"
            placeholder="Search order #, customer, table..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary focus:ring-1 focus:ring-primary/10 transition-all text-sm font-normal text-zinc-600"
          />
        </div>
      </div>

      {/* ── Panel Title ───────────────────────────────────────── */}
      <div className="px-8 py-3 border-b border-zinc-50 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <h2 className="text-base font-bold text-[#1e293b]">{title}</h2>
          <span className="px-2.5 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-xs font-semibold">
            {filtered.length}
          </span>
        </div>
        {selectedSessionId && (
          <span className="text-xs font-bold text-primary bg-primary/10 px-2.5 py-1 rounded-full">
            Filtering Shift #{selectedSessionId}
          </span>
        )}
      </div>

      {/* ── Table ────────────────────────────────────────────── */}
      <div className="border-t border-zinc-100 overflow-hidden bg-white">
        <div className="overflow-x-auto">
          <Table className="w-full">
            <TableHeader className={dashboardTableHeaderClass}>
              <TableRow className={dashboardTableHeadRowClass}>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>No</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Order</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Customer</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Type</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Location</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Items</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Total</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Status</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Date &amp; Time</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                [...Array(5)].map((_, i) => (
                  <TableRow key={i} className="h-14 animate-pulse">
                    {[...Array(10)].map((_, j) => (
                      <TableCell key={j} className="px-6 py-4">
                        <div className="h-4 bg-zinc-100 rounded w-full" />
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              ) : paginated.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="px-6 py-10 text-center text-zinc-500">
                    No history orders found
                  </TableCell>
                </TableRow>
              ) : (
                (() => {
                  const rows: React.ReactNode[] = [];
                  let lastShiftKey = "";

                  paginated.forEach((order, idx) => {
                    const rowNo = (currentPage - 1) * pageSize + idx + 1;
                    const itemCount =
                      order.orderitem?.reduce((s, i) => s + i.quantity, 0) || 0;
                    const { date, time, dayKey } = parseOrderDate(order);

                    // ── Shift Separator — Groups orders by Shift/Session ──
                    const shiftKey = order.sessionId ? `shift-${order.sessionId}` : `legacy-${dayKey}`;

                    if (shiftKey !== lastShiftKey) {
                      lastShiftKey = shiftKey;
                      const hasSession = Boolean(order.sessionId);
                      const session = order.posSession;
                      const sessionDateFormatted = session?.sessionDate ? formatDate(session.sessionDate) : date;
                      const startTimeStr = session?.startTime ? formatTime(session.startTime) : "";
                      const endTimeStr = session?.endTime ? formatTime(session.endTime) : "";
                      const isOpen = session?.status === "OPEN";

                      rows.push(
                        <TableRow
                          key={`sep-${shiftKey}-${idx}`}
                          className="bg-primary/5 dark:bg-primary/10 border-y border-primary/15"
                        >
                          <TableCell colSpan={10} className="px-6 py-2.5">
                            <div className="flex flex-wrap items-center justify-between gap-3">
                              <div className="flex items-center gap-2.5 flex-wrap">
                                {hasSession ? (
                                  <>
                                    <span className={cn(
                                      "inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full text-xs font-black shadow-xs",
                                      isOpen ? "bg-emerald-600 text-white" : "bg-primary text-white"
                                    )}>
                                      <span className={cn("size-2 rounded-full", isOpen ? "bg-white animate-pulse" : "bg-white/70")} />
                                      Shift #{order.sessionId} {isOpen ? "· ACTIVE" : "· CLOSED"}
                                    </span>
                                    <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200">
                                      {sessionDateFormatted}
                                    </span>
                                    {startTimeStr && (
                                      <span className="text-[11px] font-semibold text-zinc-600 dark:text-zinc-300 bg-white dark:bg-zinc-800 px-2.5 py-0.5 rounded-md border border-zinc-200 dark:border-zinc-700">
                                        Shift Window: {startTimeStr} — {isOpen ? "Active" : (endTimeStr || "Closed")}
                                      </span>
                                    )}
                                  </>
                                ) : (
                                  <>
                                    <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-zinc-200 text-zinc-700">
                                      Legacy Orders (Dalabyadii Hore)
                                    </span>
                                    <span className="text-xs font-bold text-zinc-700">
                                      {dayLabel(dayKey)}
                                    </span>
                                    <span className="text-[11px] text-zinc-400">
                                      {date}
                                    </span>
                                  </>
                                )}
                              </div>
                              <span className="text-[11px] font-bold text-primary">
                                {hasSession ? `Session #${order.sessionId} Orders` : "Older Orders"}
                              </span>
                            </div>
                          </TableCell>
                        </TableRow>
                      );
                    }

                    // ── Order row ──────────────────────────────────────────
                    rows.push(
                      <TableRow key={order.id} className={dashboardTableBodyRowClass}>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] font-bold text-primary">{rowNo}</span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[13px] font-bold text-primary">#{order.id}</span>
                            {order.sessionId && (
                              <span className="px-1.5 py-0.5 rounded text-[10px] font-bold bg-primary/10 text-primary">
                                Shift #{order.sessionId}
                              </span>
                            )}
                          </div>
                          <p className="text-[12px] text-zinc-500 mt-0.5 truncate max-w-[160px]">
                            {getOrderTitle(order)}
                          </p>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] font-medium text-zinc-700">
                            {order.customerName || "Guest"}
                          </span>
                          {order.customerPhone && (
                            <p className="text-[12px] text-zinc-400">{order.customerPhone}</p>
                          )}
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] text-zinc-600">
                            {getOrderTypeLabel(order)}
                          </span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] text-zinc-600 truncate max-w-[180px] block">
                            {getLocationLabel(order)}
                          </span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] text-zinc-600">{itemCount}</span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span className="text-[13px] font-semibold text-zinc-800">
                            ${order.total.toFixed(2)}
                          </span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <span
                            className={cn(
                              dashboardStatusBadgeClass,
                              STATUS_STYLE[order.status] ?? "bg-zinc-100 text-zinc-600"
                            )}
                          >
                            {order.status}
                          </span>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          {/* Date on the top line, time below — clearly separated */}
                          <span className="text-[12px] font-semibold text-zinc-700 block leading-tight">
                            {date}
                          </span>
                          <span className="text-[11px] font-bold text-primary/70 block mt-0.5 tabular-nums">
                            {time}
                          </span>
                        </TableCell>
                        <TableCell className={cn(dashboardTableCellClass, "text-right")}>
                          <div className="flex items-center justify-end gap-1">
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => onView(order)}
                              className={actionBtnView}
                              title="View order details"
                            >
                              <Eye className="size-4" />
                            </Button>
                            {canDelete && onDelete && (
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => onDelete(order)}
                                className={actionBtnDelete}
                                title="Delete order"
                              >
                                <Trash2 className="size-4" />
                              </Button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  });

                  return rows;
                })()
              )}
            </TableBody>
          </Table>
        </div>
      </div>

      {/* ── Pagination Footer ─────────────────────────────────── */}
      <div className="px-8 py-4 flex items-center justify-between border-t border-zinc-100 bg-white">
        <p className="text-[13px] text-zinc-500 font-normal">
          Showing {filtered.length === 0 ? 0 : (currentPage - 1) * pageSize + 1} to{" "}
          {Math.min(currentPage * pageSize, filtered.length)} of {filtered.length} orders
        </p>
        <div className="flex items-center gap-2">
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
            disabled={currentPage === 1}
            className="h-9 px-3 text-xs"
          >
            Previous
          </Button>
          <span className="text-xs font-semibold px-2">
            Page {currentPage} of {totalPages}
          </span>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
            disabled={currentPage >= totalPages}
            className="h-9 px-3 text-xs"
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}
