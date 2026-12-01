// Ensures the Report menu has "Monthly Report" (/report/monthly) and "Sales vs Accounting"
// (/report/reconciliation), each with the same role access as "Order Reports".
// Safe to run more than once.
import prisma from '../src/config/db.js'

const WANTED = [
  { title: 'Monthly Report', url: '/report/monthly', order: 2 },
  { title: 'Sales vs Accounting', url: '/report/reconciliation', order: 5 },
]

const reportMenu = await prisma.menu.findFirst({ where: { url: '/report' }, include: { submenu: true } })
if (!reportMenu) throw new Error('Report menu not found')
const ordersSub = reportMenu.submenu.find((s) => s.url === '/report/orders')
const template = ordersSub ? await prisma.roleSubMenuAccess.findMany({ where: { subMenuId: ordersSub.id } }) : []

for (const want of WANTED) {
  let sub = reportMenu.submenu.find((s) => s.url === want.url)
  if (!sub) {
    sub = await prisma.submenu.create({ data: { menuId: reportMenu.id, title: want.title, url: want.url, order: want.order, isActive: true } })
    console.log('created submenu', sub.id, want.title)
  }
  let copied = 0
  for (const row of template) {
    const exists = await prisma.roleSubMenuAccess.findFirst({ where: { roleMenuAccessId: row.roleMenuAccessId, subMenuId: sub.id } })
    if (exists) continue
    await prisma.roleSubMenuAccess.create({
      data: { roleMenuAccessId: row.roleMenuAccessId, subMenuId: sub.id, canView: row.canView, canAdd: row.canAdd, canEdit: row.canEdit, canDelete: row.canDelete },
    })
    copied++
  }
  console.log(`${want.title}: submenu ${sub.id}, access rows added ${copied} (template has ${template.length})`)
}
await prisma.$disconnect()
