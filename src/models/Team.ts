import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

import { TeamStatus } from '@/constants/event';

const TeamSchema = new Schema(
  {
    teamCode: {
      type: String,
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
    },
    members: {
      type: [
        {
          type: Schema.Types.ObjectId,
          ref: 'User',
        },
      ],
      required: true,
      default: [],
    },
    captainId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      default: null,
    },
    status: {
      type: String,
      enum: Object.values(TeamStatus),
      default: TeamStatus.ACTIVE,
    },
    // ADMIN: created by an organizer (credentials emailed).
    // SIGNUP: created by a participant through public sign-up.
    source: {
      type: String,
      enum: ['ADMIN', 'SIGNUP'],
      default: 'ADMIN',
    },
    // Set only on SIGNUP teams: the password a teammate needs to join.
    // Excluded from every query unless explicitly requested.
    joinPasswordHash: {
      type: String,
      select: false,
      default: undefined,
    },
  },
  {
    collection: 'teams',
    strict: true,
    timestamps: true,
  },
);

TeamSchema.index({ status: 1 });
TeamSchema.index({ members: 1 });

export type TeamDocument = InferSchemaType<typeof TeamSchema>;

const Team =
  (mongoose.models.Team as Model<TeamDocument> | undefined) ||
  mongoose.model<TeamDocument>('Team', TeamSchema);

export default Team;
