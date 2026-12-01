import api from '../axios';

/** A QR table order as shown on the POS popup, incoming list and customer receipt. */
export interface TableOrderView {
  id: number;
  status: string;
  createdAt: string;
  table: { id: number; number: number; name?: string | null } | null;
  subTotal: number;
  taxAmount: number;
  total: number;
  payment: { method: string; status: string } | null;
  items: {
    id: number;
    menuItemId: number;
    name: string;
    quantity: number;
    unitPrice: number;
    note?: string | null;
  }[];
}

export const tableOrderApi = {
  /** STAFF: QR table orders not served yet (last 48h). */
  getIncoming: async (): Promise<TableOrderView[]> => {
    const res = await api.get('/orders/table-qr/incoming');
    return res.data.data ?? [];
  },

  /** PUBLIC: one order's receipt, only with its unguessable token. */
  getReceipt: async (orderId: number, token: string): Promise<TableOrderView> => {
    const res = await api.get(`/cart/table-order/${orderId}/receipt`, { params: { token } });
    return res.data.data;
  },
};

export function tableOrderLabel(order: Pick<TableOrderView, 'table'>): string {
  if (!order.table) return 'Table';
  return order.table.name?.trim() || `Table ${order.table.number}`;
}

/** The gateway is not connected yet, so most QR payments stay "pending" until staff confirm. */
export function paymentStatusLabel(status?: string | null): string {
  switch ((status || '').toLowerCase()) {
    case 'paid':
      return 'Paid';
    case 'refunded':
      return 'Refunded';
    case 'failed':
      return 'Failed';
    default:
      return 'Pending (not paid yet)';
  }
}
