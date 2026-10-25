/**
 * formatDate.ts -- re-exports all timezone helpers from @/lib/tz.
 *
 * Both import paths work:
 *   import { formatDateTime } from '@/lib/tz';
 *   import { formatDateTime } from '@/lib/formatDate';
 *
 * All display formatting goes through these helpers.
 * Data stays in UTC; we only choose the timezone to show it in.
 */

export {
  TZ,
  APP_TZ,
  formatDateTime,
  formatDate,
  formatTime,
  formatTimeAgo,
  formatBusinessDate,
  mogadishuDateKey,
  mogadishuHour,
  nowInEAT,
} from '@/lib/tz';
