import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

import { Round1Path, Round1Topic, RoundStatus } from '@/constants/event';

const Round1PathSchema = new Schema(
  {
    shape: {
      type: String,
      enum: Object.values(Round1Path),
      required: true,
    },
    topic: {
      type: String,
      enum: Object.values(Round1Topic),
      required: true,
    },
  },
  { _id: false, strict: true },
);

const RoundSchema = new Schema(
  {
    roundNumber: {
      type: Number,
      enum: [1, 2, 3],
      required: true,
      unique: true,
    },
    name: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(RoundStatus),
      default: RoundStatus.UPCOMING,
    },
    durationSeconds: {
      type: Number,
      required: true,
    },
    startedAt: {
  type: Date,
  default: null,
},

endsAt: {
  type: Date,
  default: null,
},

pausedAt: {
  type: Date,
  default: null,
},
    configuration: {
      problemCount: {
        type: Number,
        required: true,
      },
      // When on, a custom-input run also runs the problem's reference solution
      // on the same input and shows whether the outputs match. When off, the
      // participant only sees their program's stdout.
      checkCustomInput: {
        type: Boolean,
        default: false,
      },
      round1: {
        paths: {
          type: [Round1PathSchema],
          default: undefined,
        },
      },
      round2: {
        questionCount: Number,
        member1DurationSeconds: Number,
        handoverDurationSeconds: Number,
        member2DurationSeconds: Number,
      },
      round3: {
        basePoints: Number,
        ouroborosPoints: Number,
        shortAndSweetPoints: Number,
        oneShotWonderPoints: Number,
        maxLines: Number,
      },
    },
  },
  {
    collection: 'rounds',
    strict: true,
    timestamps: true,
  },
);

RoundSchema.index({ status: 1 });

export type RoundDocument = InferSchemaType<typeof RoundSchema>;

const Round =
  (mongoose.models.Round as Model<RoundDocument> | undefined) ||
  mongoose.model<RoundDocument>('Round', RoundSchema);

export default Round;
