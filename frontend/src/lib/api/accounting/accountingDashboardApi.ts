import { companyApi } from "./configuration/companyApi";
import api from "../axios";

export interface AccountingDashboardData {
  totalRevenue: number;
  expenses: number;
  netProfit: number;
  cashBalance: number;
  bankBalance: number;
  chartData: AccountingChartPoint[];
  expenseBreakdown: AccountingExpensePoint[];
  recentTransactions: AccountingRecentTransaction[];
  updatedAt: string;
}

/** Headline numbers for the main dashboard, computed by one server-side aggregate. */
export interface AccountingHeadline {
  totalRevenue: number;
  expenses: number;
  netProfit: number;
  cashBalance: number;
  bankBalance: number;
  posSales: {
    accounting: { orders: number; total: number; vat: number };
    restaurant: { orders: number; total: number; vat: number };
    difference: number;
  };
  updatedAt: string;
}

export interface AccountingChartPoint {
  date: string;
  revenue: number;
  expense: number;
  cashIn: number;
  cashOut: number;
}

export interface AccountingExpensePoint {
  name: string;
  value: number;
  amount: number;
  color: string;
}

export interface AccountingRecentTransaction {
  id: number;
  date: string;
  type: string;
  description: string;
  account: string;
  amount: number;
  status: string;
}

const COLORS = ['#5b1017', '#f99bab', '#d94b63', '#e9c4ca', '#8b5a63'];

function isoDate(date: Date) {
  return date.toISOString().slice(0, 10);
}

function periodRange(period = 'All Time') {
  if (period === 'All Time' || period === 'All') {
    return {};
  }
  const now = new Date();
  if (period === 'Last Month') {
    return {
      startDate: isoDate(new Date(now.getFullYear(), now.getMonth() - 1, 1)),
      endDate: isoDate(new Date(now.getFullYear(), now.getMonth(), 0)),
    };
  }
  if (period === 'This Quarter') {
    const quarterStartMonth = Math.floor(now.getMonth() / 3) * 3;
    return {
      startDate: isoDate(new Date(now.getFullYear(), quarterStartMonth, 1)),
      endDate: isoDate(new Date(now.getFullYear(), quarterStartMonth + 3, 0)),
    };
  }
  if (period === 'This Month') {
    return {
      startDate: isoDate(new Date(now.getFullYear(), now.getMonth(), 1)),
      endDate: isoDate(new Date(now.getFullYear(), now.getMonth() + 1, 0)),
    };
  }
  return {};
}

function emptyDashboard(): AccountingDashboardData {
  return {
    totalRevenue: 0,
    expenses: 0,
    netProfit: 0,
    cashBalance: 0,
    bankBalance: 0,
    chartData: [],
    expenseBreakdown: [],
    recentTransactions: [],
    updatedAt: new Date().toISOString(),
  };
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? value as Record<string, unknown> : {};
}

function array(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

function num(value: unknown) {
  return Number(value || 0);
}

function chartLabel(dateValue: unknown) {
  const key = String(dateValue || new Date().toISOString()).slice(0, 10);
  const parsed = new Date(key);
  return {
    key,
    label: Number.isNaN(parsed.getTime())
      ? key
      : parsed.toLocaleDateString('en-GB', { timeZone: 'Africa/Mogadishu', month: 'short', day: 'numeric' }),
  };
}

export const accountingDashboardApi = {
  getHeadline: async (): Promise<AccountingHeadline | null> => {
    const companies = await companyApi.getAll();
    const company = companies.find((item) => item.is_active !== false) ?? companies[0];
    if (!company) return null;
    const res = await api.get('/accounting/reports/dashboard-summary', { params: { company_id: Number(company.id) } });
    return res.data.data as AccountingHeadline;
  },

  /** Full accounting dashboard for a period – one server-side aggregate request. */
  getSummary: async (period = 'All Time'): Promise<AccountingDashboardData> => {
    const companies = await companyApi.getAll();
    const company = companies.find((item) => item.is_active !== false) ?? companies[0];
    if (!company) {
      return emptyDashboard();
    }
    const range = periodRange(period);
    const res = await api.get('/accounting/reports/dashboard-summary', {
      params: { company_id: Number(company.id), start_date: range.startDate, end_date: range.endDate },
    });
    const d = record(res.data?.data);
    const chartData = array(d.chartData).map(record).map((point) => ({
      date: chartLabel(point.date).label,
      revenue: num(point.revenue),
      expense: num(point.expense),
      cashIn: num(point.cashIn),
      cashOut: num(point.cashOut),
    }));
    const expenseBreakdown = array(d.expenseBreakdown).map(record).map((item, index) => ({
      name: String(item.name || 'Expense'),
      value: num(item.value),
      amount: num(item.amount),
      color: COLORS[index % COLORS.length],
    }));
    const recentTransactions = array(d.recentTransactions).map(record).map((tx) => ({
      id: num(tx.id),
      date: String(tx.date || new Date().toISOString()),
      type: String(tx.type || 'Journal'),
      description: String(tx.description || 'Journal entry'),
      account: String(tx.account || 'Ledger'),
      amount: num(tx.amount),
      status: String(tx.status || 'Posted'),
    }));
    return {
      totalRevenue: num(d.totalRevenue),
      expenses: num(d.expenses),
      netProfit: num(d.netProfit),
      cashBalance: num(d.cashBalance),
      bankBalance: num(d.bankBalance),
      chartData,
      expenseBreakdown,
      recentTransactions,
      updatedAt: String(d.updatedAt || new Date().toISOString()),
    };
  },
};
