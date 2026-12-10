// Prints the master prompt for generating questions with an AI model. Paste
// the AI's JSON reply into a file and run `npm run questions:import -- <file>`,
// or paste it into the admin Question Manager > Bulk import.
//
//   npm run questions:prompt -- --round 1 --count 5 [--topic ARRAYS_LOGIC] [--difficulty EASY] [--theme "..."]
import {
  QUESTION_TOPICS,
  buildMasterPrompt,
  type QuestionDifficulty,
  type QuestionTopic,
} from '../src/config/question-import';

const args = process.argv.slice(2);
const option = (name: string) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : undefined;
};

const round = Number(option('round') ?? 1);
const count = Number(option('count') ?? 5);
const topic = (option('topic') ?? 'MIXED').toUpperCase();
const difficulty = (option('difficulty') ?? 'MIXED').toUpperCase();

const problems: string[] = [];
if (![1, 2, 3].includes(round)) problems.push('--round must be 1, 2 or 3');
if (!Number.isInteger(count) || count < 1 || count > 20) problems.push('--count must be between 1 and 20');
if (topic !== 'MIXED' && !(topic in QUESTION_TOPICS)) {
  problems.push(`--topic must be MIXED or one of ${Object.keys(QUESTION_TOPICS).join(', ')}`);
}
if (!['MIXED', 'EASY', 'MEDIUM', 'HARD'].includes(difficulty)) problems.push('--difficulty must be MIXED, EASY, MEDIUM or HARD');

if (problems.length) {
  problems.forEach((p) => console.error(p));
  process.exit(1);
}

console.log(
  buildMasterPrompt({
    roundNumber: round as 1 | 2 | 3,
    count,
    topic: topic as QuestionTopic | 'MIXED',
    difficulty: difficulty as QuestionDifficulty | 'MIXED',
    theme: option('theme'),
  }),
);
