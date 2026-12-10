import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

// One row per attempted exchange. Logging is mandatory and has no off switch.
const AssistantLogSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', required: true },
    teamMember: { type: String, required: true },
    roundNumber: { type: Number, enum: [1, 2, 3], required: true },
    problemId: { type: Schema.Types.ObjectId, ref: 'Problem', required: true },
    userMessage: { type: String, required: true },
    includedCode: { type: Boolean, default: false },
    includedError: { type: Boolean, default: false },
    // What the participant actually saw.
    assistantReply: { type: String, default: '' },
    // The model's original text when the filter replaced it, for admin review.
    blockedReply: { type: String, default: null },
    filtered: { type: Boolean, default: false },
    filterReason: { type: String, default: null },
    inputStripped: { type: Boolean, default: false },
    // False when Gemini failed, because those attempts don't use up a hint.
    consumedHint: { type: Boolean, default: true },
    errorCode: { type: String, default: null },
    model: { type: String, default: '' },
    latencyMs: { type: Number, default: 0 },
    tokenUsage: {
      type: new Schema(
        {
          inputTokens: { type: Number, default: 0 },
          outputTokens: { type: Number, default: 0 },
          totalTokens: { type: Number, default: 0 },
        },
        { _id: false },
      ),
      default: undefined,
    },
  },
  {
    collection: 'assistant_logs',
    strict: true,
    timestamps: { createdAt: true, updatedAt: false },
  },
);

AssistantLogSchema.index({ userId: 1, roundNumber: 1, createdAt: -1 });
AssistantLogSchema.index({ teamId: 1, roundNumber: 1, createdAt: -1 });
AssistantLogSchema.index({ problemId: 1, createdAt: -1 });
AssistantLogSchema.index({ errorCode: 1, createdAt: -1 });

export type AssistantLogDocument = InferSchemaType<typeof AssistantLogSchema>;

const AssistantLog =
  (mongoose.models.AssistantLog as Model<AssistantLogDocument> | undefined) ||
  mongoose.model<AssistantLogDocument>('AssistantLog', AssistantLogSchema);

export default AssistantLog;
