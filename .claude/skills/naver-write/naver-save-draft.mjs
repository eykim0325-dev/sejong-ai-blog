// 네이버 블로그 글쓰기 화면에 제목과 본문을 넣고 '저장'(임시저장)만 누른다.
// '발행' 버튼은 절대 누르지 않는다. 비밀번호는 읽지도, 저장하지도 않는다.
//
// 사용법 (내 컴퓨터에서):
//   npm i playwright        (처음 한 번)
//   npx playwright install chromium   (처음 한 번)
//   node .claude/skills/naver-write/naver-save-draft.mjs naver/파일이름.txt [블로그아이디]
//
// 로그인: 처음 실행하면 브라우저 창이 열리고 네이버 로그인 화면이 나온다.
//   사용자가 그 창에서 직접 로그인한다. 로그인 상태(쿠키)는 내 컴퓨터의
//   ~/.naver-write-profile 폴더에만 남고, 저장소에는 올라가지 않는다.

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const [, , txtPath, blogIdArg] = process.argv;
const BLOG_ID = blogIdArg || 'keyedu-1';
const PROFILE_DIR = path.join(os.homedir(), '.naver-write-profile');
const WRITE_URL = process.env.NAVER_WRITE_URL || `https://blog.naver.com/${BLOG_ID}?Redirect=Write&`; // 시험용 주소로 바꿀 때만 NAVER_WRITE_URL 사용

if (!txtPath) {
  console.error('사용법: node naver-save-draft.mjs naver/파일이름.txt [블로그아이디]');
  process.exit(1);
}

// [제목] [본문] [태그] 형식 txt 읽기
function parseTxt(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
  const sections = {};
  let cur = null;
  for (const line of raw.split('\n')) {
    const m = line.match(/^\[(제목|본문|태그|발행 전 메모)\]\s*$/);
    if (m) { cur = m[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(line);
  }
  const trim = (arr) => (arr || []).join('\n').replace(/^\n+|\n+$/g, '');
  const title = trim(sections['제목']).split('\n')[0];
  const body = trim(sections['본문']);
  const tags = trim(sections['태그']);
  if (!title || !body) throw new Error('txt에서 [제목] 또는 [본문]을 찾지 못했어요.');
  return { title, body, tags };
}

const FORBIDDEN = /발행/;

// 글쓰기 에디터(SmartEditor ONE)가 들어 있는 프레임 찾기 (iframe mainFrame 안일 수도, 아닐 수도 있음)
async function findEditorFrame(page, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const f of page.frames()) {
      try {
        if (await f.locator('.se-documentTitle').count()) return f;
      } catch { /* 프레임 이동 중 */ }
    }
    await page.waitForTimeout(500);
  }
  throw new Error('글쓰기 에디터를 찾지 못했어요. 화면이 바뀌었을 수 있어요.');
}

async function clickIfVisible(loc) {
  try {
    if (await loc.first().isVisible({ timeout: 1500 })) { await loc.first().click(); return true; }
  } catch { /* 없음 */ }
  return false;
}

// 본문을 붙여넣기(paste) 이벤트로 한 번에 넣는다. 안 되면 한 글자씩 입력한다.
async function insertBody(frame, page, text) {
  const target = frame.locator('.se-component.se-text .se-text-paragraph').first();
  await target.click();
  const pasted = await frame.evaluate((t) => {
    const el = document.activeElement || document.body;
    const dt = new DataTransfer();
    dt.setData('text/plain', t);
    const ev = new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true });
    el.dispatchEvent(ev);
    return true;
  }, text);
  await page.waitForTimeout(1500);
  const firstLine = text.split('\n').find((l) => l.trim()) || '';
  const ok = pasted && (await frame.locator('.se-main-container').innerText()).includes(firstLine.trim().slice(0, 10));
  if (ok) return 'paste';
  // 붙여넣기가 막히면 줄마다 입력
  for (const line of text.split('\n')) {
    if (line) await page.keyboard.type(line, { delay: 5 });
    await page.keyboard.press('Enter');
  }
  return 'type';
}

const { title, body, tags } = parseTxt(txtPath);
console.log(`글 제목: ${title}`);

const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
  headless: process.env.HEADLESS === '1', // 로그인하려면 창이 보여야 하므로 기본은 창 띄우기
  viewport: { width: 1280, height: 900 },
  locale: 'ko-KR',
});
const page = ctx.pages()[0] || (await ctx.newPage());

// 안전장치: 이 스크립트가 '발행'이 들어간 요소를 누르려 하면 멈춘다.
async function safeClick(loc, label) {
  const txt = ((await loc.innerText().catch(() => '')) || '').trim();
  if (FORBIDDEN.test(txt)) throw new Error(`'${txt}' 버튼은 누르지 않아요. (${label})`);
  await loc.click();
}

await page.goto(WRITE_URL);

// 로그인 화면이면 사용자가 직접 로그인할 때까지 기다린다 (최대 5분)
if (/nid\.naver\.com/.test(page.url())) {
  console.log('브라우저 창에서 네이버에 직접 로그인해 주세요. (최대 5분 기다려요)');
  await page.waitForURL((u) => !/nid\.naver\.com/.test(u.toString()), { timeout: 5 * 60 * 1000 });
  await page.goto(WRITE_URL);
}

const frame = await findEditorFrame(page);

// '작성 중인 글이 있습니다' 팝업: 기존 임시저장 글을 건드리지 않도록 사용자가 직접 고른다
const resumePopup = frame.locator('.se-popup-alert-confirm, .se-popup-container');
if (await resumePopup.first().isVisible({ timeout: 3000 }).catch(() => false)) {
  console.log('"작성 중인 글" 안내 창이 떴어요. 브라우저에서 직접 골라 주세요. (최대 2분)');
  await resumePopup.first().waitFor({ state: 'hidden', timeout: 2 * 60 * 1000 });
}
// 도움말 패널 닫기
await clickIfVisible(frame.locator('.se-help-panel-close-button'));

// 제목 입력
await frame.locator('.se-documentTitle .se-text-paragraph').first().click();
await page.keyboard.type(title, { delay: 10 });

// 본문 입력 (태그는 본문 맨 끝에 한 줄로 붙여 두고, 발행 창의 태그 칸은 사용자가 채운다)
const how = await insertBody(frame, page, tags ? `${body}\n\n${tags}` : body);
console.log(`본문 입력 완료 (${how === 'paste' ? '붙여넣기' : '한 글자씩 입력'})`);

// '저장' 버튼만 누른다. 이름이 정확히 '저장'인 버튼만 고른다.
const saveBtn = frame.getByRole('button', { name: /^저장$/ }).first();
await saveBtn.waitFor({ state: 'visible', timeout: 15000 });
await safeClick(saveBtn, '임시저장');
await page.waitForTimeout(3000);

const shot = path.join(path.dirname(txtPath), path.basename(txtPath, '.txt') + '-임시저장.png');
await page.screenshot({ path: shot });
console.log(`임시저장을 눌렀어요. 확인용 화면: ${shot}`);
console.log('발행은 누르지 않았어요. 창을 확인하고 직접 발행하거나 닫아 주세요.');
// 창은 열어 둔다. 사용자가 직접 확인하고 닫는다.
if (process.env.HEADLESS === '1') await ctx.close();
