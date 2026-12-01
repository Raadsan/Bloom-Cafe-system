"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { CheckCircle2, Clock, Loader2, QrCode, Wallet } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { cn } from "@/lib/utils";
import { formatTime } from "@/lib/tz";
import { orderApi } from "@/lib/api/restaurant/orderApi";
import { getApiErrorMessage } from "@/lib/api/axios";
import {
  paymentStatusLabel,
  tableOrderApi,
  tableOrderLabel,
  TableOrderView,
} from "@/lib/api/restaurant/tableOrderApi";
import {
  onDebouncedEvent,
  ORDERS_CHANGED,
  TABLE_ORDER_NEW,
  TABLE_ORDER_UPDATED,
} from "@/lib/live-updates";
import { playOrderReadyChime } from "@/lib/order-ready-sound";

const OPEN_STATUSES = new Set(["pending", "paid", "preparing", "ready"]);
const POLL_MS = 60_000;
const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;

/**
 * QR table orders on the POS: a header icon with a live count of orders not served yet,
 * a list of them, and a popup that opens on every new QR order.
 * "Served" uses the normal order-status endpoint (PATCH /orders/:id/status), so accounting
 * runs exactly as on the Orders page. Payments are never marked paid here.
 */
export default function PosTableOrders() {
  const [orders, setOrders] = useState<TableOrderView[]>([]);
  const [listOpen, setListOpen] = useState(false);
  const [popupOrder, setPopupOrder] = useState<TableOrderView | null>(null);
  const [servingId, setServingId] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const servedIds = useRef(new Set<number>());

  const refresh = useCallback(async () => {
    try {
      const rows = await tableOrderApi.getIncoming();
      setOrders(rows.filter((o) => !servedIds.current.has(o.id)));
    } catch {
      /* keep the last list: POS keeps working if this fails */
    }
  }, []);

  useEffect(() => {
    const first = window.setTimeout(refresh, 1000);
    const poll = window.setInterval(refresh, POLL_MS);

    const onNew = (e: Event) => {
      const order = (e as CustomEvent<TableOrderView>).detail;
      if (!order?.id) return;
      setOrders((prev) => [order, ...prev.filter((o) => o.id !== order.id)]);
      setPopupOrder(order);
      setError(null);
      playOrderReadyChime();
    };

    const onUpdated = (e: Event) => {
      const { id, status } = (e as CustomEvent<{ id: number; status: string }>).detail || {};
      if (!id || OPEN_STATUSES.has(String(status))) return;
      setOrders((prev) => prev.filter((o) => o.id !== id));
      setPopupOrder((cur) => (cur?.id === id ? null : cur));
    };

    window.addEventListener(TABLE_ORDER_NEW, onNew);
    window.addEventListener(TABLE_ORDER_UPDATED, onUpdated);
    const removeOrders = onDebouncedEvent(ORDERS_CHANGED, refresh, 1500);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(poll);
      window.removeEventListener(TABLE_ORDER_NEW, onNew);
      window.removeEventListener(TABLE_ORDER_UPDATED, onUpdated);
      removeOrders();
    };
  }, [refresh]);

  const markServed = async (order: TableOrderView) => {
    setServingId(order.id);
    setError(null);
    try {
      await orderApi.updateStatus(order.id, "served");
      servedIds.current.add(order.id);
      setOrders((prev) => prev.filter((o) => o.id !== order.id));
      setPopupOrder((cur) => (cur?.id === order.id ? null : cur));
    } catch (err) {
      setError(getApiErrorMessage(err, "Could not mark the order as served."));
    } finally {
      setServingId(null);
    }
  };

  const count = orders.length;

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setListOpen(true);
          refresh();
        }}
        className="relative size-9 rounded-lg text-zinc-500 hover:bg-zinc-100 hover:text-primary flex items-center justify-center transition-colors"
        title="QR table orders"
        aria-label={`QR table orders, ${count} waiting`}
      >
        <QrCode className="size-[18px]" />
        {count > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-amber-500 text-white text-[9px] font-black flex items-center justify-center border-2 border-white shadow-sm tabular-nums">
            {count > 99 ? "99+" : count}
          </span>
        )}
      </button>

      {/* Incoming list */}
      <Dialog open={listOpen && !popupOrder} onOpenChange={setListOpen}>
        <DialogContent className="max-w-lg p-0 gap-0 overflow-hidden">
          <DialogHeader className="px-5 pt-5 pb-3 border-b">
            <DialogTitle className="flex items-center gap-2">
              <QrCode className="size-5 text-primary" />
              QR table orders
            </DialogTitle>
            <DialogDescription>
              {count === 0 ? "No table orders waiting." : `${count} waiting to be served`}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[60vh] overflow-y-auto p-3 space-y-2 bg-zinc-50">
            {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
            {count === 0 ? (
              <p className="py-10 text-center text-sm text-zinc-400">New QR orders will appear here.</p>
            ) : (
              orders.map((o) => (
                <div key={o.id} className="rounded-xl border bg-white p-3 shadow-sm">
                  <button
                    type="button"
                    onClick={() => setPopupOrder(o)}
                    className="w-full text-left"
                    title="Open details"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-bold text-zinc-900">
                        {tableOrderLabel(o)} <span className="font-medium text-zinc-400">· #{o.id}</span>
                      </p>
                      <span className="text-sm font-bold tabular-nums text-primary">{money(o.total)}</span>
                    </div>
                    <p className="mt-1 text-xs text-zinc-500 line-clamp-2">
                      {o.items.map((i) => `${i.quantity}× ${i.name}`).join(", ")}
                    </p>
                    <div className="mt-2 flex flex-wrap items-center gap-1.5 text-[11px]">
                      <span className="inline-flex items-center gap-1 text-zinc-500">
                        <Clock className="size-3" /> {formatTime(o.createdAt)}
                      </span>
                      <PaymentBadge order={o} />
                      <StatusBadge status={o.status} />
                    </div>
                  </button>
                  <div className="mt-3 flex justify-end">
                    <button
                      type="button"
                      onClick={() => markServed(o)}
                      disabled={servingId === o.id}
                      className="h-8 px-3 rounded-md bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 hover:bg-emerald-700 disabled:opacity-60"
                    >
                      {servingId === o.id ? <Loader2 className="size-3.5 animate-spin" /> : <CheckCircle2 className="size-3.5" />}
                      Served
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>

      {/* Detail popup: opens automatically on a new QR order, or from the list */}
      <Dialog open={!!popupOrder} onOpenChange={(open) => !open && setPopupOrder(null)}>
        <DialogContent className="max-w-md p-0 gap-0 overflow-hidden">
          {popupOrder && (
            <>
              <DialogHeader className="px-5 pt-5 pb-4 border-b bg-primary/5">
                <p className="text-[11px] font-bold uppercase tracking-widest text-primary">New QR table order</p>
                <DialogTitle className="text-2xl font-black">{tableOrderLabel(popupOrder)}</DialogTitle>
                <DialogDescription className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span>Order #{popupOrder.id}</span>
                  <span>·</span>
                  <span className="inline-flex items-center gap-1"><Clock className="size-3" /> {formatTime(popupOrder.createdAt)}</span>
                </DialogDescription>
              </DialogHeader>

              <div className="px-5 py-4 space-y-4 max-h-[55vh] overflow-y-auto">
                <div className="flex flex-wrap items-center gap-2 text-sm">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-zinc-700">
                    <Wallet className="size-4 text-zinc-400" />
                    {popupOrder.payment?.method || "—"}
                  </span>
                  <PaymentBadge order={popupOrder} />
                </div>

                <ul className="divide-y rounded-xl border">
                  {popupOrder.items.map((i) => (
                    <li key={i.id} className="px-3 py-2.5">
                      <div className="flex items-start justify-between gap-3 text-sm">
                        <span className="font-semibold">
                          <span className="tabular-nums text-primary">{i.quantity}×</span> {i.name}
                        </span>
                        <span className="tabular-nums text-zinc-600">{money(i.unitPrice * i.quantity)}</span>
                      </div>
                      {i.note && (
                        <p className="mt-1 rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">
                          Note: {i.note}
                        </p>
                      )}
                    </li>
                  ))}
                </ul>

                <div className="space-y-1 text-sm">
                  <div className="flex justify-between text-zinc-500"><span>Subtotal</span><span className="tabular-nums">{money(popupOrder.subTotal)}</span></div>
                  <div className="flex justify-between text-zinc-500"><span>VAT</span><span className="tabular-nums">{money(popupOrder.taxAmount)}</span></div>
                  <div className="flex justify-between pt-1 text-base font-black"><span>Total</span><span className="tabular-nums text-primary">{money(popupOrder.total)}</span></div>
                </div>

                {error && <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>}
              </div>

              <div className="flex gap-2 border-t px-5 py-4">
                <button
                  type="button"
                  onClick={() => setPopupOrder(null)}
                  className="flex-1 h-11 rounded-lg border border-zinc-200 bg-white font-bold text-zinc-700 hover:bg-zinc-50"
                >
                  Wait
                </button>
                <button
                  type="button"
                  onClick={() => markServed(popupOrder)}
                  disabled={servingId === popupOrder.id}
                  className="flex-1 h-11 rounded-lg bg-emerald-600 font-bold text-white hover:bg-emerald-700 disabled:opacity-60 inline-flex items-center justify-center gap-2"
                >
                  {servingId === popupOrder.id ? <Loader2 className="size-4 animate-spin" /> : <CheckCircle2 className="size-4" />}
                  Served
                </button>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}

function PaymentBadge({ order }: { order: TableOrderView }) {
  const paid = order.payment?.status?.toLowerCase() === "paid";
  return (
    <span
      className={cn(
        "inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-bold",
        paid ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"
      )}
    >
      {paymentStatusLabel(order.payment?.status)}
    </span>
  );
}

function StatusBadge({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-zinc-100 px-2 py-0.5 text-[11px] font-semibold capitalize text-zinc-600">
      {status}
    </span>
  );
}
