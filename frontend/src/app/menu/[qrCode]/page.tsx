"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useParams } from "next/navigation";
import {
  Search,
  UtensilsCrossed,
  Image as ImageIcon,
  Star,
  Loader2,
  Plus,
  ShoppingCart,
  X,
  Minus,
  Trash2,
  CheckCircle2,
  Wallet,
  ArrowLeft,
  Clock,
} from "lucide-react";
import { cn } from "@/lib/utils";
import {
  menuItemApi,
  MenuItem,
  PublicMenuCategory,
  PublicMenuData,
} from "@/lib/api/restaurant/menuItemApi";
import {
  tableMenuApi,
  PublicPaymentMethod,
  TableOrderResult,
} from "@/lib/api/restaurant/cartApi";
import { getApiErrorMessage } from "@/lib/api/axios";
import TableOrderReceipt from "@/components/receipt/TableOrderReceipt";
import {
  getMenuItemEffectivePrice,
  getMenuItemDiscountPercent,
  menuItemHasDiscount,
} from "@/lib/menu-item-pricing";

type CartLine = {
  menuItemId: number;
  name: string;
  unitPrice: number;
  taxRate: number;
  imageUrl?: string | null;
  isComposite?: boolean;
  quantity: number;
  /** Kitchen note for this line, e.g. "no sugar". Saved on orderitem.note. */
  note?: string;
};

const MAX_QTY = 50;
const NOTE_MAX = 255;
const BAR_HIDE_MS = 60_000;
const BRAND = "#5b1017";
/** Horizontal padding that keeps full-bleed sections' content within max-w-2xl (42rem), centered. */
const PAGE_GUTTER = "px-[max(1rem,calc((100%-42rem)/2))]";
const isItemOrderable =(item: MenuItem) =>
  item.isAvailable && !(item.isComposite && item.components?.some((c) => c.isAvailable === false));
const roundCents =(n: number) => Math.round((n + Number.EPSILON) * 100) / 100;
const money = (n: number) => `$${n.toFixed(2)}`;
const cartStorageKey = (qrCode: string) => `bloom_table_cart:${qrCode}`;

function readStoredCart(qrCode: string): CartLine[] {
  try {
    const raw = window.localStorage.getItem(cartStorageKey(qrCode));
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (l): l is CartLine =>
        !!l && typeof l.menuItemId === "number" && typeof l.quantity === "number" && l.quantity > 0
    );
  } catch {
    return [];
  }
}

export default function PublicTableMenuPage() {
  const params = useParams();
  const rawCode = params?.qrCode;
  const qrCode = decodeURIComponent(
    Array.isArray(rawCode) ? rawCode[0] : rawCode || ""
  );

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [menuData, setMenuData] = useState<PublicMenuData | null>(null);
  const [selectedCategory, setSelectedCategory] = useState<number | "all">("all");
  const [search, setSearch] = useState("");

  // The cart lives on the phone (per table) so adding items is instant.
  // Read lazily: the first render is the loading screen, so there is no hydration mismatch.
  const [cart, setCart] = useState<CartLine[]>(() =>
    typeof window === "undefined" || !qrCode ? [] : readStoredCart(qrCode)
  );
  const [cartOpen, setCartOpen] = useState(false);
  // Bumped on every cart change: re-animates the badge and restarts the bar's hide timer.
  const [badgeBump, setBadgeBump] = useState(0);
  // The floating "View cart" bar hides itself BAR_HIDE_MS after the last cart change.
  const [barVisible, setBarVisible] = useState(() => cart.length > 0);

  useEffect(() => {
    if (!barVisible) return;
    const timer = window.setTimeout(() => setBarVisible(false), BAR_HIDE_MS);
    return () => window.clearTimeout(timer);
  }, [barVisible, badgeBump]);

  const touchCart = () => {
    setBadgeBump((n) => n + 1);
    setBarVisible(true);
  };

  const [paymentOpen, setPaymentOpen] = useState(false);
  const [methods, setMethods] = useState<PublicPaymentMethod[] | null>(null);
  const [methodsError, setMethodsError] = useState<string | null>(null);
  const [selectedMethodId, setSelectedMethodId] = useState<number | null>(null);
  const [placing, setPlacing] = useState(false);
  const [placeError, setPlaceError] = useState<string | null>(null);
  const [placedOrder, setPlacedOrder] = useState<TableOrderResult | null>(null);
  const [receiptOpen, setReceiptOpen] = useState(false);
  // Payment popup: pick a method, then confirm it.
  const [payStep, setPayStep] = useState<"choose" | "confirm">("choose");
  // Ordering is open only while a POS shift is open (null = still checking).
  const [orderingOpen, setOrderingOpen] = useState<boolean | null>(null);
  const canOrder = orderingOpen === true;

  useEffect(() => {
    if (!qrCode) return;
    let alive = true;
    const check = () =>
      tableMenuApi
        .getOrderingStatus(qrCode)
        .then((open) => {
          if (alive) setOrderingOpen(open);
        })
        .catch(() => {
          // Unknown: let the customer try; the server still refuses when no shift is open.
          if (alive) setOrderingOpen((cur) => (cur === null ? true : cur));
        });
    check();
    const timer = window.setInterval(check, 60_000);
    return () => {
      alive = false;
      window.clearInterval(timer);
    };
  }, [qrCode]);

  // Item-details popup (opened by tapping a card).
  const [detailItem, setDetailItem] = useState<(MenuItem & { categoryName: string }) | null>(null);
  const [detailQty, setDetailQty] = useState(1);
  const [detailNote, setDetailNote] = useState("");

  const openDetails = (item: MenuItem & { categoryName: string }) => {
    setDetailItem(item);
    setDetailQty(1);
    setDetailNote("");
  };

  // Load the menu for this table (public endpoint, no login).
  useEffect(() => {
    if (!qrCode) return;
    menuItemApi
      .getPublicMenuByQrCode(qrCode)
      .then((data) => {
        setMenuData(data);
        setError(null);
      })
      .catch(() => {
        setError("Table not found or menu unavailable. Please scan a valid table QR code.");
      })
      .finally(() => setLoading(false));
  }, [qrCode]);

  useEffect(() => {
    if (!qrCode) return;
    try {
      window.localStorage.setItem(cartStorageKey(qrCode), JSON.stringify(cart));
    } catch {
      /* storage unavailable: cart still works in memory */
    }
  }, [cart, qrCode]);

  // Lock page scroll while a sheet or dialog is open.
  useEffect(() => {
    document.body.style.overflow = cartOpen || paymentOpen || detailItem ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [cartOpen, paymentOpen, detailItem]);

  // Escape closes the item-details popup.
  useEffect(() => {
    if (!detailItem) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setDetailItem(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [detailItem]);

  const categories = useMemo(() => menuData?.categories ?? [], [menuData]);

  const allItems = useMemo(() => {
    const items: (MenuItem & { categoryName: string })[] = [];
    for (const cat of categories) {
      for (const item of cat.menuitem || []) {
        items.push({ ...item, categoryName: cat.name });
      }
    }
    return items;
  }, [categories]);


  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    return allItems.filter((item) => {
      const matchesCategory =
        selectedCategory === "all" || item.categoryId === selectedCategory;
      const matchesSearch =
        !q ||
        item.name.toLowerCase().includes(q) ||
        (item.description || "").toLowerCase().includes(q) ||
        item.categoryName.toLowerCase().includes(q);
      return matchesCategory && matchesSearch;
    });
  }, [allItems, selectedCategory, search]);

  const itemsByCategory = useMemo(() => {
    if (selectedCategory !== "all") {
      const cat = categories.find((c) => c.id === selectedCategory);
      return cat ? [{ category: cat, items: filteredItems }] : [];
    }
    return categories
      .map((category) => ({
        category,
        items: filteredItems.filter((i) => i.categoryId === category.id),
      }))
      .filter((group) => group.items.length > 0);
  }, [categories, filteredItems, selectedCategory]);

  const availableIds = useMemo(
    () => new Set(allItems.filter((i) => i.isAvailable).map((i) => i.id)),
    [allItems]
  );
  const cartLines = useMemo(
    () => (menuData ? cart.filter((l) => availableIds.has(l.menuItemId)) : cart),
    [cart, availableIds, menuData]
  );
  const cartCount = cartLines.reduce((s, l) => s + l.quantity, 0);
  // Cent-rounded like the server (computeOrderTotals), so the cart shows what is booked.
  const subTotal = roundCents(cartLines.reduce((s, l) => s + l.unitPrice * l.quantity, 0));
  const taxTotal = roundCents(cartLines.reduce((s, l) => s + l.unitPrice * l.quantity * (l.taxRate / 100), 0));
  const total = roundCents(subTotal + taxTotal);
  const qtyById = useMemo(() => new Map(cartLines.map((l) => [l.menuItemId, l.quantity])), [cartLines]);

  const tableLabel = menuData?.table
    ? menuData.table.name?.trim() || `Table ${menuData.table.number}`
    : "";

  /** Adds `qty` of an item. A non-empty note replaces the line's note (one cart line per item). */
  const addToCart = useCallback((item: MenuItem, qty = 1, note?: string) => {
    if (!isItemOrderable(item)) return;
    const addQty = Math.max(1, Math.floor(qty));
    const cleanNote = note?.trim().slice(0, NOTE_MAX) || undefined;
    setCart((prev) => {
      const existing = prev.find((l) => l.menuItemId === item.id);
      if (existing) {
        return prev.map((l) =>
          l.menuItemId === item.id
            ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + addQty), note: cleanNote ?? l.note }
            : l
        );
      }
      return [
        ...prev,
        {
          menuItemId: item.id,
          name: item.name,
          unitPrice: getMenuItemEffectivePrice(item),
          taxRate: Number(item.tax) || 0,
          imageUrl: item.imageUrl,
          isComposite: item.isComposite,
          quantity: Math.min(MAX_QTY, addQty),
          note: cleanNote,
        },
      ];
    });
    setPlacedOrder(null);
    setBadgeBump((n) => n + 1);
    setBarVisible(true);
  }, []);

  const changeQty = (menuItemId: number, delta: number) => {
    setCart((prev) =>
      prev
        .map((l) =>
          l.menuItemId === menuItemId
            ? { ...l, quantity: Math.min(MAX_QTY, l.quantity + delta) }
            : l
        )
        .filter((l) => l.quantity > 0)
    );
    touchCart();
  };

  const removeLine = (menuItemId: number) => {
    setCart((prev) => prev.filter((l) => l.menuItemId !== menuItemId));
    touchCart();
  };

  const setLineNote = (menuItemId: number, note: string) =>
    setCart((prev) =>
      prev.map((l) => (l.menuItemId === menuItemId ? { ...l, note: note.slice(0, NOTE_MAX) } : l))
    );

  const loadMethods = () => {
    setMethods(null);
    setMethodsError(null);
    tableMenuApi
      .getPaymentMethods()
      .then((rows) => {
        setMethods(rows);
        if (rows.length === 1) setSelectedMethodId(rows[0].id);
      })
      .catch(() => setMethodsError("Could not load payment methods. Please try again."));
  };

  const openPayment = () => {
    if (cartLines.length === 0) return;
    setPlaceError(null);
    setPlacedOrder(null);
    if (!canOrder) return;
    setPayStep("choose");
    setPaymentOpen(true);
    if (methods === null || methodsError) loadMethods();
  };

  const placeOrder = async () => {
    if (!selectedMethodId || cartLines.length === 0 || placing) return;
    setPlacing(true);
    setPlaceError(null);
    try {
      const result = await tableMenuApi.placeOrder({
        qrCode,
        paymentMethodId: selectedMethodId,
        items: cartLines.map((l) => ({
          menuItemId: l.menuItemId,
          quantity: l.quantity,
          note: l.note?.trim() || undefined,
        })),
      });
      setPlacedOrder(result);
      setCart([]);
      setCartOpen(false);
      setPaymentOpen(false);
      setReceiptOpen(true); // customer gets the receipt straight away
      window.scrollTo(0, 0);
    } catch (err) {
      if (isNoSessionError(err)) {
        // The shift closed while the customer was ordering.
        setOrderingOpen(false);
        setPlaceError(`${CLOSED_SO} ${CLOSED_EN}`);
      } else {
        setPlaceError(getApiErrorMessage(err, "Could not place your order. Please try again."));
      }
    } finally {
      setPlacing(false);
    }
  };

  const selectedMethod = methods?.find((m) => m.id === selectedMethodId) ?? null;

  const closePayment = () => {
    if (!placing) setPaymentOpen(false);
  };

  if (loading && qrCode) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#faf8f5] gap-4">
        <div className="size-16 rounded-2xl bg-white shadow-lg flex items-center justify-center">
          <Loader2 className="size-7 animate-spin text-[#5b1017]" />
        </div>
        <p className="text-sm text-zinc-500 font-medium tracking-wide">Preparing your menu…</p>
      </div>
    );
  }

  if (!qrCode || error || !menuData) {
    return (
      <div className="min-h-screen flex flex-col items-center justify-center bg-[#faf8f5] px-6 text-center">
        <div className="size-20 rounded-3xl bg-white shadow-xl flex items-center justify-center mb-5">
          <UtensilsCrossed className="size-9 text-zinc-300" />
        </div>
        <h1 className="text-xl font-bold text-zinc-800 mb-2">Menu unavailable</h1>
        <p className="text-sm text-zinc-500 max-w-xs leading-relaxed">{qrCode ? error : "Invalid QR code"}</p>
      </div>
    );
  }

  if (receiptOpen && placedOrder) {
    return (
      <TableOrderReceipt
        orderId={placedOrder.orderId}
        token={placedOrder.receiptToken}
        onBack={() => setReceiptOpen(false)}
      />
    );
  }

  return (
    <div className="min-h-screen bg-[#faf8f5] flex flex-col text-zinc-900">
      {/* Sticky top: search + cart, then categories */}
      <div className="sticky top-0 z-20 bg-[#faf8f5]/95 backdrop-blur-md border-b border-zinc-200/70 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 pt-3 pb-2 flex items-center gap-2.5">
          <div className="relative flex-1 min-w-0">
            <Search className="size-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-zinc-400 pointer-events-none" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search the menu…"
              aria-label="Search the menu"
              className="w-full h-11 pl-10 pr-9 bg-white rounded-xl text-base text-zinc-800 placeholder:text-zinc-400 outline-none border border-zinc-200 focus:border-[#5b1017]/50 focus:ring-2 focus:ring-[#5b1017]/15 [&::-webkit-search-cancel-button]:hidden"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch("")}
                aria-label="Clear search"
                className="absolute right-1.5 top-1/2 -translate-y-1/2 size-8 rounded-full flex items-center justify-center text-zinc-400 hover:text-zinc-700"
              >
                <X className="size-4" />
              </button>
            )}
          </div>
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            aria-label={`Open cart, ${cartCount} item${cartCount === 1 ? "" : "s"}`}
            className="relative shrink-0 size-11 rounded-xl text-white flex items-center justify-center shadow-md active:scale-95 transition-transform"
            style={{ backgroundColor: BRAND }}
          >
            <ShoppingCart className="size-5" />
            {cartCount > 0 && (
              <span
                key={badgeBump}
                className="absolute -top-1.5 -right-1.5 min-w-5 h-5 px-1 rounded-full bg-amber-400 text-[11px] font-black text-zinc-900 flex items-center justify-center ring-2 ring-[#faf8f5] tabular-nums animate-in zoom-in-50 duration-200"
              >
                {cartCount > 99 ? "99+" : cartCount}
              </span>
            )}
          </button>
        </div>
        <div className="max-w-2xl mx-auto px-4 pb-2.5 flex gap-2 overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
          <CategoryPill
            active={selectedCategory === "all"}
            onClick={() => setSelectedCategory("all")}
            label="All"
            count={allItems.length}
          />
          {categories.map((cat: PublicMenuCategory) => (
            <CategoryPill
              key={cat.id}
              active={selectedCategory === cat.id}
              onClick={() => setSelectedCategory(cat.id)}
              label={cat.name}
              count={cat.menuitem?.length || 0}
            />
          ))}
        </div>
      </div>

      <main className="flex-1 max-w-2xl mx-auto w-full px-4 py-5 pb-28 space-y-8">
        {orderingOpen === false && <OrderingClosedBanner />}
        {placedOrder && !paymentOpen && (
          <div className="rounded-2xl bg-emerald-50 border border-emerald-200 p-4 flex items-start gap-3">
            <CheckCircle2 className="size-5 text-emerald-600 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <p className="text-sm font-bold text-emerald-800">
                Order #{placedOrder.orderId} sent to the kitchen
              </p>
              <p className="text-xs text-emerald-700 mt-0.5">
                {money(placedOrder.total)} · {placedOrder.paymentMethod.name} · {tableLabel}
              </p>
              <button
                type="button"
                onClick={() => setReceiptOpen(true)}
                className="mt-2 text-xs font-bold text-emerald-800 underline underline-offset-2"
              >
                View receipt
              </button>
            </div>
          </div>
        )}

        {filteredItems.length === 0 ? (
          <div className="text-center py-20">
            <div className="size-16 rounded-2xl bg-white shadow-md flex items-center justify-center mx-auto mb-4">
              <Search className="size-7 text-zinc-300" />
            </div>
            <p className="text-base font-semibold text-zinc-700">No dishes found</p>
            <p className="text-sm text-zinc-400 mt-1">Try a different search or category</p>
          </div>
        ) : (
          itemsByCategory.map(({ category, items }) => (
            <section key={category.id}>
              {selectedCategory === "all" && (
                <h2 className="mb-3 flex items-baseline gap-2 text-xl font-black tracking-tight text-zinc-900">
                  {category.name}
                  <span className="text-xs font-semibold text-zinc-400 tabular-nums">
                    {items.length} item{items.length === 1 ? "" : "s"}
                  </span>
                </h2>
              )}
              <div className="grid grid-cols-2 gap-3 sm:gap-4">
                {items.map((item) => (
                  <MenuItemCard
                    key={item.id}
                    item={item}
                    inCart={qtyById.get(item.id) ?? 0}
                    canOrder={canOrder}
                    onAdd={() => canOrder && addToCart(item)}
                    onOpen={() => openDetails(item)}
                  />
                ))}
              </div>
            </section>
          ))
        )}
      </main>

      {/* Bottom shortcut to the cart: hides itself a minute after the last cart change */}
      {cartCount > 0 && barVisible && !cartOpen && !paymentOpen && (
        <div className="fixed bottom-0 inset-x-0 z-30 p-4 pb-[max(1rem,env(safe-area-inset-bottom))] pointer-events-none animate-in fade-in slide-in-from-bottom-4 duration-200">
          <button
            type="button"
            onClick={() => setCartOpen(true)}
            className="pointer-events-auto max-w-2xl mx-auto w-full flex items-center justify-between gap-3 text-white rounded-2xl px-5 py-4 shadow-2xl font-bold"
            style={{ backgroundColor: BRAND }}
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingCart className="size-5" />
              View cart ({cartCount})
            </span>
            <span className="tabular-nums">{money(total)}</span>
          </button>
        </div>
      )}

      {/* Cart page: replaces the whole screen at every width (POS-style rows), content centered */}
      {cartOpen && (
        <div className="fixed inset-0 z-40">
          <div
            role="dialog"
            aria-modal="true"
            aria-label="Your cart"
            className="h-full w-full bg-zinc-50 flex flex-col animate-in fade-in slide-in-from-right-4 duration-200"
          >
            <div className={cn("shrink-0 bg-white border-b border-zinc-200/70 pt-[max(1rem,env(safe-area-inset-top))] pb-3 flex items-center gap-3", PAGE_GUTTER)}>
              <button
                type="button"
                onClick={() => setCartOpen(false)}
                aria-label="Back to menu"
                className="size-9 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-600 shrink-0"
              >
                <ArrowLeft className="size-5" />
              </button>
              <div className="min-w-0 flex-1">
                <h2 className="text-lg font-black leading-tight">Your order</h2>
                <p className="text-xs text-zinc-500">
                  {tableLabel} · {cartCount} item{cartCount === 1 ? "" : "s"}
                </p>
              </div>
            </div>

            <div className={cn("flex-1 min-h-0 overflow-y-auto py-4 space-y-2", PAGE_GUTTER)}>
              {orderingOpen === false && <OrderingClosedBanner />}
              {cartLines.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center text-center py-10">
                  <div className="size-16 rounded-full bg-zinc-100 flex items-center justify-center mb-3">
                    <ShoppingCart className="size-7 text-zinc-300" />
                  </div>
                  <p className="text-sm font-semibold text-zinc-600">No items yet</p>
                  <p className="text-xs text-zinc-400 mt-1">Tap + on a dish to add it.</p>
                </div>
              ) : (
                cartLines.map((line) => (
                  <div
                    key={line.menuItemId}
                    className="bg-white border border-zinc-100 rounded-xl px-3 py-2.5 shadow-sm"
                  >
                    <div className="flex items-center gap-2.5">
                      <div className="size-11 rounded-lg overflow-hidden bg-zinc-50 border border-zinc-100 shrink-0 flex items-center justify-center">
                        {line.imageUrl ? (
                          <img src={line.imageUrl} alt="" className="w-full h-full object-cover" />
                        ) : (
                          <ImageIcon className="size-4 text-zinc-300" />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <p className="text-sm font-semibold truncate">
                          {line.name}
                          {line.isComposite && (
                            <span className="ml-1.5 text-[10px] font-bold uppercase text-violet-600">Combo</span>
                          )}
                        </p>
                        <p className="text-[11px] text-zinc-400 tabular-nums">{money(line.unitPrice)} each</p>
                      </div>
                      <span className="shrink-0 text-right text-sm font-bold tabular-nums text-[#5b1017]">
                        {money(line.unitPrice * line.quantity)}
                      </span>
                      <button
                        type="button"
                        onClick={() => removeLine(line.menuItemId)}
                        aria-label={`Remove ${line.name}`}
                        className="shrink-0 size-8 rounded-md flex items-center justify-center text-zinc-400 hover:text-red-600 active:bg-red-50"
                      >
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                    <div className="mt-2 flex items-center gap-2">
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => changeQty(line.menuItemId, -1)}
                          aria-label={`Decrease ${line.name}`}
                          className="size-8 rounded-md border border-zinc-200 bg-white text-zinc-500 flex items-center justify-center hover:border-[#5b1017] hover:text-[#5b1017] active:bg-zinc-100"
                        >
                          <Minus className="size-3.5" />
                        </button>
                        <span className="min-w-[1.25rem] text-center text-sm font-bold tabular-nums">{line.quantity}</span>
                        <button
                          type="button"
                          onClick={() => changeQty(line.menuItemId, 1)}
                          disabled={line.quantity >= MAX_QTY}
                          aria-label={`Increase ${line.name}`}
                          className="size-8 rounded-md border border-zinc-200 bg-white text-zinc-500 flex items-center justify-center hover:border-[#5b1017] hover:text-[#5b1017] active:bg-zinc-100 disabled:opacity-40"
                        >
                          <Plus className="size-3.5" />
                        </button>
                      </div>
                      <input
                        type="text"
                        value={line.note ?? ""}
                        onChange={(e) => setLineNote(line.menuItemId, e.target.value)}
                        maxLength={NOTE_MAX}
                        placeholder="Note (e.g. no sugar)"
                        aria-label={`Note for ${line.name}`}
                        className="flex-1 min-w-0 h-8 px-2.5 text-base sm:text-xs bg-zinc-50 border border-zinc-200 rounded-md outline-none focus:border-[#5b1017]/50 focus:bg-white placeholder:text-zinc-400"
                      />
                    </div>
                  </div>
                ))
              )}
            </div>

            {cartLines.length > 0 && (
              <div className={cn("shrink-0 border-t border-zinc-200/70 bg-white pt-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] space-y-1.5", PAGE_GUTTER)}>
                <Row label="Line total" value={money(subTotal)} />
                {taxTotal > 0 && <Row label="Tax / VAT" value={money(taxTotal)} />}
                <div className="flex items-end justify-between pt-1.5">
                  <span className="text-sm font-semibold text-zinc-500">Total bill</span>
                  <span className="text-2xl font-black text-[#5b1017] tabular-nums">{money(total)}</span>
                </div>
                <button
                  type="button"
                  onClick={openPayment}
                  disabled={!canOrder}
                  className="mt-3 w-full py-3.5 rounded-xl text-white font-bold text-base shadow-lg active:scale-[0.99] transition-transform disabled:opacity-50"
                  style={{ backgroundColor: BRAND }}
                >
                  Complete your order
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Item details popup: bottom sheet on phones, centered dialog on wider screens */}
      {detailItem && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-black/50 animate-in fade-in duration-150"
            onClick={() => setDetailItem(null)}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={detailItem.name}
            className="relative w-full sm:max-w-md max-h-[92vh] bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl flex flex-col overflow-hidden animate-in slide-in-from-bottom-8 sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200"
          >
            <div className="flex-1 min-h-0 overflow-y-auto">
              <div className="relative aspect-[4/3] bg-zinc-100">
                {detailItem.imageUrl ? (
                  <img src={detailItem.imageUrl} alt={detailItem.name} className="w-full h-full object-cover" />
                ) : (
                  <div className="w-full h-full flex items-center justify-center">
                    <ImageIcon className="size-12 text-zinc-300" />
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  aria-label="Close"
                  className="absolute top-3 right-3 size-9 rounded-full bg-white/90 backdrop-blur flex items-center justify-center text-zinc-700 shadow-md"
                >
                  <X className="size-5" />
                </button>
              </div>

              <div className="px-5 pt-4 pb-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#5b1017]/70">
                  {detailItem.categoryName}
                </p>
                <div className="mt-1 flex items-start justify-between gap-3">
                  <h2 className="text-xl font-black leading-tight">{detailItem.name}</h2>
                  <div className="text-right shrink-0">
                    <p className="text-xl font-black text-[#5b1017] tabular-nums">
                      {money(getMenuItemEffectivePrice(detailItem))}
                    </p>
                    {menuItemHasDiscount(detailItem) && (
                      <p className="text-xs text-zinc-400 line-through tabular-nums">
                        {money(Number(detailItem.price) || 0)}
                      </p>
                    )}
                  </div>
                </div>
                {detailItem.isComposite && detailItem.components?.length ? (
                  <p className="mt-2 text-xs font-medium text-violet-600">
                    {detailItem.components.map((c) => `${c.quantity}× ${c.name}`).join(" · ")}
                  </p>
                ) : null}
                {detailItem.description && (
                  <p className="mt-2 text-sm text-zinc-600 leading-relaxed whitespace-pre-line">
                    {detailItem.description}
                  </p>
                )}

                <label className="block mt-5 text-xs font-bold text-zinc-500" htmlFor="detail-note">
                  Note for the kitchen
                </label>
                <input
                  id="detail-note"
                  type="text"
                  value={detailNote}
                  onChange={(e) => setDetailNote(e.target.value.slice(0, NOTE_MAX))}
                  maxLength={NOTE_MAX}
                  placeholder="e.g. no sugar, extra hot"
                  className="mt-1.5 w-full h-11 px-3 text-base bg-zinc-50 border border-zinc-200 rounded-xl outline-none focus:border-[#5b1017]/50 focus:bg-white placeholder:text-zinc-400"
                />
              </div>
            </div>

            <div className="shrink-0 border-t border-zinc-100 px-5 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))] flex items-center gap-3">
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => setDetailQty((q) => Math.max(1, q - 1))}
                  disabled={detailQty <= 1}
                  aria-label="Decrease quantity"
                  className="size-11 rounded-xl border border-zinc-200 flex items-center justify-center text-zinc-600 active:bg-zinc-100 disabled:opacity-40"
                >
                  <Minus className="size-4" />
                </button>
                <span className="w-8 text-center text-lg font-black tabular-nums" aria-live="polite">
                  {detailQty}
                </span>
                <button
                  type="button"
                  onClick={() => setDetailQty((q) => Math.min(MAX_QTY, q + 1))}
                  disabled={detailQty >= MAX_QTY}
                  aria-label="Increase quantity"
                  className="size-11 rounded-xl border border-zinc-200 flex items-center justify-center text-zinc-600 active:bg-zinc-100 disabled:opacity-40"
                >
                  <Plus className="size-4" />
                </button>
              </div>
              <button
                type="button"
                disabled={!isItemOrderable(detailItem) || !canOrder}
                onClick={() => {
                  addToCart(detailItem, detailQty, detailNote);
                  setDetailItem(null);
                }}
                className="flex-1 h-12 rounded-xl text-white font-bold text-sm sm:text-base flex items-center justify-between px-4 gap-2 shadow-lg disabled:opacity-50 active:scale-[0.99] transition-transform"
                style={{ backgroundColor: BRAND }}
              >
                <span>{!canOrder ? "Ordering closed" : isItemOrderable(detailItem) ? "Add to cart" : "Unavailable"}</span>
                <span className="tabular-nums">
                  {money(roundCents(getMenuItemEffectivePrice(detailItem) * detailQty))}
                </span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Payment method dialog */}
      {paymentOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center">
          <button
            type="button"
            aria-label="Close"
            className="absolute inset-0 bg-black/50"
            onClick={closePayment}
          />
          <div
            role="dialog"
            aria-modal="true"
            aria-label={placedOrder ? "Order placed" : "Choose payment method"}
            className="relative w-full sm:max-w-md max-h-[88vh] overflow-y-auto bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl px-5 pt-5 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
          >
              {payStep === "choose" ? (
              <>
                <div className="flex items-center gap-3 mb-1">
                  <button
                    type="button"
                    onClick={closePayment}
                    aria-label="Back to cart"
                    className="size-9 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-600"
                  >
                    <ArrowLeft className="size-5" />
                  </button>
                  <div>
                    <h2 className="text-lg font-black">Payment method</h2>
                    <p className="text-xs text-zinc-500">Choose how you will pay · {money(total)}</p>
                  </div>
                </div>

                <div className="mt-4 space-y-2.5" role="radiogroup" aria-label="Payment methods">
                  {methodsError ? (
                    <div className="rounded-2xl bg-red-50 border border-red-100 p-4 text-sm text-red-700">
                      {methodsError}
                      <button type="button" onClick={loadMethods} className="block mt-2 font-bold underline">
                        Try again
                      </button>
                    </div>
                  ) : methods === null ? (
                    <div className="py-10 flex justify-center">
                      <Loader2 className="size-6 animate-spin text-[#5b1017]" />
                    </div>
                  ) : methods.length === 0 ? (
                    <p className="rounded-2xl bg-zinc-50 p-4 text-sm text-zinc-500">
                      No payment methods are available right now. Please ask our staff.
                    </p>
                  ) : (
                    methods.map((m) => {
                      const active = selectedMethodId === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          onClick={() => setSelectedMethodId(m.id)}
                          className={cn(
                            "w-full flex items-center gap-3 rounded-2xl border-2 px-4 py-3.5 text-left transition-colors",
                            active ? "border-[#5b1017] bg-[#5b1017]/[0.04]" : "border-zinc-200 bg-white"
                          )}
                        >
                          <span
                            className={cn(
                              "size-10 rounded-xl flex items-center justify-center shrink-0",
                              active ? "bg-[#5b1017] text-white" : "bg-zinc-100 text-zinc-500"
                            )}
                          >
                            <Wallet className="size-5" />
                          </span>
                          <span className="flex-1 min-w-0 font-bold truncate">{m.name}</span>
                          <span
                            className={cn(
                              "size-5 rounded-full border-2 flex items-center justify-center shrink-0",
                              active ? "border-[#5b1017]" : "border-zinc-300"
                            )}
                          >
                            {active && <span className="size-2.5 rounded-full bg-[#5b1017]" />}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>

                {placeError && (
                  <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{placeError}</p>
                )}

                <button
                  type="button"
                  onClick={() => {
                    setPlaceError(null);
                    setPayStep("confirm");
                  }}
                  disabled={!selectedMethodId || cartLines.length === 0 || !canOrder}
                  className="mt-5 w-full py-3.5 rounded-2xl text-white font-bold text-base disabled:opacity-50 inline-flex items-center justify-center gap-2"
                  style={{ backgroundColor: BRAND }}
                >
                  Next
                </button>
              </>
              ) : (
              <>
                <div className="flex items-center gap-3 mb-1">
                  <button
                    type="button"
                    onClick={() => !placing && setPayStep("choose")}
                    aria-label="Back to payment methods"
                    className="size-9 rounded-full bg-zinc-100 flex items-center justify-center text-zinc-600"
                  >
                    <ArrowLeft className="size-5" />
                  </button>
                  <div>
                    <h2 className="text-lg font-black">Confirm payment</h2>
                    <p className="text-xs text-zinc-500">{tableLabel} · {cartCount} item{cartCount === 1 ? "" : "s"}</p>
                  </div>
                </div>

                <div className="mt-4 rounded-2xl border border-zinc-200 bg-zinc-50 p-4 space-y-3">
                  <div className="flex items-center gap-3">
                    <span className="size-10 rounded-xl bg-[#5b1017] text-white flex items-center justify-center shrink-0">
                      <Wallet className="size-5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs text-zinc-500">Payment method</p>
                      <p className="font-bold truncate">{selectedMethod?.name ?? "—"}</p>
                    </div>
                  </div>
                  <div className="flex items-end justify-between border-t border-zinc-200 pt-3">
                    <span className="text-sm font-semibold text-zinc-500">Total to pay</span>
                    <span className="text-2xl font-black text-[#5b1017] tabular-nums">{money(total)}</span>
                  </div>
                </div>

                {placeError && (
                  <p className="mt-3 rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700">{placeError}</p>
                )}

                <button
                  type="button"
                  onClick={placeOrder}
                  disabled={!selectedMethodId || placing || cartLines.length === 0 || !canOrder}
                  className="mt-5 w-full py-3.5 rounded-2xl text-white font-bold text-base disabled:opacity-50 inline-flex items-center justify-center gap-2"
                  style={{ backgroundColor: BRAND }}
                >
                  {placing && <Loader2 className="size-4 animate-spin" />}
                  {placing ? "Confirming…" : `Confirm payment · ${money(total)}`}
                </button>
              </>
              )}
          </div>
        </div>
      )}
    </div>
  );
}

const CLOSED_SO = "Sodhawow macamiil, naga raali noqo, weli qaadista dalabaadka lama furin. Waxyar noo dulqaado, mahadsanid.";
const CLOSED_EN = "Welcome, dear customer. Sorry, we haven't started taking orders yet. Please bear with us a little. Thank you.";

function isNoSessionError(err: unknown): boolean {
  const e = err as { response?: { status?: number; data?: { code?: string } } };
  return e?.response?.status === 409 && e.response.data?.code === "NO_ACTIVE_SESSION";
}

function OrderingClosedBanner() {
  return (
    <div role="status" className="rounded-2xl border border-amber-200 bg-amber-50 p-4 flex items-start gap-3">
      <Clock className="size-5 text-amber-600 shrink-0 mt-0.5" />
      <div className="min-w-0">
        <p className="text-sm font-bold text-amber-900">{CLOSED_SO}</p>
        <p className="text-xs text-amber-800 mt-0.5">{CLOSED_EN}</p>
      </div>
    </div>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <div className="flex items-center justify-between text-sm">
      <span className="text-zinc-500">{label}</span>
      <span className={cn("tabular-nums", strong ? "font-black text-[#5b1017]" : "font-semibold text-zinc-800")}>
        {value}
      </span>
    </div>
  );
}

function CategoryPill({
  active,
  onClick,
  label,
  count,
}: {
  active: boolean;
  onClick: () => void;
  label: string;
  count: number;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "shrink-0 px-4 py-2.5 rounded-2xl text-xs font-bold transition-all duration-200",
        active
          ? "bg-primary text-white shadow-lg shadow-primary/25 scale-[1.02]"
          : "bg-white text-zinc-600 border border-zinc-200/80 hover:border-primary/30 hover:text-primary shadow-sm"
      )}
    >
      {label}
      <span className={cn("ml-1.5 tabular-nums", active ? "text-white/80" : "text-zinc-400")}>
        {count}
      </span>
    </button>
  );
}

function MenuItemCard({
  item,
  inCart,
  canOrder,
  onAdd,
  onOpen,
}: {
  item: MenuItem;
  inCart: number;
  canOrder: boolean;
  onAdd: () => void;
  onOpen: () => void;
}) {
  const hasDiscount = menuItemHasDiscount(item);
  const effectivePrice = getMenuItemEffectivePrice(item);
  const discountPct = getMenuItemDiscountPercent(item);
  const comboParts =
    item.isComposite && item.components?.length
      ? item.components.map((c) => `${c.quantity}× ${c.name}`).join(" · ")
      : null;

  return (
    <article
      role="button"
      tabIndex={0}
      aria-label={`View ${item.name}`}
      onClick={onOpen}
      onKeyDown={(e) => {
        if (e.target !== e.currentTarget) return;
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          onOpen();
        }
      }}
      className="group cursor-pointer outline-none focus-visible:ring-2 focus-visible:ring-primary/40 bg-white rounded-2xl overflow-hidden border border-zinc-100 shadow-sm hover:shadow-xl hover:shadow-primary/5 hover:-translate-y-0.5 transition-all duration-300 flex flex-col">
      {/* Image */}
      <div className="relative aspect-[4/3] overflow-hidden bg-zinc-100">
        {item.imageUrl ? (
          <img
            src={item.imageUrl}
            alt={item.name}
            className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
          />
        ) : (
          <div className="w-full h-full flex flex-col items-center justify-center gap-2 bg-gradient-to-br from-zinc-50 to-zinc-100">
            <ImageIcon className="size-8 text-zinc-300" />
          </div>
        )}

        {item.isRecommended && (
          <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-400 text-amber-950 text-[9px] font-black uppercase tracking-wider shadow-md">
            <Star className="size-2.5 fill-current" />
            Popular
          </span>
        )}

        {item.isComposite && (
          <span className="absolute top-2.5 left-2.5 inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-violet-600 text-white text-[9px] font-black uppercase tracking-wider shadow-md">
            Combo
          </span>
        )}

        {hasDiscount && discountPct > 0 && (
          <span className="absolute top-2.5 right-2.5 px-2 py-1 rounded-lg bg-emerald-500 text-white text-[10px] font-black shadow-md">
            -{discountPct}%
          </span>
        )}
      </div>

      {/* Content */}
      <div className="p-3.5 flex flex-col flex-1">
        <h3 className="text-sm font-bold text-zinc-900 leading-snug line-clamp-2 min-h-[2.5rem]">
          {item.name}
        </h3>

        {comboParts && (
          <p className="text-[10px] text-violet-600 font-medium mt-1 line-clamp-2">{comboParts}</p>
        )}

        {item.description && (
          <p className="text-[11px] text-zinc-500 line-clamp-2 mt-1.5 leading-relaxed flex-1">
            {item.description}
          </p>
        )}

        <div className="mt-3 pt-3 border-t border-zinc-100 flex items-center justify-between gap-2">
          {hasDiscount || (item.savings != null && item.savings > 0) ? (
            <div className="flex items-baseline gap-1.5 flex-wrap min-w-0">
              <span className="text-base font-black text-primary tabular-nums">
                ${effectivePrice.toFixed(2)}
              </span>
              {(hasDiscount || item.componentsTotal) && (
                <span className="text-[11px] text-zinc-400 line-through tabular-nums">
                  ${Number(item.componentsTotal ?? item.price).toFixed(2)}
                </span>
              )}
            </div>
          ) : (
            <span className="text-base font-black text-primary tabular-nums">
              ${effectivePrice.toFixed(2)}
            </span>
          )}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation(); // the + adds 1 directly; only the rest of the card opens details
              onAdd();
            }}
            disabled={!item.isAvailable || !canOrder}
            className="relative size-9 rounded-xl bg-primary text-white flex items-center justify-center shadow-md disabled:opacity-40 shrink-0 active:scale-90 transition-transform"
            aria-label={`Add ${item.name}`}
          >
            <Plus className="size-4" />
            {inCart > 0 && (
              <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full bg-amber-400 text-[10px] font-black text-zinc-900 flex items-center justify-center tabular-nums">
                {inCart}
              </span>
            )}
          </button>
        </div>
      </div>
    </article>
  );
}
