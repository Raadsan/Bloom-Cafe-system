import { Prisma } from '@prisma/client';
import prisma from '../../../config/db.js';

/**
 * Helper to get the correct fiscal period or date range for reports
 */
const getEntryFilter = (startDate, endDate, periodId) => {
  const filter = {};
  if (periodId) filter.fiscal_period_id = parseInt(periodId);
  if (!periodId && (startDate || endDate)) {
    filter.entry_date = {};
    if (startDate) filter.entry_date.gte = new Date(startDate);
    if (endDate) filter.entry_date.lte = new Date(endDate);
  }
  return filter;
};

/** Raw queries return UNSIGNED INT columns as BigInt, which JSON can't serialize. */
const plain = (row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v]));

/** SQL version of getEntryFilter (alias e = journal_entries). */
const entryFilterSql = (startDate, endDate, periodId) => {
  if (periodId) return Prisma.sql`AND e.fiscal_period_id = ${parseInt(periodId)}`;
  const parts = [];
  if (startDate) parts.push(Prisma.sql`AND e.entry_date >= ${new Date(startDate)}`);
  if (endDate) parts.push(Prisma.sql`AND e.entry_date <= ${new Date(endDate)}`);
  return parts.length ? Prisma.join(parts, ' ') : Prisma.empty;
};

// GET General Ledger
// One joined query (was: journal_items + 3 relation look-ups over ~14k lines → over a minute).
// Same response shape as before: item columns + journal_entries / chart_of_accounts / currencies.
export const getGeneralLedger = async (req, res) => {
  try {
    const { company_id, start_date, end_date, period_id, account_id } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });
    const companyId = parseInt(company_id);
    const f = entryFilterSql(start_date, end_date, period_id);
    const accountFilter = account_id ? Prisma.sql`AND i.account_id = ${parseInt(account_id)}` : Prisma.empty;

    const rows = await prisma.$queryRaw`
      SELECT i.id, i.entry_id, i.sequence, i.account_id, i.label, i.partner_type, i.partner_id, i.debit, i.credit,
             i.currency_id, i.amount_currency, i.is_reconciled, i.matching_number,
             e.entry_date, e.entry_number, e.reference, e.narration,
             c.code AS acc_code, c.name AS acc_name, at.normal_balance AS acc_nb,
             cur.code AS cur_code, cur.symbol AS cur_symbol
      FROM journal_items i
      JOIN journal_entries e ON e.id = i.entry_id
      JOIN chart_of_accounts c ON c.id = i.account_id
      JOIN account_types at ON at.id = c.account_type_id
      LEFT JOIN currencies cur ON cur.id = i.currency_id
      WHERE e.company_id = ${companyId} AND e.state = 'posted' ${f} ${accountFilter}
      ORDER BY i.account_id ASC, e.entry_date ASC, i.id ASC`;

    const data = rows.map(plain).map((r) => ({
      id: r.id, entry_id: r.entry_id, sequence: r.sequence, account_id: r.account_id, label: r.label,
      partner_type: r.partner_type, partner_id: r.partner_id, debit: r.debit, credit: r.credit,
      currency_id: r.currency_id, amount_currency: r.amount_currency, is_reconciled: Boolean(r.is_reconciled),
      matching_number: r.matching_number,
      journal_entries: { entry_date: r.entry_date, entry_number: r.entry_number, reference: r.reference, narration: r.narration },
      chart_of_accounts: { code: r.acc_code, name: r.acc_name, account_types: { normal_balance: r.acc_nb } },
      currencies: r.cur_code != null ? { code: r.cur_code, symbol: r.cur_symbol } : null,
    }));
    res.status(200).json({ success: true, count: data.length, data });
  } catch (error) {
    console.error('General Ledger Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET Trial Balance
export const getTrialBalance = async (req, res) => {
  try {
    const { company_id, start_date, end_date, period_id } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });

    const where = {
      journal_entries: { company_id: parseInt(company_id), state: 'posted', ...getEntryFilter(start_date, end_date, period_id) }
    };
    const result = await prisma.journal_items.groupBy({
      by: ['account_id'],
      where,
      _sum: { debit: true, credit: true }
    });

    const accounts = await prisma.chart_of_accounts.findMany({
      where: { id: { in: result.map(r => r.account_id) } },
      select: { id: true, code: true, name: true, account_types: { select: { normal_balance: true } } }
    });

    const data = result.map(item => {
      const account = accounts.find(a => a.id === item.account_id);
      const debit = parseFloat(item._sum.debit || 0);
      const credit = parseFloat(item._sum.credit || 0);
      let balance = 0;
      
      if (account?.account_types?.normal_balance === 'debit') {
        balance = debit - credit;
      } else {
        balance = credit - debit;
      }

      return {
        account_id: item.account_id,
        account_code: account?.code,
        account_name: account?.name,
        normal_balance: account?.account_types?.normal_balance,
        total_debit: debit,
        total_credit: credit,
        balance
      };
    });

    res.status(200).json({ success: true, data });
  } catch (error) {
    console.error('Trial Balance Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET Profit and Loss (Income Statement)
export const getProfitAndLoss = async (req, res) => {
  try {
    const { company_id, start_date, end_date, period_id } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });

    const where = {
      journal_entries: { company_id: parseInt(company_id), state: 'posted', ...getEntryFilter(start_date, end_date, period_id) },
      chart_of_accounts: { account_types: { internal_group: { in: ['income', 'expense'] } } }
    };
    const result = await prisma.journal_items.groupBy({
      by: ['account_id'],
      where,
      _sum: { debit: true, credit: true }
    });

    const accounts = await prisma.chart_of_accounts.findMany({
      where: { id: { in: result.map(r => r.account_id) } },
      select: { id: true, code: true, name: true, account_types: { select: { internal_group: true, normal_balance: true } } }
    });

    let totalIncome = 0;
    let totalExpense = 0;
    const incomeAccounts = [];
    const expenseAccounts = [];

    result.forEach(item => {
      const account = accounts.find(a => a.id === item.account_id);
      if (!account) return;

      const debit = parseFloat(item._sum.debit || 0);
      const credit = parseFloat(item._sum.credit || 0);
      const balance = account.account_types.normal_balance === 'credit' ? (credit - debit) : (debit - credit);

      const entry = {
        account_id: account.id,
        account_code: account.code,
        account_name: account.name,
        balance
      };

      if (account.account_types.internal_group === 'income') {
        totalIncome += balance;
        incomeAccounts.push(entry);
      } else if (account.account_types.internal_group === 'expense') {
        totalExpense += balance;
        expenseAccounts.push(entry);
      }
    });

    const netIncome = totalIncome - totalExpense;

    res.status(200).json({
      success: true,
      data: {
        income: { total: totalIncome, accounts: incomeAccounts },
        expense: { total: totalExpense, accounts: expenseAccounts },
        net_income: netIncome
      }
    });
  } catch (error) {
    console.error('P&L Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET Cash Flow (direct movement of configured cash and bank GL accounts)
export const getCashFlow = async (req, res) => {
  try {
    const { company_id, start_date, end_date, period_id } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });
    const companyId = parseInt(company_id);
    const bankAccounts = await prisma.bank_accounts.findMany({
      where: { company_id: companyId, is_active: true, gl_account_id: { not: null } },
      select: { id: true, account_name: true, account_number: true, gl_account_id: true, currencies: { select: { code: true } } },
    });
    const accountIds = [...new Set(bankAccounts.map((row) => row.gl_account_id).filter(Boolean))];
    if (!accountIds.length) return res.json({ success: true, data: { accounts: [], opening_balance: 0, inflows: 0, outflows: 0, net_change: 0, closing_balance: 0 } });

    const periodWhere = { account_id: { in: accountIds }, journal_entries: { company_id: companyId, state: 'posted', ...getEntryFilter(start_date, end_date, period_id) } };
    const [periodGroups, openingGroups] = await Promise.all([
      prisma.journal_items.groupBy({ by: ['account_id'], where: periodWhere, _sum: { debit: true, credit: true } }),
      start_date && !period_id ? prisma.journal_items.groupBy({
        by: ['account_id'],
        where: { account_id: { in: accountIds }, journal_entries: { company_id: companyId, state: 'posted', entry_date: { lt: new Date(start_date) } } },
        _sum: { debit: true, credit: true },
      }) : Promise.resolve([]),
    ]);
    let openingBalance = 0; let inflows = 0; let outflows = 0;
    const accounts = bankAccounts.map((bank) => {
      const period = periodGroups.find((row) => row.account_id === bank.gl_account_id);
      const opening = openingGroups.find((row) => row.account_id === bank.gl_account_id);
      const openingAmount = Number(opening?._sum.debit || 0) - Number(opening?._sum.credit || 0);
      const received = Number(period?._sum.debit || 0);
      const paid = Number(period?._sum.credit || 0);
      openingBalance += openingAmount; inflows += received; outflows += paid;
      return { bank_account_id: bank.id, account_name: bank.account_name, account_number: bank.account_number, currency: bank.currencies.code, opening_balance: openingAmount, inflows: received, outflows: paid, net_change: received - paid, closing_balance: openingAmount + received - paid };
    });
    res.json({ success: true, data: { accounts, opening_balance: openingBalance, inflows, outflows, net_change: inflows - outflows, closing_balance: openingBalance + inflows - outflows } });
  } catch (error) {
    console.error('Cash Flow Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET Journal Report
// Two parallel joined queries (was: entries + nested items/accounts → over a minute cold).
export const getJournalReport = async (req, res) => {
  try {
    const { company_id, start_date, end_date, period_id, journal_id } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });
    const companyId = parseInt(company_id);
    const f = entryFilterSql(start_date, end_date, period_id);
    const journalFilter = journal_id ? Prisma.sql`AND e.journal_id = ${parseInt(journal_id)}` : Prisma.empty;

    const [entries, items] = await Promise.all([
      prisma.$queryRaw`
        SELECT e.*, j.id AS j_id, j.code AS j_code, j.name AS j_name
        FROM journal_entries e
        JOIN journals j ON j.id = e.journal_id
        WHERE e.company_id = ${companyId} AND e.state = 'posted' ${f} ${journalFilter}
        ORDER BY e.entry_date ASC, e.id ASC`,
      prisma.$queryRaw`
        SELECT i.*, c.code AS acc_code, c.name AS acc_name
        FROM journal_items i
        JOIN journal_entries e ON e.id = i.entry_id
        JOIN chart_of_accounts c ON c.id = i.account_id
        WHERE e.company_id = ${companyId} AND e.state = 'posted' ${f} ${journalFilter}
        ORDER BY i.entry_id ASC, i.sequence ASC, i.id ASC`,
    ]);

    const itemsByEntry = new Map();
    for (const { acc_code, acc_name, ...item } of items.map(plain)) {
      const list = itemsByEntry.get(item.entry_id) || [];
      list.push({ ...item, is_reconciled: Boolean(item.is_reconciled), chart_of_accounts: { code: acc_code, name: acc_name } });
      itemsByEntry.set(item.entry_id, list);
    }
    const data = entries.map(plain).map(({ j_id, j_code, j_name, ...entry }) => {
      const lines = itemsByEntry.get(entry.id) || [];
      return {
        ...entry,
        journals: { id: j_id, code: j_code, name: j_name },
        journal_items: lines,
        total_debit: lines.reduce((sum, line) => sum + Number(line.debit), 0),
        total_credit: lines.reduce((sum, line) => sum + Number(line.credit), 0),
      };
    });
    res.json({ success: true, data });
  } catch (error) {
    console.error('Journal Report Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

// GET Balance Sheet
export const getBalanceSheet = async (req, res) => {
  try {
    const { company_id, as_of_date } = req.query;
    if (!company_id) return res.status(400).json({ success: false, message: 'company_id is required' });

    const dateFilter = as_of_date ? new Date(as_of_date) : new Date();

    const where = {
      journal_entries: { 
        company_id: parseInt(company_id), 
        state: 'posted',
        entry_date: { lte: dateFilter }
      },
      chart_of_accounts: { account_types: { internal_group: { in: ['asset', 'liability', 'equity'] } } }
    };

    const result = await prisma.journal_items.groupBy({
      by: ['account_id'],
      where,
      _sum: { debit: true, credit: true }
    });

    const accounts = await prisma.chart_of_accounts.findMany({
      where: { id: { in: result.map(r => r.account_id) } },
      select: { id: true, code: true, name: true, account_types: { select: { internal_group: true, normal_balance: true } } }
    });

    let totalAssets = 0;
    let totalLiabilities = 0;
    let totalEquity = 0;
    
    const assets = [];
    const liabilities = [];
    const equity = [];

    result.forEach(item => {
      const account = accounts.find(a => a.id === item.account_id);
      if (!account) return;

      const debit = parseFloat(item._sum.debit || 0);
      const credit = parseFloat(item._sum.credit || 0);
      const balance = account.account_types.normal_balance === 'credit' ? (credit - debit) : (debit - credit);

      const entry = {
        account_id: account.id,
        account_code: account.code,
        account_name: account.name,
        balance
      };

      if (account.account_types.internal_group === 'asset') {
        totalAssets += balance;
        assets.push(entry);
      } else if (account.account_types.internal_group === 'liability') {
        totalLiabilities += balance;
        liabilities.push(entry);
      } else if (account.account_types.internal_group === 'equity') {
        totalEquity += balance;
        equity.push(entry);
      }
    });

    res.status(200).json({
      success: true,
      data: {
        as_of_date: dateFilter,
        assets: { total: totalAssets, accounts: assets },
        liabilities: { total: totalLiabilities, accounts: liabilities },
        equity: { total: totalEquity, accounts: equity }
      }
    });
  } catch (error) {
    console.error('Balance Sheet Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

// GET Dashboard summary – everything the accounting dashboards show, from SQL aggregates
// (they used to download every journal entry, then add it up in the browser).
// Query: company_id (required), start_date / end_date (optional, YYYY-MM-DD) for
// revenue, expenses, profit and the charts. Cash and bank balances are always "as of now".
export const getDashboardSummary = async (req, res) => {
  try {
    const companyId = parseInt(req.query.company_id);
    if (!companyId) return res.status(400).json({ success: false, message: 'company_id is required' });
    const dateKey = /^\d{4}-\d{2}-\d{2}$/;
    const from = dateKey.test(String(req.query.start_date || '')) ? new Date(`${req.query.start_date}T00:00:00Z`) : null;
    const to = dateKey.test(String(req.query.end_date || '')) ? new Date(`${req.query.end_date}T00:00:00Z`) : null;

    const [balances, bankLinks, methodLinks, posRows, salesRows, daily, recent] = await Promise.all([
      // per account: all-time debit/credit (balances) and in-range debit/credit (P&L, cash flow)
      prisma.$queryRaw`
        SELECT c.id, c.code, c.name, at.internal_group AS grp, at.normal_balance AS nb,
               SUM(i.debit) AS dr, SUM(i.credit) AS cr,
               SUM(CASE WHEN (${from} IS NULL OR e.entry_date >= ${from}) AND (${to} IS NULL OR e.entry_date <= ${to}) THEN i.debit ELSE 0 END) AS rdr,
               SUM(CASE WHEN (${from} IS NULL OR e.entry_date >= ${from}) AND (${to} IS NULL OR e.entry_date <= ${to}) THEN i.credit ELSE 0 END) AS rcr
        FROM journal_items i
        JOIN journal_entries e ON e.id = i.entry_id AND e.state = 'posted' AND e.company_id = ${companyId}
        JOIN chart_of_accounts c ON c.id = i.account_id
        JOIN account_types at ON at.id = c.account_type_id
        GROUP BY c.id, c.code, c.name, at.internal_group, at.normal_balance`,
      prisma.bank_accounts.findMany({ where: { company_id: companyId, is_active: true, gl_account_id: { not: null } }, select: { gl_account_id: true } }),
      prisma.payment_methods.findMany({ where: { gl_account_id: { not: null } }, select: { gl_account_id: true } }),
      // POS sales as booked in accounting (settlement debit), reversed orders excluded
      prisma.$queryRaw`
        SELECT COUNT(DISTINCT e.id) AS n, SUM(i.debit) AS total,
               SUM(CASE WHEN i.sequence = 30 THEN i.credit ELSE 0 END) AS vat
        FROM journal_entries e
        JOIN journal_items i ON i.entry_id = e.id
        JOIN \`order\` o ON o.id = e.source_id AND o.journalEntryId = e.id AND o.accountingStatus = 'posted'
        WHERE e.source_type = 'pos_order' AND e.state = 'posted' AND e.company_id = ${companyId}`,
      // POS sales as the restaurant reports count them (served/completed + paid)
      prisma.$queryRaw`
        SELECT COUNT(*) AS n, SUM(o.total) AS total, SUM(o.taxAmount) AS vat
        FROM \`order\` o JOIN payment p ON p.orderId = o.id
        WHERE o.status IN ('served','completed') AND p.status = 'paid'`,
      // per day and account, in range – for the revenue/expense and cash-flow charts
      prisma.$queryRaw`
        SELECT DATE_FORMAT(e.entry_date, '%Y-%m-%d') AS d, i.account_id AS aid, SUM(i.debit) AS dr, SUM(i.credit) AS cr
        FROM journal_items i
        JOIN journal_entries e ON e.id = i.entry_id AND e.state = 'posted' AND e.company_id = ${companyId}
        WHERE (${from} IS NULL OR e.entry_date >= ${from}) AND (${to} IS NULL OR e.entry_date <= ${to})
        GROUP BY d, i.account_id`,
      prisma.journal_entries.findMany({
        where: {
          company_id: companyId,
          state: 'posted',
          ...(from || to ? { entry_date: { ...(from ? { gte: from } : {}), ...(to ? { lte: to } : {}) } } : {}),
        },
        orderBy: [{ entry_date: 'desc' }, { id: 'desc' }],
        take: 6,
        select: {
          id: true, entry_date: true, source_type: true, narration: true, reference: true, entry_number: true, state: true,
          journals: { select: { name: true } },
          journal_items: { orderBy: { sequence: 'asc' }, select: { debit: true, credit: true, chart_of_accounts: { select: { name: true } } } },
        },
      }),
    ]);

    const bankIds = new Set(bankLinks.map((row) => Number(row.gl_account_id)));
    const methodIds = new Set(methodLinks.map((row) => Number(row.gl_account_id)));
    const accountInfo = new Map();
    let income = 0; let expenses = 0; let cash = 0; let bank = 0;
    const expenseAccounts = [];
    for (const row of balances) {
      const id = Number(row.id);
      const dr = Number(row.dr || 0); const cr = Number(row.cr || 0);
      const rdr = Number(row.rdr || 0); const rcr = Number(row.rcr || 0);
      const rangeBalance = row.nb === 'credit' ? rcr - rdr : rdr - rcr;
      const liquid = row.grp === 'asset' && (bankIds.has(id) || methodIds.has(id) || /cash|wallet/i.test(String(row.name)));
      accountInfo.set(id, { grp: row.grp, liquid });
      if (row.grp === 'income') income += rangeBalance;
      else if (row.grp === 'expense') {
        expenses += rangeBalance;
        if (rangeBalance) expenseAccounts.push({ name: String(row.name || row.code), amount: rangeBalance });
      } else if (row.grp === 'asset') {
        if (bankIds.has(id)) bank += dr - cr;
        else if (liquid) cash += dr - cr;
      }
    }

    const chartByDate = new Map();
    for (const row of daily) {
      const info = accountInfo.get(Number(row.aid));
      if (!info) continue;
      const dr = Number(row.dr || 0); const cr = Number(row.cr || 0);
      const point = chartByDate.get(row.d) || { key: row.d, revenue: 0, expense: 0, cashIn: 0, cashOut: 0 };
      if (info.grp === 'income') point.revenue += cr - dr;
      if (info.grp === 'expense') point.expense += dr - cr;
      if (info.liquid) { point.cashIn += dr; point.cashOut += cr; }
      chartByDate.set(row.d, point);
    }
    const chartData = [...chartByDate.values()]
      .sort((a, b) => a.key.localeCompare(b.key))
      .map((p) => ({ date: p.key, revenue: round2(p.revenue), expense: round2(p.expense), cashIn: round2(p.cashIn), cashOut: round2(p.cashOut) }));

    const totalExpense = Math.abs(expenses);
    const expenseBreakdown = expenseAccounts
      .map((a) => ({ name: a.name, amount: round2(Math.abs(a.amount)), value: totalExpense ? Math.round((Math.abs(a.amount) / totalExpense) * 100) : 0 }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 5);

    const titleCase = (v) => String(v).replaceAll('_', ' ').replace(/\b\w/g, (l) => l.toUpperCase());
    const recentTransactions = recent.map((entry) => {
      const lines = entry.journal_items || [];
      const amount = Math.max(
        lines.reduce((t, l) => t + Number(l.debit || 0), 0),
        lines.reduce((t, l) => t + Number(l.credit || 0), 0),
      );
      return {
        id: entry.id,
        date: entry.entry_date,
        type: titleCase(entry.source_type || entry.journals?.name || 'Journal'),
        description: entry.narration || entry.reference || entry.entry_number || 'Journal entry',
        account: lines[0]?.chart_of_accounts?.name || entry.journals?.name || 'Ledger',
        amount: round2(amount),
        status: titleCase(entry.state || 'posted'),
      };
    });

    const pos = posRows[0] || {}; const sales = salesRows[0] || {};
    const accountingPosSales = round2(pos.total);
    const restaurantSales = round2(sales.total);
    res.json({
      success: true,
      data: {
        totalRevenue: round2(income),
        expenses: round2(expenses),
        netProfit: round2(income - expenses),
        cashBalance: round2(cash),
        bankBalance: round2(bank),
        chartData,
        expenseBreakdown,
        recentTransactions,
        posSales: {
          accounting: { orders: Number(pos.n || 0), total: accountingPosSales, vat: round2(pos.vat) },
          restaurant: { orders: Number(sales.n || 0), total: restaurantSales, vat: round2(sales.vat) },
          difference: round2(restaurantSales - accountingPosSales),
        },
        updatedAt: new Date().toISOString(),
      },
    });
  } catch (error) {
    console.error('Accounting Dashboard Summary Error:', error);
    res.status(500).json({ success: false, message: error.message });
  }
};
