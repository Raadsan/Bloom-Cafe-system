import api from '../axios';

export interface PosSession {
  id: number;
  sessionDate: string; // YYYY-MM-DD
  startTime: string; // ISO string
  endTime: string; // ISO string
  status: 'OPEN' | 'CLOSED';
  openedById: number;
  closedById?: number | null;
  openingCash: number;
  closingCash?: number | null;
  openingBalances?: Array<{ method: string; label: string; amount: number }>;
  closingBalances?: Array<{ method: string; label: string; amount: number }>;
  totalSales: number;
  totalOrders: number;
  notes?: string | null;
  createdAt: string;
  updatedAt: string;
  openedBy?: { id: number; fullName: string; username: string };
  closedBy?: { id: number; fullName: string; username: string };
  liveStats?: {
    totalOrders: number;
    totalSales: number;
    totalCash?: number;
    totalElectronic?: number;
    totalUnpaid?: number;
    openingCash?: number;
    expectedCashInDrawer?: number;
    paymentBreakdown: Record<string, number>;
    paymentMethodsList?: Array<{
      method: string;
      label: string;
      amount: number;
      count: number;
    }>;
  };
}

/** The last closed session, still reopenable because its planned end time has not passed. */
export interface ReopenableSession {
  id: number;
  closedAt: string;
  plannedEndTime: string;
  closedBy?: { id: number; fullName: string; username: string } | null;
  totalSales: number;
  totalOrders: number;
}

export interface CurrentSessionResponse {
  success: boolean;
  active: boolean;
  data: PosSession | null;
  reopenable?: ReopenableSession | null;
  defaults?: {
    sessionDate: string;
    startTime: string;
    endTime: string;
  };
  message?: string;
}

export interface OpenSessionPayload {
  sessionDate?: string;
  startTime?: string;
  endTime?: string;
  openingCash?: number;
  openingBalances?: Array<{ method: string; label: string; amount: number }>;
  notes?: string;
}

export interface CloseSessionPayload {
  sessionId: number;
  closingCash?: number;
  closingBalances?: Array<{ method: string; label: string; amount: number }>;
  notes?: string;
}

export const posSessionApi = {
  async getCurrentSession(): Promise<CurrentSessionResponse> {
    const res = await api.get('/pos-sessions/current');
    return res.data;
  },

  async openSession(payload: OpenSessionPayload): Promise<{ success: boolean; data: PosSession; message?: string }> {
    const res = await api.post('/pos-sessions/open', payload);
    return res.data;
  },

  async closeSession(payload: CloseSessionPayload): Promise<{ success: boolean; data: PosSession; message?: string }> {
    const res = await api.post('/pos-sessions/close', payload);
    return res.data;
  },

  async reopenSession(id: number): Promise<{ success: boolean; data: PosSession; message?: string }> {
    const res = await api.post(`/pos-sessions/${id}/reopen`);
    return res.data;
  },

  async getAllSessions(params?: {
    page?: number;
    limit?: number;
    startDate?: string;
    endDate?: string;
    status?: string;
  }): Promise<{ success: boolean; data: PosSession[]; pagination: any }> {
    const res = await api.get('/pos-sessions', { params });
    return res.data;
  },

  async getSessionById(id: number): Promise<{ success: boolean; data: PosSession & { orders?: any[] } }> {
    const res = await api.get(`/pos-sessions/${id}`);
    return res.data;
  },
};
