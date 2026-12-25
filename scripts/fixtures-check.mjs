// 판정 테스트 입력 사본이 pipeline 원본과 같은지 검사한다.
// 사용: npm run fixtures:check -- <pipeline 레포 경로>
// 줄바꿈(CRLF/LF) 차이는 무시한다 (Windows 호환).
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(fileURLToPath(import.meta.url), '..', '..');
const source = process.argv[2];
if (!source) {
  console.error('사용법: npm run fixtures:check -- <pipeline 레포 경로>');
  process.exit(2);
}
const origin = resolve(source);

// [원본 디렉터리(또는 파일), BE 사본, 디렉터리 여부]
const targets = [
  ['fixtures/judgment', 'test/fixtures/judgment', true],
  ['examples/records', 'test/fixtures/examples/records', true],
  ['data/departments.json', 'data/departments.json', false],
  ['schema/profile.v1.schema.json', 'schemas/profile.v1.schema.json', false],
];

const text = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const problems = [];
let compared = 0;

function compare(rel, from, to) {
  if (!existsSync(to)) return problems.push(`사본 없음: ${rel}`);
  if (!existsSync(from)) return problems.push(`원본 없음: ${rel}`);
  compared += 1;
  if (text(from) !== text(to)) problems.push(`내용 다름: ${rel}`);
}

for (const [src, copy, isDir] of targets) {
  if (!isDir) {
    compare(copy, join(origin, src), join(root, copy));
    continue;
  }
  const srcDir = join(origin, src);
  const copyDir = join(root, copy);
  if (!existsSync(srcDir)) {
    problems.push(`원본 디렉터리 없음: ${srcDir}`);
    continue;
  }
  const srcFiles = readdirSync(srcDir).filter((f) => f.endsWith('.json'));
  // 예시 레코드는 판정 케이스가 참조하는 것만 복사하므로 사본 쪽에 없는 원본은 허용하지 않되,
  // 사본에만 있는 파일은 오류로 본다.
  const copyFiles = existsSync(copyDir) ? readdirSync(copyDir).filter((f) => f.endsWith('.json')) : [];
  for (const f of copyFiles) if (!srcFiles.includes(f)) problems.push(`원본에 없는 사본: ${copy}/${f}`);
  for (const f of srcFiles) compare(`${copy}/${f}`, join(srcDir, f), join(copyDir, f));
}

if (problems.length > 0) {
  console.error(`fixtures:check 실패 (${problems.length}건)`);
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log(`fixtures:check 통과: ${compared}개 파일이 원본과 같다 (${origin})`);
