"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Search, RefreshCw, Printer, Eye } from "lucide-react";
import { reportApi, DailyReportOrder, ReportSession } from "@/lib/api/restaurant/reportApi";
import { orderApi, Order } from "@/lib/api/restaurant/orderApi";
import { usePosSession } from "@/context/PosSessionContext";
import { Button } from "@/components/ui/button";
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from "@/components/ui/dialog";
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  dashboardPageClass, dashboardPageStyle, pageHeaderTitleClass, pageHeaderWrapperClass,
  dashboardTableHeaderClass, dashboardTableHeadRowClass, dashboardTableHeadClass,
  dashboardTableBodyRowClass, dashboardTableCellClass, dashboardTableIdClass,
  dashboardStatusBadgeClass, getOrderStatusBadgeClass, formatStatusLabel, actionBtnView,
} from "@/lib/dashboard-ui";
import { businessDateKey } from "@/lib/businessDay";
import { formatDate, formatDateTime, formatTime } from "@/lib/tz";

function shiftLabel(s: ReportSession) {
  return `${formatDate(s.sessionDate)} (${formatTime(s.startTime)})`;
}

function payLabel(method?: string | null, provider?: string | null) {
  return provider || method || "Unpaid";
}

export default function PosOrdersPage() {
  const { currentSession, active } = usePosSession();
  const [sessions, setSessions] = useState<ReportSession[]>([]);
  const [sessionId, setSessionId] = useState("");
  const [date, setDate] = useState(businessDateKey());
  const [orders, setOrders] = useState<DailyReportOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState("all");
  const [statusFilter, setStatusFilter] = useState("all");
  const [detail, setDetail] = useState<Order | null>(null);
  const [payOpen, setPayOpen] = useState(false);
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

  const filtered = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    return orders.filter((o) => {
      if (typeFilter !== "all" && (o.orderType || "").toLowerCase() !== typeFilter) return false;
      if (statusFilter !== "all" && (o.status || "").toLowerCase() !== statusFilter) return false;
      if (!q) return true;
      return (
        String(o.id).includes(q) ||
        (o.orderNumber || "").toLowerCase().includes(q) ||
        (o.customerName || "").toLowerCase().includes(q) ||
        (o.serverName || "").toLowerCase().includes(q)
      );
    });
  }, [orders, searchQuery, typeFilter, statusFilter]);

  const totalPages = Math.ceil(filtered.length / pageSize) || 1;
  const paginated = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filtered.slice(start, start + pageSize);
  }, [filtered, currentPage, pageSize]);

  useEffect(() => { setCurrentPage(1); }, [searchQuery, pageSize, typeFilter, statusFilter, sessionId, date]);

  const openDetail = async (id: number) => {
    try {
      const order = await orderApi.getOrderById(id);
      setDetail(order);
      setPayOpen(false);
    } catch {
      setDetail(null);
    }
  };

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={pageHeaderWrapperClass}>
        <h1 className={pageHeaderTitleClass}>Orders Management</h1>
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
          <select value={typeFilter} onChange={(e) => setTypeFilter(e.target.value)} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600">
            <option value="all">All types</option>
            <option value="dine-in">Dine in</option>
            <option value="takeaway">Takeaway</option>
            <option value="delivery">Delivery</option>
          </select>
          <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value)} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600">
            <option value="all">All statuses</option>
            <option value="pending">Pending</option>
            <option value="preparing">Preparing</option>
            <option value="completed">Completed</option>
            <option value="cancelled">Cancelled</option>
            <option value="paid">Paid</option>
          </select>
          <input type="date" value={date} onChange={(e) => { setDate(e.target.value); setSessionId(""); }} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600" />
          <select value={sessionId} onChange={(e) => setSessionId(e.target.value)} className="h-[42px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary bg-white text-sm text-zinc-600 min-w-[180px]">
            <option value="">All shifts (by date)</option>
            {sessions.map((s) => <option key={s.id} value={s.id}>{shiftLabel(s)}</option>)}
          </select>
          <div className="flex-1" />
          <div className="relative w-64">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400" />
            <input type="text" placeholder="Search orders..." value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary text-sm text-zinc-600" />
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
                  <TableCell className={dashboardTableCellClass}>
                    <span className="text-[13px] font-medium text-zinc-700">{o.customerName || "Walking Customer"}</span>
                  </TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{formatDateTime(o.createdAt)}</span></TableCell>
                  <TableCell className={cn(dashboardTableCellClass, "capitalize")}><span className="text-[13px] text-zinc-600">{o.orderType || "—"}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] font-bold text-zinc-800">${Number(o.total).toFixed(2)}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}><span className="text-[13px] text-zinc-600">{o.serverName || "—"}</span></TableCell>
                  <TableCell className={dashboardTableCellClass}>
                    <span className={cn(dashboardStatusBadgeClass, getOrderStatusBadgeClass(o.status))}>{formatStatusLabel(o.status)}</span>
                  </TableCell>
                  <TableCell className={cn(dashboardTableCellClass, "text-right")}>
                    <Button variant="ghost" size="sm" onClick={() => openDetail(o.id)} className={actionBtnView}>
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

      <Dialog open={!!detail} onOpenChange={(open) => { if (!open) setDetail(null); }}>
        <DialogContent className="sm:max-w-[640px] bg-white border-zinc-100 p-0 overflow-hidden">
          <div className="p-6 border-b border-zinc-100">
            <DialogTitle className="text-xl font-bold text-[#1e293b]">Order Details</DialogTitle>
            <DialogDescription className="text-sm text-zinc-500 mt-1">Invoice #{detail?.id}</DialogDescription>
          </div>
          {detail && (
            <div className="p-6 space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                <div><span className="text-zinc-400 block text-xs">Customer</span><span className="font-medium text-zinc-800">{detail.customerName || "Walking Customer"}</span></div>
                <div><span className="text-zinc-400 block text-xs">Status</span><span className={cn(dashboardStatusBadgeClass, getOrderStatusBadgeClass(detail.status))}>{formatStatusLabel(detail.status)}</span></div>
                <div><span className="text-zinc-400 block text-xs">Date</span><span className="font-medium text-zinc-800">{formatDateTime(detail.createdAt)}</span></div>
                <div><span className="text-zinc-400 block text-xs">Type</span><span className="font-medium text-zinc-800 capitalize">{detail.orderType || "—"}</span></div>
              </div>
              <div className="border border-zinc-200 rounded-lg overflow-hidden">
                <table className="w-full text-sm">
                  <thead className="bg-zinc-50 text-[11px] uppercase text-zinc-500">
                    <tr><th className="text-left px-3 py-2">Item</th><th className="text-right px-3 py-2">Qty</th><th className="text-right px-3 py-2">Total</th></tr>
                  </thead>
                  <tbody>
                    {(detail.orderitem || []).map((item) => (
                      <tr key={item.id} className="border-t border-zinc-100">
                        <td className="px-3 py-2">{item.menuitem?.name || "Item"}</td>
                        <td className="px-3 py-2 text-right">{item.quantity}</td>
                        <td className="px-3 py-2 text-right font-medium">${(Number(item.unitPrice) * item.quantity).toFixed(2)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="text-sm space-y-1">
                <div className="flex justify-between"><span className="text-zinc-500">Subtotal</span><span>${Number(detail.subTotal).toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-zinc-500">Tax</span><span>${Number(detail.taxAmount).toFixed(2)}</span></div>
                <div className="flex justify-between"><span className="text-zinc-500">Discount</span><span>${Number(detail.discountAmount || 0).toFixed(2)}</span></div>
                <div className="flex justify-between font-bold pt-1 border-t"><span>Total</span><span>${Number(detail.total).toFixed(2)}</span></div>
                <button type="button" onClick={() => setPayOpen(true)} className="w-full mt-2 text-left rounded-lg border border-zinc-200 p-3 hover:bg-zinc-50">
                  <div className="text-xs text-zinc-400">Payment</div>
                  <div className="font-semibold">{payLabel(detail.payment?.method, detail.payment?.providerName)} · ${Number(detail.payment?.amount ?? detail.total).toFixed(2)}</div>
                </button>
              </div>
            </div>
          )}
          <DialogFooter className="p-4 border-t border-zinc-100">
            <Button type="button" variant="outline" onClick={() => setDetail(null)}>Close</Button>
            <Button type="button" onClick={() => window.print()}><Printer className="size-4 mr-1" /> Print</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={payOpen} onOpenChange={setPayOpen}>
        <DialogContent className="sm:max-w-[480px] bg-white border-zinc-100 p-0 overflow-hidden">
          <div className="p-6 border-b border-zinc-100">
            <DialogTitle className="text-xl font-bold text-[#1e293b]">Payment Details</DialogTitle>
            <DialogDescription className="text-sm text-zinc-500 mt-1">Amount, method and transaction status.</DialogDescription>
          </div>
          {detail && (
            <div className="p-6 space-y-2 text-sm">
              <div className="flex justify-between"><span className="text-zinc-500">Method</span><span className="font-semibold">{payLabel(detail.payment?.method, detail.payment?.providerName)}</span></div>
              <div className="flex justify-between"><span className="text-zinc-500">Amount</span><span className="font-bold">${Number(detail.payment?.amount ?? detail.total).toFixed(2)}</span></div>
              <div className="flex justify-between"><span className="text-zinc-500">Date</span><span>{formatDateTime(detail.payment?.paidAt || detail.createdAt)}</span></div>
              <div className="flex justify-between"><span className="text-zinc-500">Created by</span><span>{detail.user?.fullName || "—"}</span></div>
            </div>
          )}
          <DialogFooter className="p-4 border-t border-zinc-100">
            <Button type="button" onClick={() => setPayOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
