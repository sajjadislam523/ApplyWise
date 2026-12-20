import cron from 'node-cron';
import dayjs from 'dayjs';
import mongoose from 'mongoose';
import Job from '../models/Job.model';
import User from '../models/User.model';
import { sendFollowUpReminder } from '../utils/email';

export const startFollowUpReminder = (): void => {
  // Runs at 9am every day
  cron.schedule('0 9 * * *', async () => {
    console.log(`[FollowUpReminder] Running at ${new Date().toISOString()}`);
    await runFollowUpReminderManually();
  });

  console.log('[FollowUpReminder] Scheduled — runs daily at 9am');
};

// Also called by POST /api/internal/run-follow-up-reminder, because node-cron
// never fires on Vercel. Emails are awaited so a serverless function cannot be
// frozen mid-send, and each job is flagged only once its email went out, so a
// job is reminded about once and a failed send is retried on the next run.
export const runFollowUpReminderManually = async (): Promise<{ reminded: number; checked: number }> => {
  try {
    const sevenDaysAgo = dayjs().subtract(7, 'day').toDate();

    // Applied jobs, at least a week old, that the user has not followed up on,
    // that are not stale, and that we have not already reminded them about.
    const jobs = await Job.find({
      status:               'applied',
      followUpSent:         false,
      isStale:              false,
      followUpReminderSent: { $ne: true },
      applicationDate:      { $lte: sevenDaysAgo },
    })
      .select('_id title company user')
      .lean();

    if (jobs.length === 0) return { reminded: 0, checked: 0 };

    const jobsByUser: Record<string, typeof jobs> = {};
    for (const job of jobs) {
      const uid = String(job.user);
      if (!jobsByUser[uid]) jobsByUser[uid] = [];
      jobsByUser[uid].push(job);
    }

    const remindedIds: mongoose.Types.ObjectId[] = [];

    await Promise.all(
      Object.entries(jobsByUser).map(async ([userId, userJobs]) => {
        const user = await User.findById(userId).select('name email');
        if (!user) return;
        // One email per job — individual reminders feel more actionable than a digest.
        const results = await Promise.allSettled(
          userJobs.map((job) =>
            sendFollowUpReminder(user.email, user.name, job.title, job.company, String(job._id))
          )
        );
        results.forEach((result, i) => {
          if (result.status === 'fulfilled') {
            remindedIds.push(userJobs[i]._id as mongoose.Types.ObjectId);
          } else {
            console.error(`[FollowUpReminder] Email failed for ${user.email}:`, result.reason);
          }
        });
      })
    );

    if (remindedIds.length > 0) {
      // updateMany bypasses the findOneAndUpdate hook, so this does not count as
      // activity on the job and does not restart its stale countdown.
      await Job.updateMany({ _id: { $in: remindedIds } }, { $set: { followUpReminderSent: true } });
    }

    console.log(`[FollowUpReminder] Sent ${remindedIds.length}/${jobs.length} reminders`);
    return { reminded: remindedIds.length, checked: jobs.length };
  } catch (error) {
    console.error('[FollowUpReminder] Error:', error);
    return { reminded: 0, checked: 0 };
  }
};
