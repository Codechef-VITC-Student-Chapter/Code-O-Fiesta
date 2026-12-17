// Bulk question import: the file format and the "master prompt" that asks an
// AI model to write questions in that format. Shared by the admin page, the
// import API and scripts/import-questions.ts, so it must stay free of
// server-only imports.

export const QUESTION_FILE_FORMAT = 'code-o-fiesta/questions@1';

export const QUESTION_LIMITS = {
  maxFileBytes: 2 * 1024 * 1024,
  maxProblemsPerFile: 50,
  minExamples: 1,
  maxExamples: 5,
  minVisibleTests: 1,
  maxVisibleTests: 10,
  // Every problem, however simple, needs at least this many hidden tests.
  minHiddenTests: 15,
  maxHiddenTests: 40,
  maxTestBytes: 64 * 1024,
} as const;

export const QUESTION_TOPICS = {
  BASIC_MATH_NUMBERS: 'Basic maths and number manipulation (digits, divisibility, primes, GCD, arithmetic)',
  STRING_MANIPULATION: 'String manipulation (counting, reversing, palindromes, character transforms, parsing)',
  ARRAYS_LOGIC: 'Arrays and logic (scanning, prefix sums, two pointers, sorting, counting)',
  LOOPS_PATTERNS: 'Loops and patterns (printing patterns, simulations, nested loops)',
} as const;

export type QuestionTopic = keyof typeof QUESTION_TOPICS;
export type QuestionDifficulty = 'EASY' | 'MEDIUM' | 'HARD';

export const REFERENCE_LANGUAGES = ['python', 'cpp', 'c', 'java', 'javascript', 'go'] as const;
export const ALL_LANGUAGES = ['cpp', 'c', 'java', 'python', 'javascript', 'go'] as const;

const ROUND_NOTES: Record<1 | 2 | 3, string> = {
  1: `ROUND 1 (Path of Fate): teams pick a shape, which reveals one topic, and must solve that topic's problems. Every problem MUST use the requested topic. Aim for short, self-contained tasks a student can finish in 10 to 20 minutes.`,
  2: `ROUND 2 (Blind Relay): two teammates take turns on the same code. Member 2 never sees the problem statement and only sees Member 1's code. Write problems whose solution naturally splits into two halves (for example: read and parse the input, then compute and print). Comments are banned in this round, so never rely on them.`,
  3: `ROUND 3 (Constraint Crucible): bonus points for solving with recursion, with no loops, and in few lines. Every problem MUST be comfortably solvable recursively with no loops at all, with recursion depth well under 1000 for every test (keep n small). Set "round3Constraints" to describe the bonus rules.`,
};

export type MasterPromptOptions = {
  roundNumber: 1 | 2 | 3;
  count: number;
  topic?: QuestionTopic | 'MIXED';
  difficulty?: QuestionDifficulty | 'MIXED';
  theme?: string;
};

/** The prompt an organizer pastes into an AI model to get an importable file. */
export function buildMasterPrompt({
  roundNumber,
  count,
  topic = 'MIXED',
  difficulty = 'MIXED',
  theme,
}: MasterPromptOptions): string {
  const topicLine =
    topic === 'MIXED'
      ? `Spread the problems across these topics (use the exact topic key):\n${Object.entries(QUESTION_TOPICS)
          .map(([key, label]) => `  - ${key}: ${label}`)
          .join('\n')}`
      : `Every problem must use topic "${topic}": ${QUESTION_TOPICS[topic]}.`;

  const difficultyLine =
    difficulty === 'MIXED'
      ? 'Mix difficulties: roughly half EASY, a third MEDIUM, the rest HARD.'
      : `Every problem must be difficulty "${difficulty}".`;

  const round3Block =
    roundNumber === 3
      ? `,
      "round3Constraints": { "recursionRequired": true, "noLoops": true, "maxLines": 30 }`
      : '';

  return `You are writing competitive programming problems for a college coding contest called Hackday. Your output is imported straight into the contest platform by a script, so it must follow the format below exactly.

TASK
Write ${count} new, original problem${count === 1 ? '' : 's'} for Round ${roundNumber}.
${ROUND_NOTES[roundNumber]}
${topicLine}
${difficultyLine}${theme?.trim() ? `\nTheme or extra instructions from the organizers: ${theme.trim()}` : ''}

HOW SOLUTIONS ARE JUDGED
- Programs read everything from standard input and print to standard output. There is no function signature.
- Output is compared exactly, line by line, after removing trailing spaces and trailing blank lines. So every problem must have exactly ONE correct output per input.
- Never write "print any valid answer". Never require floating-point output unless the statement fixes the format exactly (for example "rounded to 2 decimal places").
- Participants may use C, C++, Java, Python, JavaScript or Go.
- A submission runs the visible test cases, then the hidden test cases, IN THE ORDER YOU LIST THEM, and STOPS AT THE FIRST ONE IT FAILS. So test order decides how far a partly-correct solution gets.

RULES FOR EACH PROBLEM
1. The statement ("description") is Markdown. Explain the task clearly, give it a short story if you like, and do NOT include the input format, output format, constraints or examples in it, because those have their own fields.
2. "inputFormat" and "outputFormat" describe exactly what is read and printed, line by line.
3. "constraints" lists every bound, one per line, for example "1 <= n <= 1000". Use plain text, never LaTeX or $ signs.
4. "examples": ${QUESTION_LIMITS.minExamples} to ${QUESTION_LIMITS.maxExamples} worked examples, each with an "explanation" that walks through why the output is correct.
5. "visibleTestCases": ${QUESTION_LIMITS.minVisibleTests} to ${QUESTION_LIMITS.maxVisibleTests} cases participants can run before submitting. Usually the same as the examples.
6. "hiddenTestCases": ${QUESTION_LIMITS.minHiddenTests} to ${QUESTION_LIMITS.maxHiddenTests} cases used for grading. You MUST write AT LEAST ${QUESTION_LIMITS.minHiddenTests} hidden test cases for every problem, no matter how simple it is; problems with fewer are rejected by the import script. Aim for ${QUESTION_LIMITS.minHiddenTests} to 25. If the problem is so simple that edge cases run out, add more varied typical and medium cases (different sizes, digit patterns, value ranges, positions of the answer) instead of repeating one. They must be HIGH QUALITY and cover every kind of input the constraints allow. Every case must check something different (no near-duplicates). Think about how a wrong or careless solution would fail and include a case that catches it, for example:
   - off-by-one errors at the boundaries;
   - the smallest and largest values allowed (integer overflow when values pass 2^31 - 1 in C, C++ or Java);
   - zero, negative numbers, duplicates, all-equal values, already-sorted and reverse-sorted input, single-element or single-character input, whenever the constraints allow them;
   - inputs where a greedy or shortcut idea gives the wrong answer.
   Every hidden input must obey the constraints exactly.
7. ORDER THE HIDDEN TEST CASES FROM EASIEST TO HARDEST, because grading stops at the first failure:
   - first: simple, typical cases like the examples, which any correct idea passes;
   - then: medium cases with bigger or more varied values;
   - last: the tricky edge cases (extreme bounds, zero, duplicates, overflow-sized values, special patterns).
   Never put a tricky edge case before the simple ones.
8. Give EVERY visible and hidden test case a "reason": one sentence for the organizers explaining what the case checks and why it is placed there (for example "Typical mid-size case, same idea as example 1" or "Upper bound n = 10^9; catches 32-bit overflow"). Participants never see it.
9. Keep each test input small enough to write by hand (under about 200 lines). Do not invent huge inputs.
10. Inputs and outputs are JSON strings: separate lines with \\n, separate values on a line with single spaces, and add no trailing spaces.
11. "referenceSolution": a correct, simple solution in Python 3.8 (no match statements, no features newer than 3.8) that reads standard input and prints the answer. The import script RUNS this solution on every example and test case and rejects the problem if its output differs from your expected output, so make sure your expected outputs come from actually following the solution's logic.
12. Titles must be unique, short (under 60 characters) and must not repeat well-known problem names.

OUTPUT FORMAT
Reply with ONE JSON object and nothing else: no Markdown code fences, no commentary before or after. Use exactly these keys (the example below is shortened to 5 hidden test cases to save space; yours must have at least ${QUESTION_LIMITS.minHiddenTests}):

{
  "format": "${QUESTION_FILE_FORMAT}",
  "problems": [
    {
      "title": "Digit Sum Ladder",
      "description": "Markdown statement of the task.",
      "difficulty": "EASY",
      "roundNumber": ${roundNumber},
      "topic": "${topic === 'MIXED' ? 'BASIC_MATH_NUMBERS' : topic}",
      "constraints": "1 <= n <= 10^9",
      "inputFormat": "A single integer n.",
      "outputFormat": "Print the sum of the digits of n.",
      "examples": [
        { "input": "123", "output": "6", "explanation": "1 + 2 + 3 = 6." }
      ],
      "visibleTestCases": [
        { "input": "123", "expectedOutput": "6", "reason": "Same as example 1, so participants can check their output format." }
      ],
      "hiddenTestCases": [
        { "input": "4527", "expectedOutput": "18", "reason": "Typical case like the example; any correct idea passes." },
        { "input": "8080808", "expectedOutput": "32", "reason": "Medium case with zeros between digits; catches skipping zeros." },
        { "input": "1", "expectedOutput": "1", "reason": "Smallest n, a single digit; catches loops that never run." },
        { "input": "999999999", "expectedOutput": "81", "reason": "Largest digit sum allowed; checks every digit is added." },
        { "input": "1000000000", "expectedOutput": "1", "reason": "Upper bound n = 10^9 with trailing zeros; edge case kept last." }
      ],
      "cpuTimeLimit": 2,
      "memoryLimit": 128000${round3Block},
      "referenceSolution": {
        "language": "python",
        "code": "n = input().strip()\\nprint(sum(int(c) for c in n))\\n"
      }
    }
  ]
}

Allowed values: "difficulty" is EASY, MEDIUM or HARD. "topic" is one of ${Object.keys(QUESTION_TOPICS).join(', ')}. "roundNumber" is ${roundNumber}. "cpuTimeLimit" is in seconds (1 to 10) and "memoryLimit" in KB (default 128000).

Before replying: count the hidden test cases of every problem and make sure there are at least ${QUESTION_LIMITS.minHiddenTests}, check every expected output by mentally running your reference solution on it, check the hidden tests go from easiest to hardest, and check every test case has a "reason". Then return the JSON object with all ${count} problem${count === 1 ? '' : 's'}.`;
}
