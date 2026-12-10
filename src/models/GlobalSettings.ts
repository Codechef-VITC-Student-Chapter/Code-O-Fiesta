import mongoose, { Document, Model, Schema } from 'mongoose';

import {
  ASSISTANT_LEVELS,
  ASSISTANT_LIMITS,
  DEFAULT_ASSISTANT_MODEL,
  type AssistantSettings,
} from '@/config/assistant';

export type RegistrationSettings = {
  // Public self-service sign-ups (CTFd style). Off by default so event-day
  // accounts only come from admin registration.
  signupsOpen: boolean;
  // Signed-up accounts must click an emailed link before creating or joining
  // a team. On by default; needs SMTP.
  requireEmailVerification: boolean;
};

export interface IGlobalSettings extends Document {
  strictMode: boolean;
  copyPasteBlocker: boolean;
  maxTabSwitches: number;
  // One signed-in device per participant account. Off = newest login wins.
  singleDeviceLogin: boolean;
  // Rounds can't be attempted from phones or tablets.
  blockMobileRounds: boolean;
  assistant?: AssistantSettings;
  registration?: RegistrationSettings;
  updatedAt: Date;
  createdAt: Date;
}

const AssistantRoundSchema = new Schema(
  {
    level: { type: String, enum: ASSISTANT_LEVELS, default: 'off' },
    // null means no cap. Only the 30-second rate limit applies.
    maxMessages: { type: Number, default: null, min: 1 },
    // Empty means the global model is used.
    model: { type: String, default: '' },
  },
  { _id: false },
);

const AssistantSettingsSchema = new Schema(
  {
    enabled: { type: Boolean, default: false },
    model: { type: String, default: DEFAULT_ASSISTANT_MODEL },
    fallbackModel: { type: String, default: '' },
    rateLimitMessages: {
      type: Number,
      default: ASSISTANT_LIMITS.defaultRateMessages,
      min: ASSISTANT_LIMITS.minRateMessages,
      max: ASSISTANT_LIMITS.maxRateMessages,
    },
    maxSnippetLines: {
      type: Number,
      default: ASSISTANT_LIMITS.defaultSnippetLines,
      min: ASSISTANT_LIMITS.minSnippetLines,
      max: ASSISTANT_LIMITS.maxSnippetLines,
    },
    // Model IDs that passed a server-side test.
    testedModels: { type: [String], default: [] },
    // Keyed '1' | '2' | '3'.
    perRound: { type: Map, of: AssistantRoundSchema, default: undefined },
  },
  { _id: false },
);

const RegistrationSettingsSchema = new Schema(
  {
    signupsOpen: { type: Boolean, default: false },
    requireEmailVerification: { type: Boolean, default: true },
  },
  { _id: false },
);

const GlobalSettingsSchema: Schema<IGlobalSettings> = new Schema(
  {
    strictMode: { type: Boolean, default: true },
    copyPasteBlocker: { type: Boolean, default: false },
    maxTabSwitches: { type: Number, default: 5 },
    singleDeviceLogin: { type: Boolean, default: true },
    blockMobileRounds: { type: Boolean, default: true },
    assistant: { type: AssistantSettingsSchema, default: undefined },
    registration: { type: RegistrationSettingsSchema, default: undefined },
  },
  {
    timestamps: true,
  }
);

const GlobalSettings: Model<IGlobalSettings> = mongoose.models.GlobalSettings || mongoose.model<IGlobalSettings>('GlobalSettings', GlobalSettingsSchema);

export default GlobalSettings;
