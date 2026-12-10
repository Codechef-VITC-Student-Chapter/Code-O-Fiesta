import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

import { ProblemDifficulty, ProblemTopic } from '@/constants/event';
import { REFERENCE_LANGUAGES } from '@/config/question-import';

const ExampleSchema = new Schema(
  {
    input: {
      type: String,
      required: true,
    },
    output: {
      type: String,
      required: true,
    },
    explanation: {
      type: String,
      required: true,
    },
  },
  { _id: false, strict: true },
);

const TestCaseSchema = new Schema(
  {
    input: {
      type: String,
      required: true,
    },
    expectedOutput: {
      type: String,
      required: true,
    },
    // Admin-only note on what this case checks and why it sits where it does.
    // Never sent to participants or to Judge0.
    reason: {
      type: String,
      trim: true,
      maxlength: 1000,
      default: undefined,
    },
  },
  { _id: false, strict: true },
);

const ReferenceSolutionSchema = new Schema(
  {
    language: {
      type: String,
      enum: REFERENCE_LANGUAGES,
      required: true,
    },
    code: {
      type: String,
      required: true,
      maxlength: 50000,
    },
  },
  { _id: false, strict: true },
);

const ProblemSchema = new Schema(
  {
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    difficulty: {
      type: String,
      enum: Object.values(ProblemDifficulty),
      required: true,
    },
    roundNumber: {
      type: Number,
      enum: [1, 2, 3],
      required: true,
    },
    topic: {
      type: String,
      enum: Object.values(ProblemTopic),
      required: true,
    },
    constraints: {
      type: String,
      required: true,
    },
    inputFormat: {
      type: String,
      required: true,
    },
    outputFormat: {
      type: String,
      required: true,
    },
    examples: {
      type: [ExampleSchema],
      default: [],
    },
    visibleTestCases: {
      type: [TestCaseSchema],
      default: [],
    },
    hiddenTestCases: {
      type: [TestCaseSchema],
      default: [],
    },
    allowedLanguages: {
      type: [String],
      default: ['cpp'],
    },
    round3Constraints: {
      recursionRequired: {
        type: Boolean,
        default: false,
      },
      noLoops: {
        type: Boolean,
        default: false,
      },
      maxLines: {
        type: Number,
        default: null,
      },
    },
    cpuTimeLimit: {
      type: Number,
      default: 2.0, // seconds
    },
    memoryLimit: {
      type: Number,
      default: 128000, // KB (128 MB)
    },
    isActive: {
      type: Boolean,
      default: true,
    },
    // A correct solution, used by admins to run the test cases. Admins only:
    // `select: false` keeps it out of every query unless one asks for it with
    // .select('+referenceSolution'), so participant APIs never see it.
    referenceSolution: {
      type: ReferenceSolutionSchema,
      select: false,
      default: undefined,
    },
  },
  {
    collection: 'problems',
    strict: true,
    timestamps: true,
  },
);

ProblemSchema.index({ roundNumber: 1, isActive: 1 });
ProblemSchema.index({ roundNumber: 1, topic: 1, isActive: 1 });

export type ProblemDocument = InferSchemaType<typeof ProblemSchema>;

const Problem =
  (mongoose.models.Problem as Model<ProblemDocument> | undefined) ||
  mongoose.model<ProblemDocument>('Problem', ProblemSchema);

export default Problem;
