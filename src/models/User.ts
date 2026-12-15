import mongoose, {
  Schema,
  type InferSchemaType,
  type Model,
} from 'mongoose';

import { TeamMember, UserRole } from '@/constants/event';

const AiKeySchema = new Schema(
  {
    provider: { type: String, enum: ['gemini'], default: 'gemini' },
    ciphertext: { type: String, required: true },
    iv: { type: String, required: true },
    authTag: { type: String, required: true },
    last4: { type: String, required: true },
    // Cleared when Gemini later rejects the key.
    validatedAt: { type: Date, default: null },
  },
  { _id: false },
);

// Passwords are hashed and can't be re-sent, so this records who still needs a
// new one. Accounts without it predate tracking and are never auto-rotated.
const CredentialsEmailSchema = new Schema(
  {
    status: { type: String, enum: ['SENT', 'FAILED', 'NOT_CONFIGURED'], required: true },
    at: { type: Date, required: true },
    error: { type: String, default: null },
  },
  { _id: false },
);

const UserSchema = new Schema(
  {
    name: {
      type: String,
      required: true,
      trim: true,
    },
    email: {
      type: String,
      required: true,
      lowercase: true,
      trim: true,
    },
    passwordHash: {
      type: String,
      required: true,
    },
    role: {
      type: String,
      enum: Object.values(UserRole),
      required: true,
      default: UserRole.PARTICIPANT,
    },
    teamId: {
      type: Schema.Types.ObjectId,
      ref: 'Team',
      default: null,
    },
    teamMember: {
      type: String,
      enum: Object.values(TeamMember),
      // Self-signed-up participants have no slot until they create or join a
      // team, so the slot is only required once a team is assigned.
      required(this: { role?: string; teamId?: unknown }) {
        return this.role === UserRole.PARTICIPANT && Boolean(this.teamId);
      },
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    sessionId: {
      type: String,
      default: null,
    },
    // When the signed-in device's session token runs out. A participant can
    // only sign in on a new device once the old one logs out, this time
    // passes, or an admin signs the account out.
    sessionExpiresAt: {
      type: Date,
      default: null,
    },
    // The browser this account last signed in from. Kept after logout, so a
    // login from a different browser can be reported as a device switch.
    lastDevice: {
      type: new Schema(
        {
          id: { type: String, required: true },
          label: { type: String, default: '' },
          ip: { type: String, default: '' },
          at: { type: Date, required: true },
        },
        { _id: false },
      ),
      default: undefined,
    },
    // Only self-signed-up accounts set this. false = waiting for the user to
    // click the link in the verification email. Missing (admin-registered or
    // older accounts) counts as verified, since those credentials were emailed.
    emailVerified: {
      type: Boolean,
      default: undefined,
    },
    // SHA-256 of the emailed token; the token itself is never stored.
    emailVerifyTokenHash: {
      type: String,
      select: false,
      default: undefined,
    },
    emailVerifyExpiresAt: {
      type: Date,
      default: undefined,
    },
    credentialsEmail: {
      type: CredentialsEmailSchema,
      default: undefined,
    },
    // Excluded from every query unless explicitly requested with +aiKey.
    aiKey: {
      type: AiKeySchema,
      select: false,
      default: undefined,
    },
  },
  {
    collection: 'users',
    strict: true,
    timestamps: true,
  },
);

// Login looks users up by email (+ teamMember for participants, + role for
// admins). Without these every login is a full collection scan.
UserSchema.index({ email: 1, teamMember: 1 });
UserSchema.index({ email: 1, role: 1 });

UserSchema.index({ teamId: 1 });

UserSchema.index({ emailVerifyTokenHash: 1 }, { sparse: true });

UserSchema.index(
  { teamId: 1, teamMember: 1 },
  {
    unique: true,
    partialFilterExpression: {
      // Partial indexes reject $ne/$not; $type matches neither null nor a
      // missing field, so users without a team stay out of the index.
      teamId: { $type: 'objectId' },
      teamMember: { $type: 'string' },
    },
  },
);

export type UserDocument =
  InferSchemaType<typeof UserSchema>;

const User =
  (mongoose.models.User as Model<UserDocument> | undefined) ||
  mongoose.model<UserDocument>('User', UserSchema);

export default User;