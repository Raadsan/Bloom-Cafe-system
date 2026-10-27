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
import { Clock, Calendar, DollarSign, Store, Loader2, AlignLeft } from "lucide-react";
import { usePosSession } from "@/context/PosSessionContext";
import { businessDateKey, addBusinessDays, getServerNow } from "@/lib/businessDay";
import { cn } from "@/lib/utils";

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
  const { defaults, openSession } = usePosSession();

  const [sessionDate, setSessionDate] = useState(() => defaults?.sessionDate || businessDateKey());
  const [startTime, setStartTime] = useState<string>(() => cafeTimeNow());
  const [endTime, setEndTime] = useState<string>("04:00");
  const [openingCash, setOpeningCash] = useState<string>("");
  const [notes, setNotes] = useState("");
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (open) {
      setSessionDate(defaults?.sessionDate || businessDateKey());
      setStartTime(cafeTimeNow());
      setEndTime("04:00");
      setOpeningCash("");
      setNotes("");
    }
  }, [open, defaults]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setSubmitting(true);
    try {
      const parsedCash = openingCash.trim() !== "" ? parseFloat(openingCash) : 0;
      const date = sessionDate || businessDateKey();
      const isEndNextDay = endTime <= startTime;
      const success = await openSession({
        sessionDate: date,
        startTime: timeToISO(date, startTime, false),
        endTime: timeToISO(date, endTime, isEndNextDay),
        openingCash: isNaN(parsedCash) ? 0 : parsedCash,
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
        className="sm:max-w-[520px] max-h-[92vh] bg-white dark:bg-[#161616] border-none p-0 gap-0 overflow-hidden rounded-2xl shadow-xl flex flex-col"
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
              Configure your shift details and opening cash to start accepting orders.
            </DialogDescription>
          </DialogHeader>
        </div>

        {/* Form Body */}
        <form onSubmit={handleSubmit} className="flex-1 min-h-0 flex flex-col overflow-y-auto">
          <div className="px-6 py-5 space-y-4">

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
                  <span>End Time</span>
                  {endTime <= startTime ? (
                    <span className="ml-auto text-[10px] text-amber-700 dark:text-amber-400 font-semibold bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 px-1.5 py-0.5 rounded">
                      Maalinta Xigta (+1 Maalin)
                    </span>
                  ) : (
                    <span className="ml-auto text-[10px] text-primary font-medium bg-primary/8 px-1.5 py-0.5 rounded">
                      Auto 4:00 AM
                    </span>
                  )}
                </label>
                <input
                  type="time"
                  value={endTime}
                  onChange={(e) => setEndTime(e.target.value)}
                  className={formInputClass}
                />
              </div>
            </div>

            {/* Opening Cash */}
            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className={cn(formLabelClass, "flex items-center gap-1.5")}>
                  <DollarSign className="size-3.5 text-zinc-400" />
                  Starting Cash / Float
                </label>
                <span className="text-[10px] text-zinc-400 bg-zinc-100 dark:bg-zinc-800 px-2 py-0.5 rounded-full font-medium">
                  Optional
                </span>
              </div>
              <div className="relative">
                <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-bold text-zinc-400 pointer-events-none">
                  $
                </span>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  placeholder="0.00"
                  value={openingCash}
                  onChange={(e) => setOpeningCash(e.target.value)}
                  className={cn(formInputClass, "pl-7")}
                />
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
