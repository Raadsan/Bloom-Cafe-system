"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search, RefreshCw } from "lucide-react";
import { reportApi, DailyReportOrder, ReportSession } from "@/lib/api/restaurant/reportApi";
import { usePosSession } from "@/context/PosSessionContext";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  dashboardPageClass, dashboardPageStyle, pageHeaderTitleClass, pageHeaderWrapperClass,
  dashboardTableHeaderClass, dashboardTableHeadRowClass, dashboardTableHeadClass,
  dashboardTableBodyRowClass, dashboardTableCellClass, dashboardTableIdClass,
} from "@/lib/dashboard-ui";
import { businessDateKey } from "@/lib/businessDay";
import { formatDate, formatDateTime, formatTime } from "@/lib/tz";

function shiftLabel(s: ReportSession) {
  return `${formatDate(s.sessionDate)} (${formatTime(s.startTime)})`;
}

export default function PosPaymentsPage() {
  const { currentSession, active } = usePosSession();
  const [sessions, setSessions] = useState<ReportSession[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [date, setDate] = useState(businessDateKey());
  const [orders, setOrders] = useState<DailyReportOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [methodFilter, setMethodFilter] = useState("all");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  useEffect(() => {
    reportApi.getSessionsList().then((res) => {
      const list = res.data || [];
      setSessions(list);
      if (active && currentSession) setSessionId(String(currentSession.id));
    }).catch(() => {});
  }, [active, currentSession]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const sid = sessionId ? Number(sessionId) : undefined;
      const res = await reportApi.getDailyReport(sid ? { sessionId: sid, mine: true } : { date, mine: true });
      setOrders(res.data?.orders || []);
    } catch {
      setOrders([]);
    } finally {
      setLoading(false);
    }
  }, [sessionId, date]);

  useEffect(() => { load(); }, [load]);

  const methods = useMemo(() => {
    const set = new Set(orders.map((o) => o.paymentProvider || o.paymentMethod).filter(Boolean) as string[]);
    return Array.from(set);
  }, [orders]);

  const rows = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return orders.filter((o) => {
      const method = o.paymentProvider || o.paymentMethod || "Unpaid";
      if (methodFilter !== "all" && method !== methodFilter) return false;
      if (!q) return true;
      return (
        String(o.id).includes(q) ||
        (o.customerName || "").toLowerCase().includes(q) ||
        (o.serverName || "").toLowerCase().includes(q) ||
        method.toLowerCase().includes(q)
      );
    });
  }, [orders, searchQuery, methodFilter]);

  const totalPages = Math.ceil(rows.length / pageSize) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return rows.slice(start, start + pageSize);
  }, [rows, currentPage, pageSize]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, pageSize, methodFilter, sessionId, date]);

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={pageHeaderWrapperClass}>
        <h1 className={pageHeaderTitleClass}>Payments</h1>
      </div>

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
          <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSessionId(""); }} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600" />
          <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600 min-w-[180px]">
            <option value="">All shifts (by date)</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{shiftLabel(s)}</option>)}
          </select>
          <select value={methodFilter} onChange={(e) => setMethodFilter(e.target.value)} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600">
            <option value="all">All methods</option>
            {methods.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <div className="flex-1" />
          <div className="relative w-64">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input type="text" placeholder="Search payments..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary text-sm text-zinc-600" />
          </div>
          <Button type="button" variant="outline" onClick={load} className="h-[42px] px-4 text-sm">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
        </div>

        <div className="border-t border-zinc-100 overflow-x-auto bg-white">
          <Table className="w-full">
            <TableHeader className={dashboardTableHeaderClass}>
              <TableRow className={dashboardTableHeadRowClass}>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Invoice</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Customer</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Payment Method</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Posting Date</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Billed By</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Net</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Discount</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Tax</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Net Total</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Amount Paid</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i} className="h-14 animate-pulse">
                    {Array.from({ length: 10 }).map((_, j) => (
                      <TableCell key={j} className="px-6 py-4"><div className="h-4 bg-zinc-100 rounded w-full" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : paginated.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={10} className="px-6 py-10 text-center text-zinc-500">No payments found</TableCell>
                </TableRow>
              ) : paginated.map((o) => (
                <TableRow key={o.id} className={dashboardTableBodyRowClass}>
                  <TableCell className={cn(dashboardTableCellClass, dashboardTableIdClass)}>#{o.id}</TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-medium text-zinc-700">{o.customerName || "Walking Customer"}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{o.paymentProvider || o.paymentMethod || "Unpaid"}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{formatDateTime(o.createdAt)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{o.serverName || "—"}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">${Number(o.subTotal).toFixed(2)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">${Number(o.discountAmount || 0).toFixed(2)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">${Number(o.taxAmount).toFixed(2)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-bold text-zinc-800">${Number(o.total).toFixed(2)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-medium text-zinc-700">${Number(o.paymentMethod ? o.total : 0).toFixed(2)}</span></TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        <div className="py-2 px-8 flex flex-col md:flex-row md:items-center justify-between gap-4 text-xs text-zinc-400 border-t border-zinc-100 bg-zinc-50/30">
          <div>
            {rows.length === 0 ? "0-0 of 0" : `${Math.min(rows.length, (currentPage - 1) * pageSize + 1)}-${Math.min(rows.length, currentPage * pageSize)} of ${rows.length}`}
          </div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setCurrentPage((p) => Math.max(1, p - 1))} disabled={currentPage === 1} className="px-2 py-1 border border-zinc-200 rounded-md hover:bg-zinc-50 disabled:opacity-50">&lt;</button>
            <div className="px-3 py-1 border border-zinc-200 rounded-md">{currentPage} of {totalPages}</div>
            <button type="button" onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))} disabled={currentPage === totalPages} className="px-2 py-1 border border-zinc-200 rounded-md hover:bg-zinc-50 disabled:opacity-50">&gt;</button>
          </div>
        </div>
      </div>
    </div>
  );
}
