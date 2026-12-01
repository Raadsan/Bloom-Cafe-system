"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  DollarSign,
  ShoppingBag,
  RotateCcw,
  XCircle,
  Wallet,
  CreditCard,
  RefreshCw,
  Search,
  Eye,
  Calendar,
} from "lucide-react";
import {
  AreaChart,
  Area,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { orderApi, Order } from "@/lib/api/restaurant/orderApi";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  dashboardPageClass,
  dashboardPageStyle,
  dashboardCardClass,
  pageHeaderTitleClass,
  pageHeaderWrapperClass,
  dashboardTableHeaderClass,
  dashboardTableHeadRowClass,
  dashboardTableHeadClass,
  dashboardTableBodyRowClass,
  dashboardTableCellClass,
  dashboardTableIdClass,
  dashboardStatusBadgeClass,
  getOrderStatusBadgeClass,
  formatStatusLabel,
  actionBtnView,
  chartPrimary,
  chartPrimaryMid,
  chartPrimaryVariants,
  chartTooltipStyle,
  chartAxisTick,
} from "@/lib/dashboard-ui";
import { formatDateTime, mogadishuDateKey } from "@/lib/tz";
import { resolveOrderChannel } from "@/lib/order-type-utils";
import { onDebouncedEvent, ORDERS_CHANGED } from "@/lib/live-updates";
import { useRouter } from "next/navigation";

const PAID = new Set(["paid", "served", "completed"]);
const OPEN = new Set(["pending", "preparing", "ready", "held"]);

type PresetType = "all" | "today" | "week" | "month" | "last30" | "custom";

const DATE_PRESETS: { id: Exclude<PresetType, "custom">; label: string }[] = [
  { id: "all", label: "All Time" },
  { id: "today", label: "Today" },
  { id: "week", label: "This Week" },
  { id: "month", label: "This Month" },
  { id: "last30", label: "Last 30 Days" },
];

/** Shift a YYYY-MM-DD key by whole days (calendar math in UTC, no timezone drift). */
function addDaysToKey(key: string, days: number): string {
  const d = new Date(`${key}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Business-day range (Mogadishu) for a preset; empty strings = no date filter. */
function presetRange(preset: PresetType): { startDate: string; endDate: string } {
  const today = mogadishuDateKey();
  switch (preset) {
    case "today":
      return { startDate: today, endDate: today };
    case "week": {
      const weekday = new Date(`${today}T00:00:00Z`).getUTCDay(); // 0 = Sunday
      return { startDate: addDaysToKey(today, -((weekday + 6) % 7)), endDate: today }; // from Monday
    }
    case "month":
      return { startDate: `${today.slice(0, 8)}01`, endDate: today };
    case "last30":
      return { startDate: addDaysToKey(today, -29), endDate: today };
    default:
      return { startDate: "", endDate: "" };
  }
}

function hourLabel(iso?: string) {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleTimeString("en-GB", {
      timeZone: "Africa/Mogadishu",
      hour: "2-digit",
      hour12: true,
    });
  } catch {
    return "—";
  }
}

export default function PosDashboardPage() {
  const router = useRouter();
  const [orders, setOrders] = useState<Order[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  // Date filter (business days, YYYY-MM-DD). Empty = all of this user's orders.
  const [preset, setPreset] = useState<PresetType>("all");
  const [startDate, setStartDate] = useState("");
  const [endDate, setEndDate] = useState("");

  const selectPreset = (id: PresetType) => {
    const range = presetRange(id);
    setPreset(id);
    setStartDate(range.startDate);
    setEndDate(range.endDate);
  };
  const requestIdRef = useRef(0);

  const load = useCallback(async (silent = false) => {
    const requestId = ++requestIdRef.current;
    if (!silent) setLoading(true);
    try {
      // Only the logged-in user's own orders (the server enforces this for POS cashiers too).
      const data = await orderApi.getAllOrders(
        {
          includeServed: true,
          limit: 2000,
          onlyMine: true,
          ...(startDate || endDate
            ? { startDate: startDate || endDate, endDate: endDate || startDate }
            : {}),
        },
        true
      );
      if (requestId === requestIdRef.current) setOrders(data || []);
    } catch {
      if (requestId === requestIdRef.current) setOrders([]);
    } finally {
      if (!silent && requestId === requestIdRef.current) setLoading(false);
    }
  }, [startDate, endDate]);

  useEffect(() => { load(); }, [load]);
  useEffect(() => onDebouncedEvent(ORDERS_CHANGED, () => load(true), 800), [load]);

  const saleOrders = useMemo(() => orders.filter((o) => o.status !== "cancelled"), [orders]);
  const paidOrders = useMemo(() => orders.filter((o) => PAID.has(o.status)), [orders]);
  const dueOrders = useMemo(() => orders.filter((o) => OPEN.has(o.status)), [orders]);
  const cancelledOrders = useMemo(() => orders.filter((o) => o.status === "cancelled"), [orders]);

  const totalSales = saleOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const totalPaid = paidOrders.reduce((s, o) => s + Number(o.total || 0), 0);
  const totalDue = dueOrders.reduce((s, o) => s + Number(o.total || 0), 0);

  const kpis = [
    { label: "Total Sales", value: `$${totalSales.toFixed(2)}`, icon: DollarSign, tone: "text-emerald-700 bg-emerald-50" },
    { label: "Total Due", value: `$${totalDue.toFixed(2)}`, icon: Wallet, tone: "text-amber-700 bg-amber-50" },
    { label: "Total Paid", value: `$${totalPaid.toFixed(2)}`, icon: CreditCard, tone: "text-primary bg-primary/10" },
    { label: "Total Orders", value: String(orders.length), icon: ShoppingBag, tone: "text-blue-700 bg-blue-50" },
    { label: "Returns", value: "$0.00", icon: RotateCcw, tone: "text-orange-700 bg-orange-50" },
    { label: "Cancelled Orders", value: String(cancelledOrders.length), icon: XCircle, tone: "text-rose-700 bg-rose-50" },
  ];

  const hourly = useMemo(() => {
    const map = new Map<string, { name: string; revenue: number; orders: number }>();
    for (const o of saleOrders) {
      const name = hourLabel(o.createdAt);
      const cur = map.get(name) || { name, revenue: 0, orders: 0 };
      cur.revenue += Number(o.total || 0);
      cur.orders += 1;
      map.set(name, cur);
    }
    return Array.from(map.values());
  }, [saleOrders]);

  const orderTypes = useMemo(() => {
    const map = new Map<string, { type: string; label: string; count: number; amount: number }>();
    for (const o of saleOrders) {
      const type = resolveOrderChannel(o);
      const label = type === "dine-in" ? "Dine in" : type === "takeaway" ? "Takeaway" : "Delivery";
      const cur = map.get(type) || { type, label, count: 0, amount: 0 };
      cur.count += 1;
      cur.amount += Number(o.total || 0);
      map.set(type, cur);
    }
    return Array.from(map.values());
  }, [saleOrders]);

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return orders;
    return orders.filter((o) =>
      String(o.id).includes(q) ||
      (o.customerName || "").toLowerCase().includes(q) ||
      (o.orderType || "").toLowerCase().includes(q) ||
      (o.status || "").toLowerCase().includes(q) ||
      (o.user?.fullName || "").toLowerCase().includes(q)
    );
  }, [orders, searchQuery]);

  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, currentPage, pageSize]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, pageSize, startDate, endDate]);

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={pageHeaderWrapperClass}>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-4">
          <h1 className={pageHeaderTitleClass}>Dashboard</h1>
          <div className="flex flex-wrap items-center gap-2 bg-white border border-zinc-200 rounded-xl shadow-sm p-2 w-fit max-w-full">
            <div className="flex flex-wrap items-center gap-1 border-r border-zinc-200 pr-2">
              {DATE_PRESETS.map((btn) => (
                <button
                  key={btn.id}
                  type="button"
                  onClick={() => selectPreset(btn.id)}
                  className={cn(
                    "px-2.5 py-1 rounded-md text-xs font-semibold transition-all",
                    preset === btn.id
                      ? "bg-primary text-white shadow-sm"
                      : "text-zinc-500 hover:text-zinc-800 hover:bg-zinc-100"
                  )}
                >
                  {btn.label}
                </button>
              ))}
            </div>
            <div className="flex items-center gap-2 px-2">
              <Calendar className="size-3.5 text-zinc-400" />
              <input
                type="date"
                value={startDate}
                max={endDate || undefined}
                onChange={(e) => { setPreset("custom"); setStartDate(e.target.value); }}
                className="text-xs font-semibold bg-transparent outline-none border-none cursor-pointer text-zinc-700"
              />
              <span className="text-zinc-400">to</span>
              <input
                type="date"
                value={endDate}
                min={startDate || undefined}
                onChange={(e) => { setPreset("custom"); setEndDate(e.target.value); }}
                className="text-xs font-semibold bg-transparent outline-none border-none cursor-pointer text-zinc-700"
              />
            </div>
            <Button
              type="button"
              onClick={() => load()}
              disabled={loading}
              className="bg-primary !text-white hover:bg-primary/90 h-9 px-4 rounded-lg text-xs font-bold gap-1.5"
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
              {loading ? "Loading..." : "Refresh"}
            </Button>
          </div>
        </div>
      </div>

      <div className="px-4 grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
        {kpis.map((k) => (
          <div key={k.label} className="rounded-xl bg-white border border-zinc-200 p-4 shadow-sm">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-zinc-400">{k.label}</span>
              <span className={cn("size-8 rounded-lg flex items-center justify-center", k.tone)}>
                <k.icon className="size-4" />
              </span>
            </div>
            <div className="mt-2 text-xl font-bold text-[#1e293b]">{loading ? "—" : k.value}</div>
          </div>
        ))}
      </div>

      <div className="px-4 mt-4 grid grid-cols-1 xl:grid-cols-2 gap-4">
        <div className={cn(dashboardCardClass, "p-4")}>
          <h2 className="text-sm font-bold text-[#1e293b] mb-1">Peak Sales Hours</h2>
          <p className="text-xs text-zinc-400 mb-3">Busiest hours across your orders.</p>
          <div className="h-64">
            {hourly.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-400">No sales data yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={hourly}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="name" tick={chartAxisTick} />
                  <YAxis tick={chartAxisTick} />
                  <Tooltip contentStyle={chartTooltipStyle} />
                  <Area type="monotone" dataKey="revenue" stroke={chartPrimary} fill={chartPrimaryMid} fillOpacity={0.25} />
                </AreaChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
        <div className={cn(dashboardCardClass, "p-4")}>
          <h2 className="text-sm font-bold text-[#1e293b] mb-1">Order Types Breakdown</h2>
          <p className="text-xs text-zinc-400 mb-3">How orders fall under each channel.</p>
          <div className="h-64">
            {orderTypes.length === 0 ? (
              <div className="h-full flex items-center justify-center text-xs text-zinc-400">No sales data yet.</div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie data={orderTypes} dataKey="amount" nameKey="label" innerRadius={55} outerRadius={90} paddingAngle={3}>
                    {orderTypes.map((_, i) => (
                      <Cell key={i} fill={chartPrimaryVariants[i % chartPrimaryVariants.length]} />
                    ))}
                  </Pie>
                  <Tooltip contentStyle={chartTooltipStyle} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
          <div className="flex flex-wrap gap-2 mt-2">
            {orderTypes.map((t, i) => (
              <span key={t.type} className="text-[11px] font-semibold text-zinc-600">
                <span className="inline-block size-2 rounded-full mr-1" style={{ background: chartPrimaryVariants[i % chartPrimaryVariants.length] }} />
                {t.label} ({t.count})
              </span>
            ))}
          </div>
        </div>
      </div>

      <div className="px-4 mt-4 pb-8">
        <div className="bg-white rounded-xl border border-zinc-200 shadow-sm overflow-hidden">
          <div className="px-8 py-4 flex flex-wrap items-center gap-4 border-b border-zinc-50">
            <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
              <span>Show</span>
              <select value={pageSize} onChange={(e) => setPageSize(Number(e.target.value))} className="w-16 h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white cursor-pointer text-sm text-zinc-600">
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
                <option value={100}>100</option>
              </select>
            </div>
            <div className="flex-1" />
            <div className="relative w-64">
              <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
              <input
                type="text"
                placeholder="Search orders..."
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary text-sm text-zinc-600"
              />
            </div>
          </div>

          <div className="border-t border-zinc-100 overflow-x-auto bg-white">
            <Table className="w-full">
              <TableHeader className={dashboardTableHeaderClass}>
                <TableRow className={dashboardTableHeadRowClass}>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Invoice</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Customer</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Date</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Order Type</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Amount</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Sales Person</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Status</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i} className="h-14 animate-pulse">
                      {Array.from({ length: 8 }).map((_, j) => (
                        <TableCell key={j} className="px-6 py-4"><div className="h-4 bg-zinc-100 rounded w-full" /></TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : paginated.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="px-6 py-10 text-center text-zinc-500">No orders found</TableCell>
                  </TableRow>
                ) : paginated.map((o) => (
                  <TableRow key={o.id} className={dashboardTableBodyRowClass}>
                    <TableCell className={cn(dashboardTableCellClass, dashboardTableIdClass)}>#{o.id}</TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-medium text-zinc-700">{o.customerName || "Walking Customer"}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{formatDateTime(o.createdAt)}</span></TableCell>
                    <TableCell className={cn(dashboardTableCellClass, "capitalize")}><span className="text-[13px] text-zinc-600">{o.orderType || resolveOrderChannel(o)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-bold text-zinc-800">${Number(o.total || 0).toFixed(2)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{o.user?.fullName || "—"}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}>
                      <span className={cn(dashboardStatusBadgeClass, getOrderStatusBadgeClass(o.status))}>{formatStatusLabel(o.status)}</span>
                    </TableCell>
                    <TableCell className={cn(dashboardTableCellClass, "text-right")}>
                      <Button variant="ghost" size="sm" onClick={() => router.push("/pos-orders")} className={actionBtnView}>
                        <Eye className="size-4" />
                      </Button>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </div>

          <div className="py-2 px-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-zinc-400 border-t border-zinc-100 bg-zinc-50/30">
            <div>
              {filtered.length === 0 ? "0-0 of 0" : `${Math.min(filtered.length, (currentPage - 1) * pageSize + 1)}-${Math.min(filtered.length, currentPage * pageSize)} of ${filtered.length}`}
            </div>
            <div className="flex items-center gap-1">
              <button type="button" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1} className="px-2 py-1 border border-zinc-200 rounded-md hover:bg-zinc-50 disabled:opacity-50">&lt;</button>
              <div className="px-3 py-1 border border-zinc-200 rounded-md">{currentPage} of {totalPages}</div>
              <button type="button" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="px-2 py-1 border border-zinc-200 rounded-md hover:bg-zinc-50 disabled:opacity-50">&gt;</button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
