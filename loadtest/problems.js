// Practice problems for load testing, with a correct solution to each in
// Python, C++ and Java.
//
// Two programs use this file:
//  - scripts/loadtest-problems.ts adds the problems to the database (with 15
//    generated test cases each), checks the solutions against Judge0, and
//    removes the problems again;
//  - loadtest/k6-participants.js submits these solutions, so the load test
//    judges realistic, mostly correct code.
//
// Plain JavaScript (no TypeScript, no BigInt) so k6 can import it too.
// Every title starts with TITLE_PREFIX, which is how cleanup finds them.

export const TITLE_PREFIX = '[Load test] ';

const JAVA_HEAD =
  'import java.util.*;\npublic class Main {\n  public static void main(String[] x) throws Exception {\n' +
  '    String[] t = new String(System.in.readAllBytes()).trim().split("\\\\s+");\n';
const JAVA_TAIL = '  }\n}\n';
const java = (body) => JAVA_HEAD + body + JAVA_TAIL;
const CPP_HEAD = '#include <bits/stdc++.h>\nusing namespace std;\n';
const cpp = (body) => CPP_HEAD + body;

export const LOADTEST_PROBLEMS = [
  // ── Round 1 · Triangle path (BASIC_MATH_NUMBERS) ─────────────────────────
  {
    key: 'digit-sum-total',
    title: 'Digit Sum Total',
    roundNumber: 1,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'EASY',
    description: 'Given n non-negative integers, print the sum of all their digits.',
    inputFormat: 'The first line holds n. The second line holds n integers.',
    outputFormat: 'One integer: the total of every digit of every number.',
    constraints: '1 <= n <= 5000, 0 <= each number <= 10^9',
    solutions: {
      python: 'import sys\nd = sys.stdin.read().split()\nn = int(d[0])\nprint(sum(int(c) for x in d[1:1 + n] for c in x))\n',
      cpp: cpp('int main(){int n;cin>>n;long long s=0;string v;for(int i=0;i<n;i++){cin>>v;for(char c:v)s+=c-\'0\';}cout<<s<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); long s = 0;\n    for (int i = 1; i <= n; i++) for (char c : t[i].toCharArray()) s += c - \'0\';\n    System.out.println(s);\n'),
    },
  },
  {
    key: 'prime-counter',
    title: 'Prime Counter',
    roundNumber: 1,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'MEDIUM',
    description: 'Count the prime numbers that are less than or equal to n.',
    inputFormat: 'A single integer n.',
    outputFormat: 'The number of primes p with p <= n.',
    constraints: '1 <= n <= 200000',
    solutions: {
      python:
        'n = int(input())\ns = bytearray([1]) * (n + 1)\ns[0] = 0\ns[1] = 0\ni = 2\nwhile i * i <= n:\n' +
        '    if s[i]:\n        s[i * i::i] = bytearray(len(range(i * i, n + 1, i)))\n    i += 1\nprint(sum(s))\n',
      cpp: cpp('int main(){int n;cin>>n;vector<bool>p(n+1,true);p[0]=false;p[1]=false;for(int i=2;(long long)i*i<=n;i++)if(p[i])for(int j=i*i;j<=n;j+=i)p[j]=false;int c=0;for(int i=0;i<=n;i++)c+=p[i];cout<<c<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); boolean[] c = new boolean[n + 1]; int k = 0;\n    for (int i = 2; i <= n; i++) { if (!c[i]) { k++; for (long j = (long) i * i; j <= n; j += i) c[(int) j] = true; } }\n    System.out.println(k);\n'),
    },
  },
  {
    key: 'array-gcd',
    title: 'Array GCD',
    roundNumber: 1,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'HARD',
    description: 'Print the greatest common divisor of all n numbers.',
    inputFormat: 'The first line holds n. The second line holds n positive integers.',
    outputFormat: 'One integer: the GCD of all the numbers.',
    constraints: '1 <= n <= 5000, 1 <= each number <= 10^9',
    solutions: {
      python: 'import sys, math\nd = sys.stdin.read().split()\nn = int(d[0])\ng = 0\nfor v in d[1:1 + n]:\n    g = math.gcd(g, int(v))\nprint(g)\n',
      cpp: cpp('int main(){int n;cin>>n;long long g=0,v;for(int i=0;i<n;i++){cin>>v;g=__gcd(g,v);}cout<<g<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); long g = 0;\n    for (int i = 1; i <= n; i++) { long b = Long.parseLong(t[i]); long a = g; while (b != 0) { long r = a % b; a = b; b = r; } g = a; }\n    System.out.println(g);\n'),
    },
  },

  // ── Round 1 · Circle path (STRING_MANIPULATION) ──────────────────────────
  {
    key: 'reverse-words',
    title: 'Reverse the Words',
    roundNumber: 1,
    topic: 'STRING_MANIPULATION',
    difficulty: 'EASY',
    description: 'Print the words of the sentence in reverse order.',
    inputFormat: 'One line of lowercase words separated by single spaces.',
    outputFormat: 'The same words in reverse order, separated by single spaces.',
    constraints: '1 <= number of words <= 3000, each word 1 to 10 letters',
    solutions: {
      python: 'import sys\nprint(" ".join(reversed(sys.stdin.read().split())))\n',
      cpp: cpp('int main(){vector<string>w;string s;while(cin>>s)w.push_back(s);for(int i=(int)w.size()-1;i>=0;i--){cout<<w[i];if(i)cout<<\' \';}cout<<"\\n";}\n'),
      java: java('    StringBuilder b = new StringBuilder();\n    for (int i = t.length - 1; i >= 0; i--) { b.append(t[i]); if (i > 0) b.append(\' \'); }\n    System.out.println(b);\n'),
    },
  },
  {
    key: 'vowel-counter',
    title: 'Vowel Counter',
    roundNumber: 1,
    topic: 'STRING_MANIPULATION',
    difficulty: 'MEDIUM',
    description: 'Count how many vowels (a, e, i, o, u) the string contains.',
    inputFormat: 'One string of lowercase letters.',
    outputFormat: 'The number of vowels.',
    constraints: '1 <= |s| <= 50000',
    solutions: {
      python: 'import sys\ns = sys.stdin.read()\nprint(sum(s.count(v) for v in "aeiou"))\n',
      cpp: cpp('int main(){string s;cin>>s;int c=0;for(char ch:s)if(string("aeiou").find(ch)!=string::npos)c++;cout<<c<<"\\n";}\n'),
      java: java('    int c = 0;\n    for (char ch : t[0].toCharArray()) if ("aeiou".indexOf(ch) >= 0) c++;\n    System.out.println(c);\n'),
    },
  },
  {
    key: 'run-length',
    title: 'Run-Length Encoding',
    roundNumber: 1,
    topic: 'STRING_MANIPULATION',
    difficulty: 'HARD',
    description: 'Replace each run of the same letter with the letter followed by the length of the run. For example, aaabcc becomes a3b1c2.',
    inputFormat: 'One string of lowercase letters.',
    outputFormat: 'The encoded string.',
    constraints: '1 <= |s| <= 50000',
    solutions: {
      python:
        'import sys\ns = sys.stdin.read().strip()\nout = []\ni = 0\nwhile i < len(s):\n    j = i\n' +
        '    while j < len(s) and s[j] == s[i]:\n        j += 1\n    out.append(s[i] + str(j - i))\n    i = j\nprint("".join(out))\n',
      cpp: cpp('int main(){string s;cin>>s;string o;size_t i=0;while(i<s.size()){size_t j=i;while(j<s.size()&&s[j]==s[i])j++;o+=s[i];o+=to_string(j-i);i=j;}cout<<o<<"\\n";}\n'),
      java: java('    String s = t[0]; StringBuilder b = new StringBuilder(); int i = 0;\n    while (i < s.length()) { int j = i; while (j < s.length() && s.charAt(j) == s.charAt(i)) j++; b.append(s.charAt(i)).append(j - i); i = j; }\n    System.out.println(b);\n'),
    },
  },

  // ── Round 1 · Square path (ARRAYS_LOGIC) ─────────────────────────────────
  {
    key: 'best-subarray',
    title: 'Best Subarray Sum',
    roundNumber: 1,
    topic: 'ARRAYS_LOGIC',
    difficulty: 'EASY',
    description: 'Find the largest sum of a non-empty contiguous part of the array.',
    inputFormat: 'The first line holds n. The second line holds n integers.',
    outputFormat: 'The largest contiguous sum.',
    constraints: '1 <= n <= 5000, -10000 <= each number <= 10000',
    solutions: {
      python:
        'import sys\nd = sys.stdin.read().split()\nn = int(d[0])\na = list(map(int, d[1:1 + n]))\nbest = cur = a[0]\n' +
        'for v in a[1:]:\n    cur = max(v, cur + v)\n    best = max(best, cur)\nprint(best)\n',
      cpp: cpp('int main(){int n;cin>>n;long long v,best,cur;cin>>v;best=cur=v;for(int i=1;i<n;i++){cin>>v;cur=max(v,cur+v);best=max(best,cur);}cout<<best<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); long best = Long.parseLong(t[1]), cur = best;\n    for (int i = 2; i <= n; i++) { long v = Long.parseLong(t[i]); cur = Math.max(v, cur + v); best = Math.max(best, cur); }\n    System.out.println(best);\n'),
    },
  },
  {
    key: 'second-largest',
    title: 'Second Largest',
    roundNumber: 1,
    topic: 'ARRAYS_LOGIC',
    difficulty: 'MEDIUM',
    description: 'Print the second largest distinct value in the array, or -1 if all values are equal.',
    inputFormat: 'The first line holds n. The second line holds n integers.',
    outputFormat: 'The second largest distinct value, or -1.',
    constraints: '1 <= n <= 5000, 0 <= each number <= 10^6',
    solutions: {
      python: 'import sys\nd = sys.stdin.read().split()\nn = int(d[0])\nv = sorted(set(map(int, d[1:1 + n])))\nprint(v[-2] if len(v) > 1 else -1)\n',
      cpp: cpp('int main(){int n;cin>>n;set<long long>s;long long v;for(int i=0;i<n;i++){cin>>v;s.insert(v);}if(s.size()<2)cout<<-1<<"\\n";else cout<<*next(s.rbegin())<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); TreeSet<Long> s = new TreeSet<>();\n    for (int i = 1; i <= n; i++) s.add(Long.parseLong(t[i]));\n    System.out.println(s.size() < 2 ? -1 : s.lower(s.last()));\n'),
    },
  },
  {
    key: 'pairs-with-target',
    title: 'Pairs With Target',
    roundNumber: 1,
    topic: 'ARRAYS_LOGIC',
    difficulty: 'HARD',
    description: 'Count the pairs of positions i < j whose values add up to k.',
    inputFormat: 'The first line holds n and k. The second line holds n integers.',
    outputFormat: 'The number of pairs.',
    constraints: '1 <= n <= 5000, 0 <= k <= 2000, 0 <= each number <= 1000',
    solutions: {
      python:
        'import sys\nd = sys.stdin.read().split()\nn, k = int(d[0]), int(d[1])\nseen = {}\nans = 0\nfor v in map(int, d[2:2 + n]):\n' +
        '    ans += seen.get(k - v, 0)\n    seen[v] = seen.get(v, 0) + 1\nprint(ans)\n',
      cpp: cpp('int main(){int n,k;cin>>n>>k;map<int,long long>seen;long long ans=0;for(int i=0;i<n;i++){int v;cin>>v;auto it=seen.find(k-v);if(it!=seen.end())ans+=it->second;seen[v]++;}cout<<ans<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]), k = Integer.parseInt(t[1]); HashMap<Integer, Long> seen = new HashMap<>(); long ans = 0;\n    for (int i = 2; i < 2 + n; i++) { int v = Integer.parseInt(t[i]); ans += seen.getOrDefault(k - v, 0L); seen.merge(v, 1L, Long::sum); }\n    System.out.println(ans);\n'),
    },
  },

  // ── Round 1 · Star path (LOOPS_PATTERNS) ─────────────────────────────────
  {
    key: 'number-staircase',
    title: 'Number Staircase',
    roundNumber: 1,
    topic: 'LOOPS_PATTERNS',
    difficulty: 'EASY',
    description: 'Print n lines. Line i holds the numbers 1 to i separated by single spaces.',
    inputFormat: 'A single integer n.',
    outputFormat: 'The n lines of the staircase.',
    constraints: '1 <= n <= 60',
    solutions: {
      python: 'n = int(input())\nprint("\\n".join(" ".join(map(str, range(1, i + 1))) for i in range(1, n + 1)))\n',
      cpp: cpp('int main(){int n;cin>>n;for(int i=1;i<=n;i++){for(int j=1;j<=i;j++){cout<<j;if(j<i)cout<<\' \';}cout<<"\\n";}}\n'),
      java: java('    int n = Integer.parseInt(t[0]); StringBuilder b = new StringBuilder();\n    for (int i = 1; i <= n; i++) { for (int j = 1; j <= i; j++) { b.append(j); if (j < i) b.append(\' \'); } b.append(\'\\n\'); }\n    System.out.print(b);\n'),
    },
  },
  {
    key: 'fizzbuzz-lines',
    title: 'FizzBuzz Lines',
    roundNumber: 1,
    topic: 'LOOPS_PATTERNS',
    difficulty: 'MEDIUM',
    description: 'For i from 1 to n print FizzBuzz if i is divisible by 15, Fizz if by 3, Buzz if by 5, and i otherwise.',
    inputFormat: 'A single integer n.',
    outputFormat: 'n lines.',
    constraints: '1 <= n <= 2000',
    solutions: {
      python:
        'n = int(input())\nfor i in range(1, n + 1):\n' +
        '    print("FizzBuzz" if i % 15 == 0 else "Fizz" if i % 3 == 0 else "Buzz" if i % 5 == 0 else i)\n',
      cpp: cpp('int main(){int n;cin>>n;for(int i=1;i<=n;i++){if(i%15==0)cout<<"FizzBuzz";else if(i%3==0)cout<<"Fizz";else if(i%5==0)cout<<"Buzz";else cout<<i;cout<<"\\n";}}\n'),
      java: java('    int n = Integer.parseInt(t[0]); StringBuilder b = new StringBuilder();\n    for (int i = 1; i <= n; i++) b.append(i % 15 == 0 ? "FizzBuzz" : i % 3 == 0 ? "Fizz" : i % 5 == 0 ? "Buzz" : String.valueOf(i)).append(\'\\n\');\n    System.out.print(b);\n'),
    },
  },
  {
    key: 'collatz-steps',
    title: 'Collatz Steps',
    roundNumber: 1,
    topic: 'LOOPS_PATTERNS',
    difficulty: 'HARD',
    description: 'For each number, count the steps to reach 1, where a step halves an even number and turns an odd number x into 3x + 1.',
    inputFormat: 'The first line holds n. The second line holds n positive integers.',
    outputFormat: 'n lines, the step count for each number.',
    constraints: '1 <= n <= 300, 1 <= each number <= 10^6',
    solutions: {
      python:
        'import sys\nd = sys.stdin.read().split()\nn = int(d[0])\nout = []\nfor v in map(int, d[1:1 + n]):\n    s = 0\n' +
        '    while v != 1:\n        v = v // 2 if v % 2 == 0 else 3 * v + 1\n        s += 1\n    out.append(str(s))\nprint("\\n".join(out))\n',
      cpp: cpp('int main(){int n;cin>>n;for(int i=0;i<n;i++){long long v;cin>>v;int s=0;while(v!=1){v=(v%2==0)?v/2:3*v+1;s++;}cout<<s<<"\\n";}}\n'),
      java: java('    int n = Integer.parseInt(t[0]); StringBuilder b = new StringBuilder();\n    for (int i = 1; i <= n; i++) { long v = Long.parseLong(t[i]); int s = 0; while (v != 1) { v = (v % 2 == 0) ? v / 2 : 3 * v + 1; s++; } b.append(s).append(\'\\n\'); }\n    System.out.print(b);\n'),
    },
  },

  // ── Round 2 ──────────────────────────────────────────────────────────────
  {
    key: 'running-totals',
    title: 'Running Totals',
    roundNumber: 2,
    topic: 'ARRAYS_LOGIC',
    difficulty: 'EASY',
    description: 'Print the running total (prefix sum) after each element.',
    inputFormat: 'The first line holds n. The second line holds n integers.',
    outputFormat: 'n integers separated by single spaces.',
    constraints: '1 <= n <= 5000, -10^5 <= each number <= 10^5',
    solutions: {
      python:
        'import sys\nd = sys.stdin.read().split()\nn = int(d[0])\ns = 0\nout = []\nfor v in map(int, d[1:1 + n]):\n' +
        '    s += v\n    out.append(str(s))\nprint(" ".join(out))\n',
      cpp: cpp('int main(){int n;cin>>n;long long s=0,v;for(int i=0;i<n;i++){cin>>v;s+=v;cout<<s;if(i+1<n)cout<<\' \';}cout<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); long s = 0; StringBuilder b = new StringBuilder();\n    for (int i = 1; i <= n; i++) { s += Long.parseLong(t[i]); b.append(s); if (i < n) b.append(\' \'); }\n    System.out.println(b);\n'),
    },
  },
  {
    key: 'balanced-brackets',
    title: 'Balanced Brackets',
    roundNumber: 2,
    topic: 'STRING_MANIPULATION',
    difficulty: 'MEDIUM',
    description: 'Decide whether the brackets ( ) [ ] { } in the string are balanced.',
    inputFormat: 'One string made only of the characters ()[]{}.',
    outputFormat: 'YES if balanced, NO otherwise.',
    constraints: '1 <= |s| <= 50000',
    solutions: {
      python:
        'import sys\ns = sys.stdin.read().strip()\npair = {")": "(", "]": "[", "}": "{"}\nst = []\nok = True\nfor c in s:\n' +
        '    if c in "([{":\n        st.append(c)\n    elif not st or st.pop() != pair[c]:\n        ok = False\n        break\n' +
        'print("YES" if ok and not st else "NO")\n',
      cpp: cpp('int main(){string s;cin>>s;string st;bool ok=true;for(char c:s){if(c==\'(\'||c==\'[\'||c==\'{\')st+=c;else{char o=c==\')\'?\'(\':c==\']\'?\'[\':\'{\';if(st.empty()||st.back()!=o){ok=false;break;}st.pop_back();}}cout<<(ok&&st.empty()?"YES":"NO")<<"\\n";}\n'),
      java: java('    String s = t[0]; StringBuilder st = new StringBuilder(); boolean ok = true;\n    for (char c : s.toCharArray()) { if (c == \'(\' || c == \'[\' || c == \'{\') st.append(c); else { char o = c == \')\' ? \'(\' : c == \']\' ? \'[\' : \'{\'; if (st.length() == 0 || st.charAt(st.length() - 1) != o) { ok = false; break; } st.setLength(st.length() - 1); } }\n    System.out.println(ok && st.length() == 0 ? "YES" : "NO");\n'),
    },
  },
  {
    key: 'matrix-transpose',
    title: 'Matrix Transpose',
    roundNumber: 2,
    topic: 'ARRAYS_LOGIC',
    difficulty: 'HARD',
    description: 'Print the transpose of an r by c matrix.',
    inputFormat: 'The first line holds r and c. Then r lines of c integers.',
    outputFormat: 'c lines of r integers separated by single spaces.',
    constraints: '1 <= r, c <= 60, -1000 <= each number <= 1000',
    solutions: {
      python:
        'import sys\nd = sys.stdin.read().split()\nr, c = int(d[0]), int(d[1])\nm = d[2:2 + r * c]\n' +
        'print("\\n".join(" ".join(m[i * c + j] for i in range(r)) for j in range(c)))\n',
      cpp: cpp('int main(){int r,c;cin>>r>>c;vector<vector<int>>m(r,vector<int>(c));for(auto&row:m)for(auto&v:row)cin>>v;for(int j=0;j<c;j++){for(int i=0;i<r;i++){cout<<m[i][j];if(i+1<r)cout<<\' \';}cout<<"\\n";}}\n'),
      java: java('    int r = Integer.parseInt(t[0]), c = Integer.parseInt(t[1]); StringBuilder b = new StringBuilder();\n    for (int j = 0; j < c; j++) { for (int i = 0; i < r; i++) { b.append(t[2 + i * c + j]); if (i + 1 < r) b.append(\' \'); } b.append(\'\\n\'); }\n    System.out.print(b);\n'),
    },
  },

  // ── Round 3 ──────────────────────────────────────────────────────────────
  {
    key: 'fibonacci-modulo',
    title: 'Fibonacci Modulo',
    roundNumber: 3,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'EASY',
    description: 'Print F(n) modulo 1000000007, where F(0) = 0, F(1) = 1 and F(n) = F(n-1) + F(n-2).',
    inputFormat: 'A single integer n.',
    outputFormat: 'F(n) mod 1000000007.',
    constraints: '0 <= n <= 100000',
    solutions: {
      python: 'n = int(input())\na, b = 0, 1\nfor _ in range(n):\n    a, b = b, (a + b) % 1000000007\nprint(a)\n',
      cpp: cpp('int main(){int n;cin>>n;long long a=0,b=1;for(int i=0;i<n;i++){long long t=(a+b)%1000000007LL;a=b;b=t;}cout<<a<<"\\n";}\n'),
      java: java('    int n = Integer.parseInt(t[0]); long a = 0, b = 1;\n    for (int i = 0; i < n; i++) { long c = (a + b) % 1000000007L; a = b; b = c; }\n    System.out.println(a);\n'),
    },
  },
  {
    key: 'modular-power',
    title: 'Modular Power',
    roundNumber: 3,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'MEDIUM',
    description: 'Print a to the power b, modulo m.',
    inputFormat: 'One line with a, b and m.',
    outputFormat: 'a^b mod m.',
    constraints: '0 <= a <= 10^9, 0 <= b <= 10^9, 1 <= m <= 10^9',
    solutions: {
      python: 'a, b, m = map(int, input().split())\nprint(pow(a, b, m))\n',
      cpp: cpp('int main(){long long a,b,m;cin>>a>>b>>m;long long r=1%m;a%=m;while(b>0){if(b&1)r=r*a%m;a=a*a%m;b>>=1;}cout<<r<<"\\n";}\n'),
      java: java('    long a = Long.parseLong(t[0]), b = Long.parseLong(t[1]), m = Long.parseLong(t[2]); long r = 1 % m; a %= m;\n    while (b > 0) { if ((b & 1) == 1) r = r * a % m; a = a * a % m; b >>= 1; }\n    System.out.println(r);\n'),
    },
  },
  {
    key: 'digital-root',
    title: 'Digital Root',
    roundNumber: 3,
    topic: 'BASIC_MATH_NUMBERS',
    difficulty: 'HARD',
    description: 'Repeatedly replace the number by the sum of its digits until one digit is left, and print that digit.',
    inputFormat: 'One non-negative integer with up to 1000 digits.',
    outputFormat: 'A single digit.',
    constraints: 'The number has 1 to 1000 digits and no leading zeros (except the number 0).',
    solutions: {
      python: 's = input().strip()\nt = sum(map(int, s))\nprint(0 if t == 0 else 1 + (t - 1) % 9)\n',
      cpp: cpp('int main(){string s;cin>>s;long long t=0;for(char c:s)t+=c-\'0\';cout<<(t==0?0:1+(t-1)%9)<<"\\n";}\n'),
      java: java('    long s = 0; for (char c : t[0].toCharArray()) s += c - \'0\';\n    System.out.println(s == 0 ? 0 : 1 + (s - 1) % 9);\n'),
    },
  },
];

// Solutions by full title, for the k6 test.
export const SOLUTIONS_BY_TITLE = Object.fromEntries(
  LOADTEST_PROBLEMS.map((problem) => [TITLE_PREFIX + problem.title, problem.solutions]),
);
