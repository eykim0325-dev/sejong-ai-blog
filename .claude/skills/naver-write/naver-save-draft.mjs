// 네이버 블로그 글쓰기 화면에 제목과 본문을 넣고, 서식 표시대로 서식을 입힌 뒤 '저장'(임시저장)만 누른다.
// '발행' 버튼은 절대 누르지 않는다. 비밀번호는 읽지도, 저장하지도 않는다.
//
// 사용법 (내 컴퓨터에서):
//   npm i playwright        (처음 한 번)
//   npx playwright install chromium   (처음 한 번)
//   node .claude/skills/naver-write/naver-save-draft.mjs naver/파일이름.txt [블로그아이디]
//   node .claude/skills/naver-write/naver-save-draft.mjs naver/파일이름.txt --check   (서식 점검만, 브라우저 안 엶)
//
// 로그인: 처음 실행하면 브라우저 창이 열리고 네이버 로그인 화면이 나온다.
//   사용자가 그 창에서 직접 로그인한다. 로그인 상태(쿠키)는 내 컴퓨터의
//   ~/.naver-write-profile 폴더에만 남고, 저장소에는 올라가지 않는다.
//
// 서식 표시 (txt [본문]의 줄 맨 앞):
//   [중주제] 소제목       → 네이버 '소제목' 서식, 24, 굵게, 남색 #003960
//   [소주제] 작은 제목    → 19, 굵게, 파랑 #0078CB
//   [강조] 한 문장        → 굵게 + 연노랑 배경 #FFF8B2 (글 전체에 한 번)
//   [인용구] 프롬프트     → 네이버 '인용구'
//   [사진: 설명 · 16:9]   → 그 자리에 표시 글을 남기고, 사진은 사용자가 넣는다 (크기 '작게')
//   표시 없는 줄          → 본문 16, 진회색 #333333, 왼쪽 정렬
//
// 순서: 서식 점검 → 한 줄씩 넣기(줄마다 들어갔는지 확인, 빠지면 천천히 다시) → 서식 입히기
//       → 원문과 대조 → '저장' → 확인 화면과 대조 결과 파일 남기기

import { chromium } from 'playwright';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const args = process.argv.slice(2);
const CHECK_ONLY = args.includes('--check');
const [txtPath, blogIdArg] = args.filter((a) => !a.startsWith('--'));
const BLOG_ID = blogIdArg || 'keyedu-1';
const PROFILE_DIR = process.env.NAVER_PROFILE_DIR || path.join(os.homedir(), '.naver-write-profile');
const WRITE_URL = process.env.NAVER_WRITE_URL || `https://blog.naver.com/${BLOG_ID}?Redirect=Write&`; // 시험용 주소로 바꿀 때만 NAVER_WRITE_URL 사용
const LINE_DELAY = Number(process.env.LINE_DELAY_MS || 150); // 줄 사이 쉬는 시간(ms). 줄이 빠지면 늘린다.

// 서식 규칙 (색은 남색, 파랑 두 가지만)
const STYLE = {
  body: { size: 16, color: '#333333' },
  h2: { size: 24, bold: true, color: '#003960', paragraphStyle: '소제목' },
  h3: { size: 19, bold: true, color: '#0078CB' },
  em: { bold: true, background: '#FFF8B2' },
};

// 스마트에디터 ONE 화면 요소. 네이버가 화면을 바꾸면 여기만 고친다.
// 실제 네이버 화면에서는 아직 시험하지 못했다. 못 찾은 서식은 멈추지 않고 '직접 할 일'로 알려 준다.
const SEL = {
  title: '.se-documentTitle .se-text-paragraph',
  bodyPara: '.se-main-container .se-component:not(.se-documentTitle) .se-text-paragraph',
  bodyFirst: '.se-main-container .se-component.se-text .se-text-paragraph',
  textFormatBtn: ['button.se-text-format-toolbar-button', 'button[class*="text-format"]'],
  textFormatOption: (name) => [`button[class*="text-format-sectionTitle"]`, `button[class*="text-format"]:has-text("${name}")`],
  fontSizeBtn: ['button.se-font-size-code-toolbar-button', 'button[class*="font-size-code-toolbar"]'],
  fontSizeOption: (n) => [`button[class*="font-size-code-fs${n}-"]`, `button[class*="font-size-code-fs${n}"]`],
  bold: ['button.se-bold-toolbar-button', 'button[class*="bold-toolbar"]'],
  fontColorBtn: ['button.se-font-color-toolbar-button', 'button[class*="font-color-toolbar"]'],
  bgColorBtn: ['button.se-background-color-toolbar-button', 'button[class*="background-color-toolbar"]'],
  colorSwatch: (hex) => [`button[data-color="${hex}" i]`, `[data-color="${hex}" i]`],
  colorMore: ['button.se-color-picker-more-button', 'button[class*="color-picker-more"]', 'button[class*="more-color"]'],
  colorHex: ['input.se-selected-color-hex', 'input[class*="color-hex"]', 'input[class*="hex"]'],
  colorApply: ['button.se-color-apply-button', 'button[class*="color-apply"]', 'button[class*="color-picker-apply"]'],
  quote: ['button.se-insert-quotation-default-toolbar-button', 'button[class*="insert-quotation"]'],
  editorRoot: '.se-documentTitle',
};

const MARK = /^\[(중주제|소주제|강조|인용구)\]\s*(.*)$/;
const PHOTO = /^\[사진:\s*(.+)\]\s*$/;

// [제목] [본문] [태그] 형식 txt 읽기
export function parseTxt(file) {
  const raw = fs.readFileSync(file, 'utf8').replace(/^﻿/, '').replace(/\r\n/g, '\n');
  const sections = {};
  let cur = null;
  for (const line of raw.split('\n')) {
    const m = line.match(/^\[(제목|본문|태그|발행 전 메모)\]\s*$/);
    if (m) { cur = m[1]; sections[cur] = []; continue; }
    if (cur) sections[cur].push(line);
  }
  const trim = (arr) => (arr || []).join('\n').replace(/^\n+|\n+$/g, '');
  const title = trim(sections['제목']).split('\n')[0].trim();
  const bodyLines = trim(sections['본문']).split('\n');
  const tags = trim(sections['태그']).replace(/\s+/g, ' ').trim();
  if (!title || !bodyLines.join('').trim()) throw new Error('txt에서 [제목] 또는 [본문]을 찾지 못했어요.');

  const kinds = { 중주제: 'h2', 소주제: 'h3', 강조: 'em', 인용구: 'quote' };
  const items = [];
  bodyLines.forEach((rawLine, i) => {
    const line = rawLine.trim();
    const no = i + 1;
    if (!line) {
      if (items.length && items[items.length - 1].kind !== 'blank') items.push({ kind: 'blank', text: '', no });
      return;
    }
    const m = line.match(MARK);
    if (m) { items.push({ kind: kinds[m[1]], text: m[2].trim(), no }); return; }
    if (PHOTO.test(line)) { items.push({ kind: 'photo', text: line, desc: line.match(PHOTO)[1], no }); return; }
    items.push({ kind: 'body', text: line, no });
  });
  while (items.length && items[items.length - 1].kind === 'blank') items.pop();
  if (tags) items.push({ kind: 'blank', text: '' }, { kind: 'tags', text: tags });
  return { title, items, tags };
}

// 서식 점검 (발행 전 점검표의 '서식' 항목)
export function checkFormat({ title, items }) {
  const rows = [];
  const add = (name, ok, detail) => rows.push({ name, ok, detail });
  const h2 = items.filter((x) => x.kind === 'h2');
  add('중주제(소제목) 3~4개', h2.length >= 3 && h2.length <= 4, `${h2.length}개`);
  let overH3 = [];
  let count = 0, curH2 = '(첫 중주제 앞)';
  for (const x of items) {
    if (x.kind === 'h2') { if (count > 2) overH3.push(curH2); curH2 = x.text; count = 0; }
    if (x.kind === 'h3') count++;
  }
  if (count > 2) overH3.push(curH2);
  const h3BeforeH2 = items.findIndex((x) => x.kind === 'h3') < items.findIndex((x) => x.kind === 'h2') && items.some((x) => x.kind === 'h3');
  add('소주제는 중주제 안에 0~2개', !overH3.length && !h3BeforeH2, overH3.length ? `넘는 곳: ${overH3.join(', ')}` : h3BeforeH2 ? '중주제보다 먼저 나온 소주제가 있어요' : `${items.filter((x) => x.kind === 'h3').length}개`);
  const em = items.filter((x) => x.kind === 'em');
  add('[강조]는 한 문장만', em.length === 1, `${em.length}곳`);
  const q = items.filter((x) => x.kind === 'quote');
  add('[인용구]로 표시한 프롬프트', q.length >= 1, `${q.length}곳`);
  const ph = items.filter((x) => x.kind === 'photo');
  const not169 = ph.filter((x) => !/16:9/.test(x.desc));
  add('[사진: 설명 · 16:9] 3곳', ph.length === 3 && !not169.length, `${ph.length}곳${not169.length ? `, 16:9 빠짐 ${not169.length}곳` : ''}`);
  const md = items.filter((x) => /^(#{1,6}\s|>\s?|\*\*|\||-\s|\d+\.\s)/.test(x.text) || /\*\*/.test(x.text));
  add('마크다운 기호 없음 (#, **, >, |)', !md.length, md.length ? md.map((x) => `${x.no}번째 줄`).join(', ') : '없음');
  const unknown = items.filter((x) => x.kind === 'body' && /^\[[^\]]+\]/.test(x.text) && !/^\[확인 필요\]/.test(x.text));
  add('모르는 표시 없음', !unknown.length, unknown.length ? unknown.map((x) => x.text.slice(0, 12)).join(', ') : '없음');
  const emptyMark = items.filter((x) => ['h2', 'h3', 'em', 'quote'].includes(x.kind) && !x.text);
  add('표시 뒤에 글이 있음', !emptyMark.length, emptyMark.length ? `${emptyMark.length}곳 비어 있음` : '모두 있음');
  add('제목 있음', !!title, title);
  return rows;
}

function printRows(rows) {
  console.log('| 서식 점검 | 결과 | 내용 |\n|---|---|---|');
  for (const r of rows) console.log(`| ${r.name} | ${r.ok ? '✅' : '❌'} | ${r.detail} |`);
}

const norm = (s) => (s || '').replace(/​/g, '').replace(/\s+/g, ' ').trim();

// ---------------- 브라우저 ----------------

async function findEditorFrame(page, timeoutMs = 60000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    for (const f of page.frames()) {
      try { if (await f.locator(SEL.editorRoot).count()) return f; } catch { /* 프레임 이동 중 */ }
    }
    await page.waitForTimeout(500);
  }
  throw new Error('글쓰기 에디터를 찾지 못했어요. 화면이 바뀌었을 수 있어요.');
}

const FORBIDDEN = /발행/;

async function safeClick(loc, label) {
  const txt = ((await loc.innerText().catch(() => '')) || '').trim();
  if (FORBIDDEN.test(txt)) throw new Error(`'${txt}' 버튼은 누르지 않아요. (${label})`);
  await loc.click({ timeout: 3000 });
}

// 후보 선택자 중 처음 보이는 것을 누른다. 못 찾으면 false.
async function clickFirst(frame, candidates, label) {
  for (const sel of candidates) {
    const loc = frame.locator(sel).first();
    if (await loc.isVisible().catch(() => false)) { await safeClick(loc, label); return true; }
  }
  return false;
}

async function clickIfVisible(loc) {
  try { if (await loc.first().isVisible({ timeout: 1500 })) { await loc.first().click(); return true; } } catch { /* 없음 */ }
  return false;
}

// 커서가 있는 문단의 글자
async function caretParagraphText(frame) {
  return frame.evaluate(() => {
    let n = getSelection().anchorNode;
    while (n && !(n.classList && n.classList.contains('se-text-paragraph'))) n = n.parentNode;
    return n ? n.innerText : null;
  });
}

// 커서가 있는 문단의 글자를 모두 고른다
async function selectCaretParagraph(frame) {
  await frame.evaluate(() => {
    const sel = getSelection();
    let n = sel.anchorNode;
    while (n && !(n.classList && n.classList.contains('se-text-paragraph'))) n = n.parentNode;
    if (!n) return;
    const r = document.createRange();
    r.selectNodeContents(n);
    sel.removeAllRanges();
    sel.addRange(r);
  });
}

// 1) 한 줄씩 넣기: 줄을 넣고, 그 줄이 문단에 그대로 들어갔는지 본 뒤 Enter. 빠졌으면 지우고 천천히 다시 넣는다.
async function typeLines(frame, page, items) {
  const retried = [];
  await frame.locator(SEL.bodyFirst).first().click();
  for (let i = 0; i < items.length; i++) {
    const { text } = items[i];
    if (text) {
      await page.keyboard.insertText(text);
      await page.waitForTimeout(LINE_DELAY);
      const now = norm(await caretParagraphText(frame));
      if (now !== norm(text)) {
        // 일부만 들어갔으면 그 글자만 지운다. 빈 문단에서 Backspace를 누르면 앞 줄과 합쳐지므로 누르지 않는다.
        if (now) { await selectCaretParagraph(frame); await page.keyboard.press('Delete'); }
        await page.keyboard.type(text, { delay: 20 });
        await page.waitForTimeout(LINE_DELAY * 2);
        retried.push(text.slice(0, 20));
      }
    }
    if (i < items.length - 1) {
      await page.keyboard.press('Enter');
      await page.waitForTimeout(LINE_DELAY);
    }
  }
  return retried;
}

// 본문 문단 목록(글자)
async function bodyParagraphs(frame) {
  return frame.locator(SEL.bodyPara).evaluateAll((els) => els.map((e) => e.innerText));
}

// expected 줄들을 순서대로 문단에서 찾아 문단 번호를 돌려준다 (못 찾으면 -1)
function matchInOrder(expected, paras) {
  const out = [];
  let p = 0;
  for (const e of expected) {
    let found = -1;
    for (let j = p; j < paras.length; j++) if (norm(paras[j]) === norm(e)) { found = j; break; }
    out.push(found);
    if (found >= 0) p = found + 1;
  }
  return out;
}

// n번째 문단(또는 from~to 문단) 글자를 고른다
async function selectParagraphs(frame, from, to = from) {
  await frame.locator(SEL.bodyPara).nth(from).click();
  await frame.locator(SEL.bodyPara).evaluateAll((els, [a, b]) => {
    const r = document.createRange();
    r.setStart(els[a], 0);
    r.setEnd(els[b], els[b].childNodes.length);
    const sel = getSelection();
    sel.removeAllRanges();
    sel.addRange(r);
    document.dispatchEvent(new Event('selectionchange'));
  }, [from, to]);
}

async function applyFontSize(frame, n) {
  if (!(await clickFirst(frame, SEL.fontSizeBtn, '글자 크기'))) return false;
  return clickFirst(frame, SEL.fontSizeOption(n), `글자 크기 ${n}`);
}

async function applyColor(frame, page, btn, hex) {
  if (!(await clickFirst(frame, btn, '색'))) return false;
  if (await clickFirst(frame, SEL.colorSwatch(hex), `색 ${hex}`)) return true;
  if (!(await clickFirst(frame, SEL.colorMore, '색 더보기'))) { await page.keyboard.press('Escape'); return false; }
  for (const sel of SEL.colorHex) {
    const inp = frame.locator(sel).first();
    if (await inp.isVisible().catch(() => false)) {
      await inp.fill(hex.replace('#', ''));
      return clickFirst(frame, SEL.colorApply, '색 적용');
    }
  }
  return false;
}

async function applyBold(frame, page) {
  if (await clickFirst(frame, SEL.bold, '굵게')) return true;
  await page.keyboard.press('ControlOrMeta+b');
  return true;
}

async function applyParagraphStyle(frame, name) {
  if (!(await clickFirst(frame, SEL.textFormatBtn, '문단 서식'))) return false;
  return clickFirst(frame, SEL.textFormatOption(name), name);
}

// 2) 서식 입히기. 실패한 서식은 '직접 할 일'로 모은다.
async function applyFormats(frame, page, items) {
  const todo = [];
  const lines = items.filter((x) => x.text);
  const step = async (label, fn) => {
    try { if (!(await fn())) todo.push(label); } catch (e) { if (/발행/.test(e.message)) throw e; todo.push(label); }
  };

  // 본문 전체: 16, 진회색
  let idx = matchInOrder(lines.map((x) => x.text), await bodyParagraphs(frame));
  const first = idx.find((i) => i >= 0), last = [...idx].reverse().find((i) => i >= 0);
  if (first !== undefined) {
    await selectParagraphs(frame, first, last);
    await step(`본문 전체: 글자 크기 ${STYLE.body.size}`, () => applyFontSize(frame, STYLE.body.size));
    await selectParagraphs(frame, first, last);
    await step(`본문 전체: 글자색 진회색 ${STYLE.body.color}`, () => applyColor(frame, page, SEL.fontColorBtn, STYLE.body.color));
  }

  for (let k = 0; k < lines.length; k++) {
    const it = lines[k];
    if (!['h2', 'h3', 'em', 'quote', 'photo'].includes(it.kind)) continue;
    const short = `'${it.text.slice(0, 18)}${it.text.length > 18 ? '…' : ''}'`;
    if (it.kind === 'photo') { todo.push(`${short} 자리에 사진(16:9)을 넣고 크기를 '작게'로, 표시 글은 지우기`); continue; }
    // 서식을 바꾸면 문단이 다시 그려질 수 있으므로 매번 새로 찾는다
    const find = async () => matchInOrder(lines.map((x) => x.text), await bodyParagraphs(frame))[k];
    const sel = async () => { const i = await find(); if (i < 0) throw new Error('줄 없음'); await selectParagraphs(frame, i); return true; };
    if (it.kind === 'h2') {
      await step(`${short}: 네이버 '소제목' 서식`, async () => (await sel()) && applyParagraphStyle(frame, STYLE.h2.paragraphStyle));
      await step(`${short}: 글자 크기 ${STYLE.h2.size}`, async () => (await sel()) && applyFontSize(frame, STYLE.h2.size));
      await step(`${short}: 굵게`, async () => (await sel()) && applyBold(frame, page));
      await step(`${short}: 남색 ${STYLE.h2.color}`, async () => (await sel()) && applyColor(frame, page, SEL.fontColorBtn, STYLE.h2.color));
    } else if (it.kind === 'h3') {
      await step(`${short}: 글자 크기 ${STYLE.h3.size}`, async () => (await sel()) && applyFontSize(frame, STYLE.h3.size));
      await step(`${short}: 굵게`, async () => (await sel()) && applyBold(frame, page));
      await step(`${short}: 파랑 ${STYLE.h3.color}`, async () => (await sel()) && applyColor(frame, page, SEL.fontColorBtn, STYLE.h3.color));
    } else if (it.kind === 'em') {
      await step(`${short}: 굵게`, async () => (await sel()) && applyBold(frame, page));
      await step(`${short}: 연노랑 배경 ${STYLE.em.background}`, async () => (await sel()) && applyColor(frame, page, SEL.bgColorBtn, STYLE.em.background));
    } else if (it.kind === 'quote') {
      await step(`${short}: '인용구' 서식`, async () => (await sel()) && clickFirst(frame, SEL.quote, '인용구'));
    }
  }
  return todo;
}

// ---------------- 실행 ----------------

async function main() {
  if (!txtPath) {
    console.error('사용법: node naver-save-draft.mjs naver/파일이름.txt [블로그아이디] [--check]');
    process.exit(1);
  }
  const doc = parseTxt(txtPath);
  console.log(`글 제목: ${doc.title}`);
  const rows = checkFormat(doc);
  printRows(rows);
  if (rows.some((r) => !r.ok)) {
    console.log('\n서식 점검에서 ❌가 있어요. txt를 고친 뒤 다시 실행해 주세요. 브라우저는 열지 않았어요.');
    process.exit(1);
  }
  if (CHECK_ONLY) { console.log('\n서식 점검 통과. (--check 라서 브라우저는 열지 않았어요)'); return; }

  const ctx = await chromium.launchPersistentContext(PROFILE_DIR, {
    headless: process.env.HEADLESS === '1', // 로그인하려면 창이 보여야 하므로 기본은 창 띄우기
    viewport: { width: 1280, height: 900 },
    locale: 'ko-KR',
  });
  const page = ctx.pages()[0] || (await ctx.newPage());
  await page.goto(WRITE_URL);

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
  await clickIfVisible(frame.locator('.se-help-panel-close-button'));

  // 대주제: 제목 칸
  await frame.locator(SEL.title).first().click();
  await page.keyboard.insertText(doc.title);

  // 한 줄씩 넣기
  const retried = await typeLines(frame, page, doc.items);
  console.log(`본문 ${doc.items.filter((x) => x.text).length}줄 입력 완료${retried.length ? ` (빠져서 다시 넣은 줄 ${retried.length}개)` : ''}`);

  // 서식 입히기
  const todo = await applyFormats(frame, page, doc.items);
  console.log(`서식 적용 완료${todo.length ? `, 직접 할 일 ${todo.length}개` : ''}`);

  // 원문과 대조 (제목, 본문 모든 줄)
  const expected = doc.items.filter((x) => x.text).map((x) => x.text);
  const paras = await bodyParagraphs(frame);
  const found = matchInOrder(expected, paras);
  const missing = expected.filter((_, i) => found[i] < 0);
  const titleNow = norm(await frame.locator(SEL.title).first().innerText());
  const titleOk = titleNow === norm(doc.title);

  // '저장' 버튼만 누른다. 이름이 정확히 '저장'인 버튼만 고른다.
  const saveBtn = frame.getByRole('button', { name: /^저장$/ }).first();
  await saveBtn.waitFor({ state: 'visible', timeout: 15000 });
  await safeClick(saveBtn, '임시저장');
  await page.waitForTimeout(3000);

  const base = path.join(path.dirname(txtPath), path.basename(txtPath, '.txt'));
  const shot = `${base}-임시저장.png`;
  await page.screenshot({ path: shot, fullPage: true });
  if (process.env.NAVER_DUMP_HTML) fs.writeFileSync(process.env.NAVER_DUMP_HTML, await frame.content(), 'utf8'); // 시험용

  const report = [
    `원문 대조: 제목 ${titleOk ? '일치' : '다름'}, 본문 ${expected.length}줄 중 ${expected.length - missing.length}줄 일치`,
    ...(missing.length ? ['', '빠지거나 달라진 줄 (에디터에서 직접 확인해 주세요):', ...missing.map((m) => `- ${m}`)] : []),
    ...(retried.length ? ['', '넣는 중 빠져서 천천히 다시 넣은 줄:', ...retried.map((m) => `- ${m}`)] : []),
    '',
    todo.length ? '직접 할 일 (자동으로 못 입힌 서식, 사진):' : '직접 할 일: 없음',
    ...todo.map((t) => `- ${t}`),
  ].join('\n');
  fs.writeFileSync(`${base}-대조결과.txt`, report + '\n', 'utf8');

  console.log('\n' + report);
  console.log(`\n임시저장을 눌렀어요. 확인 화면: ${shot}, 대조 결과: ${base}-대조결과.txt`);
  console.log('발행은 누르지 않았어요. 창을 확인하고 직접 발행하거나 닫아 주세요.');
  if (process.env.HEADLESS === '1') await ctx.close();
  process.exitCode = missing.length || !titleOk ? 2 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((e) => { console.error(e.message); process.exit(1); });
}
