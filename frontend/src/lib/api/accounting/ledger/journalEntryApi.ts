import api from '../../axios';
import { createAccountingCrudApi, type AccountingRecord } from '../accountingCrud';
export type JournalEntry = AccountingRecord;
const crud = createAccountingCrudApi<JournalEntry>('/accounting/journal-entries');
export interface JournalEntryQuery {
  company_id?: number;
  state?: string;
  source_type?: string;
  journal_type?: string;
  date_from?: string;
  date_to?: string;
  limit?: number;
  offset?: number;
  /** 'none' = header rows with total_debit/total_credit only (fast list view). */
  items?: 'none';
}

export const journalEntryApi = {
  ...crud,
  getAll: async (params?: JournalEntryQuery): Promise<JournalEntry[]> => {
    const response = await api.get('/accounting/journal-entries', { params });
    return response.data.data || [];
  },
  post: async (id: number): Promise<JournalEntry> => {
    const response = await api.patch(`/accounting/journal-entries/${id}/post`);
    return response.data.data;
  },
};
