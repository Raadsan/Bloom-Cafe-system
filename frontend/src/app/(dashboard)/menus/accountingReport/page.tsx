import { redirect } from "next/navigation";

/** Old location of the accounting report – it now lives under Report → Sales vs Accounting. */
export default function AccountingReportRedirect() {
  redirect("/report/reconciliation");
}
