"use client";

import React, { useState, useEffect, useMemo, useCallback } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import {
  Lock,
  DollarSign,
  ShoppingCart,
  Calendar,
  Clock,
  CheckCircle2,
  CreditCard,
  Wallet,
  Smartphone,
  Banknote,
  RotateCw,
  Loader2,
  FileText,
  BadgeAlert,
} from "lucide-react";
import { usePosSession } from "@/context/PosSessionContext";
import { posSessionApi } from "@/lib/api/restaurant/posSessionApi";
import { formatTime, formatDate } from "@/lib/tz";

interface PosCloseSessionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

interface PaymentMethodItem {
  method: string;
  label: string;
  amount: number;
  count: number;
}

export default function PosCloseSessionModal({
  open,
  onOpenChange,
}: PosCloseSessionModalProps) {
  const { currentSession, closeSession, refreshSession } = usePosSession();

  const [closingCash, setClosingCash] = useState<string>("");
  const [cashEdited, setCashEdited] = useState(false);
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [freshLiveStats, setFreshLiveStats] = useState<any>(null);
  const [openingBalances, setOpeningBalances] = useState<Array<{ method: string; label: string; amount: number }>>([]);
  const [closingAmounts, setClosingAmounts] = useState<Record<string, string>>({});
  const [countsEdited, setCountsEdited] = useState(false);

  // Fetch the latest real-time stats directly from server whenever modal opens
  const fetchFreshData = useCallback(async () => {
    if (!open) return;
    setRefreshing(true);
    try {
      const res = await posSessionApi.getCurrentSession();
      if (res && res.success && res.data) {
        if (res.data.liveStats) setFreshLiveStats(res.data.liveStats);
        setOpeningBalances(res.data.openingBalances || []);
      }
    } catch (err) {
      console.warn("Could not fetch fresh liveStats for close modal", err);
    } finally {
      setRefreshing(false);
    }
  }, [open]);

  useEffect(() => {
    if (open) {
      setCashEdited(false);
      setCountsEdited(false);
      setNotes("");
      setClosingAmounts({});
      setOpeningBalances(currentSession?.openingBalances || []);
      fetchFreshData();
    } else {
      setFreshLiveStats(null);
    }
  }, [open, fetchFreshData, currentSession?.openingBalances]);

  const liveStats = useMemo(() => {
    return freshLiveStats || currentSession?.liveStats || {
      totalOrders: currentSession?.totalOrders || 0,
      totalSales: currentSession?.totalSales || 0,
      totalCash: 0,
      totalElectronic: 0,
      totalUnpaid: 0,
      paymentBreakdown: {},
      paymentMethodsList: [],
    };
  }, [freshLiveStats, currentSession]);

  const openingCash = Number(currentSession?.openingCash || 0);
  const rawBreakdown: Record<string, number> = liveStats.paymentBreakdown || {};

  // Compute Cash collected
  const cashSales = Number(
    liveStats.totalCash !== undefined
      ? liveStats.totalCash
      : (rawBreakdown["cash"] || rawBreakdown["Cash"] || 0)
  );

  const expectedCashInDrawer = Number((openingCash + cashSales).toFixed(2));

  // Automatically pre-populate closingCash with expected cash unless user manually edits it
  useEffect(() => {
    if (open && !cashEdited) {
      setClosingCash(expectedCashInDrawer > 0 ? expectedCashInDrawer.toFixed(2) : "0.00");
    }
  }, [open, expectedCashInDrawer, cashEdited]);

  const parsedClosingCash = closingCash.trim() !== "" ? parseFloat(closingCash) : expectedCashInDrawer;
  const cashDifference = !isNaN(parsedClosingCash) ? Number((parsedClosingCash - expectedCashInDrawer).toFixed(2)) : 0;

  // Compile detailed payment methods breakdown list (Meeqo method alagu kala qabty)
  const methodsList: PaymentMethodItem[] = useMemo(() => {
    if (liveStats.paymentMethodsList && liveStats.paymentMethodsList.length > 0) {
      return liveStats.paymentMethodsList;
    }

    // Fallback: parse from paymentBreakdown object
    const entries = Object.entries(rawBreakdown);
    if (entries.length > 0) {
      return entries.map(([method, amount]) => {
        const norm = method.toLowerCase().trim();
        let label = method;
        if (norm === "cash") label = "Cash";
        else if (norm === "evc_plus" || norm === "evc") label = "EVC Plus";
        else if (norm === "premier_wallet" || norm === "premier") label = "Premier Wallet";
        else if (norm === "edahab") label = "eDahab";
        else if (norm === "zaad") label = "Zaad";
        else if (norm === "sahal") label = "Sahal";
        else if (norm === "card") label = "Card / Bank";
        else if (norm === "credit") label = "Store Credit";
        else if (norm === "unpaid") label = "Unpaid / Pending";

        return {
          method: norm,
          label,
          amount: Number(amount),
          count: 1,
        };
      });
    }

    // Default template showing the cafe's supported methods if no orders have happened yet
    return [
      { method: "cash", label: "Cash", amount: 0, count: 0 },
      { method: "evc_plus", label: "EVC Plus", amount: 0, count: 0 },
      { method: "premier_wallet", label: "Premier Wallet", amount: 0, count: 0 },
      { method: "edahab", label: "eDahab", amount: 0, count: 0 },
    ];
  }, [liveStats, rawBreakdown]);

  const closingMethodRows = useMemo(() => {
    const map = new Map<string, { method: string; label: string; opening: number; sales: number; count: number }>();
    const upsert = (method: string, label: string, extras?: { opening?: number; sales?: number; count?: number }) => {
      const key = String(method || "").toLowerCase();
      if (!key) return;
      const current = map.get(key) || { method: key, label: label || key, opening: 0, sales: 0, count: 0 };
      current.label = label || current.label;
      current.opening += Number(extras?.opening || 0);
      current.sales += Number(extras?.sales || 0);
      current.count += Number(extras?.count || 0);
      map.set(key, current);
    };
    openingBalances.forEach((row) => upsert(row.method, row.label, { opening: Number(row.amount || 0) }));
    methodsList.forEach((row) => upsert(row.method, row.label, { sales: Number(row.amount || 0), count: Number(row.count || 0) }));
    if (!map.has("cash")) upsert("cash", "Cash");
    return Array.from(map.values());
  }, [openingBalances, methodsList]);

  useEffect(() => {
    if (!open || countsEdited) return;
    const next: Record<string, string> = {};
    closingMethodRows.forEach((row) => {
      next[row.method] = Number(row.opening + row.sales).toFixed(2);
    });
    setClosingAmounts(next);
  }, [open, countsEdited, closingMethodRows]);

  const getMethodIcon = (method: string) => {
    const m = method.toLowerCase();
    if (m === "cash") return <Banknote className="size-4 text-emerald-600 dark:text-emerald-400" />;
    if (m.includes("evc") || m.includes("edahab") || m.includes("zaad") || m.includes("sahal")) {
      return <Smartphone className="size-4 text-blue-600 dark:text-blue-400" />;
    }
    if (m.includes("premier") || m.includes("wallet")) {
      return <Wallet className="size-4 text-purple-600 dark:text-purple-400" />;
    }
    return <CreditCard className="size-4 text-amber-600 dark:text-amber-400" />;
  };

  const handleClose = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting || !currentSession) return;

    setSubmitting(true);
    try {
      const closingBalances = closingMethodRows.map((row) => ({
        method: row.method,
        label: row.label,
        amount: Number(parseFloat(closingAmounts[row.method] || "0") || 0),
      }));
      const cashCounted = closingBalances.find((row) => row.method === "cash")?.amount;
      const finalCash = cashCounted != null && !isNaN(cashCounted)
        ? cashCounted
        : (!isNaN(parsedClosingCash) ? parsedClosingCash : expectedCashInDrawer);
      const success = await closeSession({
        sessionId: currentSession.id,
        closingCash: finalCash,
        closingBalances,
        notes: notes.trim() || undefined,
      });

      if (success) {
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  if (!currentSession) return null;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[760px] max-h-[92vh] overflow-y-auto p-0 gap-0 rounded-2xl border border-zinc-200 dark:border-[#2a2a2a] bg-white dark:bg-[#161616] shadow-xl">
        {/* Standard Modal Header matching PosSessionModal */}
        <div className="shrink-0 px-6 py-4 border-b border-zinc-100 dark:border-[#2a2a2a] bg-zinc-50/40 dark:bg-[#1a1a1a]">
          <DialogHeader className="space-y-0.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2.5">
                <div className="size-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
                  <Lock className="size-4 text-primary" />
                </div>
                <DialogTitle className="text-lg font-semibold text-[#1e293b] dark:text-white">
                  Close Shift Session #{currentSession.id}
                </DialogTitle>
              </div>
              <button
                type="button"
                onClick={fetchFreshData}
                disabled={refreshing}
                title="Refresh live sales data"
                className="size-8 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-700 text-zinc-600 dark:text-zinc-300 flex items-center justify-center transition-all cursor-pointer disabled:opacity-50"
              >
                <RotateCw className={`size-3.5 ${refreshing ? "animate-spin" : ""}`} />
              </button>
            </div>
            <DialogDescription className="text-zinc-500 dark:text-zinc-400 text-xs">
              Review shift revenue, payment method totals, and reconcile cash drawer.
            </DialogDescription>
          </DialogHeader>
        </div>

        <form onSubmit={handleClose} className="p-6 space-y-4">
          {/* Shift Timing info */}
          <div className="flex items-center justify-between p-3 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 text-xs">
            <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
              <Calendar className="size-4 text-zinc-400" />
              <span>Business Date: <strong className="text-zinc-800 dark:text-zinc-200">{formatDate(currentSession.sessionDate)}</strong></span>
            </div>
            <div className="flex items-center gap-2 text-zinc-600 dark:text-zinc-300">
              <Clock className="size-4 text-zinc-400" />
              <span>Opened At: <strong className="text-zinc-800 dark:text-zinc-200">{formatTime(currentSession.startTime)}</strong></span>
            </div>
          </div>

          {/* Metrics Overview */}
          <div className="grid grid-cols-2 gap-3">
            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 flex items-center gap-3">
              <div className="size-9 rounded-lg bg-emerald-500/10 text-emerald-600 dark:text-emerald-400 flex items-center justify-center shrink-0">
                <DollarSign className="size-4" />
              </div>
              <div>
                <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">
                  Total Sales
                </span>
                <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                  ${Number(liveStats.totalSales).toFixed(2)}
                </span>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200/80 dark:border-zinc-800 flex items-center gap-3">
              <div className="size-9 rounded-lg bg-blue-500/10 text-blue-600 dark:text-blue-400 flex items-center justify-center shrink-0">
                <ShoppingCart className="size-4" />
              </div>
              <div>
                <span className="text-[10px] font-bold text-zinc-500 uppercase tracking-wider block">
                  Total Orders
                </span>
                <span className="text-lg font-bold text-zinc-900 dark:text-zinc-100">
                  {liveStats.totalOrders} Orders
                </span>
              </div>
            </div>
          </div>

          {/* Payment Methods Breakdown */}
          <div className="p-4 rounded-xl bg-zinc-50/80 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <CreditCard className="size-4 text-zinc-600 dark:text-zinc-400" />
                <span className="text-xs font-bold text-zinc-800 dark:text-zinc-200">
                  Payment Methods Breakdown
                </span>
              </div>
              <span className="text-[11px] font-semibold text-zinc-500">
                {methodsList.length} Methods
              </span>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              {methodsList.map((m) => (
                <div
                  key={m.method}
                  className="p-2.5 rounded-lg bg-white dark:bg-zinc-800 border border-zinc-200/90 dark:border-zinc-700 flex items-center justify-between"
                >
                  <div className="flex items-center gap-2 min-w-0">
                    <div className="size-7 rounded-md bg-zinc-100 dark:bg-zinc-700/60 flex items-center justify-center shrink-0">
                      {getMethodIcon(m.method)}
                    </div>
                    <div className="truncate">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-200 block truncate">
                        {m.label}
                      </span>
                      <span className="text-[10px] text-zinc-400 block">
                        {m.count} {m.count === 1 ? "order" : "orders"}
                      </span>
                    </div>
                  </div>
                  <span className="text-xs font-bold text-zinc-900 dark:text-zinc-100 shrink-0 ml-2">
                    ${Number(m.amount).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Automated Cash Reconciliation */}
          <div className="p-4 rounded-xl bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 space-y-2.5">
            <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
              <span>Opening Cash (Float):</span>
              <span className="font-bold text-zinc-800 dark:text-zinc-200">${openingCash.toFixed(2)}</span>
            </div>
            <div className="flex items-center justify-between text-xs text-zinc-600 dark:text-zinc-300">
              <span>Cash Sales Collected:</span>
              <span className="font-bold text-zinc-800 dark:text-zinc-200">${cashSales.toFixed(2)}</span>
            </div>
            <div className="pt-2 border-t border-zinc-200 dark:border-zinc-700 flex items-center justify-between text-xs font-bold">
              <span className="text-zinc-800 dark:text-zinc-200">Expected Cash in Drawer:</span>
              <span className="text-zinc-900 dark:text-zinc-100 text-sm font-bold">
                ${expectedCashInDrawer.toFixed(2)}
              </span>
            </div>

            <div className="pt-2 space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300">
                  Counted closing balances
                </label>
                <span className="text-[10px] text-zinc-400">Prefills opening + sales</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {closingMethodRows.map((row) => {
                  const expected = Number(row.opening + row.sales);
                  const counted = Number(parseFloat(closingAmounts[row.method] || "0") || 0);
                  const diff = Number((counted - expected).toFixed(2));
                  return (
                    <div key={row.method} className="rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 p-2.5 space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100 truncate">{row.label}</span>
                        <span className="text-[10px] text-zinc-400 shrink-0">USD</span>
                      </div>
                      <div className="relative">
                        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400">$</span>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          value={closingAmounts[row.method] ?? ""}
                          onChange={(e) => {
                            setCountsEdited(true);
                            if (row.method === "cash") {
                              setCashEdited(true);
                              setClosingCash(e.target.value);
                            }
                            setClosingAmounts((prev) => ({ ...prev, [row.method]: e.target.value }));
                          }}
                          className="w-full h-9 pl-7 pr-3 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-900 text-xs font-bold text-zinc-800 dark:text-zinc-100 outline-none focus:border-primary"
                        />
                      </div>
                      <div className="flex items-center justify-between text-[10px] text-zinc-400">
                        <span>Expected ${expected.toFixed(2)}</span>
                        {diff !== 0 && (
                          <span className={diff > 0 ? "text-blue-600" : "text-rose-600"}>
                            {diff > 0 ? "+" : "-"}${Math.abs(diff).toFixed(2)}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Optional Notes */}
          <div className="space-y-1.5">
            <label className="text-xs font-semibold text-zinc-700 dark:text-zinc-300 flex items-center gap-1.5">
              <FileText className="size-3.5 text-zinc-400" />
              <span>Closing Notes (Optional)</span>
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Enter any closing notes or observations..."
              className="w-full p-2.5 rounded-lg border border-zinc-200 dark:border-zinc-700 bg-white dark:bg-zinc-800 text-xs text-zinc-800 dark:text-zinc-200 placeholder:text-zinc-400 outline-none focus:border-primary focus:ring-1 focus:ring-primary/20 transition-all resize-none"
            />
          </div>

          {/* Action buttons */}
          <div className="pt-2 flex items-center justify-end gap-2.5 border-t border-zinc-100 dark:border-zinc-800">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
              disabled={submitting}
              className="h-9 px-4 rounded-lg text-xs font-semibold cursor-pointer"
            >
              Cancel
            </Button>
            <Button
              type="submit"
              disabled={submitting}
              className="h-9 px-5 rounded-lg bg-primary hover:bg-primary/90 text-white text-xs font-bold transition-all flex items-center gap-2 cursor-pointer shadow-sm"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  <span>Closing Shift...</span>
                </>
              ) : (
                <>
                  <CheckCircle2 className="size-4" />
                  <span>Confirm & Close Shift</span>
                </>
              )}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  );
}
