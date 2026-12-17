import mongoose, { Schema, type Model } from 'mongoose';

/**
 * Per-user, per-round quota and sliding-window state, updated atomically.
 *
 * Limits can't be counted from AssistantLog: those rows are written after the
 * reply, so a burst of parallel requests would all see the old count, and an
 * admin clearing the logs would hand everyone their hints back.
 */
export interface AssistantCounterDocument {
  _id: string; // `${userId}:${roundNumber}`
  userId: mongoose.Types.ObjectId;
  teamId: mongoose.Types.ObjectId;
  roundNumber: number;
  used: number;
  blocked: number;
  rateLimitHits: number;
  recent: Date[];
  outcome?: 'ok' | 'cap' | 'rate';
  updatedAt?: Date;
}

const AssistantCounterSchema = new Schema<AssistantCounterDocument>(
  {
    _id: { type: String },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    roundNumber: { type: Number, required: true },
    used: { type: Number, default: 0 },
    blocked: { type: Number, default: 0 },
    rateLimitHits: { type: Number, default: 0 },
    recent: { type: [Date], default: [] },
    outcome: { type: String },
    updatedAt: { type: Date },
  },
  { collection: 'assistant_counters', versionKey: false },
);

AssistantCounterSchema.index({ roundNumber: 1 });
AssistantCounterSchema.index({ userId: 1 });

const AssistantCounter =
  (mongoose.models.AssistantCounter as Model<AssistantCounterDocument> | undefined) ||
  mongoose.model<AssistantCounterDocument>('AssistantCounter', AssistantCounterSchema);

export default AssistantCounter;
