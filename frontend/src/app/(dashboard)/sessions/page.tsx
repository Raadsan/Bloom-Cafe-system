'use client';

import React, { useState, useEffect, useCallback, useMemo } from 'react';
import {
  Clock,
  Calendar,
  DollarSign,
  ShoppingCart,
  Store,
  Lock,
  Eye,
  Plus,
  Search,
  Filter,
  CheckCircle2,
  AlertTriangle,
  Printer,
  ChevronRight,
  User,
  X,
  Loader2,
  RefreshCw,
  Info,
  CalendarDays,
  Receipt,
  RotateCcw,
} from 'lucide-react';
import { posSessionApi, PosSession } from '@/lib/api/restaurant/posSessionApi';
import { useToast } from '@/components/ui/toast';
import { dispatchPosSessionChanged } from '@/lib/live-updates';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { formatDateTime, formatDate, formatTime, nowInEAT } from '@/lib/tz';
import { businessDateKey, getServerNow } from '@/lib/businessDay';
import { cn } from '@/lib/utils';
import {
  dashboardPageClass,
  dashboardPageStyle,
  pageHeaderTitleClass,
  pageHeaderWrapperClass,
  dashboardCardClass,
  dashboardTableHeaderClass,
  dashboardTableHeadRowClass,
  dashboardTableHeadClass,
  dashboardTableBodyRowClass,
  dashboardTableCellClass,
  btnCreatePage,
  actionBtnView,
} from '@/lib/dashboard-ui';
import PosSessionModal from '@/components/pos/PosSessionModal';
import PosCloseSessionModal from '@/components/pos/PosCloseSessionModal';

export default function SessionsManagementPage() {
  const { showToast } = useToast();

  const [sessions, setSessions] = useState<PosSession[]>([]);
  const [currentSession, setCurrentSession] = useState<PosSession | null>(null);
  const [activeSessionExists, setActiveSessionExists] = useState(false);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filters & Tabs
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'OPEN' | 'CLOSED'>('ALL');
  const [datePreset, setDatePreset] = useState<'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom'>('all');
  const [startDate, setStartDate] = useState('');
  const [endDate, setEndDate] = useState('');

  // Modals
  const [openModalOpen, setOpenModalOpen] = useState(false);
  const [closeModalOpen, setCloseModalOpen] = useState(false);
  const [selectedSessionForDetails, setSelectedSessionForDetails] = useState<PosSession | null>(null);
  const [sessionDetailsLoading, setSessionDetailsLoading] = useState(false);
  const [detailedSessionData, setDetailedSessionData] = useState<(PosSession & { orders?: any[] }) | null>(null);
  // Id of the last closed session that can still be reopened (server decides: before its planned end time).
  const [reopenableId, setReopenableId] = useState<number | null>(null);

  // Fetch active session and all sessions history
  const loadData = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);

    try {
      const [currentRes, allRes] = await Promise.all([
        posSessionApi.getCurrentSession(),
        posSessionApi.getAllSessions({
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          status: statusFilter === 'ALL' ? undefined : statusFilter,
          limit: 150,
        }),
      ]);

      if (currentRes && currentRes.success) {
        setActiveSessionExists(Boolean(currentRes.active));
        setCurrentSession(currentRes.data || null);
        setReopenableId(currentRes.active ? null : currentRes.reopenable?.id ?? null);
      } else {
        setActiveSessionExists(false);
        setCurrentSession(null);
        setReopenableId(null);
      }

      if (allRes && allRes.success) {
        setSessions(allRes.data || []);
      }
    } catch (err: any) {
      console.error('Failed to load session data:', err);
      showToast('Error loading session records', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [startDate, endDate, statusFilter, showToast]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Reopen a session that was closed by mistake (only the latest one, before its planned end time).
  const [reopening, setReopening] = useState(false);
  const canReopen = (s: PosSession | null) =>
    !!s && s.status === 'CLOSED' && !activeSessionExists && Number(s.id) === reopenableId;

  const handleReopenSession = async (s: PosSession) => {
    if (!window.confirm(`Ma hubtaa inaad dib u furto Session #${s.id}?`)) return;
    setReopening(true);
    try {
      const res = await posSessionApi.reopenSession(s.id);
      showToast(res.message || `Session #${s.id} dib ayaa loo furay`, 'success');
      setSelectedSessionForDetails(null);
      setDetailedSessionData(null);
      dispatchPosSessionChanged();
      await loadData(true);
    } catch (err: any) {
      showToast(err?.response?.data?.message || 'Session-ka dib looma furi karo', 'error');
    } finally {
      setReopening(false);
    }
  };

  // View details modal
  const printSessionSummary = () => {
    const session = (detailedSessionData || selectedSessionForDetails) as (PosSession & { orders?: any[] }) | null;
    if (!session) return;
    const printWindow = window.open('', '_blank');
    if (!printWindow) {
      showToast('Pop-up blocked. Please allow pop-ups for this site.', 'error');
      return;
    }

    const payments = session.liveStats?.paymentMethodsList || [];
    const openingBalances = session.openingBalances || [];
    const closingBalances = session.closingBalances || [];
    const orders = session.orders || [];
    const totalSales = Number(session.liveStats?.totalSales ?? session.totalSales ?? 0);
    const totalOrders = Number(session.liveStats?.totalOrders ?? session.totalOrders ?? 0);
    const cashExpected = Number(session.liveStats?.expectedCashInDrawer ?? 0);
    const opening = Number(session.openingCash || 0);
    const counted = session.closingCash == null ? null : Number(session.closingCash);
    const variance = counted == null ? null : counted - cashExpected;

    const methodKeys = Array.from(new Set([
      ...openingBalances.map((m) => m.method),
      ...payments.map((m) => m.method),
      ...closingBalances.map((m) => m.method),
    ]));
    const methodRowsHtml = methodKeys.length
      ? methodKeys.map((key) => {
          const openRow = openingBalances.find((m) => m.method === key);
          const saleRow = payments.find((m) => m.method === key);
          const closeRow = closingBalances.find((m) => m.method === key);
          const label = closeRow?.label || saleRow?.label || openRow?.label || key;
          return `
            <tr>
              <td>${label}</td>
              <td style="text-align:right;">$${Number(openRow?.amount || 0).toFixed(2)}</td>
              <td style="text-align:right;">$${Number(saleRow?.amount || 0).toFixed(2)}</td>
              <td style="text-align:right;">${closeRow ? '$' + Number(closeRow.amount).toFixed(2) : '—'}</td>
            </tr>`;
        }).join('')
      : `<tr><td colspan="4">No payment method data</td></tr>`;
    const paymentRows = payments.length
      ? payments.map((m) => `
          <tr>
            <td>${m.label}</td>
            <td style="text-align:right;">${m.count}</td>
            <td style="text-align:right;">$${Number(m.amount).toFixed(2)}</td>
          </tr>`).join('')
      : `<tr><td colspan="3">No payments recorded</td></tr>`;

    const orderRows = orders.length
      ? orders.map((ord: any) => `
          <tr>
            <td>#${ord.id}</td>
            <td>${ord.customerName || 'Guest'}</td>
            <td>${ord.orderType || ord.type || '—'}</td>
            <td>${ord.status || '—'}</td>
            <td>${formatDateTime(ord.createdAt)}</td>
            <td style="text-align:right;">$${Number(ord.total || 0).toFixed(2)}</td>
          </tr>`).join('')
      : `<tr><td colspan="6">No orders in this shift</td></tr>`;

    printWindow.document.write(`
      <!DOCTYPE html>
      <html>
        <head>
          <title>Shift Summary — ${formatDate(session.sessionDate)}</title>
          <style>
            @page { size: A4; margin: 18mm; }
            body { font-family: Arial, Helvetica, sans-serif; color: #111; font-size: 12px; margin: 0; }
            h1 { font-size: 18px; font-weight: 700; margin: 0 0 4px; }
            h2 { font-size: 13px; font-weight: 700; margin: 18px 0 6px; }
            p { margin: 2px 0; }
            table { width: 100%; border-collapse: collapse; margin-top: 4px; }
            th, td { border: 1px solid #333; padding: 5px 7px; text-align: left; }
            th { font-weight: 700; }
            .row { margin: 3px 0; }
            .row span { display: inline-block; min-width: 180px; }
          </style>
        </head>
        <body>
          <h1>Bloom Cafe — Shift Summary</h1>
          <p>Session #${session.id} (${session.status})</p>
          <p>Business date: ${formatDate(session.sessionDate)}</p>
          <p>Printed: ${nowInEAT()} (EAT)</p>

          <h2>Summary</h2>
          <p class="row"><span>Total revenue</span> $${totalSales.toFixed(2)}</p>
          <p class="row"><span>Total orders</span> ${totalOrders}</p>
          <p class="row"><span>Opening float</span> $${opening.toFixed(2)}</p>
          <p class="row"><span>Counted cash</span> ${counted == null ? '—' : '$' + counted.toFixed(2)}</p>
          <p class="row"><span>Expected cash in drawer</span> $${cashExpected.toFixed(2)}</p>
          <p class="row"><span>Cash variance</span> ${variance == null ? '—' : (variance >= 0 ? '+' : '') + '$' + variance.toFixed(2)}</p>
          <p class="row"><span>Opened by</span> ${session.openedBy?.fullName || '—'}</p>
          <p class="row"><span>Closed by</span> ${session.closedBy?.fullName || (session.status === 'OPEN' ? 'In progress' : 'System')}</p>
          <p class="row"><span>Shift started</span> ${formatDateTime(session.startTime)}</p>
          <p class="row"><span>Shift ended</span> ${session.status === 'OPEN' ? 'Open' : formatDateTime(session.endTime)}</p>
          ${session.notes ? `<p class="row"><span>Notes</span> ${session.notes}</p>` : ''}

          <h2>Payment methods</h2>
          <table>
            <thead><tr><th>Method</th><th style="text-align:right;">Opening</th><th style="text-align:right;">Sales</th><th style="text-align:right;">Counted</th></tr></thead>
            <tbody>${methodRowsHtml}</tbody>
          </table>

          <h2>Sales by method</h2>
          <table>
            <thead><tr><th>Method</th><th style="text-align:right;">Orders</th><th style="text-align:right;">Amount</th></tr></thead>
            <tbody>${paymentRows}</tbody>
            <tfoot>
              <tr>
                <td>Total sales</td>
                <td style="text-align:right;">${totalOrders}</td>
                <td style="text-align:right;">$${totalSales.toFixed(2)}</td>
              </tr>
            </tfoot>
          </table>

          <h2>Shift orders</h2>
          <table>
            <thead>
              <tr>
                <th>Order #</th>
                <th>Customer</th>
                <th>Type</th>
                <th>Status</th>
                <th>Time</th>
                <th style="text-align:right;">Total</th>
              </tr>
            </thead>
            <tbody>${orderRows}</tbody>
          </table>
        </body>
      </html>
    `);
    printWindow.document.close();
    printWindow.focus();
    setTimeout(() => printWindow.print(), 250);
  };

  const handleViewDetails = async (session: PosSession) => {
    setSelectedSessionForDetails(session);
    setSessionDetailsLoading(true);
    try {
      const res = await posSessionApi.getSessionById(session.id);
      if (res && res.success) {
        setDetailedSessionData(res.data);
      } else {
        setDetailedSessionData(session);
      }
    } catch {
      setDetailedSessionData(session);
    } finally {
      setSessionDetailsLoading(false);
    }
  };

  // Date filter presets
  const applyDatePreset = (preset: 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'custom') => {
    setDatePreset(preset);
    const todayStr = businessDateKey();
    if (preset === 'today') {
      setStartDate(todayStr);
      setEndDate(todayStr);
    } else if (preset === 'yesterday') {
      const d = new Date();
      d.setDate(d.getDate() - 1);
      const yKey = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Mogadishu' });
      setStartDate(yKey);
      setEndDate(yKey);
    } else if (preset === 'week') {
      const d = new Date();
      d.setDate(d.getDate() - 7);
      const wKey = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Mogadishu' });
      setStartDate(wKey);
      setEndDate(todayStr);
    } else if (preset === 'month') {
      const d = new Date();
      d.setDate(d.getDate() - 30);
      const mKey = d.toLocaleDateString('en-CA', { timeZone: 'Africa/Mogadishu' });
      setStartDate(mKey);
      setEndDate(todayStr);
    } else if (preset === 'all') {
      setStartDate('');
      setEndDate('');
    }
  };

  // Filtered rows
  const filteredSessions = useMemo(() => {
    return sessions.filter((s) => {
      if (statusFilter !== 'ALL' && s.status !== statusFilter) return false;

      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchesId = String(s.id).includes(q);
        const matchesStaff = (s.openedBy?.fullName || '').toLowerCase().includes(q) ||
          (s.closedBy?.fullName || '').toLowerCase().includes(q);
        const matchesDate = s.sessionDate.includes(q);
        const matchesNotes = (s.notes || '').toLowerCase().includes(q);
        if (!matchesId && !matchesStaff && !matchesDate && !matchesNotes) return false;
      }

      return true;
    });
  }, [sessions, statusFilter, searchQuery]);

  // Aggregate counts
  const openCount = useMemo(() => sessions.filter((s) => s.status === 'OPEN').length, [sessions]);
  const closedCount = useMemo(() => sessions.filter((s) => s.status === 'CLOSED').length, [sessions]);

  const totalSalesAll = useMemo(() => {
    return sessions.reduce((acc, s) => acc + Number(s.totalSales || 0), 0);
  }, [sessions]);

  const totalOrdersAll = useMemo(() => {
    return sessions.reduce((acc, s) => acc + Number(s.totalOrders || 0), 0);
  }, [sessions]);

  // Pagination
  const [currentPage, setCurrentPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);

  const totalPages = Math.ceil(filteredSessions.length / pageSize) || 1;
  const paginatedSessions = useMemo(() => {
    const start = (currentPage - 1) * pageSize;
    return filteredSessions.slice(start, start + pageSize);
  }, [filteredSessions, currentPage, pageSize]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, statusFilter, datePreset, pageSize]);

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      {/* ── HEADER ── */}
      <div className={cn(pageHeaderWrapperClass, "flex flex-col md:flex-row md:items-center justify-between gap-4")}>
        <div>
          <h1 className={pageHeaderTitleClass}>Sessions Management</h1>
          <p className="text-xs text-zinc-500 mt-1">
            Monitor, open, close, and reconcile daily POS shift sessions.
          </p>
        </div>

        <div className="flex items-center gap-3">
          {/* Search bar */}
          <div className="relative w-72 md:w-80 group">
            <Search className="size-4 absolute left-3 top-1/2 -translate-y-1/2 text-zinc-400 group-focus-within:text-primary transition-colors" />
            <input
              type="text"
              placeholder="Search ID, staff, or notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-[42px] pl-10 pr-4 bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-primary focus:ring-1 focus:ring-primary/10 transition-all text-sm font-normal text-zinc-600"
            />
          </div>

          {/* Add Session button - ALWAYS stays Add Session */}
          <Button
            onClick={() => setOpenModalOpen(true)}
            className={cn(btnCreatePage, "h-[42px]")}
          >
            <Plus className="size-4" />
            <span>Add Session</span>
          </Button>
        </div>
      </div>

      {/* ── ACTIVE SESSION LIVE HERO BANNER ── */}
      <div className="px-4 mb-4">
        {activeSessionExists && currentSession ? (
          <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 sm:p-5 shadow-xs">
            <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2.5 flex-wrap">
                  <span className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-emerald-600 text-white text-xs font-bold shadow-xs">
                    <span className="size-2 rounded-full bg-white animate-pulse" />
                    ACTIVE SHIFT
                  </span>
                  <span className="text-sm font-bold text-zinc-900">
                    Session #{currentSession.id}
                  </span>
                  <span className="text-xs text-zinc-500">
                    · Business Date: <strong>{formatDate(currentSession.sessionDate)}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 pt-1 text-xs">
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Opened By</span>
                    <strong className="text-zinc-800 font-semibold">{currentSession.openedBy?.fullName || 'Staff'}</strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Start Time</span>
                    <strong className="text-zinc-800 font-semibold">{formatTime(currentSession.startTime)}</strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Scheduled End</span>
                    <strong className="text-primary font-semibold">
                      {currentSession.endTime ? formatTime(currentSession.endTime) : '04:00 AM'}
                    </strong>
                  </div>
                  <div>
                    <span className="text-[11px] text-zinc-500 block">Opening Float</span>
                    <strong className="text-zinc-800 font-semibold">${Number(currentSession.openingCash || 0).toFixed(2)}</strong>
                  </div>
                </div>
              </div>

              {/* Metrics & Action */}
              <div className="flex flex-wrap items-center gap-3 shrink-0">
                <div className="px-4 py-2 rounded-lg bg-white border border-emerald-100 shadow-2xs">
                  <span className="text-[10px] text-zinc-400 font-bold uppercase block">Current Sales</span>
                  <span className="text-lg font-bold text-emerald-700">
                    ${Number(currentSession.liveStats?.totalSales || currentSession.totalSales || 0).toFixed(2)}
                  </span>
                </div>

                <div className="px-4 py-2 rounded-lg bg-white border border-emerald-100 shadow-2xs">
                  <span className="text-[10px] text-zinc-400 font-bold uppercase block">Orders Count</span>
                  <span className="text-lg font-bold text-zinc-800">
                    {currentSession.liveStats?.totalOrders || currentSession.totalOrders || 0}
                  </span>
                </div>

                <Button
                  onClick={() => setCloseModalOpen(true)}
                  className="h-10 px-4 rounded-lg bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs gap-1.5 shadow-xs cursor-pointer"
                >
                  <Lock className="size-3.5" />
                  <span>Close Session</span>
                </Button>
              </div>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-amber-200 bg-amber-50/50 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shadow-xs">
            <div className="flex items-center gap-3">
              <div className="size-9 rounded-lg bg-amber-100 text-amber-700 flex items-center justify-center shrink-0">
                <AlertTriangle className="size-5" />
              </div>
              <div>
                <h3 className="text-xs font-bold text-amber-900">
                  No Active Shift Session
                </h3>
                <p className="text-xs text-amber-700 mt-0.5">
                  POS ordering is currently locked. Open a new session to allow staff to place orders.
                </p>
              </div>
            </div>
            <Button
              onClick={() => setOpenModalOpen(true)}
              className="h-9 px-4 rounded-lg bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold shadow-xs shrink-0 cursor-pointer"
            >
              Open Session Now
            </Button>
          </div>
        )}
      </div>

      {/* ── SESSIONS TABLE CARD (MATCHING OTHER RESTAURANT PAGES) ── */}
      <div className="px-4">
        <div className={dashboardCardClass}>
          {/* Controls Row inside card */}
          <div className="px-6 py-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4 border-b border-zinc-100">
            {/* Show PageSize + Status Filter Tabs */}
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2 text-[13px] text-zinc-400 font-normal shrink-0">
                <span>Show</span>
                <select
                  value={pageSize}
                  onChange={(e) => setPageSize(Number(e.target.value))}
                  className="w-16 h-[38px] px-2 border border-zinc-200 rounded-md outline-none focus:border-primary transition-colors bg-white cursor-pointer text-xs font-normal text-zinc-600"
                >
                  <option value={10}>10</option>
                  <option value={25}>25</option>
                  <option value={50}>50</option>
                  <option value={100}>100</option>
                </select>
              </div>

              {/* Status Pill Tabs */}
              <div className="flex items-center gap-1 bg-zinc-100 p-1 rounded-lg">
                {(['ALL', 'OPEN', 'CLOSED'] as const).map((status) => (
                  <button
                    key={status}
                    type="button"
                    onClick={() => setStatusFilter(status)}
                    className={cn(
                      'px-3 py-1.5 rounded-md text-xs font-bold transition-all cursor-pointer',
                      statusFilter === status
                        ? 'bg-white text-zinc-900 shadow-xs'
                        : 'text-zinc-500 hover:text-zinc-800'
                    )}
                  >
                    {status === 'ALL'
                      ? `All (${sessions.length})`
                      : status === 'OPEN'
                      ? `Active (${openCount})`
                      : `Closed (${closedCount})`}
                  </button>
                ))}
              </div>
            </div>

            {/* Date Filters + Refresh */}
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-zinc-100 p-1 overflow-x-auto max-w-full">
                {([
                  ['all', 'All'],
                  ['today', 'Today'],
                  ['yesterday', 'Yesterday'],
                  ['week', '1 Week'],
                  ['month', 'Last Month'],
                  ['custom', 'Custom'],
                ] as const).map(([value, label]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => applyDatePreset(value)}
                    className={cn(
                      'h-7 px-2.5 rounded-md text-[11px] font-bold whitespace-nowrap transition-colors cursor-pointer',
                      datePreset === value
                        ? 'bg-primary text-white shadow-xs'
                        : 'text-zinc-500 hover:bg-white hover:text-primary'
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>

              {datePreset === 'custom' && (
                <div className="flex items-center gap-1.5 px-2 bg-zinc-50 border border-zinc-200 rounded-md h-[38px]">
                  <Calendar className="size-3.5 text-zinc-400" />
                  <input
                    aria-label="Start date"
                    type="date"
                    value={startDate}
                    onChange={(e) => setStartDate(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-zinc-700 outline-none cursor-pointer"
                  />
                  <span className="text-xs text-zinc-400">to</span>
                  <input
                    aria-label="End date"
                    type="date"
                    value={endDate}
                    onChange={(e) => setEndDate(e.target.value)}
                    className="bg-transparent text-xs font-semibold text-zinc-700 outline-none cursor-pointer"
                  />
                </div>
              )}

              <Button
                type="button"
                variant="outline"
                onClick={() => loadData(true)}
                disabled={loading || refreshing}
                className="h-[38px] px-3 gap-1.5 rounded-md font-medium text-xs hover:border-primary hover:text-primary cursor-pointer"
                title="Refresh sessions"
              >
                <RefreshCw className={cn('size-3.5', (loading || refreshing) && 'animate-spin')} />
                <span>Refresh</span>
              </Button>
            </div>
          </div>

          {/* Table Flush to edges with dashboardTableHeaderClass */}
          <div className="overflow-x-auto">
            <Table className="w-full">
              <TableHeader className={dashboardTableHeaderClass}>
                <TableRow className={dashboardTableHeadRowClass}>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Shift Date</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Status</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Period Start</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Period End</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Opened By</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Closed By</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Total Sales</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-left')}>Orders</TableHead>
                  <TableHead className={cn(dashboardTableHeadClass, 'text-right')}>Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {loading ? (
                  Array.from({ length: 5 }).map((_, i) => (
                    <TableRow key={i} className="h-14 animate-pulse">
                      {[...Array(9)].map((_, j) => (
                        <TableCell key={j} className="px-6 py-4">
                          <div className="h-4 bg-zinc-100 rounded w-full" />
                        </TableCell>
                      ))}
                    </TableRow>
                  ))
                ) : paginatedSessions.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9} className="px-6 py-12 text-center text-zinc-500">
                      <Clock className="size-8 mx-auto mb-2 text-zinc-300" />
                      <p className="font-semibold text-zinc-700">No shift sessions found</p>
                      <p className="text-xs text-zinc-400 mt-0.5">Try adjusting your search or date filter.</p>
                    </TableCell>
                  </TableRow>
                ) : (
                  paginatedSessions.map((s) => {
                    const isOpen = s.status === 'OPEN';
                    return (
                      <TableRow
                        key={s.id}
                        className={cn(
                          dashboardTableBodyRowClass,
                          isOpen && 'bg-emerald-50/20'
                        )}
                      >
                        <TableCell className={dashboardTableCellClass}>
                          <div className="font-semibold text-zinc-800">{formatDate(s.sessionDate)}</div>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          {isOpen ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                              <span className="size-1.5 rounded-full bg-white animate-pulse" />OPEN
                            </span>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 rounded-full bg-zinc-800 text-white text-[10px] font-bold">Closed</span>
                          )}
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <div className="font-medium text-zinc-800">{formatDateTime(s.startTime)}</div>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <div className="font-medium text-zinc-800">
                            {isOpen ? '—' : formatDateTime(s.endTime)}
                          </div>
                        </TableCell>
                        <TableCell className={dashboardTableCellClass}>
                          <div className="text-zinc-700 font-medium flex items-center gap-1.5">
                            <User className="size-3.5 text-zinc-400 shrink-0" />
                            <span className="truncate max-w-[130px]">{s.openedBy?.fullName || 'Staff'}</span>
                          </div>
                        </TableCell>
                        {/* Closed By */}
                        <TableCell className={dashboardTableCellClass}>
                          {isOpen ? (
                            <span className="text-zinc-400">—</span>
                          ) : s.closedBy?.fullName ? (
                            <div className="text-zinc-700 font-medium flex items-center gap-1.5">
                              <User className="size-3.5 text-zinc-400 shrink-0" />
                              <span className="truncate max-w-[130px]">{s.closedBy.fullName}</span>
                            </div>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 rounded-full bg-zinc-100 text-zinc-600 text-[10px] font-semibold">
                              {/auto-closed/i.test(s.notes || '') ? 'Auto-closed' : '—'}
                            </span>
                          )}
                        </TableCell>
                        {/* Total Sales */}
                        <TableCell className={cn(dashboardTableCellClass, 'font-bold text-emerald-700')}>
                          ${Number(s.totalSales || 0).toFixed(2)}
                        </TableCell>

                        {/* Orders Count */}
                        <TableCell className={dashboardTableCellClass}>
                          <span className="inline-flex px-2 py-0.5 rounded-full bg-blue-50 text-blue-700 font-bold text-[11px]">
                            {s.totalOrders || 0} Orders
                          </span>
                        </TableCell>

                        {/* Actions */}
                        <TableCell className={cn(dashboardTableCellClass, 'text-right')}>
                          <div className="flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => handleViewDetails(s)}
                              className={actionBtnView}
                              title="View Session Details"
                            >
                              <Eye className="size-4" />
                            </button>

                            {isOpen && (
                              <button
                                type="button"
                                onClick={() => setCloseModalOpen(true)}
                                className="h-8 w-8 p-0 text-rose-600 hover:text-rose-700 hover:bg-rose-50 rounded-lg transition-colors flex items-center justify-center"
                                title="Close Shift"
                              >
                                <Lock className="size-4" />
                              </button>
                            )}
                          </div>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          </div>

          {/* Pagination Footer */}
          <div className="py-3 px-6 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-zinc-500 border-t border-zinc-100 bg-zinc-50/40">
            <div>
              Showing {filteredSessions.length > 0 ? (currentPage - 1) * pageSize + 1 : 0} to{' '}
              {Math.min(currentPage * pageSize, filteredSessions.length)} of {filteredSessions.length} sessions
            </div>
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                  disabled={currentPage <= 1}
                  className="h-8 px-3 text-xs rounded-md cursor-pointer"
                >
                  Previous
                </Button>
                <span className="px-2 font-semibold text-zinc-700">
                  Page {currentPage} of {totalPages}
                </span>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                  disabled={currentPage >= totalPages}
                  className="h-8 px-3 text-xs rounded-md cursor-pointer"
                >
                  Next
                </Button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ── SESSION DETAILS MODAL ── */}
      {selectedSessionForDetails && (
        <Dialog
          open={!!selectedSessionForDetails}
          onOpenChange={(open) => {
            if (!open) {
              setSelectedSessionForDetails(null);
              setDetailedSessionData(null);
            }
          }}
        >
          <DialogContent className="sm:max-w-2xl p-0 gap-0 overflow-hidden rounded-2xl border border-zinc-200 dark:border-[#2a2a2a] bg-white dark:bg-[#161616] shadow-xl flex flex-col max-h-[90vh]">
            <div className="shrink-0 px-6 py-4 border-b border-zinc-100 dark:border-[#2a2a2a] bg-zinc-50/40 dark:bg-[#1a1a1a]">
              <DialogHeader className="space-y-0.5">
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <div className="size-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center shrink-0">
                      <Receipt className="size-4 text-primary" />
                    </div>
                    <div className="min-w-0">
                      <DialogTitle className="text-lg font-semibold text-[#1e293b] dark:text-white">
                        Session Details #{selectedSessionForDetails.id}
                      </DialogTitle>
                      <DialogDescription className="text-zinc-500 dark:text-zinc-400 text-xs">
                        Business Date: {formatDate(selectedSessionForDetails.sessionDate)} • Opened by {selectedSessionForDetails.openedBy?.fullName || 'Staff'}
                      </DialogDescription>
                    </div>
                  </div>
                  <span
                    className={cn(
                      'px-2.5 py-0.5 rounded-full text-xs font-bold shrink-0',
                      selectedSessionForDetails.status === 'OPEN'
                        ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                        : 'bg-zinc-100 text-zinc-600 dark:bg-zinc-800 dark:text-zinc-400'
                    )}
                  >
                    {selectedSessionForDetails.status}
                  </span>
                </div>
              </DialogHeader>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto min-h-0 flex-1">
              {sessionDetailsLoading ? (
                <div className="py-12 text-center text-zinc-400">
                  <Loader2 className="size-6 animate-spin mx-auto mb-2 text-primary" />
                  <span>Loading session breakdown...</span>
                </div>
              ) : (
                <>
                  {/* Summary Metric Cards */}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                    <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Total Revenue</span>
                      <span className="text-base font-extrabold text-emerald-700">
                        ${Number(selectedSessionForDetails.totalSales || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Orders Count</span>
                      <span className="text-base font-extrabold text-zinc-800">
                        {selectedSessionForDetails.totalOrders || 0} Orders
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Opening Float</span>
                      <span className="text-base font-bold text-zinc-800">
                        ${Number(selectedSessionForDetails.openingCash || 0).toFixed(2)}
                      </span>
                    </div>
                    <div className="p-3.5 rounded-xl bg-zinc-50 border border-zinc-200/80">
                      <span className="text-[10px] text-zinc-400 uppercase font-bold block">Counted Cash</span>
                      <span className="text-base font-bold text-zinc-800">
                        {selectedSessionForDetails.closingCash !== null && selectedSessionForDetails.closingCash !== undefined
                          ? `$${Number(selectedSessionForDetails.closingCash).toFixed(2)}`
                          : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Full Session Info Table */}
                  <div className="rounded-xl border border-zinc-200 overflow-hidden text-xs">
                    <div className="bg-zinc-50 px-4 py-2.5 border-b border-zinc-200">
                      <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Session Information</span>
                    </div>
                    <div className="divide-y divide-zinc-100">
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Session ID</span>
                        <span className="font-bold text-primary">#{selectedSessionForDetails.id}</span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Status</span>
                        <span>
                          {selectedSessionForDetails.status === 'OPEN' ? (
                            <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-600 text-white text-[10px] font-bold">
                              <span className="size-1.5 rounded-full bg-white animate-pulse" />OPEN
                            </span>
                          ) : (
                            <span className="inline-flex px-2 py-0.5 rounded-full bg-zinc-500 text-white text-[10px] font-bold">CLOSED</span>
                          )}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Business Date</span>
                        <span className="font-semibold text-zinc-800">{formatDate(selectedSessionForDetails.sessionDate)}</span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Opened By</span>
                        <span className="font-semibold text-zinc-800 flex items-center gap-1.5">
                          <User className="size-3 text-zinc-400 shrink-0" />
                          {selectedSessionForDetails.openedBy?.fullName || '—'}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Closed By</span>
                        <span className="font-semibold text-zinc-800 flex items-center gap-1.5">
                          {selectedSessionForDetails.closedBy ? (
                            <><User className="size-3 text-zinc-400 shrink-0" />{selectedSessionForDetails.closedBy.fullName}</>
                          ) : selectedSessionForDetails.status === 'OPEN' ? (
                            <span className="text-emerald-600">(Shift in progress)</span>
                          ) : (
                            <span className="text-zinc-400 italic">System (Auto 4:00 AM)</span>
                          )}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Shift Started</span>
                        <span className="font-semibold text-zinc-800">{formatDateTime(selectedSessionForDetails.startTime)}</span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Shift Ended</span>
                        <span className="font-semibold text-zinc-800">
                          {selectedSessionForDetails.status === 'OPEN'
                            ? <span className="text-amber-600">Target: 04:00 AM (Next Day)</span>
                            : formatDateTime(selectedSessionForDetails.endTime)}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Opening Cash (Float)</span>
                        <span className="font-bold text-zinc-800">${Number(selectedSessionForDetails.openingCash || 0).toFixed(2)}</span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Closing Cash (Counted)</span>
                        <span className="font-bold text-zinc-800">
                          {selectedSessionForDetails.closingCash !== null && selectedSessionForDetails.closingCash !== undefined
                            ? `$${Number(selectedSessionForDetails.closingCash).toFixed(2)}`
                            : <span className="text-zinc-400 italic">—</span>}
                        </span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Total Sales</span>
                        <span className="font-bold text-emerald-700">${Number(selectedSessionForDetails.totalSales || 0).toFixed(2)}</span>
                      </div>
                      <div className="grid grid-cols-2 px-4 py-2.5">
                        <span className="text-zinc-400 font-medium">Total Orders</span>
                        <span className="font-bold text-zinc-800">{selectedSessionForDetails.totalOrders || 0}</span>
                      </div>
                      {selectedSessionForDetails.notes && (
                        <div className="grid grid-cols-2 px-4 py-2.5">
                          <span className="text-zinc-400 font-medium">Notes</span>
                          <span className="font-medium text-zinc-700 whitespace-pre-line">{selectedSessionForDetails.notes}</span>
                        </div>
                      )}
                      {(selectedSessionForDetails as any).createdAt && (
                        <div className="grid grid-cols-2 px-4 py-2.5">
                          <span className="text-zinc-400 font-medium">Created At</span>
                          <span className="font-semibold text-zinc-700">{formatDateTime((selectedSessionForDetails as any).createdAt)}</span>
                        </div>
                      )}
                      {(selectedSessionForDetails as any).updatedAt && (
                        <div className="grid grid-cols-2 px-4 py-2.5">
                          <span className="text-zinc-400 font-medium">Last Updated</span>
                          <span className="font-semibold text-zinc-700">{formatDateTime((selectedSessionForDetails as any).updatedAt)}</span>
                        </div>
                      )}
                    </div>
                  </div>

                  {(() => {
                    const opening = detailedSessionData?.openingBalances || selectedSessionForDetails.openingBalances || [];
                    const closing = detailedSessionData?.closingBalances || selectedSessionForDetails.closingBalances || [];
                    const sales = detailedSessionData?.liveStats?.paymentMethodsList || [];
                    const keys = Array.from(new Set([
                      ...opening.map((m) => m.method),
                      ...sales.map((m) => m.method),
                      ...closing.map((m) => m.method),
                    ]));
                    if (!keys.length) return null;
                    return (
                    <div className="rounded-xl border border-zinc-200 overflow-hidden text-xs">
                      <div className="bg-zinc-50 px-4 py-2.5 border-b border-zinc-200 flex items-center justify-between">
                        <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Payment Methods</span>
                        <span className="text-[10px] text-zinc-400">{keys.length} methods</span>
                      </div>
                      <table className="w-full text-xs">
                        <thead className="bg-zinc-50/80 text-[10px] text-zinc-500 uppercase font-semibold border-b border-zinc-200">
                          <tr>
                            <th className="py-2 px-3 text-left">Method</th>
                            <th className="py-2 px-3 text-right">Opening</th>
                            <th className="py-2 px-3 text-right">Sales</th>
                            <th className="py-2 px-3 text-right">Counted</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100">
                          {keys.map((key) => {
                            const openRow = opening.find((m) => m.method === key);
                            const saleRow = sales.find((m) => m.method === key);
                            const closeRow = closing.find((m) => m.method === key);
                            const label = closeRow?.label || saleRow?.label || openRow?.label || key;
                            return (
                              <tr key={key}>
                                <td className="py-2.5 px-3 font-semibold text-zinc-800">
                                  {label}
                                  {saleRow ? <span className="text-zinc-400 font-normal ml-1">({saleRow.count})</span> : null}
                                </td>
                                <td className="py-2.5 px-3 text-right text-zinc-700">${Number(openRow?.amount || 0).toFixed(2)}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-zinc-900">${Number(saleRow?.amount || 0).toFixed(2)}</td>
                                <td className="py-2.5 px-3 text-right text-zinc-700">{closeRow ? `$${Number(closeRow.amount).toFixed(2)}` : '—'}</td>
                              </tr>
                            );
                          })}
                          <tr className="bg-zinc-50 font-bold">
                            <td className="py-2.5 px-3 text-zinc-700">Total Sales</td>
                            <td />
                            <td className="py-2.5 px-3 text-right text-emerald-700">${Number(detailedSessionData?.liveStats?.totalSales || selectedSessionForDetails.totalSales || 0).toFixed(2)}</td>
                            <td />
                          </tr>
                        </tbody>
                      </table>
                    </div>
                    );
                  })()}

                  {/* Orders list */}
                  {detailedSessionData?.orders && detailedSessionData.orders.length > 0 ? (
                    <div className="rounded-xl border border-zinc-200 overflow-hidden text-xs">
                      <div className="bg-zinc-50 px-4 py-2.5 border-b border-zinc-200 flex items-center justify-between">
                        <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider">Session Orders</span>
                        <span className="text-[10px] text-zinc-400">{detailedSessionData.orders.length} orders</span>
                      </div>
                      <div className="max-h-56 overflow-y-auto">
                        <table className="w-full text-xs text-left">
                          <thead className="bg-zinc-50/80 text-[10px] text-zinc-500 uppercase font-semibold border-b border-zinc-200 sticky top-0">
                            <tr>
                              <th className="py-2.5 px-3">Order #</th>
                              <th className="py-2.5 px-3">Customer</th>
                              <th className="py-2.5 px-3">Type</th>
                              <th className="py-2.5 px-3">Status</th>
                              <th className="py-2.5 px-3">Time</th>
                              <th className="py-2.5 px-3 text-right">Total</th>
                            </tr>
                          </thead>
                          <tbody className="divide-y divide-zinc-100">
                            {detailedSessionData.orders.map((ord: any) => (
                              <tr key={ord.id} className="hover:bg-zinc-50/50">
                                <td className="py-2.5 px-3 font-bold text-zinc-800">#{ord.id}</td>
                                <td className="py-2.5 px-3 text-zinc-600">{ord.customerName || 'Guest'}</td>
                                <td className="py-2.5 px-3 capitalize text-zinc-600">{ord.orderType || ord.type || '—'}</td>
                                <td className="py-2.5 px-3">
                                  <span className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-bold ${
                                    ord.status === 'completed' ? 'bg-emerald-100 text-emerald-700' :
                                    ord.status === 'cancelled' ? 'bg-rose-100 text-rose-700' :
                                    'bg-amber-100 text-amber-700'
                                  }`}>
                                    {ord.status}
                                  </span>
                                </td>
                                <td className="py-2.5 px-3 text-zinc-500">{formatDateTime(ord.createdAt)}</td>
                                <td className="py-2.5 px-3 text-right font-bold text-zinc-800">${Number(ord.total || 0).toFixed(2)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  ) : null}

                </>
              )}
            </div>

            <DialogFooter className="shrink-0 m-0 px-6 py-4 bg-zinc-50/50 dark:bg-[#1a1a1a] border-t border-zinc-100 dark:border-[#2a2a2a] sm:justify-end gap-2">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSelectedSessionForDetails(null);
                  setDetailedSessionData(null);
                }}
                className="h-10 rounded-xl border px-5 text-xs font-semibold"
              >
                Cancel
              </Button>
              {canReopen(selectedSessionForDetails) && (
                <Button
                  type="button"
                  variant="outline"
                  onClick={() => handleReopenSession(selectedSessionForDetails)}
                  disabled={reopening}
                  className="h-10 rounded-xl border px-5 text-xs font-semibold gap-1.5"
                >
                  {reopening ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                  Reopen
                </Button>
              )}
              <Button
                type="button"
                onClick={printSessionSummary}
                disabled={sessionDetailsLoading}
                className="h-10 rounded-xl bg-primary px-5 text-xs font-semibold !text-white hover:bg-primary/90 gap-1.5"
              >
                <Printer className="size-3.5" />
                Print PDF
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}

      {/* ── CREATE / OPEN SESSION MODAL ── */}
      <PosSessionModal
        open={openModalOpen}
        onOpenChange={(open) => {
          setOpenModalOpen(open);
          if (!open) loadData(true);
        }}
        canDismiss={true}
      />

      {/* ── CLOSE SESSION MODAL ── */}
      <PosCloseSessionModal
        open={closeModalOpen}
        onOpenChange={(open) => {
          setCloseModalOpen(open);
          if (!open) loadData(true);
        }}
      />
    </div>
  );
}
