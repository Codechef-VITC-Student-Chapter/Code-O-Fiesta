// Imports questions from a JSON file produced with the master prompt
// (see `npm run questions:prompt`). Every problem's reference solution is run
// on Judge0 and compared with the expected outputs before anything is saved.
//
//   npm run questions:import -- path/to/questions.json [options]
//
// Options:
//   --dry-run             Check everything, save nothing.
//   --use-reference       When outputs differ, save the reference solution's
//                         outputs instead of skipping the problem.
//   --no-verify           Don't run reference solutions (not recommended).
//   --active              Make imported problems active (default: inactive).
import fs from 'fs';
import mongoose from 'mongoose';

import {
  applyReferenceOutputs,
  importProblems,
  previewQuestionImport,
  verifyProblem,
} from '../src/app/api/_services/question-import.service';
import type { ImportedProblem } from '../src/app/api/_validators/question-import';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const file = args.find((a) => !a.startsWith('--'));

const known = new Set(['--dry-run', '--use-reference', '--no-verify', '--active']);
const unknown = [...flags].filter((f) => !known.has(f));

if (!file || unknown.length > 0) {
  if (unknown.length) console.error(`Unknown option: ${unknown.join(', ')}`);
  console.error('Usage: npm run questions:import -- <file.json> [--dry-run] [--use-reference] [--no-verify] [--active]');
  process.exit(1);
}

const dryRun = flags.has('--dry-run');
const useReference = flags.has('--use-reference');
const verify = !flags.has('--no-verify');
const activate = flags.has('--active');

function short(value: string, max = 60) {
  const one = value.replace(/\n/g, '⏎');
  return one.length > max ? `${one.slice(0, max)}…` : one;
}

async function main() {
  if (!fs.existsSync(file!)) throw new Error(`File not found: ${file}`);

  const rows = await previewQuestionImport(fs.readFileSync(file!, 'utf8'));
  const toImport: { index: number; problem: ImportedProblem }[] = [];
  let held = 0;

  for (const row of rows) {
    const label = `#${row.index + 1} ${row.title}`;

    if (row.status !== 'ready' || !row.problem) {
      console.log(`✗ ${label} — ${row.status.toUpperCase()}`);
      row.errors.forEach((e) => console.log(`    ${e}`));
      continue;
    }

    let problem = row.problem;

    if (verify) {
      process.stdout.write(`… ${label} — running reference solution`);
      const result = await verifyProblem(problem);
      process.stdout.write('\r');

      if (result.status === 'passed') {
        console.log(`✓ ${label} — ${result.message}`);
      } else if (result.status === 'skipped') {
        console.log(`! ${label} — ${result.message}`);
      } else if (result.status === 'mismatch' && useReference) {
        problem = applyReferenceOutputs(problem, result);
        console.log(`✓ ${label} — ${result.message} Using the reference outputs (--use-reference).`);
      } else {
        held += 1;
        console.log(`✗ ${label} — ${result.message}`);
        for (const c of result.cases.filter((x) => !x.ok).slice(0, 5)) {
          console.log(`    ${c.kind} ${c.number}: input "${short(c.input)}"`);
          console.log(`      expected "${short(c.expected)}"  reference ${c.error ? `${c.verdict}: ${short(c.error, 120)}` : `"${short(c.actual)}"`}`);
        }
        continue;
      }
    } else {
      console.log(`! ${label} — not verified (--no-verify)`);
    }

    toImport.push({ index: row.index, problem });
  }

  console.log('');
  if (held > 0) {
    console.log(`${held} problem(s) held back. Fix the JSON, or rerun with --use-reference if the reference solutions are right.`);
  }

  if (dryRun) {
    console.log(`Dry run: ${toImport.length} problem(s) would be imported. Nothing was saved.`);
    return;
  }
  if (toImport.length === 0) {
    console.log('Nothing to import.');
    return;
  }

  const results = await importProblems(toImport, { activate });
  for (const r of results.filter((x) => !x.ok)) console.log(`✗ #${r.index + 1} ${r.title} — ${r.message}`);
  console.log(
    `Imported ${results.filter((r) => r.ok).length} of ${results.length} problem(s)${activate ? '' : ' as inactive. Activate them in the admin Question Manager after a review'}.`,
  );
}

main()
  .catch((error) => {
    console.error(`Error: ${(error as Error).message}`);
    process.exitCode = 1;
  })
  .finally(() => mongoose.disconnect());
