"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import {
  LayoutDashboard,
  ShoppingCart,
  ClipboardList,
  CreditCard,
  Clock,
  ChefHat,
  History,
  CircleDollarSign,
  Lock,
  Plus,
} from "lucide-react";
import { cn } from "@/lib/utils";
import { usePosSession } from "@/context/PosSessionContext";
import { formatTime } from "@/lib/tz";

const NAV = [
  { href: "/pos-dashboard", label: "Dashboard", icon: LayoutDashboard },
  { href: "/pos-terminal", label: "POS", icon: ShoppingCart },
  { href: "/pos-orders", label: "Orders", icon: ClipboardList },
  { href: "/pos-payments", label: "Payments", icon: CreditCard },
  { href: "/pos-sessions", label: "Sessions", icon: Clock },
  { href: "/kitchen", label: "Kitchen", icon: ChefHat },
  { href: "/ready-orders", label: "History", icon: History },
  { href: "/my-sales", label: "Sales", icon: CircleDollarSign },
];

interface PosSidebarProps {
  brandLogo: string;
  brandName: string;
  cartCount: number;
  kitchenCount: number;
}

export default function PosSidebar({
  brandLogo,
  brandName,
  cartCount,
  kitchenCount,
}: PosSidebarProps) {
  const pathname = usePathname();
  const {
    currentSession,
    active,
    setOpenSessionModalOpen,
    setCloseSessionModalOpen,
  } = usePosSession();

  return (
    <aside className="w-[17rem] shrink-0 h-full bg-white dark:bg-[#161616] border-r border-zinc-200 dark:border-[#2a2a2a] flex flex-col">
      <div className="h-16 px-4 flex items-center gap-2.5 border-b border-zinc-100 dark:border-[#2a2a2a] shrink-0">
        <img src={brandLogo} alt="" className="h-9 w-9 object-contain" />
        <div className="min-w-0">
          <div className="text-sm font-bold text-[#1e293b] dark:text-white truncate">{brandName}</div>
          <div className="text-[10px] uppercase tracking-wider text-zinc-400 font-semibold">Point of Sale</div>
        </div>
      </div>

      <nav className="flex-1 min-h-0 overflow-y-auto py-3 px-2.5 space-y-0.5">
        {NAV.map(({ href, label, icon: Icon }) => {
          const isActive = pathname === href || pathname.startsWith(`${href}/`);
          const badge = href === "/pos-terminal" ? cartCount : href === "/kitchen" ? kitchenCount : 0;
          return (
            <Link
              key={href}
              href={href}
              className={cn(
                "relative flex items-center gap-2.5 h-10 px-3 rounded-lg text-[13px] font-semibold transition-colors",
                isActive
                  ? "bg-primary text-white shadow-sm"
                  : "text-zinc-600 dark:text-zinc-300 hover:bg-zinc-100 dark:hover:bg-zinc-800"
              )}
            >
              <Icon className="size-4 shrink-0" />
              <span className="truncate">{label}</span>
              {badge > 0 && (
                <span className={cn(
                  "ml-auto min-w-[18px] h-[18px] px-1 rounded-full text-[9px] font-black flex items-center justify-center",
                  isActive ? "bg-white text-primary" : "bg-red-500 text-white"
                )}>
                  {badge > 99 ? "99+" : badge}
                </span>
              )}
            </Link>
          );
        })}
      </nav>

      <div className="p-3 border-t border-zinc-100 dark:border-[#2a2a2a] shrink-0 space-y-2">
        {active && currentSession ? (
          <>
            <div className="rounded-lg bg-emerald-50 border border-emerald-100 px-3 py-2">
              <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-700">Active Shift</div>
              <div className="text-xs font-semibold text-emerald-900 mt-0.5">
                Closes {formatTime(currentSession.endTime)}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setCloseSessionModalOpen(true)}
              className="w-full h-9 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold border border-rose-200 flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Lock className="size-3.5" />
              Close Session
            </button>
          </>
        ) : (
          <button
            type="button"
            onClick={() => setOpenSessionModalOpen(true)}
            className="w-full h-9 rounded-lg bg-primary hover:bg-primary/90 text-white text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Plus className="size-3.5" />
            Create Session
          </button>
        )}
      </div>
    </aside>
  );
}
