"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import {
  CalendarRange,
  DollarSign,
  Percent,
  Printer,
  Receipt,
  RefreshCw,
  ShoppingBag,
  TrendingDown,
  TrendingUp,
  Wallet,
} from "lucide-react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { reportApi, MonthlyReport } from "@/lib/api/restaurant/reportApi";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";
import {
  chartAxisTick,
  chartPrimary,
  chartTooltipStyle,
  dashboardCardClass,
  dashboardPageClass,
  dashboardPageStyle,
  dashboardStatIconClass,
  dashboardTableBodyRowClass,
  dashboardTableCellClass,
  dashboardTableHeadClass,
  dashboardTableHeadRowClass,
  dashboardTableHeaderClass,
  pageHeaderTitleClass,
  pageHeaderWrapperClass,
} from "@/lib/dashboard-ui";
import { businessDateKey } from "@/lib/businessDay";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];

const money = (value: number) =>
  `$${(Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const count = (value: number) => (Number(value) || 0).toLocaleString();

function Section({ title, hint, children, className }: { title: string; hint?: string; children: React.ReactNode; className?: string }) {
  return (
    <div className={cn(dashboardCardClass, "p-5", className)}>
      <h2 className="text-sm font-bold text-foreground">{title}</h2>
      {hint && <p className="text-xs text-muted-foreground mt-0.5 mb-3">{hint}</p>}
      {!hint && <div className="mb-3" />}
      {children}
    </div>
  );
}

/** Small table used by the month breakdown sections. */
function MiniTable({ head, rows, empty = "No sales this month." }: { head: string[]; rows: React.ReactNode[][]; empty?: string }) {
  return (
    <div className="overflow-x-auto">
      <Table className="w-full">
        <TableHeader className={dashboardTableHeaderClass}>
          <TableRow className={dashboardTableHeadRowClass}>
            {head.map((h, i) => (
              <TableHead key={h} className={cn(dashboardTableHeadClass, i === 0 ? "text-left" : "text-right")}>{h}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          {rows.length === 0 ? (
            <TableRow>
              <TableCell colSpan={head.length} className="px-4 py-6 text-center text-xs text-muted-foreground">{empty}</TableCell>
            </TableRow>
          ) : rows.map((cells, r) => (
            <TableRow key={r} className={dashboardTableBodyRowClass}>
              {cells.map((cell, i) => (
                <TableCell key={i} className={cn(dashboardTableCellClass, "text-[13px]", i === 0 ? "text-left font-medium" : "text-right tabular-nums")}>{cell}</TableCell>
              ))}
            </TableRow>
          ))}
        </TableBody>
      </Table>
    </div>
  );
}

export default function MonthlyReportPage() {
  const today = businessDateKey();
  const currentYear = Number(today.slice(0, 4));
  const [year, setYear] = useState(currentYear);
  const [month, setMonth] = useState(Number(today.slice(5, 7)));
  const [data, setData] = useState<MonthlyReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const requestIdRef = useRef(0);

  const load = useCallback(async () => {
    const requestId = ++requestIdRef.current;
    setLoading(true);
    setError("");
    try {
      const res = await reportApi.getMonthlyReport({ year, month });
      if (requestId !== requestIdRef.current) return;
      if (res.success) setData(res.data);
      else setError("Could not load the monthly report.");
    } catch {
      if (requestId === requestIdRef.current) setError("Could not load the monthly report.");
    } finally {
      if (requestId === requestIdRef.current) setLoading(false);
    }
  }, [year, month]);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  const s = data?.summary;
  const growth = s?.growthVsPreviousMonth;
  const kpis = s ? [
    { label: "Gross Sales (incl. VAT)", value: money(s.grossSales), icon: DollarSign },
    { label: "Net Sales (excl. VAT)", value: money(s.netSales), icon: Wallet },
    { label: "VAT Collected", value: money(s.vat), icon: Percent },
    { label: "Orders", value: count(s.orders), icon: ShoppingBag },
    { label: "Average Order", value: money(s.averageOrder), icon: Receipt },
    { label: "Discounts Given", value: money(s.discount), icon: TrendingDown },
    { label: "Expenses (Accounting)", value: money(s.accountingExpenses), icon: TrendingDown },
    { label: "Net Profit (Accounting)", value: money(s.netProfit), icon: TrendingUp },
  ] : [];

  const years = Array.from({ length: 4 }, (_, i) => currentYear - i);
  const yt = data?.yearTotals;

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={pageHeaderWrapperClass}>
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
          <div>
            <h1 className={pageHeaderTitleClass}>Monthly Report</h1>
            <p className="text-xs text-muted-foreground mt-1">
              Sales = served/completed and paid orders, by business day. Profit and expenses come from Accounting.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 trezo-card p-2 w-fit print:hidden">
            <CalendarRange className="size-4 text-muted-foreground ml-1" />
            <select
              value={month}
              onChange={(e) => setMonth(Number(e.target.value))}
              className="h-9 px-2 border border-border rounded-md bg-transparent text-sm font-semibold text-foreground cursor-pointer"
            >
              {MONTHS.map((name, i) => <option key={name} value={i + 1}>{name}</option>)}
            </select>
            <select
              value={year}
              onChange={(e) => setYear(Number(e.target.value))}
              className="h-9 px-2 border border-border rounded-md bg-transparent text-sm font-semibold text-foreground cursor-pointer"
            >
              {years.map((y) => <option key={y} value={y}>{y}</option>)}
            </select>
            <Button type="button" variant="outline" onClick={() => window.print()} className="h-9 px-3 text-xs font-bold gap-1.5">
              <Printer className="size-3.5" /> Print
            </Button>
            <Button
              type="button"
              onClick={load}
              disabled={loading}
              className="bg-primary !text-white hover:bg-primary/90 h-9 px-4 rounded-lg text-xs font-bold gap-1.5"
            >
              <RefreshCw className={cn("size-3.5", loading && "animate-spin")} />
              {loading ? "Loading..." : "Refresh"}
            </Button>
          </div>
        </div>
      </div>

      {error && <div className="mx-4 mb-4 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{error}</div>}

      <div className="px-4 space-y-4 pb-10">
        <div className="flex flex-wrap items-baseline gap-3">
          <h2 className="text-lg font-bold text-foreground">{MONTHS[month - 1]} {year}</h2>
          {growth != null && (
            <span className={cn("text-xs font-semibold", growth >= 0 ? "text-emerald-600" : "text-rose-600")}>
              {growth >= 0 ? "▲" : "▼"} {Math.abs(growth).toFixed(1)}% sales vs previous month
            </span>
          )}
          {s && s.cancelledOrders > 0 && (
            <span className="text-xs text-muted-foreground">
              {count(s.cancelledOrders)} cancelled ({money(s.cancelledAmount)}, not counted)
            </span>
          )}
        </div>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          {(loading && !data ? Array.from({ length: 8 }) : kpis).map((k, i) => {
            const item = k as (typeof kpis)[number] | undefined;
            return (
              <div key={item?.label || i} className={cn(dashboardCardClass, "p-4")}>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-muted-foreground">{item?.label || " "}</span>
                  {item && <span className={dashboardStatIconClass(i)}><item.icon className="size-4" /></span>}
                </div>
                <div className="mt-2 text-xl font-bold tabular-nums text-foreground">{item ? item.value : "…"}</div>
              </div>
            );
          })}
        </div>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Section title={`Sales by month – ${year}`} hint="Gross sales (incl. VAT) per month. Pick a month above to see its details.">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={data?.months || []}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="label" tick={chartAxisTick} />
                  <YAxis tick={chartAxisTick} />
                  <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => money(Number(v))} />
                  <Bar dataKey="grossSales" name="Sales" fill={chartPrimary} radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Section>
          <Section title={`Daily sales – ${MONTHS[month - 1]}`} hint="Gross sales per business day.">
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={(data?.days || []).map((d) => ({ ...d, day: d.date.slice(8) }))}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#eee" />
                  <XAxis dataKey="day" tick={chartAxisTick} />
                  <YAxis tick={chartAxisTick} />
                  <Tooltip contentStyle={chartTooltipStyle} formatter={(v) => money(Number(v))} labelFormatter={(d) => `Day ${d}`} />
                  <Bar dataKey="grossSales" name="Sales" fill={chartPrimary} radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </Section>
        </div>

        <Section title={`Year ${year} – month by month`} hint="Sales from the POS and income/expenses/profit from Accounting, side by side.">
          <MiniTable
            head={["Month", "Orders", "Gross Sales", "VAT", "Discount", "Net Sales", "Avg Order", "Acc. Income", "Expenses", "Net Profit"]}
            rows={[
              ...(data?.months || [])
                .filter((m) => m.orders || m.accountingIncome || m.accountingExpenses)
                .map((m) => [
                  <button key="m" type="button" onClick={() => setMonth(m.month)} className={cn("hover:underline", m.month === month && "font-bold text-primary")}>
                    {MONTHS[m.month - 1]}
                  </button>,
                  count(m.orders), money(m.grossSales), money(m.vat), money(m.discount), money(m.netSales),
                  money(m.averageOrder), money(m.accountingIncome), money(m.accountingExpenses), money(m.netProfit),
                ]),
              ...(yt && yt.orders ? [[
                <b key="t">Total {year}</b>, <b key="o">{count(yt.orders)}</b>, <b key="g">{money(yt.grossSales)}</b>,
                <b key="v">{money(yt.vat)}</b>, <b key="d">{money(yt.discount)}</b>, <b key="n">{money(yt.netSales)}</b>,
                <b key="a">{money(yt.averageOrder)}</b>, <b key="i">{money(yt.accountingIncome)}</b>,
                <b key="e">{money(yt.accountingExpenses)}</b>, <b key="p">{money(yt.netProfit)}</b>,
              ]] : []),
            ]}
            empty={`No sales in ${year}.`}
          />
        </Section>

        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <Section title="Payment methods" hint={`How ${MONTHS[month - 1]} sales were paid.`}>
            <MiniTable
              head={["Method", "Orders", "Amount", "Share"]}
              rows={(data?.paymentMethods || []).map((p) => [p.label, count(p.orders), money(p.amount), `${p.share.toFixed(1)}%`])}
            />
          </Section>
          <Section title="Order types" hint="Dine in, takeaway and delivery.">
            <MiniTable
              head={["Type", "Orders", "Amount", "Share"]}
              rows={(data?.orderTypes || []).map((t) => [
                <span key="t" className="capitalize">{t.type.replace("-", " ")}</span>, count(t.orders), money(t.amount), `${t.share.toFixed(1)}%`,
              ])}
            />
          </Section>
          <Section title="Top 10 items" hint="Most sold items by quantity (line price before order discounts).">
            <MiniTable
              head={["Item", "Category", "Qty", "Amount"]}
              rows={(data?.topItems || []).map((it) => [it.name, <span key="c" className="capitalize">{it.category}</span>, count(it.quantity), money(it.amount)])}
            />
          </Section>
          <Section title="Sales by category" hint="Items sold per category (line price before order discounts).">
            <MiniTable
              head={["Category", "Qty", "Amount"]}
              rows={(data?.categories || []).map((c) => [<span key="c" className="capitalize">{c.name}</span>, count(c.quantity), money(c.amount)])}
            />
          </Section>
          <Section title="Sales by staff" hint="Who took the orders this month.">
            <MiniTable
              head={["Staff", "Orders", "Amount"]}
              rows={(data?.staff || []).map((st) => [st.name, count(st.orders), money(st.amount)])}
            />
          </Section>
          <Section title="Daily breakdown" hint="Every business day of the month.">
            <div className="max-h-[360px] overflow-y-auto">
              <MiniTable
                head={["Day", "Orders", "Gross Sales", "VAT"]}
                rows={(data?.days || []).map((d) => [d.date, count(d.orders), money(d.grossSales), money(d.vat)])}
              />
            </div>
          </Section>
        </div>
      </div>
    </div>
  );
}
