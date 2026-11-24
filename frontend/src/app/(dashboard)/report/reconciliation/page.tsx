"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlertTriangle,
  BookCheck,
  CheckCircle2,
  ChefHat,
  HandCoins,
  RefreshCw,
  Scale,
  Store,
  UploadCloud,
  XCircle,
} from "lucide-react";
import {
  reportApi,
  ReconciliationIssueGroup,
  ReconciliationReport,
} from "@/lib/api/restaurant/reportApi";
import { Button } from "@/components/ui/button";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { useToast } from "@/components/ui/toast";
import { cn } from "@/lib/utils";
import {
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
import { addBusinessDays, businessDateKey } from "@/lib/businessDay";

type IssueKey = "failed" | "notPosted" | "unpaidServed" | "paidNotServed";

const money = (value: number) =>
  `$${(Number(value) || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

const ISSUE_TABS: { key: IssueKey; label: string; hint: string; icon: React.ElementType; tone: string }[] = [
  {
    key: "failed",
    label: "Accounting failed",
    hint: "Served + paid, laakiin posting-ku wuu fashilmay. Eeg sababta (Reason), hagaaji config-ka, kadib riix “Post to accounting”.",
    icon: XCircle,
    tone: "text-rose-600",
  },
  {
    key: "notPosted",
    label: "Not yet posted",
    hint: "Iib dhab ah (served + paid) oo aan weli accounting gelin. Riix “Post to accounting”.",
    icon: UploadCloud,
    tone: "text-amber-600",
  },
  {
    key: "unpaidServed",
    label: "Served – not paid",
    hint: "Cunto la bixiyay laakiin lacag lama qaban. Revenue looma tiriyo, accounting-na ma galo ilaa lacagta la qaado.",
    icon: HandCoins,
    tone: "text-orange-600",
  },
  {
    key: "paidNotServed",
    label: "Paid – not served",
    hint: "Lacag waa la qaaday laakiin order-ku weli jikada ayuu ku jiraa. Marka la served-gareeyo ayuu iib noqonayaa.",
    icon: ChefHat,
    tone: "text-sky-600",
  },
];

function monthStart(key: string) {
  return `${key.slice(0, 7)}-01`;
}

function lastMonthRange(key: string) {
  const firstThisMonth = monthStart(key);
  const lastPrev = addBusinessDays(firstThisMonth, -1);
  return { from: monthStart(lastPrev), to: lastPrev };
}

export default function ReconciliationReportPage() {
  const { showToast } = useToast();
  const today = businessDateKey();
  const [from, setFrom] = useState(monthStart(today));
  const [to, setTo] = useState(today);
  const [report, setReport] = useState<ReconciliationReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<IssueKey>("failed");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await reportApi.getReconciliationReport({ startDate: from, endDate: to });
      setReport(res.data);
      const firstWithIssues = ISSUE_TABS.find((t) => res.data.issues[t.key].count > 0);
      if (firstWithIssues) setTab(firstWithIssues.key);
    } catch {
      setError("Report-ka lama soo saari karo. Hubi internet-ka ama server-ka.");
    } finally {
      setLoading(false);
    }
  }, [from, to]);

  useEffect(() => {
    load();
  }, [load]);

  const pendingToPost = (report?.issues.failed.count || 0) + (report?.issues.notPosted.count || 0);

  const postPending = async () => {
    setPosting(true);
    try {
      const res = await reportApi.postPendingSalesToAccounting({ startDate: from, endDate: to });
      const { posted, failed } = res.data;
      showToast(
        failed ? `${posted} order ayaa la post-gareeyay, ${failed} ayaa weli fashilmay – eeg sababta.` : `${posted} order ayaa accounting la geliyay.`,
        failed ? "error" : "success"
      );
      await load();
    } catch {
      showToast("Posting-ku wuu fashilmay.", "error");
    } finally {
      setPosting(false);
    }
  };

  const presets = useMemo(
    () => [
      { label: "Today", range: { from: today, to: today } },
      { label: "Last 7 days", range: { from: addBusinessDays(today, -6), to: today } },
      { label: "This month", range: { from: monthStart(today), to: today } },
      { label: "Last month", range: lastMonthRange(today) },
    ],
    [today]
  );

  const activeIssue: ReconciliationIssueGroup | null = report ? report.issues[tab] : null;
  const activeTab = ISSUE_TABS.find((t) => t.key === tab)!;

  return (
    <div className={dashboardPageClass} style={dashboardPageStyle}>
      <div className={cn(pageHeaderWrapperClass, "flex flex-col gap-4 md:flex-row md:items-end md:justify-between")}>
        <div>
          <h1 className={pageHeaderTitleClass}>Sales vs Accounting</h1>
          <p className="mt-1 text-sm text-zinc-500 dark:text-white/70">
            Iibka restaurant-ka (served + paid) iyo waxa accounting-ka galay, maalin-maalin.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {presets.map((p) => (
            <Button
              key={p.label}
              variant={p.range.from === from && p.range.to === to ? "default" : "outline"}
              size="sm"
              onClick={() => {
                setFrom(p.range.from);
                setTo(p.range.to);
              }}
            >
              {p.label}
            </Button>
          ))}
          <input
            type="date"
            value={from}
            max={to}
            onChange={(e) => e.target.value && setFrom(e.target.value)}
            className="h-9 rounded-md border border-zinc-200 bg-white px-2 text-sm dark:border-[#2a2a2a] dark:bg-[#161616] dark:text-white"
            aria-label="From date"
          />
          <input
            type="date"
            value={to}
            min={from}
            onChange={(e) => e.target.value && setTo(e.target.value)}
            className="h-9 rounded-md border border-zinc-200 bg-white px-2 text-sm dark:border-[#2a2a2a] dark:bg-[#161616] dark:text-white"
            aria-label="To date"
          />
          <Button variant="outline" size="sm" onClick={load} disabled={loading} title="Refresh">
            <RefreshCw className={cn("size-4", loading && "animate-spin")} />
          </Button>
        </div>
      </div>

      <div className="space-y-6 px-4">
        {error && (
          <div className="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-200">
            {error}
          </div>
        )}

        {loading && !report ? (
          <div className="grid gap-4 md:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i} className={cn(dashboardCardClass, "h-32 animate-pulse")} />
            ))}
          </div>
        ) : report ? (
          <>
            {/* Status banner */}
            <div
              className={cn(
                "flex items-start gap-3 rounded-xl border p-4",
                report.status === "balanced"
                  ? "border-emerald-200 bg-emerald-50 text-emerald-800 dark:border-emerald-900 dark:bg-emerald-950/40 dark:text-emerald-200"
                  : "border-amber-200 bg-amber-50 text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
              )}
            >
              {report.status === "balanced" ? <CheckCircle2 className="mt-0.5 size-5 shrink-0" /> : <AlertTriangle className="mt-0.5 size-5 shrink-0" />}
              <div className="flex-1 text-sm">
                {report.status === "balanced" ? (
                  <p className="font-medium">Waa isku dheellitiran yihiin – iib kasta oo served + paid ah accounting-ka ayuu galay.</p>
                ) : (
                  <>
                    <p className="font-medium">
                      Farqi: {money(report.summary.gap)} · {pendingToPost} iib ayaan accounting gelin
                    </p>
                    <p className="mt-0.5 opacity-80">Hoos ka eeg liiska iyo sababta order kasta.</p>
                  </>
                )}
                {report.issues.journalOutsidePeriod > 0 && (
                  <p className="mt-1 opacity-80">
                    {report.issues.journalOutsidePeriod} journal entry ayaa ku jira fiscal period khaldan (script-ka repair-accounting ayaa sixi kara).
                  </p>
                )}
              </div>
              {pendingToPost > 0 && (
                <Button size="sm" onClick={postPending} disabled={posting} className="shrink-0">
                  <UploadCloud className="mr-1.5 size-4" />
                  {posting ? "Posting…" : `Post to accounting (${pendingToPost})`}
                </Button>
              )}
            </div>

            {/* Summary cards */}
            <div className="grid gap-4 md:grid-cols-3">
              <SummaryCard
                index={0}
                icon={Store}
                title="Restaurant sales"
                value={money(report.summary.restaurant.total)}
                lines={[
                  ["Orders (served + paid)", String(report.summary.restaurant.orders)],
                  ["Subtotal", money(report.summary.restaurant.subTotal)],
                  ["Discount", `− ${money(report.summary.restaurant.discount)}`],
                  ["Tax", money(report.summary.restaurant.tax)],
                ]}
              />
              <SummaryCard
                index={1}
                icon={BookCheck}
                title="Posted to accounting"
                value={money(report.summary.accounting.settlement)}
                lines={[
                  ["Journal entries", String(report.summary.accounting.entries)],
                  ["Sales revenue", money(report.summary.accounting.revenue)],
                  ["Tax payable", money(report.summary.accounting.tax)],
                  ["Reversed (cancelled)", `${report.summary.accounting.reversedEntries} · ${money(report.summary.accounting.reversedAmount)}`],
                ]}
              />
              <SummaryCard
                index={2}
                icon={Scale}
                title="Difference"
                value={money(report.summary.gap)}
                valueClass={Math.abs(report.summary.gap) < 0.01 ? "text-emerald-600" : "text-rose-600"}
                lines={[
                  ["Accounting failed", `${report.issues.failed.count} · ${money(report.issues.failed.amount)}`],
                  ["Not yet posted", `${report.issues.notPosted.count} · ${money(report.issues.notPosted.amount)}`],
                  ["Served – not paid", `${report.issues.unpaidServed.count} · ${money(report.issues.unpaidServed.amount)}`],
                  ["Paid – not served", `${report.issues.paidNotServed.count} · ${money(report.issues.paidNotServed.amount)}`],
                ]}
              />
            </div>

            {/* Issues */}
            <div className={dashboardCardClass}>
              <div className="flex flex-wrap gap-1 border-b border-zinc-100 px-4 pt-3 dark:border-border">
                {ISSUE_TABS.map((t) => {
                  const count = report.issues[t.key].count;
                  const Icon = t.icon;
                  return (
                    <button
                      key={t.key}
                      onClick={() => setTab(t.key)}
                      className={cn(
                        "flex items-center gap-2 rounded-t-md border-b-2 px-3 py-2 text-sm font-medium transition-colors",
                        tab === t.key
                          ? "border-primary text-primary dark:border-white dark:text-white"
                          : "border-transparent text-zinc-500 hover:text-zinc-800 dark:text-white/60 dark:hover:text-white"
                      )}
                    >
                      <Icon className={cn("size-4", count ? t.tone : "text-zinc-300")} />
                      {t.label}
                      <span
                        className={cn(
                          "rounded-full px-2 py-0.5 text-[11px]",
                          count ? "bg-zinc-900 text-white dark:bg-white dark:text-black" : "bg-zinc-100 text-zinc-400 dark:bg-white/10"
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
              <p className="px-6 py-3 text-xs text-zinc-500 dark:text-white/60">{activeTab.hint}</p>
              {activeIssue && activeIssue.rows.length > 0 ? (
                <div className="max-h-[420px] overflow-auto">
                  <Table>
                    <TableHeader className={dashboardTableHeaderClass}>
                      <TableRow className={dashboardTableHeadRowClass}>
                        <TableHead className={dashboardTableHeadClass}>Order</TableHead>
                        <TableHead className={dashboardTableHeadClass}>Date</TableHead>
                        <TableHead className={dashboardTableHeadClass}>Status</TableHead>
                        <TableHead className={dashboardTableHeadClass}>Payment</TableHead>
                        <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Total</TableHead>
                        {tab === "failed" && <TableHead className={dashboardTableHeadClass}>Reason</TableHead>}
                      </TableRow>
                    </TableHeader>
                    <TableBody>
                      {activeIssue.rows.map((row) => (
                        <TableRow key={row.id} className={dashboardTableBodyRowClass}>
                          <TableCell className={cn(dashboardTableCellClass, "font-medium")}>{row.orderNumber}</TableCell>
                          <TableCell className={dashboardTableCellClass}>{row.date || "—"}</TableCell>
                          <TableCell className={cn(dashboardTableCellClass, "capitalize")}>{row.status}</TableCell>
                          <TableCell className={dashboardTableCellClass}>
                            <span className="capitalize">{row.paymentStatus}</span>
                            {row.paymentMethod && <span className="text-zinc-400"> · {row.paymentMethod}</span>}
                          </TableCell>
                          <TableCell className={cn(dashboardTableCellClass, "text-right tabular-nums")}>{money(row.total)}</TableCell>
                          {tab === "failed" && (
                            <TableCell className={cn(dashboardTableCellClass, "max-w-[420px] text-xs text-rose-600 dark:text-rose-300")}>
                              {row.error || "—"}
                            </TableCell>
                          )}
                        </TableRow>
                      ))}
                    </TableBody>
                  </Table>
                </div>
              ) : (
                <div className="flex items-center gap-2 px-6 pb-6 text-sm text-emerald-600">
                  <CheckCircle2 className="size-4" /> Wax dhibaato ah ma jiraan.
                </div>
              )}
            </div>

            {/* Daily comparison */}
            <div className={dashboardCardClass}>
              <div className="flex items-center justify-between px-6 py-4">
                <h2 className="text-base font-semibold text-zinc-800 dark:text-white">Daily comparison</h2>
                <span className="text-xs text-zinc-400">
                  {report.range.from} → {report.range.to}
                </span>
              </div>
              <div className="max-h-[520px] overflow-auto">
                <Table>
                  <TableHeader className={dashboardTableHeaderClass}>
                    <TableRow className={dashboardTableHeadRowClass}>
                      <TableHead className={dashboardTableHeadClass}>Date</TableHead>
                      <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Orders</TableHead>
                      <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Restaurant</TableHead>
                      <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Entries</TableHead>
                      <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Accounting</TableHead>
                      <TableHead className={cn(dashboardTableHeadClass, "text-right")}>Difference</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {report.days.length === 0 ? (
                      <TableRow>
                        <TableCell colSpan={6} className="py-10 text-center text-sm text-zinc-400">
                          Iib lagama helin muddadan.
                        </TableCell>
                      </TableRow>
                    ) : (
                      report.days.map((day) => {
                        const ok = Math.abs(day.gap) < 0.01;
                        return (
                          <TableRow key={day.date} className={dashboardTableBodyRowClass}>
                            <TableCell className={cn(dashboardTableCellClass, "font-medium")}>{day.date}</TableCell>
                            <TableCell className={cn(dashboardTableCellClass, "text-right tabular-nums")}>{day.orders}</TableCell>
                            <TableCell className={cn(dashboardTableCellClass, "text-right tabular-nums")}>{money(day.restaurantTotal)}</TableCell>
                            <TableCell className={cn(dashboardTableCellClass, "text-right tabular-nums")}>{day.entries}</TableCell>
                            <TableCell className={cn(dashboardTableCellClass, "text-right tabular-nums")}>{money(day.accountingTotal)}</TableCell>
                            <TableCell
                              className={cn(
                                dashboardTableCellClass,
                                "text-right font-medium tabular-nums",
                                ok ? "text-emerald-600" : "text-rose-600"
                              )}
                            >
                              {ok ? "✓" : money(day.gap)}
                            </TableCell>
                          </TableRow>
                        );
                      })
                    )}
                  </TableBody>
                </Table>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}

function SummaryCard({
  index,
  icon: Icon,
  title,
  value,
  valueClass,
  lines,
}: {
  index: number;
  icon: React.ElementType;
  title: string;
  value: string;
  valueClass?: string;
  lines: [string, string][];
}) {
  return (
    <div className={cn(dashboardCardClass, "group p-5")}>
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-xs font-medium uppercase tracking-wider text-zinc-400 dark:text-white/60">{title}</p>
          <p className={cn("mt-1 text-2xl font-semibold tabular-nums text-zinc-800 dark:text-white", valueClass)}>{value}</p>
        </div>
        <div className={dashboardStatIconClass(index)}>
          <Icon className="size-5" />
        </div>
      </div>
      <dl className="mt-4 space-y-1.5 border-t border-zinc-100 pt-3 text-[13px] dark:border-border">
        {lines.map(([label, val]) => (
          <div key={label} className="flex justify-between gap-2">
            <dt className="text-zinc-500 dark:text-white/60">{label}</dt>
            <dd className="font-medium tabular-nums text-zinc-700 dark:text-white">{val}</dd>
          </div>
        ))}
      </dl>
    </div>
  );
}
