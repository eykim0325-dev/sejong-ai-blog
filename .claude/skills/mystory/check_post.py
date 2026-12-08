#!/usr/bin/env python3
"""My Story 글 발행 전 점검표. 사용법: python3 .claude/skills/mystory/check_post.py mystory-NN.html
모든 항목이 통과(✅)해야 종료 코드 0. 하나라도 실패(❌)하면 1."""
import os, re, struct, sys, html

FORBIDDEN = ["하는 것이 중요합니다", "것이 중요합니다", "여러분도 할 수 있어요", "혁명", "무조건", "10배", "발화", "·"]

def text(s):
    return html.unescape(re.sub(r"<[^>]+>", "", s))

def main(path):
    s = open(path, encoding="utf-8").read()
    prose = s.split('<div class="prose">', 1)[1].split('<section class="after">', 1)[0]
    body = re.sub(r"<figure.*?</figure>", "", prose, flags=re.S)
    body = re.sub(r'<p class="photo">.*?</p>', "", body, flags=re.S)
    plain = re.sub(r"\s+", " ", text(body)).strip()
    rows = []
    def add(name, ok, detail):
        rows.append((name, ok, detail))

    n = len(plain)
    add("분량 1,200~1,500자 (공백 포함, 그림 설명 제외)", 1200 <= n <= 1500, f"{n}자")

    paras = [text(p) for p in re.findall(r"<p>(.*?)</p>", body, flags=re.S)]
    over3 = [p[:20] for p in paras if len(re.findall(r"[.?!](?=\s|$)", p.strip())) > 3]
    add("한 문단 3문장 이내", not over3, "모두 3문장 이내" if not over3 else f"넘는 문단: {over3}")
    sents = [x for p in paras for x in re.split(r"(?<=[.?!])\s+", p) if x.strip()]
    long_ = [x[:25] + "…" for x in sents if len(x) > 65]
    add("한 문장 50자 안팎 (65자 넘으면 실패)", not long_, f"가장 긴 문장 {max(map(len, sents))}자" if not long_ else f"긴 문장: {long_}")

    h2 = re.findall(r"<h2>(.*?)</h2>", prose)
    need = {"비교 표": 'class="cmp"' in prose, "프롬프트(blockquote)": "<blockquote>" in prose,
            "오늘의 질문 한 줄": 'class="today"' in prose and "오늘의 질문 한 줄" in prose}
    missing = [k for k, v in need.items() if not v]
    add("구조: 소제목 3~4개, 비교 표, 프롬프트, 오늘의 질문", 3 <= len(h2) <= 4 and not missing,
        f"소제목 {len(h2)}개 {h2}" + (f", 빠짐: {missing}" if missing else ""))

    all_text = text(prose) + text(s.split("<h1>", 1)[1].split("</h1>", 1)[0])
    found = [w for w in FORBIDDEN if w in all_text]
    add("금지 말투 없음", not found, "없음" if not found else f"찾음: {found}")

    strong = re.findall(r"<strong>(.*?)</strong>", prose)
    add("굵은 글씨는 한 문장뿐", len(strong) == 1, f"{len(strong)}곳 {strong}")

    imgs = re.findall(r'<img [^>]*src="(images/[^"]+)"', s)
    alts = re.findall(r'<img [^>]*alt="([^"]*)"', s)
    add("이미지 3장(대표 1 + 본문 2), 대체 글 있음", len(imgs) == 3 and all(alts), f"{len(imgs)}장 {imgs}")

    tags = re.findall(r"<span>#[^<]+</span>", s)
    add("태그 5개", len(tags) == 5, f"{len(tags)}개")
    add("'이 글은 이렇게 만들어졌어요' 있음", "이 글은 이렇게 만들어졌어요" in s, "")

    # 서식 (가독성): 대주제 h1, 중주제 h2, 소주제 h3, 강조, 프롬프트 상자, 이미지 16:9
    base = os.path.dirname(os.path.abspath(path))
    add("서식: 글 페이지에 서식 묶음(main class=\"read story\")", '<main class="read story">' in s,
        "있음" if '<main class="read story">' in s else "main에 story 이름이 없어요")
    css = open(os.path.join(base, "style.css"), encoding="utf-8").read() if os.path.exists(os.path.join(base, "style.css")) else ""
    css_need = [".story .prose h2{", "font-size:24px", "#003960", "#0078CB", "font-size:19px", "#FFF8B2", "max-width:520px"]
    css_miss = [t for t in css_need if t not in css]
    add("서식: style.css에 규칙(h2 24px 남색, h3 19px 파랑, 강조 연노랑, 이미지 520px)", not css_miss,
        "있음" if not css_miss else f"빠짐: {css_miss}")
    parts = re.split(r"<h2>", prose)[1:]
    h3_counts = [len(re.findall(r"<h3(?![^>]*class=\"part\")[^>]*>", x)) for x in parts]
    h3_before = len(re.findall(r"<h3(?![^>]*class=\"part\")[^>]*>", re.split(r"<h2>", prose)[0]))
    add("서식: 소주제(h3)는 중주제마다 0~2개", all(c <= 2 for c in h3_counts) and h3_before == 0, f"중주제별 {h3_counts}")
    add("서식: 프롬프트는 회색 상자(blockquote)", "<blockquote>" in prose, "있음" if "<blockquote>" in prose else "없음")
    styled = re.findall(r'style="[^"]*"', prose)
    add("서식: 본문에 따로 넣은 색, 크기(style=) 없음", not styled, "없음" if not styled else f"{len(styled)}곳")

    def size_of(src):
        f = os.path.join(base, src)
        if not os.path.exists(f):
            return None
        if f.endswith(".svg"):
            m = re.search(r'viewBox="\s*0\s+0\s+([\d.]+)\s+([\d.]+)"', open(f, encoding="utf-8").read(2000))
            return (float(m.group(1)), float(m.group(2))) if m else None
        with open(f, "rb") as fh:
            head = fh.read(32)
        if head[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", head[16:24])
        return None
    tags_img = re.findall(r"<img [^>]*>", s)
    bad = []
    for t in tags_img:
        src = re.search(r'src="([^"]+)"', t)
        if not src or not src.group(1).startswith("images/"):
            continue
        wh = size_of(src.group(1))
        attr_ok = 'width="1200"' in t and 'height="675"' in t
        ratio_ok = wh is not None and abs(wh[0] / wh[1] - 16 / 9) < 0.01
        if not (attr_ok and ratio_ok):
            bad.append(f"{src.group(1)} {wh}")
    add("서식: 이미지 16:9 (1200x675)", not bad and len(imgs) == 3, "모두 16:9" if not bad else f"다름: {bad}")
    made = s.split('<div class="made">', 1)[1] if '<div class="made">' in s else ""
    wide = made.count("wide 16:9 landscape composition")
    add("서식: 이미지 프롬프트 3개에 'wide 16:9 landscape composition'", wide >= 3, f"{wide}개")

    nums = sorted(set(re.findall(r"\d[\d,.]*", plain)))
    print("| 점검 항목 | 결과 | 내용 |\n|---|---|---|")
    for name, ok, d in rows:
        print(f"| {name} | {'✅' if ok else '❌'} | {d} |")
    print(f"\n지어낸 사실 점검용 — 본문의 숫자: {nums or '없음'}")
    print("(숫자, 날짜, 사람, 장소가 사용자가 준 글감에 있는지는 사람이 눈으로 확인한다)")
    sys.exit(0 if all(ok for _, ok, _ in rows) else 1)

if __name__ == "__main__":
    main(sys.argv[1])
