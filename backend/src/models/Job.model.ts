import mongoose, { Document, Schema, Types } from 'mongoose';

export type JobStatus = 'applied' | 'interviewing' | 'offer' | 'rejected' | 'stale';
export type LocationType = 'remote' | 'onsite' | 'hybrid';

export interface IJob extends Document {
  user: Types.ObjectId;
  title: string;
  company: string;
  location?: LocationType;
  salary?: string;
  applicationDate: Date;
  status: JobStatus;
  noticePeriod?: string;
  description?: string;
  jobLink?: string;
  tags: string[];
  followUpSent: boolean;
  followUpDate?: Date;
  followUpReminderSent: boolean;
  timeoutDays: number;
  isStale: boolean;
  lastActivityAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

const jobSchema = new Schema<IJob>(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    title: { type: String, required: true, trim: true, maxlength: 120 },
    company: { type: String, required: true, trim: true, maxlength: 100 },
    location: { type: String, enum: ['remote', 'onsite', 'hybrid'] },
    salary: { type: String, trim: true },
    applicationDate: { type: Date, required: true },
    status: {
      type: String,
      enum: ['applied', 'interviewing', 'offer', 'rejected', 'stale'],
      default: 'applied',
      index: true,
    },
    noticePeriod: { type: String, trim: true },
    description: { type: String },
    jobLink: { type: String, trim: true },
    tags: [{ type: String, trim: true }],
    followUpSent: { type: Boolean, default: false },
    followUpDate: { type: Date },
    // Set by the follow-up reminder once it has emailed about this job, so the
    // reminder goes out once. Separate from followUpSent, which is the user's
    // own record of having followed up.
    followUpReminderSent: { type: Boolean, default: false },
    timeoutDays: { type: Number, default: 14, min: 1, max: 365 },
    isStale: { type: Boolean, default: false, index: true },
    lastActivityAt: { type: Date, default: Date.now },
  },
  { timestamps: true }
);

jobSchema.index({ user: 1, status: 1 });
jobSchema.index({ user: 1, applicationDate: -1 });
jobSchema.index({ user: 1, isStale: 1, status: 1 });

// isStale mirrors status === 'stale'. Keeping the two in step here means a job
// moved off 'stale' by any write path is revived: it renders normally again and
// both cron jobs consider it again. The stale checker's own updateMany bypasses
// these hooks and sets both fields itself.
jobSchema.pre('save', function () {
  const job = this as IJob;
  job.lastActivityAt = new Date();
  job.isStale = job.status === 'stale';
});

jobSchema.pre('findOneAndUpdate', function () {
  const update = (this.getUpdate() || {}) as Record<string, any>;
  const status = update.status ?? update.$set?.status;
  this.set({ lastActivityAt: new Date() });
  if (status !== undefined) this.set({ isStale: status === 'stale' });
});

export default mongoose.model<IJob>('Job', jobSchema);
