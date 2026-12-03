"use client";

import React, { createContext, useContext, useState, useEffect, useCallback } from "react";
import { posSessionApi, PosSession, OpenSessionPayload, CloseSessionPayload, ReopenableSession } from "@/lib/api/restaurant/posSessionApi";
import { onDebouncedEvent, ORDERS_CHANGED, POS_SESSION_CHANGED, POS_SOFT_REFRESH, dispatchPosSessionChanged } from "@/lib/live-updates";
import { useToast } from "@/components/ui/toast";

interface PosSessionContextValue {
  currentSession: PosSession | null;
  active: boolean;
  loading: boolean;
  defaults: {
    sessionDate: string;
    startTime: string;
    endTime: string;
  } | null;
  openSessionModalOpen: boolean;
  setOpenSessionModalOpen: (open: boolean) => void;
  closeSessionModalOpen: boolean;
  setCloseSessionModalOpen: (open: boolean) => void;
  refreshSession: () => Promise<void>;
  openSession: (payload: OpenSessionPayload) => Promise<boolean>;
  closeSession: (payload: CloseSessionPayload) => Promise<boolean>;
  /** Last closed shift that can still be reopened (before its planned end time). */
  reopenable: ReopenableSession | null;
  reopenSession: (id: number) => Promise<boolean>;
}

const PosSessionContext = createContext<PosSessionContextValue | null>(null);

export function PosSessionProvider({ children }: { children: React.ReactNode }) {
  const [currentSession, setCurrentSession] = useState<PosSession | null>(null);
  const [active, setActive] = useState(false);
  const [defaults, setDefaults] = useState<{ sessionDate: string; startTime: string; endTime: string } | null>(null);
  const [loading, setLoading] = useState(true);
  const [reopenable, setReopenable] = useState<ReopenableSession | null>(null);
  const [openSessionModalOpen, setOpenSessionModalOpen] = useState(false);
  const [closeSessionModalOpen, setCloseSessionModalOpen] = useState(false);
  const { showToast } = useToast();

  const fetchCurrentSession = useCallback(async (isSilent = false) => {
    if (!isSilent) setLoading(true);
    try {
      const res = await posSessionApi.getCurrentSession();
      if (res && res.success) {
        setActive(Boolean(res.active));
        setCurrentSession(res.data || null);
        setReopenable(res.active ? null : res.reopenable || null);
        if (res.defaults) {
          setDefaults(res.defaults);
        }
      } else {
        setActive(false);
        setCurrentSession(null);
      }
    } catch (err: any) {
      // Keep the last known session on a temporary failure (e.g. DB blip);
      // the 60s refresh will pick it up again. Warn instead of error so the
      // dev overlay does not pop for a transient network problem.
      const status = err?.response?.status;
      const msg = err?.response?.data?.message || err?.message;
      console.warn(`[PosSessionContext] Could not fetch current session${status ? ` (${status})` : ""}: ${msg}`);
    } finally {
      if (!isSilent) setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchCurrentSession(false);

    // Refresh every 60 seconds (handles 4:00 AM auto-close)
    const interval = setInterval(() => {
      fetchCurrentSession(true);
    }, 60_000);

    const unsubSession = onDebouncedEvent(POS_SESSION_CHANGED, () => fetchCurrentSession(true), 300);
    const unsubOrders = onDebouncedEvent(ORDERS_CHANGED, () => fetchCurrentSession(true), 1000);
    const unsubSoft = onDebouncedEvent(POS_SOFT_REFRESH, () => fetchCurrentSession(true), 400);

    return () => {
      clearInterval(interval);
      unsubSession();
      unsubOrders();
      unsubSoft();
    };
  }, [fetchCurrentSession]);

  const openSession = async (payload: OpenSessionPayload): Promise<boolean> => {
    try {
      const res = await posSessionApi.openSession(payload);
      if (res.success) {
        showToast("Daily shift session opened successfully.", "success");
        await fetchCurrentSession(true);
        dispatchPosSessionChanged();
        setOpenSessionModalOpen(false);
        return true;
      }
      showToast(res.message || "Could not open session", "error");
      return false;
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Failed to open session";
      showToast(msg, "error");
      return false;
    }
  };

  const closeSession = async (payload: CloseSessionPayload): Promise<boolean> => {
    try {
      const res = await posSessionApi.closeSession(payload);
      if (res.success) {
        showToast("Shift session closed successfully.", "success");
        await fetchCurrentSession(true);
        dispatchPosSessionChanged();
        setCloseSessionModalOpen(false);
        return true;
      }
      showToast(res.message || "Could not close session", "error");
      return false;
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Failed to close session";
      showToast(msg, "error");
      return false;
    }
  };

  const reopenSession = async (id: number): Promise<boolean> => {
    try {
      const res = await posSessionApi.reopenSession(id);
      if (res.success) {
        showToast(res.message || `Session #${id} reopened.`, "success");
        await fetchCurrentSession(true);
        dispatchPosSessionChanged();
        setOpenSessionModalOpen(false);
        return true;
      }
      showToast(res.message || "Could not reopen session", "error");
      return false;
    } catch (err: any) {
      const msg = err.response?.data?.message || err.message || "Failed to reopen session";
      showToast(msg, "error");
      await fetchCurrentSession(true);
      return false;
    }
  };

  return (
    <PosSessionContext.Provider
      value={{
        currentSession,
        active,
        loading,
        defaults,
        openSessionModalOpen,
        setOpenSessionModalOpen,
        closeSessionModalOpen,
        setCloseSessionModalOpen,
        refreshSession: () => fetchCurrentSession(false),
        openSession,
        closeSession,
        reopenable,
        reopenSession,
      }}
    >
      {children}
    </PosSessionContext.Provider>
  );
}

export function usePosSession() {
  const ctx = useContext(PosSessionContext);
  if (!ctx) {
    throw new Error("usePosSession must be used within PosSessionProvider");
  }
  return ctx;
}
