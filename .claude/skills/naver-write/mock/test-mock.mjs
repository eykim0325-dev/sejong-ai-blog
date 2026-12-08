// 모의 에디터로 naver-save-draft.mjs 시험 (네이버에 접속하지 않음)
// 사용법: node .claude/skills/naver-write/mock/test-mock.mjs naver/파일이름.txt
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const src = process.argv[2];
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'naver-mock-'));
const txt = path.join(tmp, 'post.txt');
fs.copyFileSync(src, txt);
const dump = path.join(tmp, 'editor-after.html');
const url = pathToFileURL(path.join(here, 'editor.html')).href + '?flaky=3';
let code = 0;
try {
  execFileSync(process.execPath, [path.join(here, '..', 'naver-save-draft.mjs'), txt], {
    stdio: 'inherit',
    env: { ...process.env, HEADLESS: '1', NAVER_WRITE_URL: url, NAVER_PROFILE_DIR: path.join(tmp, 'profile'), NAVER_DUMP_HTML: dump, LINE_DELAY_MS: '30' },
  });
} catch (e) { code = e.status; }
const html = fs.readFileSync(dump, 'utf8');
const has = (re) => re.test(html);
const checks = [
  ['스크립트 종료 코드 0 (원문 대조 일치)', code === 0],
  ['줄 빠짐 흉내가 실제로 일어남 (dropped > 0)', /data-dropped="[1-9]/.test(html)],
  ['저장 1번 누름', /data-saved="1"/.test(html)],
  ['발행 안 누름', !/data-published=/.test(html)],
  ['중주제: 소제목 서식', has(/se-text-paragraph-sectionTitle/)],
  ['중주제: 24px + 남색', has(/font-size: 24px/) && has(/color: rgb\(0, 57, 96\)/)],
  ['소주제: 19px + 파랑', has(/font-size: 19px/) && has(/color: rgb\(0, 120, 203\)/)],
  ['강조: 연노랑 배경', has(/background-color: rgb\(255, 248, 178\)/)],
  ['굵게 들어감', has(/<b[ >]/)],
  ['인용구', has(/<blockquote class="se-quotation">/)],
  ['본문: 16px + 진회색', has(/font-size: 16px/) && has(/color: rgb\(51, 51, 51\)/)],
];
console.log('\n| 모의 시험 | 결과 |\n|---|---|');
for (const [n, ok] of checks) console.log(`| ${n} | ${ok ? '✅' : '❌'} |`);
console.log(`\n결과 파일: ${tmp}`);
process.exit(checks.every((c) => c[1]) ? 0 : 1);
