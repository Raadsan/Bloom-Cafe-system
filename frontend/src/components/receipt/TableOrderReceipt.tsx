"use client";

import { useEffect, useState } from "react";
import { ArrowLeft, CheckCircle2, Loader2, Printer } from "lucide-react";
import { ReceiptHeader } from "@/components/receipt/ReceiptBody";
import { receiptSettingsApi, ReceiptSettings } from "@/lib/api/restaurant/receiptSettingsApi";
import {
  paymentStatusLabel,
  tableOrderApi,
  tableOrderLabel,
  TableOrderView,
} from "@/lib/api/restaurant/tableOrderApi";
import { formatDate, formatTime } from "@/lib/tz";

const money = (n: number) => `$${(Number(n) || 0).toFixed(2)}`;

/**
 * Customer receipt for a QR table order. Loads that one order with its unguessable token
 * and uses the cafe's receipt settings (name, logo, address, phones, footer).
 * "Print / Save as PDF" uses the browser print dialog; only the receipt is printed.
 */
export default function TableOrderReceipt({
  orderId,
  token,
  onBack,
}: {
  orderId: number;
  token: string;
  onBack: () => void;
}) {
  const [order, setOrder] = useState<TableOrderView | null>(null);
  const [settings, setSettings] = useState<ReceiptSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    tableOrderApi
      .getReceipt(orderId, token)
      .then((data) => {
        if (!alive) return;
        setOrder(data);
        setError(null);
      })
      .catch(() => {
        if (alive) setError("Could not load your receipt. Please try again.");
      });
    receiptSettingsApi
      .getSettings()
      .then((data) => {
        if (alive) setSettings(data);
      })
      .catch(() => {
        /* receipt still works with the default cafe name */
      });
    return () => {
      alive = false;
    };
  }, [orderId, token, attempt]);

  const paid = order?.payment?.status?.toLowerCase() === "paid";

  return (
    <div className="min-h-screen bg-[#faf8f5] print:bg-white text-zinc-900">
      <div className="print:hidden sticky top-0 z-10 bg-white/95 backdrop-blur border-b border-zinc-200/70 px-[max(1rem,calc((100%-42rem)/2))] pt-[max(0.75rem,env(safe-area-inset-top))] pb-3 flex items-center gap-3">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to menu"
          className="size-9 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-600 shrink-0"
        >
          <ArrowLeft className="size-5" />
        </button>
        <div className="min-w-0 flex-1">
          <h1 className="text-lg font-black leading-tight">Your receipt</h1>
          <p className="text-xs text-zinc-500">Order #{orderId}</p>
        </div>
      </div>

      <div className="max-w-md mx-auto px-4 py-5 print:p-0 print:max-w-none">
        <div className="print:hidden mb-4 rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
          <CheckCircle2 className="size-5 text-emerald-600 shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-bold text-emerald-800">Order sent to the kitchen</p>
            <p className="text-xs text-emerald-700 mt-0.5">
              {!order || paid ? "Keep this receipt." : "Keep this receipt. Our staff will confirm your payment."}
            </p>
          </div>
        </div>

        {error ? (
          <div className="rounded-2xl bg-red-50 border border-red-100 p-4 text-sm text-red-700">
            {error}
            <button type="button" onClick={() => setAttempt((n) => n + 1)} className="block mt-2 font-bold underline">
              Try again
            </button>
          </div>
        ) : !order ? (
          <div className="py-16 flex justify-center">
            <Loader2 className="size-6 animate-spin text-[#5b1017]" />
          </div>
        ) : (
          <article
            id="table-receipt"
            className="bg-white rounded-2xl shadow-sm border border-zinc-100 px-5 py-5 font-mono text-[12px] print:shadow-none print:border-0 print:rounded-none"
          >
            <ReceiptHeader settings={settings} />

            <div className="text-center my-3">
              <p className="text-[10px] uppercase tracking-widest text-zinc-500">Order</p>
              <p className="text-4xl font-light tracking-wider">{order.id}</p>
            </div>

            <div className="space-y-0.5 text-[11px] text-zinc-700">
              <Line label="Table" value={tableOrderLabel(order)} />
              <Line label="Date" value={formatDate(order.createdAt)} />
              <Line label="Time" value={formatTime(order.createdAt)} />
              <Line label="Type" value="Dine-in (QR menu)" />
            </div>

            <Rule />
            <div className="flex justify-between text-[10px] font-bold uppercase text-zinc-600">
              <span>Item</span>
              <span>Total</span>
            </div>
            <Rule />
            <ul className="space-y-1.5">
              {order.items.map((i) => (
                <li key={i.id}>
                  <div className="flex justify-between gap-3">
                    <span>
                      {i.quantity}× <span className="font-semibold">{i.name}</span>
                      <span className="text-zinc-500"> @ {money(i.unitPrice)}</span>
                    </span>
                    <span className="font-semibold tabular-nums">{money(i.unitPrice * i.quantity)}</span>
                  </div>
                  {i.note && <p className="pl-5 text-[11px] italic text-zinc-600">Note: {i.note}</p>}
                </li>
              ))}
            </ul>

            <Rule />
            <div className="space-y-0.5">
              <Line label="Subtotal" value={money(order.subTotal)} />
              <Line label="VAT" value={money(order.taxAmount)} />
              <div className="flex justify-between pt-1 text-[15px] font-black">
                <span>TOTAL</span>
                <span className="tabular-nums">{money(order.total)}</span>
              </div>
            </div>

            <Rule />
            <div className="space-y-0.5">
              <Line label="Payment method" value={order.payment?.method || "—"} />
              <div className="flex justify-between">
                <span>Payment status</span>
                <span className={paid ? "font-bold text-emerald-700" : "font-bold text-amber-700"}>
                  {paymentStatusLabel(order.payment?.status)}
                </span>
              </div>
            </div>

            {settings?.footerText && (
              <p className="mt-4 text-center text-[10px] text-zinc-500 whitespace-pre-line">{settings.footerText}</p>
            )}
            <p className="mt-3 text-center text-[10px] uppercase tracking-[0.25em] text-zinc-400">Thank you</p>
          </article>
        )}

        <div className="print:hidden mt-5 space-y-2.5 pb-[max(1rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            onClick={() => window.print()}
            disabled={!order}
            className="w-full py-3.5 rounded-xl text-white font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
            style={{ backgroundColor: "#5b1017" }}
          >
            <Printer className="size-4" />
            Print / Save as PDF
          </button>
          <button
            type="button"
            onClick={onBack}
            className="w-full py-3.5 rounded-xl border border-zinc-200 bg-white font-bold text-zinc-700"
          >
            Back to menu
          </button>
        </div>
      </div>
    </div>
  );
}

function Line({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between gap-3">
      <span>{label}</span>
      <span className="text-right tabular-nums">{value}</span>
    </div>
  );
}

function Rule() {
  return <div aria-hidden className="my-2 border-t border-dashed border-zinc-300" />;
}
