-- =====================================================================
--  Bloom Cafe – Orders ↔ Accounting health checks  (MySQL)
--  Read-only: every query here only SELECTs, nothing is changed.
--  Run each block in MySQL Workbench / phpMyAdmin / `mysql` CLI.
--
--  Rule: a SALE = order.status IN ('served','completed') AND payment.status = 'paid'
--  When all is healthy:  checks 2, 3, 4, 5, 6, 7, 9 return 0 rows,
--                        and check 8 shows the same numbers on both sides.
-- =====================================================================


-- 1) Overview: how many sales are in each accounting state
SELECT o.accountingStatus,
       COUNT(*)                 AS orders,
       ROUND(SUM(o.total), 2)   AS total_sales,
       SUM(o.journalEntryId IS NULL) AS without_journal
FROM `order` o
JOIN payment p ON p.orderId = o.id
WHERE o.status IN ('served','completed') AND p.status = 'paid'
GROUP BY o.accountingStatus;


-- 2) Sales that are NOT in accounting yet (should be 0 rows)
--    The server re-posts these automatically every 5 minutes.
SELECT o.id, o.orderNumber, o.businessDate, o.total, o.accountingStatus,
       LEFT(o.accountingError, 150) AS error
FROM `order` o
JOIN payment p ON p.orderId = o.id
WHERE o.status IN ('served','completed') AND p.status = 'paid'
  AND (o.accountingStatus IN ('pending','failed')
       OR (o.accountingStatus = 'posted' AND o.journalEntryId IS NULL))
ORDER BY o.id;


-- 3) Accounting errors grouped by message (should be 0 rows)
SELECT LEFT(o.accountingError, 120) AS error, COUNT(*) AS orders,
       MIN(o.id) AS first_order, MAX(o.id) AS last_order
FROM `order` o
WHERE o.accountingStatus = 'failed'
GROUP BY error
ORDER BY orders DESC;


-- 4) Journal entries whose debit ≠ credit (should be 0 rows)
SELECT e.id, e.entry_number, e.source_type, e.source_id,
       ROUND(SUM(i.debit), 2) AS debit, ROUND(SUM(i.credit), 2) AS credit
FROM journal_entries e
JOIN journal_items i ON i.entry_id = e.id
GROUP BY e.id
HAVING ROUND(SUM(i.debit), 2) <> ROUND(SUM(i.credit), 2);


-- 5) Posted order whose amount ≠ its journal entry (should be 0 rows)
--    (amounts are compared as exact DECIMAL: ROUND() on the float columns
--     rounds 2.205 to 2.20, which would hide or invent differences)
SELECT o.id, o.total AS order_total, je.dr AS journal_total,
       o.taxAmount AS order_tax, je.taxCr AS journal_tax
FROM `order` o
JOIN (SELECT e.id,
             SUM(i.debit) AS dr,
             SUM(CASE WHEN i.sequence = 30 THEN i.credit ELSE 0 END) AS taxCr
      FROM journal_entries e JOIN journal_items i ON i.entry_id = e.id
      WHERE e.source_type = 'pos_order'
      GROUP BY e.id) je ON je.id = o.journalEntryId
WHERE CAST(o.total AS DECIMAL(14,6))     <> CAST(je.dr AS DECIMAL(14,6))
   OR CAST(o.taxAmount AS DECIMAL(14,6)) <> CAST(je.taxCr AS DECIMAL(14,6));


-- 6) One order posted more than once (should be 0 rows)
SELECT source_id AS order_id, COUNT(*) AS journal_entries
FROM journal_entries
WHERE source_type = 'pos_order'
GROUP BY source_id
HAVING COUNT(*) > 1;


-- 7) Orders whose own numbers don't add up: subTotal - discount + tax ≠ total (should be 0 rows)
SELECT o.id, o.subTotal, o.discountAmount, o.taxAmount, o.total,
       ROUND(o.subTotal - o.discountAmount + o.taxAmount - o.total, 2) AS difference
FROM `order` o
JOIN payment p ON p.orderId = o.id
WHERE o.status IN ('served','completed') AND p.status = 'paid'
  AND ABS(o.subTotal - o.discountAmount + o.taxAmount - o.total) > 0.01;


-- 8) THE BIG ONE – reports vs accounting must be equal
--    report_* = what the Orders & Sales Report boxes show (all sales)
--    journal_* = what was booked in accounting for those same sales
SELECT
  COUNT(*)                                        AS sales_orders,
  ROUND(SUM(o.total), 2)                          AS report_total_sales,
  ROUND(SUM(o.taxAmount), 2)                      AS report_total_vat,
  ROUND(SUM(o.total) - SUM(o.taxAmount), 2)       AS report_net_sales,
  ROUND(SUM(je.dr), 2)                            AS journal_total_sales,
  ROUND(SUM(je.taxCr), 2)                         AS journal_total_vat,
  ROUND(SUM(je.dr) - SUM(je.taxCr), 2)            AS journal_net_sales,
  SUM(je.id IS NULL AND o.total > 0)              AS sales_missing_journal
FROM `order` o
JOIN payment p ON p.orderId = o.id
LEFT JOIN (SELECT e.id,
                  SUM(i.debit) AS dr,
                  SUM(CASE WHEN i.sequence = 30 THEN i.credit ELSE 0 END) AS taxCr
           FROM journal_entries e JOIN journal_items i ON i.entry_id = e.id
           WHERE e.source_type = 'pos_order' AND e.state = 'posted'
           GROUP BY e.id) je ON je.id = o.journalEntryId
WHERE o.status IN ('served','completed') AND p.status = 'paid';


-- 9) Payment amount ≠ order total (should be 0 rows; these need a human to check)
SELECT o.id, o.total AS order_total, p.amount AS payment_amount, p.method,
       ROUND(p.amount - o.total, 2) AS difference
FROM `order` o
JOIN payment p ON p.orderId = o.id
WHERE o.status IN ('served','completed') AND p.status = 'paid'
  AND ABS(p.amount - o.total) >= 0.01;


-- 10) Info only: PAID orders never marked served → NOT counted as sales or in accounting
SELECT o.status, COUNT(*) AS orders, ROUND(SUM(o.total), 2) AS amount,
       MIN(o.businessDate) AS oldest, MAX(o.businessDate) AS newest
FROM `order` o
JOIN payment p ON p.orderId = o.id
WHERE p.status = 'paid' AND o.status NOT IN ('served','completed','cancelled')
GROUP BY o.status;
