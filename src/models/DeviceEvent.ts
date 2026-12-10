import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

export const DEVICE_EVENT_TYPES = [
  // A second device tried to sign in while the account was held elsewhere.
  'LOGIN_BLOCKED',
  // The account signed in from a different browser than last time.
  'DEVICE_SWITCHED',
  // An admin signed the team out of its devices.
  'ADMIN_SIGNED_OUT',
] as const;

export type DeviceEventType = (typeof DEVICE_EVENT_TYPES)[number];

// What the admin panel shows when participants change devices.
const DeviceEventSchema = new Schema(
  {
    type: { type: String, enum: DEVICE_EVENT_TYPES, required: true },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    teamId: { type: Schema.Types.ObjectId, ref: 'Team', default: null },
    userName: { type: String, default: '' },
    teamName: { type: String, default: '' },
    // e.g. "Chrome on Windows". Labels only, never a fingerprint.
    fromDevice: { type: String, default: '' },
    toDevice: { type: String, default: '' },
    ip: { type: String, default: '' },
    // DEVICE_SWITCHED with single-device login off: the old device was still
    // signed in and got signed out by this login.
    replacedActiveSession: { type: Boolean, default: false },
  },
  {
    collection: 'device_events',
    strict: true,
    timestamps: { createdAt: true, updatedAt: false },
  },
);

// The admin feed reads the newest events.
DeviceEventSchema.index({ createdAt: -1 });

export type DeviceEventDocument = InferSchemaType<typeof DeviceEventSchema>;

const DeviceEvent =
  (mongoose.models.DeviceEvent as Model<DeviceEventDocument> | undefined) ||
  mongoose.model<DeviceEventDocument>('DeviceEvent', DeviceEventSchema);

export default DeviceEvent;
