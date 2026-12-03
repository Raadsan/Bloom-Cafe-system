"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Plus, Lock, RefreshCw, Search, RotateCcw, Loader2 } from "lucide-react";
import { posSessionApi, PosSession } from "@/lib/api/restaurant/posSessionApi";
import { usePosSession } from "@/context/PosSessionContext";
import { Button } from "@/components/ui/button";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  dashboardPageClass, dashboardPageStyle, pageHeaderTitleClass, pageHeaderWrapperClass,
  dashboardTableHeaderClass, dashboardTableHeadRowClass, dashboardTableHeadClass,
  dashboardTableBodyRowClass, dashboardTableCellClass, dashboardStatusBadgeClass,
} from "@/lib/dashboard-ui";
import { formatDate, formatDateTime } from "@/lib/tz";

export default function PosSessionsPage() {
  const {
    active, currentSession, setOpenSessionModalOpen, setCloseSessionModalOpen,
    reopenable: reopenableSession, reopenSession,
  } = usePosSession();
  const [sessions, setSessions] = useState<PosSession[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await posSessionApi.getAllSessions({ limit: 150 });
      setSessions(res.data || []);
    } catch {
      setSessions([]);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load, active, currentSession?.id]);

  // Last closed shift, reopenable until its planned end time (decided by the server).
  const [reopening, setReopening] = useState(false);
  const reopenable = active ? null : reopenableSession;

  const handleReopen = async () => {
    if (!reopenable) return;
    if (!window.confirm(`Ma hubtaa inaad dib u furto Session #${reopenable.id}?`)) return;
    setReopening(true);
    try {
      if (await reopenSession(reopenable.id)) await load();
    } finally {
      setReopening(false);
    }
  };

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return sessions;
    return sessions.filter((s) =>
      formatDate(s.sessionDate).toLowerCase().includes(q) ||
      (s.openedBy?.fullName || "").toLowerCase().includes(q) ||
      s.status.toLowerCase().includes(q)
    );
  }, [sessions, searchQuery]);

  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, currentPage, pageSize]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, pageSize]);

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={pageHeaderWrapperClass}>
        <h1 className={pageHeaderTitleClass}>Sessions</h1>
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
          <div className="flex-1" />
          <div className="relative w-64">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input type="text" placeholder="Search sessions..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary text-sm text-zinc-600" />
          </div>
          <Button type="button" variant="outline" onClick={load} className="h-[42px] px-4 text-sm">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
          {active ? (
            <Button type="button" onClick={() => setCloseSessionModalOpen(true)} className="h-[42px] px-6 bg-primary !text-white hover:bg-primary/90 rounded-md text-sm">
              <Lock className="size-4" /> Close Session
            </Button>
          ) : (
            <>
            {reopenable && (
              <Button type="button" variant="outline" onClick={handleReopen} disabled={reopening} className="h-[42px] px-4 rounded-md text-sm">
                {reopening ? <Loader2 className="size-4 animate-spin" /> : <RotateCcw className="size-4" />} Reopen #{reopenable.id}
              </Button>
            )}
            <Button type="button" onClick={() => setOpenSessionModalOpen(true)} className="h-[42px] px-6 bg-primary !text-white hover:bg-primary/90 rounded-md text-sm">
              <Plus className="size-4" /> Add Session
            </Button>
            </>
          )}
        </div>

        <div className="border-t border-zinc-100 overflow-x-auto bg-white">
          <Table className="w-full">
            <TableHeader className={dashboardTableHeaderClass}>
              <TableRow className={dashboardTableHeadRowClass}>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Shift Date</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Status</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Period Start</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Period End</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Opened By</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Total Sales</TableHead>
                <TableHead className={cn(dashboardTableHeadClass, "text-left")}>Orders</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <TableRow key={i} className="h-14 animate-pulse">
                    {Array.from({ length: 7 }).map((_, j) => (
                      <TableCell key={j} className="px-6 py-4"><div className="h-4 bg-zinc-100 rounded w-full" /></TableCell>
                    ))}
                  </TableRow>
                ))
              ) : paginated.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="px-6 py-10 text-center text-zinc-500">No sessions found</TableCell>
                </TableRow>
              ) : paginated.map((s) => {
                const isOpen = s.status === "OPEN";
                return (
                  <TableRow key={s.id} className={dashboardTableBodyRowClass}>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-bold text-primary">{formatDate(s.sessionDate)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}>
                      <span className={cn(dashboardStatusBadgeClass, isOpen ? "bg-emerald-600 text-white" : "bg-zinc-500 text-white")}>
                        {isOpen ? "Open" : "Closed"}
                      </span>
                    </TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{formatDateTime(s.startTime)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{isOpen ? "—" : formatDateTime(s.endTime)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-medium text-zinc-700">{s.openedBy?.fullName || "—"}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-bold text-zinc-800">${Number(s.totalSales || 0).toFixed(2)}</span></TableCell>
                    <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{s.totalOrders || 0}</span></TableCell>
                  </TableRow>
                );
              })}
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
  );
}
