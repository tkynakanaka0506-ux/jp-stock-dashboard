// 画面のデザイン変更(2026-12-26、ニュースサイトと同じ「光の回廊」)の回帰テスト
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { auditGeneratedHtml, beginnerGuide, buildMobileApp, creditFilterBar, heroPick, scoreGauge, smartEntryCard } from '../scraper.mjs';
import { LIBRARIES, foldCard, heroHtml, pageHead, plainWords, polishPage, splitChildren, stripIcon } from '../page_design.mjs';

const read = (f) => fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');
const words = (html) => html.replace(/<svg[\s\S]*?<\/svg>/g, '').replace(/<[^>]*>/g, ' ').split(/\s+/).filter(Boolean).sort();
const cardHtml = `<article class="card s-rank" id="card-1" style="--i:0" data-credit-tags="">
  <span class="br tl"></span>
  <header class="c-head"><span class="code">1</span><h2 class="name">テスト</h2></header>
  <div class="verdict v-hold"><span class="verdict-label">様子見</span></div>
  <div class="exit-plan"><ul><li>手放す目安 a > b</li></ul></div>
  <div class="price-row"><div class="price">¥100</div></div>
  <div class="peerbox" title="1 > 0"><table><tr><td>PER</td></tr></table></div>
  <footer class="c-foot"><span class="chip red">注意</span></footer>
</article>`;

test('カードは結論・株価・注意を先に出し、残りを畳む（1枚2,600pxで株価が埋もれていた）', () => {
  const out = foldCard(cardHtml);
  const [front, more] = out.split('<details class="more"');
  for (const s of ['様子見', '¥100', '注意']) assert.ok(front.includes(s), s);
  for (const s of ['手放す目安 a > b', 'PER']) assert.ok(more.includes(s), s);
  assert.match(more, /data-key="1"/);
  assert.match(out, /^<article class="card s-rank" id="card-1"/); // スマホの詳細表示がidで探す
});

test('畳んでも、カードの中身は1つも失われない', () => {
  const kept = words(foldCard(cardHtml)).filter((w) => w !== '根拠・リスク・手放す目安');
  assert.deepEqual(kept, words(cardHtml));
});

test('タグの対応が崩れたカードは、並べ替えずにそのまま出す', () => {
  const broken = '<article class="card"><div class="verdict"><span></div></article>';
  assert.equal(splitChildren('<div><span></div>'), null);
  assert.equal(foldCard(broken), broken);
});

test('買い判定なのに警戒の札がある矛盾の検査は、組み替えたあとのカードでも働く', () => {
  const bad = polishPage(cardHtml.replace('v-hold', 'v-buy'));
  const err = console.error; console.error = () => {};
  try { assert.equal(auditGeneratedHtml(bad).issues.length, 1); } finally { console.error = err; }
});

test('一覧の長い説明は、文を変えずに見出しの下へ畳む', () => {
  const out = polishPage('<summary class="sec-head">\n<h2>A</h2>\n<p>説明<b>1</b></p>\n</summary>');
  assert.match(out, /<h2>A<\/h2><\/summary>\s*<details class="about">[\s\S]*<p>説明<b>1<\/b><\/p><\/details>/);
});

test('飾りの絵文字は外すが、注意の印と、印だけの要素は残す', () => {
  assert.equal(stripIcon('🟡 様子見'), '様子見');
  assert.equal(stripIcon('🇯🇵 日本株'), '日本株');
  assert.equal(stripIcon('⚠️ 財務リスクあり'), '⚠️ 財務リスクあり');
  assert.equal(stripIcon('🔴'), '🔴');
  assert.equal(stripIcon('3位'), '3位');
});

test('札の英語を日本語にする。文の途中や項目名の英字は変えない', () => {
  assert.equal(plainWords('RISK LOW'), 'リスク 低い');
  // 実測バグ: MEDIUMだけ英語のまま「情報の確かさ MEDIUM」と出ていた → 再発防止テスト
  assert.equal(plainWords('CONFIDENCE MEDIUM'), '情報の確かさ 中くらい');
  assert.equal(plainWords('RISK MED'), 'リスク 中くらい');
  assert.equal(plainWords('BUY --'), '買い評価 --');
  assert.equal(plainWords('BUY SCOREで決まります'), 'BUY SCOREで決まります');
  assert.equal(plainWords('AMBUSH WATCH'), 'AMBUSH WATCH');
});

test('SCOREは20点ごとに1段光る。データが無いときに0点と見せない', () => {
  const lit = (n) => (scoreGauge(n).match(/class="on"/g) ?? []).length;
  assert.deepEqual([0, 19, 20, 52, 100].map(lit), [0, 0, 1, 2, 5]);
  assert.match(scoreGauge(null), /データなし/);
  assert.match(scoreGauge(undefined), /データなし/);
});

const stock = { code: '7203', name: 'テスト<自動車>', price: 1234, changePct: -1.5, closes: [1, 2], daysLeft: 12, score: 80, rank: 'A' };

test('最初の画面は、候補があれば1位を、無ければ「無い」と正直に出す', () => {
  assert.equal(heroPick([], []), null);
  assert.match(heroHtml('pc', { pick: null, watchCount: 10 }), /条件を満たす銘柄はありません[\s\S]*監視中の10銘柄を見る/);
  const pick = heroPick([stock], []);
  assert.equal(pick.place, 'AMBUSH NOWの1位');
  const html = heroHtml('sp', { pick, watchCount: 0 });
  assert.match(html, /テスト&lt;自動車&gt;/);
  assert.match(html, /mobileShowDesktopCard\('7203'\)/);
  assert.match(html, /決算まであと12日/);
});

// 実測バグ（2026-12-26、公開前の確認で発見）: 「ブックオフグループホールディングス」の
// ような改行できない長い銘柄名が、最初の画面の枠を突き抜けた → 再発防止テスト
test('最初の画面の銘柄名は、長さに合わせて文字を小さくし、枠からはみ出さない', () => {
  const name = 'ブックオフグループホールディングス';
  const html = heroHtml('pc', { pick: heroPick([{ ...stock, name }], []), watchCount: 0 });
  assert.match(html, new RegExp(`--n:${name.length}"`));
  const css = read('style.css');
  assert.match(css, /\.hero-lead\{min-width:0;/);
  assert.match(css, /\.hero-title\[data-size="name"\]\{font-size:clamp\([^;]*var\(--n\)[^;]*;overflow-wrap:anywhere\}/);
});

test('スマホ: 今日の候補が無い日は、監視中の銘柄を出す', () => {
  const base = { smart: { results: [], universe: 1 }, tenbaggerCandidates: [], macro: {}, amb: { results: [], universe: 1 } };
  assert.match(buildMobileApp({ ...base, now: [], later: [stock] }), /<h2 class="m-h2">監視中の銘柄<\/h2>/);
  assert.match(buildMobileApp({ ...base, now: [stock], later: [] }), /<h2 class="m-h2">今日の注目<\/h2>/);
  assert.match(buildMobileApp({ ...base, now: [], later: [] }), /本日の該当銘柄はありません/);
});

test('SMART ENTRYのカードも組み替えられる', () => {
  const s = { level: 'good', label: '該当', note: 'n', emoji: '🟢' };
  const out = polishPage(smartEntryCard({ ...stock, sig1: s, sig2: s, sig3: s }, 0));
  assert.match(out, /class="signals"[\s\S]*<details class="more"/);
});

test('点灯の動きは最初の1回だけで、60秒ごとの読み直しでは再生しない', () => {
  assert.match(pageHead(), /ambush\.heroSeen/);
  assert.match(pageHead(), /prefers-reduced-motion: no-preference/);
  assert.doesNotThrow(() => new Function(read('page.js')));
});

test('背景画像がそろっていて、相対パスで読む（公開先はサブフォルダ）', () => {
  for (const kind of ['pc', 'sp']) {
    const html = heroHtml(kind, { pick: null, watchCount: 0 });
    const files = html.match(/assets\/[\w-]+\.webp/g);
    assert.equal(files.length, 2);
    for (const f of files) assert.ok(read('server.mjs').includes(`'/${f}': '${f}'`), `server.mjsが配らない: ${f}`);
    for (const f of files) assert.ok(fs.statSync(new URL(`../${f}`, import.meta.url)).size > 10000, f);
    assert.doesNotMatch(html, /["']\/assets/);
  }
});

test('絞り込みで1件も残らないとき、無言で空にせず理由を出す', () => {
  assert.match(creditFilterBar(), /class="credit-filter-note" role="status"/);
  assert.match(read('scraper.mjs'), /当てはまる銘柄は、いまのデータにはありません/);
});

test('初心者ガイドは閉じて始まり、開いたら読み直しても開いたまま', () => {
  assert.match(beginnerGuide(), /^<details class="guide">/);
  assert.match(read('scraper.mjs'), /if \(saved === '1'\) el\.setAttribute\('open', ''\)/);
});

// ---- スクロールの動き(2026-12-26、GSAP ScrollTrigger) ----
test('GSAPはサイト内のファイルを読み、家庭内配信でも配る（配信元が止まっても動くように）', () => {
  for (const f of LIBRARIES) {
    assert.ok(pageHead().includes(`<script src="${f}" defer></script>`), f);
    assert.ok(read('server.mjs').includes(`'/${f}': '${f}'`), `server.mjsが配らない: ${f}`);
    assert.match(read(f).slice(0, 300), /3\.15\.\d+[\s\S]*GreenSock/); // 著作権表示は消さない
  }
  assert.ok(LIBRARIES[0].endsWith('/gsap.min.js')); // ScrollTriggerより先に読む
});

test('動きの部品が読めなくても、動きを減らす設定でも、内容は隠れない', () => {
  const js = read('motion.js');
  assert.doesNotThrow(() => new Function(js));
  assert.match(js, /if\(!window\.gsap \|\| !window\.ScrollTrigger\)\{ return; \}/);
  for (const m of js.match(/mm\.add\('[^']*'/g).slice(1)) assert.match(m, /prefers-reduced-motion: no-preference/);
  // 動く前の状態をCSSに書かない（書くと、JSが動かないとき消えたままになる）
  assert.match(read('style.css'), /scaleX\(var\(--run,1\)\)/);
  assert.match(read('style.css'), /var\(--walk,0\)/);
  assert.match(read('style.css'), /var\(--pass,-70%\)/);
  assert.match(read('style.css'), /var\(--glow,0\)/);
  // 「*」は::beforeや::afterに効かないので、灯りの明滅だけ止まらずに残っていた
  assert.match(read('style.css'), /prefers-reduced-motion:reduce\)\{\*,::before,::after\{transition:none!important;animation:none!important\}/);
});

test('60秒ごとの再読み込みで、通り過ぎた分の動きを再生しない', () => {
  assert.match(read('motion.js'), /var quiet = true;/);
  assert.match(read('motion.js'), /if\(!quiet\)\{ els\.forEach\(play\); \}/);
});

test('株価と騰落率の数字は動かさない（途中の値を本当の株価と見間違えないように）', () => {
  const js = read('motion.js');
  const counted = [...js.matchAll(/countUp\(([^,]+),|once\('([^']+)', function\(el\)\{ countUp|all\('([^']+)'\)\.forEach\(function\(el, i\)\{ countUp/g)].map((m) => m[2] ?? m[3] ?? m[1]);
  assert.ok(counted.length >= 3);
  for (const target of counted) assert.doesNotMatch(target, /price|chg|m-v|ticker/);
});

test('開閉の動きは読み込み直後には出さない（開いていた詳細が60秒ごとに動いて見えないように）', () => {
  const rules = read('style.css').match(/[^\n]*::details-content\{/g);
  assert.ok(rules.length >= 2);
  for (const r of rules) assert.match(r, /\.motion-ready /);
  assert.match(read('motion.js'), /quiet = false; root\.classList\.add\('motion-ready'\)/);
});

// 実測バグ（スマホの一番下にある行が、起き上がりきらず半透明のまま残った）→再発防止テスト
test('ページの一番下にある物も、最後まで起き上がる', () => {
  const js = read('motion.js');
  const raise = js.slice(js.indexOf('function raise('), js.indexOf('function aisle('));
  assert.equal(raise.match(/return 'clamp\(top bottom-=/g).length, 1);
});

// 実測バグ（スマホの最初の画面で、日経平均とドル円が半透明のまま止まって読めなかった）→再発防止テスト
test('開いた時点で見えている物は、暗いまま止めない', () => {
  assert.match(read('motion.js'), /function raise\(el, late, deep\)\{\s*if\(el\.getBoundingClientRect\(\)\.top \+ scrollY < innerHeight\)\{ return; \}/);
});

// 実測バグ（スマホでタブを切り替えると行が右へはみ出し、画面全体が一瞬縮んだ）→再発防止テスト
test('横から出す動きは、右へはみ出させない', () => {
  for (const [, x] of read('motion.js').matchAll(/\{x: (-?\d+), opacity: 0\}/g)) assert.ok(Number(x) < 0, x);
});

// 実測バグ（スマホで下の方を見てタブを切り替えると、次の画面も途中から始まった。
// スクロールしない.m-screensを先頭へ戻していたため）→再発防止テスト
test('スマホ: タブを切り替えたら先頭から見せ、読み直しでは位置を保つ', () => {
  const src = read('scraper.mjs');
  assert.match(src, /if \(!keepScroll\) window\.scrollTo\(\{ top: 0, behavior: 'instant' \}\)/);
  assert.match(src, /mobileGoTo\(savedTab, true\)/);
  assert.doesNotMatch(src, /screensEl\.scrollTop/);
});

// 実測の見づらさ: 「中立」「中立」とだけ並び、何が中立なのか読めなかった → 再発防止テスト
test('「中立」の札には、何が中立なのかを付ける', () => {
  const chip = (title) => polishPage(`<span class="chip amber" title="${title}">中立</span>`);
  assert.match(chip('業種-1.01%'), />業種の動き 中立</);
  assert.match(chip('コンセンサス比0%'), />市場予想比 中立</);
  assert.match(chip('その他'), />中立</);
});

// 実測バグ（「動きを減らす」設定でも、最初の画面の枠の光が明滅し続けた。:is()の中に::beforeを
// 書くとその部分だけ無視されるのに、テストもその書き方を正しいとしていた）→再発防止テスト
test(':is()の中に疑似要素を書かない（書いても効かない）', () => {
  for (const f of ['style.css', 'index.html']) assert.doesNotMatch(read(f), /:(?:is|where)\([^)]*::/, f);
});
