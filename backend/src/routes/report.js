import express from 'express';
import { getAccountingVsRestaurantReport } from '../services/reportService.js';

const router = express.Router();

router.get('/accounting-vs-restaurant', async (req, res) => {
  try {
    const report = await getAccountingVsRestaurantReport();
    res.json(report);
  } catch (error) {
    console.error('[Report] Error generating report:', error);
    res.status(500).json({ error: 'Failed to generate report' });
  }
});

export default router;
