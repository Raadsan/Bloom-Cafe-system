"use client";

import React, { useState, useEffect } from "react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Clock, Calendar, DollarSign, Store, Loader2, AlignLeft, RotateCcw } from "lucide-react";
import { formatTime } from "@/lib/tz";
import { usePosSession } from "@/context/PosSessionContext";
import { businessDateKey, addBusinessDays, getServerNow } from "@/lib/businessDay";
import { cn } from "@/lib/utils";
import api from "@/lib/api/axios";

const FALLBACK_OPENING_METHODS = [
  { method: "cash", label: "Cash" },
  { method: "evc_plus", label: "Merchant" },
  { method: "edahab", label: "eDahab" },
  { method: "premier_wallet", label: "Premier Wallet" },
];

interface PosSessionModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canDismiss?: boolean;
}

const formLabelClass = "text-xs font-medium text-[#1e293b] dark:text-zinc-200";
const formInputClass =
  "w-full px-3 py-2 bg-white dark:bg-[#161616] border border-zinc-200 dark:border-[#2a2a2a] rounded-lg outline-none focus:border-primary focus:ring-2 focus:ring-primary/10 text-sm font-medium dark:text-white placeholder:text-zinc-400 transition-all";

/** Returns "HH:MM" (24h) string for current cafe time in Africa/Mogadishu */
function cafeTimeNow(): string {
  try {
    const d = getServerNow();
    return d.toLocaleTimeString("en-GB", {
      timeZone: "Africa/Mogadishu",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    const now = new Date();
    return `${String(now.getHours()).padStart(2, "0")}:${String(now.getMinutes()).padStart(2, "0")}`;
  }
}

/** Converts "HH:MM" (24h) to full ISO string with +03:00 Somalia timezone offset */
function timeToISO(date: string, time: string, isNextDay = false): string {
  const targetDate = isNextDay ? addBusinessDays(date, 1) : date;
  return `${targetDate}T${time}:00+03:00`;
}

export default function PosSessionModal({
  open,
  onOpenChange,
  canDismiss = false,
}: PosSessionModalProps) {
  const { defaults, openSession, reopenable, reopenSession } = usePosSession();
  const [reopening, setReopening] = useState(false);

  const handleReopen = async () => {
    if (!reopenable || reopening) return;
    if (!window.confirm(`Ma hubtaa inaad dib u furto Session #${reopenable.id}?`)) return;
    setReopening(true);
    try {
      const ok = await reopenSession(reopenable.id);
      if (ok) onOpenChange(false);
    } finally {
      setReopening(false);
    }
  };

  const [sessionDate, setSessionDate] = useState(() => defaults?.sessionDate || businessDateKey());
  const [startTime, setStartTime] = useState<string>(() => cafeTimeNow());
  const [endTime, setEndTime] = useState<string>("04:00");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [paymentMethods, setPaymentMethods] = useState(FALLBACK_OPENING_METHODS);
  const [openingAmounts, setOpeningAmounts] = useState<Record<string, string>>({});

  useEffect(() => {
    if (open) {
      setSessionDate(defaults?.sessionDate || businessDateKey());
      setStartTime(cafeTimeNow());
      setEndTime("04:00");
      setNotes("");
      setOpeningAmounts({});
      api
        .get("/payment-methods")
        .then((res) => {
          const rows = (res.data?.data || []).filter((m: any) => m.is_active !== false);
          const mapped = rows.map((m: any) => ({
            method: String(m.code || m.name || "").toLowerCase(),
            label: String(m.name || m.code),
          })).filter((m: { method: string }) => m.method);
          const hasCash = mapped.some((m: { method: string }) => m.method === "cash");
          setPaymentMethods(mapped.length ? (hasCash ? mapped : [{ method: "cash", label: "Cash" }, ...mapped]) : FALLBACK_OPENING_METHODS);
        })
        .catch(() => setPaymentMethods(FALLBACK_OPENING_METHODS));
    }
  }, [open, defaults]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    try {
      const openingBalances = paymentMethods.map((m) => ({
        method: m.method,
        label: m.label,
        amount: Number(parseFloat(openingAmounts[m.method] || "0") || 0),
      }));
      const parsedCash = openingBalances.find((m) => m.method === "cash")?.amount || 0;
      const date = sessionDate || businessDateKey();
      const isEndNextDay = endTime <= startTime;
      const success = await openSession({
        sessionDate: date,
        startTime: timeToISO(date, startTime, false),
        endTime: timeToISO(date, endTime, isEndNextDay),
        openingCash: parsedCash,
        openingBalances,
        notes: notes.trim() || undefined,
      });

      if (success) {
        onOpenChange(false);
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !canDismiss) return;
        onOpenChange(next);
      }}
    >
      <DialogContent
        className="sm:max-w-[760px] max-h-[92vh] bg-white dark:bg-[#161616] border-none p-0 gap-0 overflow-hidden rounded-2xl shadow-xl flex flex-col"
        onInteractOutside={(e) => {
          if (!canDismiss) e.preventDefault();
        }}
        onEscapeKeyDown={(e) => {
          if (!canDismiss) e.preventDefault();
        }}
      >
        {/* Modal Header */}
        <div className="shrink-0 px-6 py-4 border-b border-zinc-100 dark:border-[#2a2a2a] bg-zinc-50/40 dark:bg-[#1a1a1a]">
          <DialogHeader className="space-y-0.5">
            <div className="flex items-center gap-2.5 mb-1">
              <div className="size-8 rounded-lg bg-primary/10 border border-primary/20 flex items-center justify-center">
                <Store className="size-4 text-primary" />
              </div>
              <DialogTitle className="text-lg font-semibold text-[#1e293b] dark:text-white">
                Open Daily Shift Session
              </DialogTitle>
            </div>
            <DialogDescription className="text-zinc-500 dark:text-zinc-400 text-xs">
              Configure shift details and opening balances for every payment method.
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-y-auto">
          <div className="px-6 py-5 space-y-4">

            {/* Reopen the last shift if it was closed by mistake (until its planned end time) */}
            {reopenable && (
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-200 bg-amber-50 dark:bg-amber-500/10 dark:border-amber-500/30 px-4 py-3">
                <div className="text-xs text-amber-900 dark:text-amber-200">
                  <p className="font-semibold">
                    Session #{reopenable.id} was closed at {formatTime(reopenable.closedAt)}
                    {reopenable.closedBy?.fullName ? ` by ${reopenable.closedBy.fullName}` : ""}.
                  </p>
                  <p className="mt-0.5 opacity-80">
                    Closed by mistake? You can reopen it until {formatTime(reopenable.plannedEndTime)}.
                  </p>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  onClick={handleReopen}
                  disabled={reopening}
                  className="h-9 rounded-lg border-amber-300 bg-white px-4 text-xs font-semibold gap-1.5"
                >
                  {reopening ? <Loader2 className="size-3.5 animate-spin" /> : <RotateCcw className="size-3.5" />}
                  Reopen #{reopenable.id}
                </Button>
              </div>
            )}

            {/* Session Date */}
            <div className="space-y-1">
              <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                <Calendar className="size-3.5 text-zinc-400" />
                Session Date *
              </label>
              <input
                type="date"
                value={sessionDate}
                onChange={(e) => setSessionDate(e.target.value)}
                required
                className={formInputClass}
              />
            </div>

            {/* Start Time & End Time */}
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                  <Clock className="size-3.5 text-zinc-400" />
                  Start Time *
                </label>
                <input
                  type="time"
                  value={startTime}
                  onChange={(e) => setStartTime(e.target.value)}
                  required
                  className={formInputClass}
                />
              </div>
              <div className="space-y-1">
                <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                  <Clock className="size-3.5 text-zinc-400" />
                  End Time
                </label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className={formInputClass}
                />
              </div>
            </div>

            {/* Opening balances for every payment method */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                  <DollarSign className="size-3.5 text-zinc-400" />
                  Opening Balance
                </label>
                <span className="text-[10px] text-zinc-400">Cash counted at the start of the shift</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {paymentMethods.map((m) => (
                  <div key={m.method} className="rounded-xl border border-zinc-200 dark:border-[#2a2a2a] bg-white dark:bg-[#161616] p-3 space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-semibold text-zinc-800 dark:text-zinc-100 truncate">{m.label}</span>
                      <span className="text-[10px] text-zinc-400 shrink-0">USD</span>
                    </div>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-bold text-zinc-400 pointer-events-none">$</span>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        placeholder="0.00"
                        value={openingAmounts[m.method] ?? ""}
                        onChange={(e) =>
                          setOpeningAmounts((prev) => ({ ...prev, [m.method]: e.target.value }))
                        }
                        className={cn(formInputClass, "pl-7 h-10")}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </div>

            {/* Notes */}
            <div className="space-y-1">
              <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                <AlignLeft className="size-3.5 text-zinc-400" />
                Shift Notes
                <span className="ml-auto text-[10px] text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-full font-medium">
                  Optional
                </span>
              </label>
              <textarea
                rows={2}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
                placeholder="Add optional notes for this shift session..."
                className={cn(formInputClass, "resize-none min-h-[64px]")}
              />
            </div>
          </div>

          {/* Footer */}
          <DialogFooter className="shrink-0 m-0 px-6 py-4 bg-zinc-50/50 dark:bg-[#1a1a1a] border-t border-zinc-100 dark:border-[#2a2a2a] flex sm:justify-end gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setOpeningAmounts({});
                setNotes("");
              }}
              disabled={submitting}
              className="h-9 px-5 text-sm font-medium rounded-lg"
            >
              Reset
            </Button>
            {canDismiss && (
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={submitting}
                className="h-9 px-5 text-sm font-medium rounded-lg"
              >
                Cancel
              </Button>
            )}
            <Button
              type="submit"
              disabled={submitting}
              className="h-9 px-6 bg-primary !text-white hover:bg-primary/90 rounded-lg text-sm font-semibold border-none flex items-center gap-2 cursor-pointer"
            >
              {submitting ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Opening Session...
                </>
              ) : (
                <>
                  <Store className="size-3.5" />
                  Open Session
                </>
              )}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
