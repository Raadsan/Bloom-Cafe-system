"use client";

import React, { useState, useEffect, useCallback, useMemo } from "react";
import {
  DollarSign,
  ShoppingBag,
  Package,
  TrendingUp,
  Printer,
  Download,
  RefreshCw,
  Calendar,
  Search,
  Filter,
  CreditCard,
  UtensilsCrossed,
  CheckCircle2,
  Clock,
  User,
  Coffee,
  ArrowUpRight,
  ChevronDown,
} from "lucide-react";
import {
  AreaChart,
  Area,
  BarChart,
  Bar,
  PieChart,
  Pie,
  Cell,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
} from "recharts";
import { reportApi, DailyReportData, DailyReportItemSold, ReportSession } from "@/lib/api/restaurant/reportApi";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
  dashboardPageClass,
  dashboardPageStyle,
  pageHeaderTitleClass,
  pageHeaderWrapperClass,
  dashboardStatIconClass,
  chartPrimary,
  chartPrimaryMid,
  chartPrimaryLight,
  chartPrimaryVariants,
  chartTooltipStyle,
  chartAxisTick,
  dashboardTableHeaderClass,
  dashboardTableHeadRowClass,
  dashboardTableHeadClass,
  dashboardTableBodyRowClass,
  dashboardTableCellClass,
  dashboardTableIdClass,
} from "@/lib/dashboard-ui";
import { businessDateKey, formatLocalKey } from "@/lib/businessDay";
import { nowInEAT } from "@/lib/tz";

const PAYMENT_COLORS: Record<string, string> = {
  cash: chartPrimary,
  waafi: chartPrimaryMid,
  evc_plus: "#a8555c",
  edahab: "#c47982",
  premier_wallet: "#d4a0a6",
  card: "#6d252e",
};

type DailyFilterMode = "date" | "shift";

export default function DailyReportPage() {
  const { showToast } = useToast();
  const todayKey = useMemo(() => businessDateKey(new Date()), []);
  const yesterdayKey = useMemo(() => {
    const d = new Date();
    d.setDate(d.getDate() - 1);
    return businessDateKey(d);
  }, []);
  const [selectedDate, setSelectedDate] = useState<string>(() => businessDateKey(new Date()));
  const [data, setData] = useState<DailyReportData | null>(null);
  const [loading, setLoading] = useState(true);
  const [itemSearch, setItemSearch] = useState("");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [activeTab, setActiveTab] = useState<"items" | "orders">("items");

  // Shift filter mode — PRIORITY is given to Shift/Session
  const [filterMode, setFilterMode] = useState<DailyFilterMode>("shift");
  const [sessions, setSessions] = useState<ReportSession[]>([]);
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [sessionsLoading, setSessionsLoading] = useState(false);

  const fetchDailyReport = useCallback(async (dateToFetch?: string, sessionIdToFetch?: number | null) => {
    setLoading(true);
    try {
      let res;
      const targetSessionId = sessionIdToFetch !== undefined ? sessionIdToFetch : selectedSessionId;
      if (filterMode === "shift" && targetSessionId) {
        res = await reportApi.getDailyReport({ sessionId: targetSessionId });
      } else {
        res = await reportApi.getDailyReport(dateToFetch || selectedDate);
      }
      if (res?.success) {
        setData(res.data);
      } else {
        showToast("Failed to load daily report", "error");
      }
    } catch (err: any) {
      console.error("Fetch daily report error:", err);
      showToast(err?.message || "Failed to load daily report", "error");
    } finally {
      setLoading(false);
    }
  }, [filterMode, selectedDate, selectedSessionId, showToast]);

  // Load sessions list on mount and automatically load active/latest shift report
  useEffect(() => {
    setSessionsLoading(true);
    reportApi.getSessionsList()
      .then((res) => {
        if (res.success && res.data && res.data.length > 0) {
          setSessions(res.data);
          // Prioritize OPEN shift if active, else latest shift
          const active = res.data.find((s) => s.status === "OPEN") || res.data[0];
          setSelectedSessionId(active.id);
          fetchDailyReport(undefined, active.id);
        } else {
          // Fallback to today date if no sessions exist
          fetchDailyReport(selectedDate);
        }
      })
      .catch(() => {
        fetchDailyReport(selectedDate);
      })
      .finally(() => setSessionsLoading(false));
  }, []);

  useEffect(() => {
    if (filterMode === "date") {
      fetchDailyReport(selectedDate);
    }
  }, [selectedDate, filterMode]);

  const handleSessionChange = (sessionId: number | null) => {
    setSelectedSessionId(sessionId);
    if (sessionId) {
      fetchDailyReport(undefined, sessionId);
    }
  };

  const summary = data?.summary;
  const itemsSold = data?.itemsSold || [];
  const categoryBreakdown = data?.categoryBreakdown || [];
  const paymentMethods = data?.paymentMethods || [];
  const orderTypes = data?.orderTypes || [];
  const hourlyData = data?.hourlyBreakdown || [];
  const orders = data?.orders || [];

  const categoriesList = useMemo(() => {
    const set = new Set<string>();
    itemsSold.forEach((it) => {
      if (it.categoryName) set.add(it.categoryName);
    });
    return Array.from(set);
  }, [itemsSold]);

  const filteredItems = useMemo(() => {
    const q = itemSearch.toLowerCase().trim();
    return itemsSold.filter((item) => {
      const matchSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q);
      const matchCat = categoryFilter === "all" || item.categoryName === categoryFilter;
      return matchSearch && matchCat;
    });
  }, [itemsSold, itemSearch, categoryFilter]);

  const formatCurrency = (val: number) => {
    return new Intl.NumberFormat("en-US", {
      style: "currency",
      currency: "USD",
      minimumFractionDigits: 2,
    }).format(val || 0);
  };

  // CSV Export for active tab (Items Sold or Orders)
  const exportToCSV = () => {
    if (activeTab === "items") {
      if (!itemsSold.length) {
        showToast("No items to export", "error");
        return;
      }
      const headers = ["Item Name", "Category", "Unit Price ($)", "Quantity Sold", "Total Revenue ($)"];
      const rows = filteredItems.map((i) => [
        `"${i.name.replace(/"/g, '""')}"`,
        `"${i.categoryName.replace(/"/g, '""')}"`,
        i.unitPrice.toFixed(2),
        i.quantity,
        i.revenue.toFixed(2),
      ]);

      const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `daily-report-items-sold-${selectedDate}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast("CSV items sold report exported successfully", "success");
    } else {
      if (!orders.length) {
        showToast("No orders to export", "error");
        return;
      }
      const headers = ["Order #", "Time (EAT)", "Type", "Customer / Table", "Items Breakdown", "Payment", "Status", "Total ($)"];
      const rows = orders.map((o) => [
        `"${o.orderNumber}"`,
        `"${o.time}"`,
        `"${o.orderType}"`,
        `"${((o.tableNumber ? `Table ${o.tableNumber} • ` : "") + (o.customerName || "Walk-in")).replace(/"/g, '""')}"`,
        `"${(o.itemsSummary || "").replace(/"/g, '""')}"`,
        `"${o.paymentProvider || o.paymentMethod || "Cash"}"`,
        `"${o.status}"`,
        Number(o.total || 0).toFixed(2),
      ]);

      const csvContent = "data:text/csv;charset=utf-8," + [headers.join(","), ...rows.map((r) => r.join(","))].join("\n");
      const encodedUri = encodeURI(csvContent);
      const link = document.createElement("a");
      link.setAttribute("href", encodedUri);
      link.setAttribute("download", `daily-report-orders-${selectedDate}.csv`);
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      showToast("CSV orders report exported successfully", "success");
    }
  };

  // Print Report — Generates clean PDF document based on active tab
  const handlePrint = () => {
    const isItems = activeTab === "items";
    const rows = isItems ? filteredItems : orders;
    if (!rows.length) {
      showToast(isItems ? "No items sold to print" : "No orders to print", "error");
      return;
    }

    const printWindow = window.open("", "_blank");
    if (!printWindow) {
      showToast("Pop-up blocked. Please allow pop-ups for this site.", "error");
      return;
    }

    const dateLabel =
      selectedDate === todayKey
        ? "Today"
        : selectedDate === yesterdayKey
        ? "Yesterday"
        : selectedDate;

    const reportTitle = isItems
      ? `Bloom Cafe — Items Sold Report (${dateLabel})`
      : `Bloom Cafe — Daily Orders Report (${dateLabel})`;

    let tableHeaderHtml = "";
    let tableBodyHtml = "";
    let tableFooterHtml = "";

    if (isItems) {
      tableHeaderHtml = `
        <tr>
          <th style="width: 35px; text-align: center;">#</th>
          <th>Item Name</th>
          <th>Category</th>
          <th style="text-align: right; width: 100px;">Unit Price</th>
          <th style="text-align: right; width: 100px;">Quantity</th>
          <th style="text-align: right; width: 120px;">Total Revenue</th>
          <th style="text-align: right; width: 80px;">% Sales</th>
        </tr>
      `;

      tableBodyHtml = filteredItems
        .map((item, idx) => {
          const sharePct = summary?.totalRevenue
            ? ((item.revenue / summary.totalRevenue) * 100).toFixed(1)
            : "0.0";
          return `
          <tr>
            <td style="text-align: center; color: #64748b;">${idx + 1}</td>
            <td><strong>${item.name}</strong></td>
            <td style="color: #475569;">${item.categoryName || "—"}</td>
            <td style="text-align: right; font-family: monospace;">$${item.unitPrice.toFixed(2)}</td>
            <td style="text-align: right; font-weight: bold;">${item.quantity}</td>
            <td style="text-align: right; font-weight: bold; font-family: monospace;">$${item.revenue.toFixed(2)}</td>
            <td style="text-align: right; color: #64748b;">${sharePct}%</td>
          </tr>
        `;
        })
        .join("");

      const totalQty = filteredItems.reduce((sum, i) => sum + i.quantity, 0);
      const totalRev = filteredItems.reduce((sum, i) => sum + i.revenue, 0);

      tableFooterHtml = `
        <tfoot>
          <tr style="background: #f8fafc; border-top: 2px solid #0f172a; font-weight: bold;">
            <td colspan="4" style="text-align: right; text-transform: uppercase;">Totals:</td>
            <td style="text-align: right;">${totalQty}</td>
            <td style="text-align: right; font-family: monospace;">$${totalRev.toFixed(2)}</td>
            <td style="text-align: right;">100%</td>
          </tr>
        </tfoot>
      `;
    } else {
      tableHeaderHtml = `
        <tr>
          <th style="width: 32px; text-align: center;">#</th>
          <th style="width: 85px;">Order #</th>
          <th style="width: 65px;">Time (EAT)</th>
          <th style="width: 75px;">Type</th>
          <th>Customer / Table</th>
          <th>Items Breakdown</th>
          <th style="width: 85px;">Payment</th>
          <th style="width: 70px; text-align: center;">Status</th>
          <th style="text-align: right; width: 85px;">Total</th>
        </tr>
      `;

      tableBodyHtml = orders
        .map((ord, idx) => {
          const typeLabel = ord.orderType.replace("-", " ");
          const custLabel =
            (ord.tableNumber ? `Table ${ord.tableNumber} • ` : "") +
            (ord.customerName || "Walk-in");
          const paymentLabel = ord.paymentProvider || ord.paymentMethod || "Cash";
          return `
          <tr>
            <td style="text-align: center; color: #64748b;">${idx + 1}</td>
            <td style="font-family: monospace; font-weight: bold; color: #5b1017;">${ord.orderNumber}</td>
            <td style="color: #475569;">${ord.time}</td>
            <td style="text-transform: capitalize; color: #334155;">${typeLabel}</td>
            <td><strong>${custLabel}</strong></td>
            <td style="color: #475569; font-size: 10.5px;">${ord.itemsSummary || "—"}</td>
            <td style="text-transform: capitalize;">${paymentLabel}</td>
            <td style="text-align: center;"><span style="display: inline-block; padding: 2px 6px; border-radius: 4px; font-size: 9.5px; font-weight: bold; text-transform: uppercase; background: #ecfdf5; color: #047857;">${ord.status}</span></td>
            <td style="text-align: right; font-weight: bold; font-family: monospace;">$${Number(ord.total || 0).toFixed(2)}</td>
          </tr>
        `;
        })
        .join("");

      const grandTotalOrders = orders.reduce((sum, o) => sum + Number(o.total || 0), 0);
      tableFooterHtml = `
        <tfoot>
          <tr style="background: #f8fafc; border-top: 2px solid #0f172a; font-weight: bold;">
            <td colspan="8" style="text-align: right; text-transform: uppercase;">Grand Total (${orders.length} orders):</td>
            <td style="text-align: right; font-family: monospace;">$${grandTotalOrders.toFixed(2)}</td>
          </tr>
        </tfoot>
      `;
    }

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>${reportTitle}</title>
          <style>
            @page { size: A4 ${isItems ? "portrait" : "landscape"}; margin: 12mm; }
            body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, Helvetica, Arial, sans-serif; color: #0f172a; margin: 0; padding: 15px; font-size: 11px; }
            .header { display: flex; justify-content: space-between; align-items: flex-start; border-bottom: 2px solid #0f172a; padding-bottom: 12px; margin-bottom: 14px; }
            .brand h1 { margin: 0; font-size: 22px; color: #5b1017; font-weight: 900; letter-spacing: -0.5px; text-transform: uppercase; }
            .brand p { margin: 3px 0 0; color: #475569; font-size: 13px; font-weight: 700; }
            .meta { text-align: right; }
            .meta p { margin: 2px 0; font-size: 11px; color: #475569; }
            .kpis { display: flex; gap: 10px; margin-bottom: 14px; }
            .kpi-card { flex: 1; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 6px; padding: 8px 10px; }
            .kpi-title { font-size: 9px; text-transform: uppercase; font-weight: bold; color: #64748b; letter-spacing: 0.5px; }
            .kpi-value { font-size: 14px; font-weight: 800; color: #0f172a; margin-top: 2px; }
            table { width: 100%; border-collapse: collapse; margin-top: 6px; font-size: 11px; }
            th { background: #f1f5f9; text-align: left; padding: 6px 8px; font-size: 10px; font-weight: 800; text-transform: uppercase; color: #334155; border-bottom: 2px solid #94a3b8; }
            td { padding: 6px 8px; border-bottom: 1px solid #e2e8f0; vertical-align: middle; }
            tr:nth-child(even) td { background-color: #fafafa; }
            .footer { margin-top: 16px; padding-top: 10px; border-top: 1px solid #e2e8f0; display: flex; justify-content: space-between; font-size: 10px; color: #94a3b8; }
            @media print {
              body { padding: 0; }
            }
          </style>
        </head>
        <body>
          <div class="header">
            <div class="brand">
              <h1>BLOOM CAFE</h1>
              <p>${isItems ? "Daily Items Sold Summary Report" : "Daily Orders & Sales Report"}</p>
            </div>
            <div class="meta">
              <p><strong>Date:</strong> ${selectedDate} (${dateLabel})</p>
              <p><strong>Printed at:</strong> ${nowInEAT()} (EAT)</p>
              <p><strong>Total Records:</strong> ${rows.length}</p>
            </div>
          </div>

          <div class="kpis">
            <div class="kpi-card">
              <div class="kpi-title">Total Revenue</div>
              <div class="kpi-value">$${(summary?.totalRevenue || 0).toFixed(2)}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-title">Total Orders</div>
              <div class="kpi-value">${summary?.totalOrders || 0} (${summary?.completedOrders || 0} served)</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-title">Total Items Sold</div>
              <div class="kpi-value">${summary?.totalItemsSold || 0}</div>
            </div>
            <div class="kpi-card">
              <div class="kpi-title">Average Ticket</div>
              <div class="kpi-value">$${(summary?.averageOrderValue || 0).toFixed(2)}</div>
            </div>
          </div>

          <table>
            <thead>${tableHeaderHtml}</thead>
            <tbody>${tableBodyHtml}</tbody>
            ${tableFooterHtml}
          </table>

          <div class="footer">
            <span>Bloom Cafe Management System · Confidential</span>
            <span>Printed: ${nowInEAT()}</span>
          </div>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => {
      printWindow.print();
    }, 250);
  };

  return (
    <div className={cn(dashboardPageClass, "space-y-6 pb-12")} style={dashboardPageStyle}>
      {/* Header and Controls */}
      <div className={cn(pageHeaderWrapperClass, "flex-col lg:flex-row gap-4 items-start lg:items-center justify-between")}>
        <div>
          <h1 className={pageHeaderTitleClass}>
            {filterMode === "shift" && data?.session
              ? (() => {
                  const s = data.session;
                  const dateStr = new Date(s.sessionDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Africa/Mogadishu" });
                  const startStr = new Date(s.startTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Mogadishu" });
                  return `Shift Report — ${dateStr} · ${startStr}`;
                })()
              : selectedDate === todayKey
              ? "Today's Daily Report"
              : selectedDate === yesterdayKey
              ? "Yesterday's Daily Report"
              : `Daily Report — ${selectedDate}`}
          </h1>
          <p className="text-sm text-zinc-500 mt-1">
            Complete daily sales performance, items sold, and order breakdown.
          </p>
        </div>

        {/* Right side controls */}
        <div className="flex flex-wrap items-center gap-2.5 w-full lg:w-auto lg:justify-end">

          {/* Filter Mode Toggle — Priority to By Shift */}
          <div className="inline-flex rounded-xl p-1 bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200/70 dark:border-zinc-700/60">
            <button
              type="button"
              onClick={() => {
                setFilterMode("shift");
                if (selectedSessionId) fetchDailyReport(undefined, selectedSessionId);
              }}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all",
                filterMode === "shift"
                  ? "bg-white dark:bg-zinc-900 text-primary shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
              )}
            >
              <Clock className="size-3.5 text-primary" />
              <span>By Shift</span>
              <span className="text-[9px] bg-primary/10 text-primary px-1.5 py-0.5 rounded-sm font-black uppercase">
                Priority
              </span>
            </button>
            <button
              type="button"
              onClick={() => {
                setFilterMode("date");
                fetchDailyReport(selectedDate);
              }}
              className={cn(
                "flex items-center gap-1.5 px-3 py-1.5 text-xs font-bold rounded-lg transition-all",
                filterMode === "date"
                  ? "bg-white dark:bg-zinc-900 text-primary shadow-xs"
                  : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
              )}
            >
              <Calendar className="size-3.5" />
              <span>By Date</span>
              <span className="text-[9px] text-zinc-400 font-medium">
                (Optional)
              </span>
            </button>
          </div>

          {/* Date mode: quick shortcuts + custom date */}
          {filterMode === "date" && (
            <div className="inline-flex rounded-xl p-1 bg-zinc-100 dark:bg-zinc-800/80 border border-zinc-200/70 dark:border-zinc-700/60">
              <button
                type="button"
                onClick={() => setSelectedDate(todayKey)}
                className={cn(
                  "px-3 py-1.5 text-xs font-bold rounded-lg transition-all",
                  selectedDate === todayKey
                    ? "bg-white dark:bg-zinc-900 text-primary shadow-xs"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                )}
              >
                Today
              </button>
              <button
                type="button"
                onClick={() => setSelectedDate(yesterdayKey)}
                className={cn(
                  "px-3 py-1.5 text-xs font-bold rounded-lg transition-all",
                  selectedDate === yesterdayKey
                    ? "bg-white dark:bg-zinc-900 text-primary shadow-xs"
                    : "text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-white"
                )}
              >
                Yesterday
              </button>
            </div>
          )}

          {/* Shift mode: session selector with instant auto-fetch */}
          {filterMode === "shift" && (
            <div className="flex items-center gap-2">
              <Clock className="size-3.5 text-zinc-500 shrink-0" />
              <select
                value={selectedSessionId ?? ""}
                onChange={(e) => handleSessionChange(e.target.value ? Number(e.target.value) : null)}
                disabled={sessionsLoading}
                className="text-xs font-semibold bg-white dark:bg-zinc-800 outline-none border border-zinc-200 dark:border-zinc-700 rounded-lg px-2.5 py-1.5 text-foreground cursor-pointer min-w-[240px] max-w-[320px] truncate"
              >
                <option value="">— Select a shift session —</option>
                {sessions.map((s) => {
                  const dateStr = new Date(s.sessionDate).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "Africa/Mogadishu" });
                  const startStr = new Date(s.startTime).toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", timeZone: "Africa/Mogadishu" });
                  const badge = s.status === "OPEN" ? "🟢 OPEN" : "Shift";
                  const opener = s.openedBy?.fullName || s.openedBy?.username || "";
                  return (
                    <option key={s.id} value={s.id}>
                      {badge} #{s.id} · {dateStr} ({startStr}){opener ? ` · ${opener}` : ""}
                    </option>
                  );
                })}
              </select>
              <Button
                size="sm"
                onClick={() => {
                  if (selectedSessionId) fetchDailyReport(undefined, selectedSessionId);
                }}
                disabled={loading || !selectedSessionId}
                className="h-9 px-3 rounded-xl font-bold text-xs bg-primary text-white hover:bg-primary/90 shadow-sm cursor-pointer"
              >
                <RefreshCw className={cn("size-3.5 mr-1.5", loading && "animate-spin")} />
                Refresh
              </Button>
            </div>
          )}

          {filterMode === "date" && (
            <Button
              variant="outline"
              size="sm"
              onClick={() => fetchDailyReport(selectedDate)}
              disabled={loading}
              className="h-9 px-3 rounded-xl border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold text-xs"
            >
              <RefreshCw className={cn("size-3.5 mr-1.5", loading && "animate-spin")} />
              Refresh
            </Button>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={exportToCSV}
            disabled={activeTab === "items" ? !itemsSold.length : !orders.length}
            className="h-9 px-3 rounded-xl border-zinc-200 dark:border-zinc-700 hover:bg-zinc-100 dark:hover:bg-zinc-800 font-semibold text-xs"
          >
            <Download className="size-3.5 mr-1.5" />
            CSV Export
          </Button>

          <Button
            size="sm"
            onClick={handlePrint}
            className="h-9 px-4 rounded-xl font-bold text-xs bg-primary text-white hover:bg-primary/90 shadow-sm"
          >
            <Printer className="size-3.5 mr-1.5" />
            Print Report ({activeTab === "items" ? "Items Sold" : "Orders"})
          </Button>
        </div>
      </div>

      {/* 4 Summary Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
          {/* Revenue */}
          <div className="trezo-card p-5 flex flex-col justify-between group hover:border-primary/30 transition-all hover:shadow-md">
            <div className="flex items-start justify-between">
              <div className={dashboardStatIconClass(0)}>
                <DollarSign className="size-4 text-white" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-[0.2em]">
                Total Revenue
              </p>
              <h3 className="text-xl font-bold tracking-tight text-foreground mt-1">
                {formatCurrency(summary?.totalRevenue || 0)}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                From {summary?.completedOrders || 0} completed sales
              </p>
            </div>
          </div>

          {/* Orders */}
          <div className="trezo-card p-5 flex flex-col justify-between group hover:border-primary/30 transition-all hover:shadow-md">
            <div className="flex items-start justify-between">
              <div className={dashboardStatIconClass(1)}>
                <ShoppingBag className="size-4 text-white" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-[0.2em]">
                Total Orders
              </p>
              <h3 className="text-xl font-bold tracking-tight text-foreground mt-1">
                {summary?.totalOrders || 0}
              </h3>
              <div className="flex items-center gap-2 mt-1 text-[11px]">
                <span className="text-emerald-600 font-semibold">✓ {summary?.completedOrders || 0} served</span>
                {(summary?.pendingOrders || 0) > 0 && (
                  <span className="text-amber-600 font-medium">⏳ {summary?.pendingOrders}</span>
                )}
                {(summary?.cancelledOrders || 0) > 0 && (
                  <span className="text-rose-500">✕ {summary?.cancelledOrders}</span>
                )}
              </div>
            </div>
          </div>

          {/* Items Sold */}
          <div className="trezo-card p-5 flex flex-col justify-between group hover:border-primary/30 transition-all hover:shadow-md">
            <div className="flex items-start justify-between">
              <div className={dashboardStatIconClass(2)}>
                <Package className="size-4 text-white" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-[0.2em]">
                Items Sold
              </p>
              <h3 className="text-xl font-bold tracking-tight text-foreground mt-1">
                {summary?.totalItemsSold || 0}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Across {itemsSold.length} unique products
              </p>
            </div>
          </div>

          {/* Average Order Value */}
          <div className="trezo-card p-5 flex flex-col justify-between group hover:border-primary/30 transition-all hover:shadow-md">
            <div className="flex items-start justify-between">
              <div className={dashboardStatIconClass(3)}>
                <TrendingUp className="size-4 text-white" />
              </div>
            </div>
            <div className="mt-3">
              <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-[0.2em]">
                Average Ticket
              </p>
              <h3 className="text-xl font-bold tracking-tight text-foreground mt-1">
                {formatCurrency(summary?.averageOrderValue || 0)}
              </h3>
              <p className="text-[11px] text-muted-foreground mt-0.5">
                Discounts: {formatCurrency(summary?.totalDiscount || 0)}
              </p>
            </div>
          </div>
        </div>

        {/* Visual Analytics Row */}
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Hourly Sales Trend */}
          <div className="lg:col-span-2 trezo-card p-6 flex flex-col justify-between">
            <div className="flex items-center justify-between mb-6">
              <div>
                <h3 className="text-xs font-bold uppercase tracking-widest text-foreground">
                  Today&apos;s Hourly Sales
                </h3>
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mt-1">
                  Hourly revenue flow from 06:00 to 23:00
                </p>
              </div>
              <div className="flex items-center gap-1.5">
                <div className="size-2 rounded-full bg-primary" />
                <span className="text-[10px] font-bold uppercase tracking-widest text-muted-foreground">
                  Revenue
                </span>
              </div>
            </div>
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={hourlyData} margin={{ top: 10, right: 10, left: -20, bottom: 0 }}>
                  <defs>
                    <linearGradient id="dailyRevGrad" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="5%" stopColor={chartPrimary} stopOpacity={0.25} />
                      <stop offset="95%" stopColor={chartPrimary} stopOpacity={0.0} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke="hsl(var(--border))"
                    opacity={0.5}
                  />
                  <XAxis dataKey="hour" axisLine={false} tickLine={false} tick={chartAxisTick} dy={10} />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={chartAxisTick}
                    tickFormatter={(v) => `$${v}`}
                  />
                  <Tooltip
                    contentStyle={chartTooltipStyle}
                    itemStyle={{ color: "#ffffff" }}
                    formatter={(val: any) => [`$${Number(val || 0).toFixed(2)}`, "Revenue"]}
                    labelFormatter={(label) => `Time: ${label}`}
                  />
                  <Area
                    type="monotone"
                    dataKey="revenue"
                    stroke={chartPrimary}
                    strokeWidth={2.5}
                    fillOpacity={1}
                    fill="url(#dailyRevGrad)"
                  />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          </div>

          {/* Payment & Order Types Breakdown */}
          <div className="trezo-card p-6 space-y-6">
            <div>
              <div className="mb-4">
                <h3 className="text-xs font-bold uppercase tracking-widest text-foreground">
                  Payment Methods
                </h3>
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mt-1">
                  Breakdown of collections today
                </p>
              </div>
              <div className="space-y-3">
                {paymentMethods.length === 0 ? (
                  <p className="text-xs text-muted-foreground py-3 text-center">No payment data recorded today.</p>
                ) : (
                  paymentMethods.map((pm, idx) => {
                    const pct = summary?.totalRevenue ? Math.round((pm.amount / summary.totalRevenue) * 100) : 0;
                    const color = PAYMENT_COLORS[pm.method] || chartPrimaryVariants[idx % chartPrimaryVariants.length];
                    return (
                      <div key={idx} className="space-y-1.5">
                        <div className="flex justify-between items-center text-xs">
                          <div className="flex items-center gap-2">
                            <div className="size-2 rounded-full" style={{ backgroundColor: color }} />
                            <span className="font-bold text-foreground">
                              {pm.label} ({pm.count})
                            </span>
                          </div>
                          <span className="font-bold text-primary dark:text-white tabular-nums">
                            {formatCurrency(pm.amount)} ({pct}%)
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-muted rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full transition-all duration-500"
                            style={{
                              width: `${pct}%`,
                              backgroundColor: color,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>

            <div className="pt-4 border-t border-border">
              <div className="mb-3">
                <h3 className="text-xs font-bold uppercase tracking-widest text-foreground">
                  Service Types
                </h3>
                <p className="text-[10px] font-bold text-muted-foreground uppercase tracking-widest mt-0.5">
                  Orders by channel
                </p>
              </div>
              <div className="space-y-2">
                {orderTypes.map((ot, idx) => {
                  const color = chartPrimaryVariants[idx % chartPrimaryVariants.length];
                  return (
                    <div
                      key={idx}
                      className="flex items-center justify-between p-2.5 rounded-lg bg-muted/30 border border-border text-xs"
                    >
                      <div className="flex items-center gap-2">
                        <div className="size-2 rounded-full" style={{ backgroundColor: color }} />
                        <span className="font-bold text-foreground capitalize">{ot.label}</span>
                      </div>
                      <div className="text-right">
                        <span className="font-bold text-primary dark:text-white tabular-nums">
                          {ot.count} orders
                        </span>
                        <span className="text-[11px] text-muted-foreground ml-2">
                          ({formatCurrency(ot.amount)})
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>
        </div>

        {/* Section Tabs */}
        <div className="flex items-center gap-3 border-b border-zinc-200 dark:border-zinc-800 no-print">
          <button
            type="button"
            onClick={() => setActiveTab("items")}
            className={cn(
              "pb-3 text-sm font-bold border-b-2 transition-all flex items-center gap-2",
              activeTab === "items"
                ? "border-primary text-primary"
                : "border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            )}
          >
            <Package className="size-4" />
            Items Sold
            <span className="px-2 py-0.5 text-xs rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
              {itemsSold.length}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab("orders")}
            className={cn(
              "pb-3 text-sm font-bold border-b-2 transition-all flex items-center gap-2",
              activeTab === "orders"
                ? "border-primary text-primary"
                : "border-transparent text-zinc-500 hover:text-zinc-900 dark:hover:text-white"
            )}
          >
            <Clock className="size-4" />
            All Orders Today (Tickets)
            <span className="px-2 py-0.5 text-xs rounded-full bg-zinc-100 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300">
              {orders.length}
            </span>
          </button>
        </div>

        {/* TAB 1: Wixii La Gatay (All Items Sold Today) */}
        {activeTab === "items" && (
          <div className="space-y-4">
            {/* Filter & Search Bar */}
            <div className="flex flex-col sm:flex-row gap-3 items-center justify-between no-print">
              <div className="relative w-full sm:w-80">
                <Search className="size-4 text-zinc-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Search item name or category..."
                  value={itemSearch}
                  onChange={(e) => setItemSearch(e.target.value)}
                  className="w-full h-9 pl-9 pr-4 text-xs font-medium rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white outline-none focus:ring-2 focus:ring-primary/20 transition-all"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <span className="text-xs font-semibold text-zinc-500 shrink-0">Category:</span>
                <select
                  value={categoryFilter}
                  onChange={(e) => setCategoryFilter(e.target.value)}
                  className="h-9 px-3 text-xs font-semibold rounded-xl border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-zinc-900 dark:text-white outline-none cursor-pointer"
                >
                  <option value="all">All Categories ({itemsSold.length})</option>
                  {categoriesList.map((cat, idx) => (
                    <option key={idx} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {/* Table */}
            <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 shadow-sm overflow-hidden">
              <Table>
                <TableHeader className={dashboardTableHeaderClass}>
                  <TableRow className={dashboardTableHeadRowClass}>
                    <TableHead className={cn(dashboardTableHeadClass, "w-14")}>#</TableHead>
                    <TableHead className={dashboardTableHeadClass}>Item Name</TableHead>
                    <TableHead className={dashboardTableHeadClass}>Category</TableHead>
                    <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Unit Price</TableHead>
                    <TableHead className={cn(dashboardTableHeadClass, "text-right font-bold")}>Quantity Sold</TableHead>
                    <TableHead className={cn(dashboardTableHeadClass, "text-right font-bold")}>Total Revenue</TableHead>
                    <TableHead className={cn(dashboardTableHeadClass, "text-right")}>% Sales</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {filteredItems.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="text-center py-12 text-zinc-400 text-sm">
                        {loading ? "Loading today's sales..." : "No items sold yet today."}
                      </TableCell>
                    </TableRow>
                  ) : (
                    filteredItems.map((item, idx) => {
                      const sharePct = summary?.totalRevenue
                        ? ((item.revenue / summary.totalRevenue) * 100).toFixed(1)
                        : "0.0";
                      return (
                        <TableRow key={item.menuItemId} className={dashboardTableBodyRowClass}>
                          <TableCell className="font-mono text-xs text-zinc-400">{idx + 1}</TableCell>
                          <TableCell className="font-bold text-zinc-900 dark:text-white">
                            <div className="flex items-center gap-2.5">
                              {item.imageUrl ? (
                                <img
                                  src={item.imageUrl}
                                  alt={item.name}
                                  className="size-8 rounded-lg object-cover border border-zinc-200 dark:border-zinc-700"
                                />
                              ) : (
                                <div className="size-8 rounded-lg bg-zinc-100 dark:bg-zinc-800 flex items-center justify-center text-zinc-500">
                                  <Coffee className="size-4" />
                                </div>
                              )}
                              <span>{item.name}</span>
                            </div>
                          </TableCell>
                          <TableCell>
                            <span className="inline-flex items-center px-2 py-0.5 rounded-md text-[11px] font-semibold bg-zinc-100 dark:bg-zinc-800 text-zinc-700 dark:text-zinc-300">
                              {item.categoryName}
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-mono text-zinc-600 dark:text-zinc-300">
                            {formatCurrency(item.unitPrice)}
                          </TableCell>
                          <TableCell className="text-right">
                            <span className="font-extrabold text-sm text-zinc-900 dark:text-white bg-zinc-100 dark:bg-zinc-800 px-2.5 py-1 rounded-lg">
                              {item.quantity}
                            </span>
                          </TableCell>
                          <TableCell className="text-right font-bold text-emerald-600 dark:text-emerald-400 font-mono text-sm">
                            {formatCurrency(item.revenue)}
                          </TableCell>
                          <TableCell className="text-right text-xs font-semibold text-zinc-500">
                            {sharePct}%
                          </TableCell>
                        </TableRow>
                      );
                    })
                  )}
                </TableBody>
              </Table>
            </div>
          </div>
        )}

        {/* TAB 2: Orders Timeline */}
        {activeTab === "orders" && (
          <div className="rounded-2xl border border-zinc-200/80 dark:border-zinc-800 bg-white dark:bg-zinc-900/80 shadow-sm overflow-hidden">
            <Table>
              <TableHeader className={dashboardTableHeaderClass}>
                <TableRow className={dashboardTableHeadRowClass}>
                  <TableHead className={cn(dashboardTableHeadClass, "w-20")}>Order #</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Time</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Type</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Customer / Table</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Items Breakdown</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Payment</TableHead>
                  <TableHead className={dashboardTableHeadClass}>Status</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Total</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {orders.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={8} className="text-center py-12 text-zinc-400 text-sm">
                      {loading ? "Loading orders..." : "No orders recorded yet today."}
                    </TableCell>
                  </TableRow>
                ) : (
                  orders.map((ord) => (
                    <TableRow key={ord.id} className={dashboardTableBodyRowClass}>
                      <TableCell className="font-mono font-bold text-xs text-primary">
                        {ord.orderNumber}
                      </TableCell>
                      <TableCell className="text-xs text-zinc-500 font-medium">
                        {ord.time}
                      </TableCell>
                      <TableCell>
                        <span className="capitalize text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                          {ord.orderType.replace("-", " ")}
                        </span>
                      </TableCell>
                      <TableCell className="text-xs font-medium text-zinc-800 dark:text-zinc-200">
                        {ord.tableNumber ? `Table ${ord.tableNumber} • ` : ""}
                        {ord.customerName}
                      </TableCell>
                      <TableCell className="text-xs text-zinc-600 dark:text-zinc-300 max-w-xs truncate">
                        {ord.itemsSummary || "—"}
                      </TableCell>
                      <TableCell className="text-xs capitalize font-semibold text-zinc-700 dark:text-zinc-200">
                        {ord.paymentProvider || ord.paymentMethod || "Cash"}
                      </TableCell>
                      <TableCell>
                        <span
                          className={cn(
                            "inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase",
                            ord.status === "paid" || ord.status === "served"
                              ? "bg-emerald-100 text-emerald-800 dark:bg-emerald-950/60 dark:text-emerald-400"
                              : ord.status === "cancelled"
                              ? "bg-rose-100 text-rose-800 dark:bg-rose-950/60 dark:text-rose-400"
                              : "bg-amber-100 text-amber-800 dark:bg-amber-950/60 dark:text-amber-400"
                          )}
                        >
                          {ord.status}
                        </span>
                      </TableCell>
                      <TableCell className="text-right font-bold text-sm font-mono text-zinc-900 dark:text-white">
                        {formatCurrency(ord.total)}
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </div>
        )}
    </div>
  );
}
