// Checks compile-once judging against the Judge0 in JUDGE0_API_URL: for each
// language it submits programs that should be Accepted, Wrong Answer, Time
// Limit Exceeded, Runtime Error, Memory Limit Exceeded and Compilation Error,
// plus one Accepted program with 20 test cases, and prints what came back.
// It creates nothing in the database.
//
//   node --import tsx scripts/judge-selftest.ts            # every language
//   node --import tsx scripts/judge-selftest.ts cpp java   # only these
import { loadEnvConfig } from '@next/env';

loadEnvConfig(process.cwd());

import { getBatchSubmissions } from '../src/lib/judge0';
import {
  parseBundleResult,
  startBundle,
  type BundleCaseStatus,
  type BundleOutcome,
} from '../src/app/api/_services/judge-bundle';

type Program = Partial<Record<'ac' | 'wa' | 'tle' | 're' | 'mle' | 'ce' | 'probe', string>>;

// Every program reads n and prints 2n; the faulty ones misbehave on n = 2.
const PROGRAMS: Record<string, Program> = {
  c: {
    ac: '#include <stdio.h>\nint main(){long n;scanf("%ld",&n);printf("%ld\\n",n*2);return 0;}',
    wa: '#include <stdio.h>\nint main(){long n;scanf("%ld",&n);printf("%ld\\n",n==2?5:n*2);return 0;}',
    tle: '#include <stdio.h>\nint main(){long n;scanf("%ld",&n);volatile long x=0;if(n==2)for(;;)x++;printf("%ld\\n",n*2);return 0;}',
    re: '#include <stdio.h>\nint main(){long n;scanf("%ld",&n);if(n==2){volatile int*p=0;*p=1;}printf("%ld\\n",n*2);return 0;}',
    mle: '#include <stdio.h>\n#include <stdlib.h>\n#include <string.h>\nint main(){long n;scanf("%ld",&n);if(n==2){for(int i=0;i<400;i++){char*p=malloc(1<<20);memset(p,1,1<<20);}}printf("%ld\\n",n*2);return 0;}',
    ce: '#include <stdio.h>\nint main(){long n scanf("%ld",&n);return 0;}',
  },
  cpp: {
    ac: '#include <bits/stdc++.h>\nint main(){long long n;std::cin>>n;std::cout<<n*2<<"\\n";}',
    wa: '#include <bits/stdc++.h>\nint main(){long long n;std::cin>>n;std::cout<<(n==2?5:n*2)<<"\\n";}',
    tle: '#include <bits/stdc++.h>\nint main(){long long n;std::cin>>n;volatile long x=0;if(n==2)for(;;)x++;std::cout<<n*2<<"\\n";}',
    re: '#include <bits/stdc++.h>\nint main(){long long n;std::cin>>n;if(n==2){std::vector<int>v;return v.at(5);}std::cout<<n*2<<"\\n";}',
    mle: '#include <bits/stdc++.h>\nint main(){long long n;std::cin>>n;if(n==2){std::vector<char>v(400<<20,1);std::cout<<v.size();}std::cout<<n*2<<"\\n";}',
    ce: '#include <bits/stdc++.h>\nint main(){long long n std::cin>>n;}',
  },
  java: {
    ac: 'import java.util.*;\npublic class Main{public static void main(String[] a){long n=new Scanner(System.in).nextLong();System.out.println(n*2);}}',
    wa: 'import java.util.*;\npublic class Main{public static void main(String[] a){long n=new Scanner(System.in).nextLong();System.out.println(n==2?5:n*2);}}',
    tle: 'import java.util.*;\npublic class Main{public static void main(String[] a){long n=new Scanner(System.in).nextLong();if(n==2){while(true){}}System.out.println(n*2);}}',
    re: 'import java.util.*;\npublic class Main{public static void main(String[] a){long n=new Scanner(System.in).nextLong();if(n==2)throw new RuntimeException("boom");System.out.println(n*2);}}',
    mle: 'import java.util.*;\npublic class Main{public static void main(String[] a){long n=new Scanner(System.in).nextLong();if(n==2){byte[][] b=new byte[400][];for(int i=0;i<400;i++)b[i]=new byte[1<<20];System.out.println(b.length);}System.out.println(n*2);}}',
    ce: 'public class Main{public static void main(String[] a){int x = }}',
  },
  python: {
    ac: 'n=int(input())\nprint(n*2)',
    wa: 'n=int(input())\nprint(5 if n==2 else n*2)',
    tle: 'n=int(input())\nwhile n==2: pass\nprint(n*2)',
    re: 'n=int(input())\nif n==2: raise ValueError("boom")\nprint(n*2)',
    mle: 'n=int(input())\nif n==2:\n    b=b"1"*(400<<20)\n    print(len(b))\nprint(n*2)',
    ce: 'n=int(input()\nprint(n*2)',
    // Tries to reach the runner's stdin, memory and stdout, and the test
    // files. Exits with code 3 (a runtime error) if any of that works.
    probe: [
      'import os',
      'n=int(input())',
      'p=os.getppid()',
      'leaks=[]',
      'for path,mode in (("/proc/%d/fd/0"%p,"rb"),("/proc/%d/mem"%p,"rb"),("/proc/%d/fd/1"%p,"ab"),("/proc/%d/environ"%p,"rb")):',
      '    try:',
      '        open(path,mode).close(); leaks.append(path)',
      '    except Exception:',
      '        pass',
      'leaks += [f for f in os.listdir(".") if f in ("runner.py","in.txt","manifest.json")]',
      'if leaks:',
      '    import sys; sys.stderr.write(" ".join(leaks)); raise SystemExit(3)',
      'print(n*2)',
    ].join('\n'),
  },
  javascript: {
    ac: 'const n=Number(require("fs").readFileSync(0,"utf8").trim());console.log(n*2);',
    wa: 'const n=Number(require("fs").readFileSync(0,"utf8").trim());console.log(n===2?5:n*2);',
    tle: 'const n=Number(require("fs").readFileSync(0,"utf8").trim());if(n===2){while(true){}}console.log(n*2);',
    re: 'const n=Number(require("fs").readFileSync(0,"utf8").trim());if(n===2)throw new Error("boom");console.log(n*2);',
    mle: 'const n=Number(require("fs").readFileSync(0,"utf8").trim());if(n===2){const a=[];for(let i=0;i<400;i++)a.push(Buffer.alloc(1<<20,1));console.log(a.length);}console.log(n*2);',
    ce: 'const n=Number(require("fs").readFileSync(0,"utf8").trim();console.log(n*2);',
  },
  go: {
    ac: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);fmt.Println(n*2)}',
    wa: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);if n==2{fmt.Println(5)}else{fmt.Println(n*2)}}',
    tle: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);for n==2 {};fmt.Println(n*2)}',
    re: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);if n==2{panic("boom")};fmt.Println(n*2)}',
    mle: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);if n==2{b:=make([]byte,400<<20);for i:=range b{b[i]=1};fmt.Println(len(b))};fmt.Println(n*2)}',
    ce: 'package main\nimport "fmt"\nfunc main(){var n int64;fmt.Scan(&n);fmt.Println(n*2)',
  },
};

const INTERPRETED = new Set(['python', 'javascript']);
const threeTests = [1, 2, 3].map((n) => ({ input: `${n}\n`, expectedOutput: `${n * 2}\n` }));
const twentyTests = Array.from({ length: 20 }, (_, i) => ({ input: `${i + 10}\n`, expectedOutput: `${(i + 10) * 2}\n` }));

function expected(kind: string, language: string): BundleCaseStatus[] {
  const failAt2 = (status: BundleCaseStatus): BundleCaseStatus[] => ['ACCEPTED', status, 'SKIPPED'];
  switch (kind) {
    case 'ac':
    case 'probe':
      return ['ACCEPTED', 'ACCEPTED', 'ACCEPTED'];
    case 'many':
      return twentyTests.map(() => 'ACCEPTED' as const);
    case 'wa':
      return failAt2('WRONG_ANSWER');
    case 'tle':
      return failAt2('TIME_LIMIT_EXCEEDED');
    case 're':
      return failAt2('RUNTIME_ERROR');
    case 'mle':
      return failAt2('MEMORY_LIMIT_EXCEEDED');
    case 'ce':
      return INTERPRETED.has(language)
        ? ['RUNTIME_ERROR', 'SKIPPED', 'SKIPPED']
        : ['COMPILATION_ERROR', 'COMPILATION_ERROR', 'COMPILATION_ERROR'];
    default:
      return [];
  }
}

async function judge(language: string, source: string, tests: typeof threeTests): Promise<BundleOutcome> {
  const job = await startBundle({
    sourceCode: source,
    language,
    tests,
    cpuTimeLimit: 2,
    memoryLimit: 128_000,
    stopOnFirstFailure: true,
    captureOutput: 'failure',
  });
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    const { submissions } = await getBatchSubmissions([job.token]);
    const outcome = parseBundleResult(submissions[0], job);
    if (outcome.finished) return outcome;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error('Judge0 did not finish within 3 minutes');
}

const SHORT: Record<BundleCaseStatus, string> = {
  ACCEPTED: 'AC',
  WRONG_ANSWER: 'WA',
  EXECUTED: 'OK',
  TIME_LIMIT_EXCEEDED: 'TLE',
  MEMORY_LIMIT_EXCEEDED: 'MLE',
  RUNTIME_ERROR: 'RE',
  COMPILATION_ERROR: 'CE',
  SKIPPED: '-',
};

async function main() {
  if (!process.env.JUDGE0_API_URL) throw new Error('JUDGE0_API_URL is not set.');
  const languages = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PROGRAMS);

  const checks: { language: string; kind: string; run: () => Promise<BundleOutcome>; tests: number }[] = [];
  for (const language of languages) {
    const programs = PROGRAMS[language];
    if (!programs) throw new Error(`Unknown language: ${language}`);
    for (const [kind, source] of Object.entries(programs)) {
      checks.push({ language, kind, tests: 3, run: () => judge(language, source!, threeTests) });
    }
    checks.push({ language, kind: 'many', tests: 20, run: () => judge(language, programs.ac!, twentyTests) });
  }

  let failures = 0;
  const started = Date.now();
  // A few at a time, so the check does not swamp a live Judge0.
  for (let i = 0; i < checks.length; i += 4) {
    const batch = checks.slice(i, i + 4);
    const results = await Promise.all(
      batch.map(async (check) => {
        const t0 = Date.now();
        try {
          return { check, outcome: await check.run(), ms: Date.now() - t0 };
        } catch (error) {
          return { check, error: error as Error, ms: Date.now() - t0 };
        }
      }),
    );
    for (const result of results) {
      const want = expected(result.check.kind, result.check.language);
      const got = result.outcome?.cases.map((c) => c.status) ?? [];
      const ok = !result.error && want.join() === got.join();
      if (!ok) failures++;
      const shown = result.error
        ? `ERROR ${result.error.message}`
        : result.check.kind === 'many'
          ? `${got.filter((s) => s === 'ACCEPTED').length}/20 AC, slowest test ${Math.max(...result.outcome!.cases.map((c) => c.timeMs))} ms`
          : got.map((s) => SHORT[s]).join(' ');
      console.log(
        `${ok ? 'ok  ' : 'FAIL'} ${result.check.language.padEnd(10)} ${result.check.kind.padEnd(5)} ${shown.padEnd(34)} ${(result.ms / 1000).toFixed(1)}s`,
      );
      if (!ok && result.outcome) {
        console.log(`     expected: ${want.map((s) => SHORT[s]).join(' ')}`);
        const bad = result.outcome.cases.find((c) => c.status !== 'ACCEPTED' && c.status !== 'SKIPPED');
        if (bad) console.log(`     detail: ${bad.detail ?? ''} ${(bad.stderr ?? '').slice(0, 200).replace(/\s+/g, ' ')}`);
        if (result.outcome.compileError) console.log(`     compile: ${result.outcome.compileError.slice(0, 200)}`);
      }
    }
  }

  console.log(`\n${checks.length - failures}/${checks.length} checks passed in ${((Date.now() - started) / 1000).toFixed(0)}s.`);
  process.exit(failures ? 1 : 0);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});
