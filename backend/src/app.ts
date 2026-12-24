import 'dotenv/config';
import crypto from 'crypto';
import express, { Request, Response, NextFunction } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import connectDB from './config/db';
import authRoutes from './routes/auth.routes';
import jobRoutes from './routes/job.routes';
import { errorHandler } from './middleware/error.middleware';
import { startStaleChecker, runStaleCheckManually } from './jobs/staleChecker';
import { startFollowUpReminder, runFollowUpReminderManually } from './jobs/followUpReminder';

const app = express();
const PORT = process.env.PORT || 5000;

// ─── Security middleware ───────────────────────────────────────────────────
app.use(helmet());
app.use(cors({
  origin: process.env.CLIENT_URL || 'http://localhost:3000',
  credentials: true,
}));

// ─── Body parsing ──────────────────────────────────────────────────────────
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true }));

// ─── Health check ──────────────────────────────────────────────────────────
app.get('/health', (_req, res) => {
  res.json({ status: 'ok', app: 'Applywise API', timestamp: new Date().toISOString() });
});

// ─── Routes ───────────────────────────────────────────────────────────────
app.use('/api/auth', authRoutes);
app.use('/api/jobs', jobRoutes);

// ─── Internal job triggers (for Vercel / external cron) ───────────────────
// Both endpoints send email to every affected user, so they stay closed until
// INTERNAL_SECRET is set. Comparing an unset secret with a missing header
// would otherwise be `undefined === undefined` and let anyone in.
const requireInternalSecret = (req: Request, res: Response, next: NextFunction): void => {
  const expected = process.env.INTERNAL_SECRET;
  if (!expected) {
    res.status(503).json({ success: false, message: 'Internal endpoints are not configured' });
    return;
  }
  const provided = req.headers['x-internal-secret'];
  const a = Buffer.from(typeof provided === 'string' ? provided : '');
  const b = Buffer.from(expected);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
    res.status(403).json({ success: false, message: 'Forbidden' });
    return;
  }
  next();
};

app.post('/api/internal/run-stale-check', requireInternalSecret, async (_req, res) => {
  const result = await runStaleCheckManually();
  return res.json({ success: true, ...result });
});

app.post('/api/internal/run-follow-up-reminder', requireInternalSecret, async (_req, res) => {
  const result = await runFollowUpReminderManually();
  return res.json({ success: true, ...result });
});

// ─── 404 handler ──────────────────────────────────────────────────────────
app.use((_req, res) => {
  res.status(404).json({ success: false, message: 'Route not found' });
});

// ─── Global error handler ─────────────────────────────────────────────────
app.use(errorHandler);

// ─── Boot ─────────────────────────────────────────────────────────────────
const start = async () => {
  await connectDB();
  app.listen(PORT, () => {
    console.log(`\n🚀 Applywise API running on http://localhost:${PORT}`);
    console.log(`   Environment: ${process.env.NODE_ENV || 'development'}\n`);
  });

  // Start background jobs
  startStaleChecker();
  startFollowUpReminder();
};

start();

export default app;
