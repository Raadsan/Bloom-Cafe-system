/** Customer-facing pages that must never require a staff login (QR table menu, receipts). */
export function isPublicCustomerPath(pathname: string): boolean {
  return pathname.startsWith("/menu/") || pathname.startsWith("/pos/ticket/");
}
