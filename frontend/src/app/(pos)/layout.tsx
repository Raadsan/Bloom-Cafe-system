"use client";

import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { authApi, AuthUser } from "@/lib/api/auth/authApi";
import {
  LogOut,
  User as UserIcon,
  ChevronDown,
  FileText,
  Settings2,
  Maximize,
  Printer,
  RotateCw,
  X,
  Receipt,
  Calendar,
  Search,
  Lock,
  Clock,
  AlertTriangle,
  LayoutDashboard,
  ShoppingCart,
  ClipboardList,
  CreditCard,
  ChefHat,
  History,
  CircleDollarSign,
} from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { dispatchPosSoftRefresh, onDebouncedEvent, ORDERS_CHANGED, POS_SOFT_REFRESH } from "@/lib/live-updates";
import { orderApi, Order } from "@/lib/api/restaurant/orderApi";
import { receiptSettingsApi, ReceiptSettings } from "@/lib/api/restaurant/receiptSettingsApi";
import { ReceiptBody, ReceiptSnapshot } from "@/components/receipt/ReceiptBody";
import { PermissionProvider } from "@/context/PermissionContext";
import PosHeaderNotifications from "@/components/pos/PosHeaderNotifications";
import PosTableOrders from "@/components/pos/PosTableOrders";
import { businessDateKey, syncServerTime, getServerNow } from "@/lib/businessDay";
import { formatDate, formatTime } from "@/lib/tz";
import { PosSearchProvider } from "@/context/PosSearchContext";
import { PosSessionProvider, usePosSession } from "@/context/PosSessionContext";
import PosCloseSessionModal from "@/components/pos/PosCloseSessionModal";
import PosSessionModal from "@/components/pos/PosSessionModal";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { resolveBrandingImageUrl, STATIC_APP_LOGO } from "@/lib/branding";
import { ProtectedRoute } from "@/components/auth/ProtectedRoute";
import { formatPaymentMethod } from "@/lib/format-payment-method";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";

const NAV_ITEMS = [
  { href: "/pos-dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/pos-terminal", label: "POS", icon: ShoppingCart },
  { href: "/pos-orders", label: "Orders", icon: ClipboardList },
  { href: "/pos-payments", label: "Payments", icon: CreditCard },
  { href: "/pos-sessions", label: "Sessions", icon: Clock },
  { href: "/kitchen", label: "Kitchen", icon: ChefHat },
  { href: "/ready-orders", label: "History", icon: History },
  { href: "/my-sales", label: "Sales", icon: CircleDollarSign },
];

/** The method the customer actually paid with, as the cashier chose it. */
function receiptPaymentLabel(payment: Order["payment"]): string {
  if (!payment || payment.status !== "paid") return "Unpaid";
  return formatPaymentMethod(payment.method, payment.providerName);
}

function orderToReceiptSnapshot(o: Order): ReceiptSnapshot {
  return {
    orderId: o.id,
    customerName: o.customerName || "Guest",
    customerPhone: o.customerPhone || undefined,
    paymentMethod: receiptPaymentLabel(o.payment),
    orderTypeLabel: o.orderType
      ? o.orderType.charAt(0).toUpperCase() + o.orderType.slice(1)
      : "Takeaway",
    items: (o.orderitem || []).map((oi) => ({
      menuItemId: oi.menuItemId,
      name: oi.menuitem?.name || "Item",
      price: Number(oi.unitPrice),
      quantity: oi.quantity,
      note: oi.note || undefined,
    })),
    subtotal: Number(o.subTotal),
    tax: Number(o.taxAmount),
    discount: Number(o.discountAmount ?? 0),
    discountType: o.discountType,
    discountValue: Number(o.discountValue ?? 0),
    total: Number(o.total),
    createdAt: o.createdAt || new Date().toISOString(),
    notes: o.notes || undefined,
  };
}

function getYesterdayDateString() {
  const [year, month, day] = businessDateKey().split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day - 1));
  return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, "0")}-${String(date.getUTCDate()).padStart(2, "0")}`;
}

function PosLayoutInner({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const [user, setUser] = useState<AuthUser | null>(null);
  const [cartCount, setCartCount] = useState(0);
  const [kitchenCount, setKitchenCount] = useState(0);
  const [clock, setClock] = useState("");
  const [brandLogo, setBrandLogo] = useState(STATIC_APP_LOGO);
  const [brandName, setBrandName] = useState("Bloom POS");

  const {
    currentSession,
    active: sessionActive,
    closeSessionModalOpen,
    setCloseSessionModalOpen,
    openSessionModalOpen,
    setOpenSessionModalOpen,
  } = usePosSession();

  const isTerminalPage = pathname === "/pos-terminal" || pathname === "/kitchen";
  const sessionDateLabel = currentSession?.sessionDate ? formatDate(currentSession.sessionDate) : "";

  const isAdminOrManager = useMemo(() => {
    const role = (user?.role || "").toLowerCase();
    return role.includes("admin") || role.includes("manager") || role === "super_admin";
  }, [user]);

  // Overdue Shift Warning Modal state (reminds cashier every 20 minutes when shift passes scheduled end time)
  const [overdueModalOpen, setOverdueModalOpen] = useState(false);
  const [snoozeUntil, setSnoozeUntil] = useState<number>(0);

  const formattedEndTime = useMemo(() => {
    if (!currentSession?.endTime) return "04:00 AM";
    try {
      return formatTime(currentSession.endTime);
    } catch {
      return "04:00 AM";
    }
  }, [currentSession?.endTime]);

  const isShiftOverdue = useMemo(() => {
    if (!sessionActive || !currentSession?.endTime) return false;
    try {
      const end = new Date(currentSession.endTime);
      return getServerNow().getTime() > end.getTime();
    } catch {
      return false;
    }
  }, [sessionActive, currentSession, clock]);

  const overdueMinutes = useMemo(() => {
    if (!isShiftOverdue || !currentSession?.endTime) return 0;
    try {
      const end = new Date(currentSession.endTime);
      const diffMs = getServerNow().getTime() - end.getTime();
      return Math.max(1, Math.floor(diffMs / 60000));
    } catch {
      return 0;
    }
  }, [isShiftOverdue, currentSession, clock]);

  // Check every 10 seconds and trigger pop-up immediately when closing time passes, recurring every 20 minutes if snoozed
  useEffect(() => {
    const checkOverdue = () => {
      if (!sessionActive || !currentSession?.endTime) return;
      try {
        const end = new Date(currentSession.endTime).getTime();
        const now = getServerNow().getTime();
        if (now > end && Date.now() >= snoozeUntil && !overdueModalOpen) {
          setOverdueModalOpen(true);
        }
      } catch {}
    };

    checkOverdue();
    const interval = setInterval(checkOverdue, 10_000);
    return () => clearInterval(interval);
  }, [sessionActive, currentSession?.endTime, snoozeUntil, overdueModalOpen]);

  const handleSnoozeOverdue = () => {
    // Snooze popup for 20 minutes as requested
    setSnoozeUntil(Date.now() + 20 * 60 * 1000);
    setOverdueModalOpen(false);
  };

  // Recent orders popup with date & search filters
  const [showRecentOrders, setShowRecentOrders] = useState(false);
  const [recentOrders, setRecentOrders] = useState<Order[]>([]);
  const [receiptSettings, setReceiptSettings] = useState<ReceiptSettings | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null);
  const [loadingRecent, setLoadingRecent] = useState(false);
  const [dateFilterPreset, setDateFilterPreset] = useState<"today" | "yesterday" | "recent" | "custom">("today");
  const [filterDate, setFilterDate] = useState<string>(() => businessDateKey());
  const [searchQuery, setSearchQuery] = useState("");
  const printRef = useRef<HTMLDivElement>(null);

  const syncCounts = useCallback(async () => {
    try {
      const counts = await orderApi.getQueueCounts();
      setKitchenCount(counts.kitchenCount);
    } catch {
      setKitchenCount(0);
    }
  }, []);

  useEffect(() => {
    syncServerTime();
    const tick = () => {
      setClock(formatTime(getServerNow()));
    };
    tick();
    const id = setInterval(tick, 30_000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    receiptSettingsApi.getSettings().then(settings => {
      const logo = resolveBrandingImageUrl(settings.logoUrl) || STATIC_APP_LOGO;
      setBrandLogo(logo);
      setBrandName(settings.name ? `${settings.name} POS` : "Bloom POS");
    }).catch(() => {});
  }, []);
  useEffect(() => {
    const cached = authApi.getCachedUser();
    if (cached) setUser(cached);
    authApi.getMe().then(setUser).catch(() => { window.location.href = "/pos/login"; });

    const handleProfileUpdate = () => authApi.getMe(true).then(setUser).catch(() => {});
    window.addEventListener("profile_updated", handleProfileUpdate);

    const updateCountFromStorage = () => {
      const saved = localStorage.getItem("pos-cart");
      if (saved) {
        try {
          const cart = JSON.parse(saved);
          setCartCount(cart.reduce((sum: number, i: { quantity?: number }) => sum + (i.quantity || 0), 0));
        } catch { setCartCount(0); }
      } else { setCartCount(0); }
    };

    updateCountFromStorage();
    window.addEventListener("cart-updated", (e: Event) => {
      const detail = (e as CustomEvent<number>).detail;
      if (typeof detail === "number") setCartCount(detail);
    });
    window.addEventListener("storage", updateCountFromStorage);

    syncCounts();
    const removeOrdersListener = onDebouncedEvent(ORDERS_CHANGED, syncCounts, 700);
    const removePosRefresh = onDebouncedEvent(POS_SOFT_REFRESH, syncCounts, 400);

    return () => {
      window.removeEventListener("profile_updated", handleProfileUpdate);
      window.removeEventListener("storage", updateCountFromStorage);
      removeOrdersListener();
      removePosRefresh();
    };
  }, [syncCounts]);

  const fetchReceiptOrders = useCallback(
    async (preset: "today" | "yesterday" | "recent" | "custom", dateStr: string) => {
      setLoadingRecent(true);
      try {
        let params: { startDate?: string; endDate?: string; limit?: number; includeServed: boolean; onlyMine: boolean } = {
          includeServed: true,
          limit: 150,
          onlyMine: true,
        };
        if (preset === "recent") {
          params = { includeServed: true, limit: 30, onlyMine: true };
        } else {
          params = { startDate: dateStr, endDate: dateStr, includeServed: true, limit: 200, onlyMine: true };
        }
        const [orders, settings] = await Promise.all([
          orderApi.getAllOrders(params, true),
          receiptSettingsApi.getSettings(),
        ]);
        const validOrders = [...orders]
          .filter(o => o.status !== "held")
          .sort(
            (a, b) =>
              new Date(b.createdAt || 0).getTime() - new Date(a.createdAt || 0).getTime()
          );
        setRecentOrders(validOrders);
        setReceiptSettings(settings);
        if (validOrders.length > 0) {
          setSelectedOrder(validOrders[0]);
        } else {
          setSelectedOrder(null);
        }
      } catch {
        setRecentOrders([]);
        setSelectedOrder(null);
      } finally {
        setLoadingRecent(false);
      }
    },
    []
  );

  const openRecentOrders = () => {
    setShowRecentOrders(true);
    const todayStr = businessDateKey();
    setFilterDate(todayStr);
    setDateFilterPreset("today");
    setSearchQuery("");
    fetchReceiptOrders("today", todayStr);
  };

  const filteredReceiptOrders = useMemo(() => {
    if (!searchQuery.trim()) return recentOrders;
    const q = searchQuery.toLowerCase().trim();
    return recentOrders.filter(o =>
      String(o.id).includes(q) ||
      (o.customerName || "").toLowerCase().includes(q) ||
      (o.orderType || "").toLowerCase().includes(q)
    );
  }, [recentOrders, searchQuery]);

  const handlePrintSelected = () => {
    window.print();
  };

  return (
    <PermissionProvider>
      <div className="flex flex-col h-screen bg-[#eef1f7] dark:bg-[#121212] font-sans overflow-hidden">
        {/* ── TOP HEADER ── */}
        <header className="relative h-16 shrink-0 bg-white text-zinc-800 flex items-center px-2 sm:px-4 gap-2 xl:gap-3 border-b border-zinc-200/80 shadow-sm z-50">
          <Link href="/pos-terminal" className="flex items-center gap-2.5 shrink-0 hover:opacity-90 transition-opacity">
            <img src={brandLogo} alt={brandName} className="h-8 w-8 object-contain" />
            <span className="font-bold text-base text-zinc-800 hidden 2xl:block whitespace-nowrap">{brandName}</span>
          </Link>

          <div className="hidden sm:flex items-center gap-2 ml-1 shrink-0">
            <span className="text-zinc-500 text-sm tabular-nums whitespace-nowrap">{clock}</span>
          </div>

          {/* Session Status & Shift Control */}
          <div className="hidden md:flex items-center gap-2 ml-1 pl-2 border-l border-zinc-200 shrink-0">
            {sessionActive && currentSession ? (
              <div className="flex items-center gap-1.5">
                <span className={cn(
                  "inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-bold border shadow-2xs transition-all whitespace-nowrap",
                  isShiftOverdue
                    ? "bg-amber-50 text-amber-900 border-amber-300"
                    : "bg-emerald-50 text-emerald-800 border-emerald-200"
                )}>
                  <span className={cn("size-2 rounded-full animate-pulse", isShiftOverdue ? "bg-amber-500" : "bg-emerald-500")} />
                  <span>{sessionDateLabel}</span>
                  <span className={cn("hidden 2xl:inline", isShiftOverdue ? "text-amber-700 font-semibold" : "text-emerald-600/80 font-normal")}>
                    · {isShiftOverdue ? `Overdue by ${overdueMinutes}m (${formattedEndTime})` : `Closes at ${formattedEndTime}`}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => setCloseSessionModalOpen(true)}
                  className="h-7 px-2 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[11px] font-bold border border-rose-200 transition-colors flex items-center gap-1 shadow-2xs cursor-pointer whitespace-nowrap"
                  title="Close Active Shift Session"
                >
                  <Lock className="size-3 text-rose-600" />
                  <span className="hidden xl:inline">Close Shift</span>
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setOpenSessionModalOpen(true)}
                className="h-7 px-2.5 rounded-lg bg-primary text-white text-[11px] font-bold shadow-2xs flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
              >
                Create Session
              </button>
            )}
          </div>

          <nav className="flex-1 min-w-0 flex items-center justify-center gap-0.5 xl:gap-1 overflow-x-auto py-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {NAV_ITEMS.map(({ href, label, icon: Icon }) => {
              const isActive = pathname === href || pathname.startsWith(`${href}/`);
              const badge = href === "/pos-terminal" ? cartCount : href === "/kitchen" ? kitchenCount : 0;
              return (
                <Link
                  key={href}
                  href={href}
                  className={cn(
                    "relative shrink-0 flex items-center gap-1.5 px-2 xl:px-2.5 py-2 rounded-xl text-[11px] font-bold transition-all whitespace-nowrap",
                    isActive
                      ? "bg-primary text-white shadow-md shadow-primary/20"
                      : "text-zinc-600 hover:bg-zinc-100 hover:text-zinc-900"
                  )}
                >
                  <Icon className="size-4 shrink-0" />
                  <span className="hidden xl:block">{label}</span>
                  {badge > 0 && (
                    <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[9px] font-black flex items-center justify-center border-2 border-white shadow-sm">
                      {badge > 99 ? "99+" : badge}
                    </span>
                  )}
                </Link>
              );
            })}
          </nav>

          <PosTableOrders />
          <PosHeaderNotifications />

          <button
            type="button"
            onClick={() => { dispatchPosSoftRefresh(); syncCounts(); }}
            className="size-8 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 flex items-center justify-center transition-colors"
            title="Refresh"
          >
            <RotateCw className="size-4" />
          </button>

          {/* Printer → opens recent orders popup */}
          <button
            type="button"
            onClick={openRecentOrders}
            className="size-8 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 flex items-center justify-center transition-colors"
            title="Recent Receipts"
          >
            <Printer className="size-4" />
          </button>

          <button
            type="button"
            onClick={() => {
              if (!document.fullscreenElement) document.documentElement.requestFullscreen();
              else document.exitFullscreen();
            }}
            className="size-8 shrink-0 rounded-lg text-zinc-400 hover:bg-zinc-100 hover:text-zinc-600 flex items-center justify-center transition-colors"
            title="Fullscreen"
          >
            <Maximize className="size-4" />
          </button>

          {user && (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button className="shrink-0 flex items-center gap-2 cursor-pointer outline-none bg-zinc-50 hover:bg-zinc-100 border border-zinc-200 px-2 py-1.5 rounded-xl transition-all">
                  <div className="w-6 h-6 rounded-md bg-primary text-white flex items-center justify-center text-[11px] font-bold overflow-hidden shrink-0">
                    {user.avatarUrl ? (
                      <img src={user.avatarUrl} alt="" className="w-full h-full object-cover" />
                    ) : (
                      user.fullName?.charAt(0) || "U"
                    )}
                  </div>
                  <div className="hidden xl:flex flex-col items-start text-left">
                    <span className="text-[11px] font-bold text-zinc-800 leading-tight">{user.fullName}</span>
                    <span className="text-[9px] text-zinc-400 uppercase">{user.role}</span>
                  </div>
                  <ChevronDown className="w-3 h-3 text-zinc-400" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent className="w-52 rounded-xl" align="end">
                <DropdownMenuLabel className="font-normal text-xs">{user.fullName}</DropdownMenuLabel>
                <DropdownMenuSeparator />
                <DropdownMenuGroup>
                  <DropdownMenuItem asChild>
                    <Link href="/my-profile" className="cursor-pointer">
                      <UserIcon className="mr-2 size-4" />
                      My Profile
                    </Link>
                  </DropdownMenuItem>
                  {user.role?.toLowerCase() === "admin" && (
                    <DropdownMenuItem asChild>
                      <Link href="/receipt-settings" className="cursor-pointer">
                        <Settings2 className="mr-2 size-4" />
                        Receipt Settings
                      </Link>
                    </DropdownMenuItem>
                  )}
                  <DropdownMenuItem>
                    <FileText className="mr-2 size-4" />
                    Policy
                  </DropdownMenuItem>
                </DropdownMenuGroup>
                <DropdownMenuSeparator />
                <DropdownMenuItem
                  className="text-red-600 cursor-pointer"
                  onClick={() => authApi.logout("/pos/login")}
                >
                  <LogOut className="mr-2 size-4" />
                  Log out
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
        </header>

        {/* ── PAGE CONTENT ── */}
        <main className={cn("pos-scope flex-1 min-h-0", isTerminalPage ? "overflow-hidden" : "overflow-y-auto")}>{children}</main>
      </div>

      {/* ── RECENT ORDERS POPUP ── */}
      {showRecentOrders && (
        <div
          className="fixed inset-0 z-[200] bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
          onClick={(e) => { if (e.target === e.currentTarget) { setShowRecentOrders(false); setSelectedOrder(null); } }}
        >
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-4xl max-h-[92vh] flex flex-col overflow-hidden">
            {/* Header */}
            <div className="flex items-center justify-between px-6 py-4 border-b border-zinc-100 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="size-9 rounded-xl bg-primary/10 flex items-center justify-center">
                  <Receipt className="size-5 text-primary" />
                </div>
                <div>
                  <h2 className="text-base font-bold text-zinc-900">Receipts & Orders History</h2>
                  <p className="text-xs text-zinc-400">
                    {dateFilterPreset === "recent"
                      ? `Showing latest ${recentOrders.length} orders`
                      : `All receipts for ${filterDate} (${recentOrders.length} orders found)`}
                  </p>
                </div>
              </div>
              <button
                onClick={() => { setShowRecentOrders(false); setSelectedOrder(null); }}
                className="size-8 rounded-lg hover:bg-zinc-100 flex items-center justify-center text-zinc-400 hover:text-zinc-600 transition-colors"
              >
                <X className="size-4" />
              </button>
            </div>

            {/* Filter Bar */}
            <div className="px-6 py-3 bg-zinc-50 border-b border-zinc-100 flex flex-wrap items-center justify-between gap-3 shrink-0">
              <div className="flex items-center gap-2 flex-wrap">
                {/* Presets */}
                <div className="flex items-center gap-1 rounded-lg bg-white border border-zinc-200 p-1 shadow-xs">
                  <button
                    type="button"
                    onClick={() => {
                      const d = businessDateKey();
                      setFilterDate(d);
                      setDateFilterPreset("today");
                      fetchReceiptOrders("today", d);
                    }}
                    className={cn(
                      "h-7 px-3 rounded-md text-xs font-semibold transition-all",
                      dateFilterPreset === "today"
                        ? "bg-primary text-white shadow-xs"
                        : "text-zinc-600 hover:bg-zinc-100"
                    )}
                  >
                    Today
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const d = getYesterdayDateString();
                      setFilterDate(d);
                      setDateFilterPreset("yesterday");
                      fetchReceiptOrders("yesterday", d);
                    }}
                    className={cn(
                      "h-7 px-3 rounded-md text-xs font-semibold transition-all",
                      dateFilterPreset === "yesterday"
                        ? "bg-primary text-white shadow-xs"
                        : "text-zinc-600 hover:bg-zinc-100"
                    )}
                  >
                    Yesterday
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setDateFilterPreset("recent");
                      fetchReceiptOrders("recent", filterDate);
                    }}
                    className={cn(
                      "h-7 px-3 rounded-md text-xs font-semibold transition-all",
                      dateFilterPreset === "recent"
                        ? "bg-primary text-white shadow-xs"
                        : "text-zinc-600 hover:bg-zinc-100"
                    )}
                  >
                    Recent 30
                  </button>
                </div>

                {/* Calendar Filter */}
                <div className={cn(
                  "flex items-center gap-2 h-9 px-3 rounded-lg border bg-white text-xs shadow-xs transition-colors",
                  dateFilterPreset === "custom" ? "border-primary ring-1 ring-primary/20" : "border-zinc-200"
                )}>
                  <Calendar className="size-3.5 text-primary shrink-0" />
                  <span className="text-zinc-400 text-[11px] font-semibold">Calendar:</span>
                  <input
                    type="date"
                    value={filterDate}
                    onChange={(e) => {
                      const val = e.target.value;
                      if (val) {
                        setFilterDate(val);
                        setDateFilterPreset("custom");
                        fetchReceiptOrders("custom", val);
                      }
                    }}
                    className="outline-none bg-transparent text-xs font-bold text-zinc-800 cursor-pointer"
                  />
                </div>
              </div>

              {/* Search & Refresh */}
              <div className="flex items-center gap-2">
                <div className="relative">
                  <Search className="size-3.5 text-zinc-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    placeholder="Search # or name..."
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    className="h-8 pl-8 pr-3 text-xs rounded-lg border border-zinc-200 bg-white outline-none focus:border-primary w-44 shadow-xs"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => fetchReceiptOrders(dateFilterPreset, filterDate)}
                  disabled={loadingRecent}
                  className="size-8 rounded-lg border border-zinc-200 bg-white hover:bg-zinc-100 flex items-center justify-center text-zinc-500 transition-colors shadow-xs"
                  title="Refresh receipts"
                >
                  <RotateCw className={cn("size-3.5", loadingRecent && "animate-spin")} />
                </button>
              </div>
            </div>

            <div className="flex flex-1 min-h-0 overflow-hidden">
              {/* Left: Order list */}
              <div className="w-[300px] shrink-0 border-r border-zinc-100 overflow-y-auto">
                {loadingRecent ? (
                  <div className="p-8 text-center text-zinc-400 text-xs flex flex-col items-center justify-center gap-2">
                    <RotateCw className="size-5 animate-spin text-primary" />
                    <span>Loading receipts...</span>
                  </div>
                ) : filteredReceiptOrders.length === 0 ? (
                  <div className="p-8 text-center text-zinc-400 text-xs flex flex-col items-center justify-center gap-2">
                    <Calendar className="size-8 text-zinc-200" />
                    <p className="font-semibold text-zinc-600">No receipts found</p>
                    <p className="text-[11px] text-zinc-400">Try selecting another date from the calendar filter.</p>
                  </div>
                ) : (
                  <div className="p-2 space-y-1.5">
                    <div className="px-2 py-1 flex items-center justify-between text-[11px] text-zinc-400 font-bold uppercase tracking-wider">
                      <span>Receipts</span>
                      <span className="px-1.5 py-0.5 rounded-full bg-zinc-100 text-zinc-600 font-semibold">{filteredReceiptOrders.length}</span>
                    </div>
                    {filteredReceiptOrders.map((order) => (
                      <button
                        key={order.id}
                        onClick={() => setSelectedOrder(order)}
                        className={cn(
                          "w-full text-left px-3 py-2.5 rounded-xl transition-all border",
                          selectedOrder?.id === order.id
                            ? "bg-primary text-white border-primary shadow-sm"
                            : "bg-zinc-50 hover:bg-zinc-100 border-zinc-100 text-zinc-800"
                        )}
                      >
                        <div className="flex items-center justify-between mb-1">
                          <span className="font-bold text-xs">#{order.id}</span>
                          <span className={cn(
                            "text-[10px] font-semibold px-1.5 py-0.5 rounded-full capitalize",
                            selectedOrder?.id === order.id
                              ? "bg-white/20 text-white"
                              : "bg-zinc-200 text-zinc-600"
                          )}>
                            {order.status}
                          </span>
                        </div>
                        <p className={cn("text-[11px] truncate", selectedOrder?.id === order.id ? "text-white/80" : "text-zinc-500")}>
                          {order.customerName || "Guest"} • {order.orderType}
                        </p>
                        <div className="flex items-center justify-between mt-1">
                          <p className={cn("text-xs font-bold", selectedOrder?.id === order.id ? "text-white" : "text-zinc-800")}>
                            ${Number(order.total).toFixed(2)}
                          </p>
                          <p className={cn("text-[10px]", selectedOrder?.id === order.id ? "text-white/70" : "text-zinc-400")}>
                            {formatTime(order.createdAt)}
                          </p>
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {/* Right: Receipt preview */}
              <div className="flex-1 flex flex-col min-h-0 bg-zinc-50/40">
                {selectedOrder ? (
                  <>
                    <div className="flex-1 overflow-y-auto p-4">
                      <div ref={printRef} className="max-w-[320px] mx-auto bg-white rounded-xl border border-zinc-100 shadow-sm overflow-hidden">
                        <ReceiptBody
                          data={orderToReceiptSnapshot(selectedOrder)}
                          settings={receiptSettings}
                        />
                      </div>
                    </div>
                    <div className="shrink-0 px-6 py-4 border-t border-zinc-100 bg-white flex items-center justify-between">
                      <span className="text-xs text-zinc-500">
                        Order <strong className="text-zinc-800">#{selectedOrder.id}</strong> · Total: <strong className="text-primary">${Number(selectedOrder.total).toFixed(2)}</strong>
                      </span>
                      <div className="flex gap-2">
                        <button
                          onClick={() => setSelectedOrder(null)}
                          className="px-4 py-2 rounded-xl border border-zinc-200 text-zinc-600 text-sm font-semibold hover:bg-zinc-50 transition-colors"
                        >
                          Back
                        </button>
                        <button
                          onClick={handlePrintSelected}
                          className="px-5 py-2 rounded-xl bg-primary text-white text-sm font-bold shadow-sm hover:opacity-90 transition-all flex items-center gap-2"
                        >
                          <Printer className="size-4" />
                          Print Receipt
                        </button>
                      </div>
                    </div>
                  </>
                ) : (
                  <div className="flex-1 flex flex-col items-center justify-center gap-3 text-zinc-300 p-8">
                    <Receipt className="size-12" />
                    <p className="text-sm font-medium text-zinc-400">Select an order to preview its receipt</p>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Hidden printable receipt for recent orders printer */}
      {selectedOrder && (
        <div id="printable-receipt" className="hidden print:block bg-white">
          <ReceiptBody
            data={orderToReceiptSnapshot(selectedOrder)}
            settings={receiptSettings}
          />
        </div>
      )}

      {/* Override printable receipt from page when recent orders is active */}
      {showRecentOrders && (
        <style dangerouslySetInnerHTML={{__html: `
          @media print {
            .pos-scope #printable-receipt {
              display: none !important;
              visibility: hidden !important;
            }
          }
        `}} />
      )}
      {/* Shift Session Close Modal (Admin only) */}
      <PosSessionModal
        open={openSessionModalOpen}
        onOpenChange={setOpenSessionModalOpen}
        canDismiss={true}
      />
      <PosCloseSessionModal
        open={closeSessionModalOpen}
        onOpenChange={setCloseSessionModalOpen}
      />

      {/* ── OVERDUE SHIFT REMINDER POPUP (every 15 min if shift passes scheduled end time) ── */}
      <Dialog open={overdueModalOpen} onOpenChange={setOverdueModalOpen}>
        <DialogContent className="sm:max-w-[440px] rounded-3xl p-0 overflow-hidden border border-amber-200 shadow-2xl bg-white [&>button]:hidden">
          <div className="relative p-6 pt-7 text-center flex flex-col items-center">
            {/* Ambient Background Glow */}
            <div className="absolute top-0 inset-x-0 h-32 bg-gradient-to-b from-amber-500/15 via-amber-500/5 to-transparent pointer-events-none" />

            {/* Icon */}
            <div className="relative size-16 rounded-2xl bg-amber-50 border border-amber-200 flex items-center justify-center text-amber-600 shadow-sm mb-4">
              <Clock className="size-8" />
              <span className="absolute -bottom-1 -right-1 size-5 rounded-full bg-rose-500 text-white flex items-center justify-center text-[10px] font-black border-2 border-white shadow-xs">
                !
              </span>
            </div>

            {/* Header */}
            <DialogHeader className="space-y-1.5 text-center">
              <DialogTitle className="text-xl font-black text-zinc-900 tracking-tight">
                Shift Closing Time Reached
              </DialogTitle>
              <DialogDescription className="text-sm text-zinc-500 leading-relaxed max-w-xs">
                Session #{currentSession?.id} was scheduled to close at <strong className="text-zinc-800">{formattedEndTime}</strong>.
              </DialogDescription>
            </DialogHeader>

            {/* Overdue alert box */}
            <div className="mt-4 w-full bg-amber-50 border border-amber-200 rounded-2xl p-3.5 text-left flex items-start gap-3">
              <div className="size-7 rounded-lg bg-amber-500/20 text-amber-800 flex items-center justify-center shrink-0 mt-0.5 font-black text-xs">
                {overdueMinutes}m
              </div>
              <div className="text-xs text-amber-950 leading-relaxed">
                <span className="font-bold">Overdue by {overdueMinutes} minutes:</span> If you are still serving orders, click <span className="font-semibold">Continue Working</span> to keep taking orders. This reminder will pop up again every 20 minutes until the session is closed.
              </div>
            </div>

            {/* Actions */}
            <div className="mt-6 w-full flex flex-col sm:flex-row items-center gap-2.5">
              <button
                type="button"
                onClick={handleSnoozeOverdue}
                className="w-full sm:flex-1 h-11 rounded-xl bg-primary hover:bg-primary/90 text-white font-bold text-sm shadow-md shadow-primary/25 transition-all cursor-pointer"
              >
                Continue Working
              </button>
              {isAdminOrManager && (
                <button
                  type="button"
                  onClick={() => {
                    setOverdueModalOpen(false);
                    setCloseSessionModalOpen(true);
                  }}
                  className="w-full sm:w-auto h-11 px-4 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-sm transition-all cursor-pointer"
                >
                  Close Shift Now
                </button>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </PermissionProvider>
  );
}

export default function PosLayout({ children }: { children: React.ReactNode }) {
  return (
    <ProtectedRoute loginPath="/pos/login">
      <PosSearchProvider>
        <PosSessionProvider>
          <PosLayoutInner>{children}</PosLayoutInner>
        </PosSessionProvider>
      </PosSearchProvider>
    </ProtectedRoute>
  );
}
