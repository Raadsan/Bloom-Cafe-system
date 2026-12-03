import express from 'express'
import { protect } from '../../../../middlewares/authMiddleware.js'
import {
  getCurrentSession,
  openSession,
  closeSession,
  reopenSession,
  getAllSessions,
  getSessionById,
} from './posSession.controller.js'

const router = express.Router()

router.use(protect)

router.get('/current', getCurrentSession)
router.post('/open', openSession)
router.post('/close', closeSession)
router.post('/:id/reopen', reopenSession)
router.get('/', getAllSessions)
router.get('/:id', getSessionById)

export default router
