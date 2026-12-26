// page_design.mjs — index.htmlの見せ方（判定・点数の計算はしない）
//
// 見た目はstyle.css、最初の画面の点灯はpage.js、スクロールの動きはmotion.js、背景画像はassets/。
// 色の意味: 緑=良い材料 / 黄=注意 / 赤=警戒。それ以外は無彩色で、明るいほど重要。
import fs from 'fs';
import { fileURLToPath } from 'url';

const read = (f) => fs.readFileSync(fileURLToPath(new URL(f, import.meta.url)), 'utf-8').trim();
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

export const pageStyle = () => `<style>\n${read('style.css')}\n</style>`;
export const pageScript = () => `<script>\n${read('page.js')}\n${read('motion.js')}\n</script>`;

// スクロールの動きに使うGSAP。外部の配信元に頼らず、サイト内のファイルを読む
export const LIBRARIES = ['assets/vendor/gsap.min.js', 'assets/vendor/ScrollTrigger.min.js'];

// 点灯の動きは、開いた最初の1回だけ。60秒ごとの再読み込みでは再生しない
export const pageHead = () => `${LIBRARIES.map((f) => `<script src="${f}" defer></script>`).join('\n')}
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link href="https://fonts.googleapis.com/css2?family=LINE+Seed+JP:wght@400;700;800&display=swap" rel="stylesheet">
<script>try{if(!sessionStorage.getItem('ambush.heroSeen')&&matchMedia('(prefers-reduced-motion: no-preference)').matches){document.documentElement.classList.add('lights-off');}sessionStorage.setItem('ambush.heroSeen','1');}catch(e){}</script>`;

// ------------------------------------------------------------------
// 最初の画面
//   pick … いちばん上の候補 { code, name, price, changePct, verdict, place, daysLeft, currency }
//          無ければnull（「該当なし」をそのまま伝え、監視中の件数を案内する）
// ------------------------------------------------------------------
const TONE = { strong_buy: 'good', buy: 'lit', hold: 'warn', priced_in_caution: 'warn', avoid: 'bad' };

export function heroHtml(kind, { pick, watchCount, header = '', foot = '' }) {
  const [w, h] = kind === 'pc' ? [1600, 1000] : [800, 1300];
  let lead;
  if (pick) {
    const pct = pick.changePct ?? 0;
    const go = kind === 'pc' ? '' : ` onclick="return mobileShowDesktopCard('${esc(pick.code)}')"`;
    lead = `<a class="hero-lead" href="#card-${esc(pick.code)}"${go}>
        <span class="hero-note"><span>${esc(pick.place)}</span>${Number.isFinite(pick.daysLeft) ? `<span>決算まであと${pick.daysLeft}日</span>` : ''}</span>
        <span class="hero-title" data-size="name" style="--n:${Math.max(pick.name.length, 4)}">${esc(pick.name)}</span>
        <span class="hero-impact"><b class="tone-${TONE[pick.verdict?.level] ?? 'lit'}">${esc(stripIcon(pick.verdict?.label ?? ''))}</b><span>${pick.currency ?? '¥'}${pick.price?.toLocaleString() ?? '--'}</span> <span class="${pct >= 0 ? 'up' : 'down'}">${pct >= 0 ? '+' : ''}${pct}%</span></span>
      </a>`;
  } else {
    const go = kind === 'pc' ? 'href="#c"' : `href="#c" onclick="mobileGoTo('signal');return false"`;
    lead = `<a class="hero-lead" ${go}>
        <span class="hero-note"><span>今日の仕込み候補</span></span>
        <span class="hero-title" data-size="m">条件を満たす銘柄はありません</span>
        <span class="hero-impact">${watchCount ? `監視中の${watchCount}銘柄を見る` : '次の更新で見直します'}</span>
      </a>`;
  }
  return `<div class="hero hero-${kind}">
  <div class="hero-stage" data-lights="assets/hero-${kind}-lights.webp">
    <img src="assets/hero-${kind}.webp" alt="" width="${w}" height="${h}" decoding="async">
    <div class="hero-door" data-tone="${pick ? TONE[pick.verdict?.level] ?? 'lit' : 'lit'}">${lead}</div>
  </div>
  ${header}${foot}
</div>`;
}

// 最終更新。経過時間はpage.jsが書き換える（JSが無くても日時は読める）
export const freshness = (date) => {
  const at = date.toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  return `<span class="fresh" data-ts="${date.getTime()}"><b class="fresh-ago">${at} 更新</b><span class="fresh-at">${at}時点のデータ</span><span class="fresh-warn">更新が止まっている可能性があります</span></span>`;
};

export const sectionNav = (items) => `<nav class="sec-nav" aria-label="一覧の種類">${items
  .map(({ id, label, count }) => `<a href="#${id}"${count ? '' : ' class="is-zero"'}>${esc(label)}<span>${count}</span></a>`).join('')}</nav>`;

// ------------------------------------------------------------------
// カードの組み替え
//
// 1枚に20以上の枠が縦に並び(実測2,600px)、株価が真ん中に埋もれていた。
// 結論・株価・主な数字・注意のチップを先に出し、残りは「詳しく見る」にまとめる。
// 中身の文は変えない。どの種類のカードも、card()等が作ったHTMLをここで並べ替える。
// ------------------------------------------------------------------
const FRONT = ['c-head', 'verdict', 'price-row', 'infl-type', 'stats', 'score-trio', 'timing-note', 'signals', 'precursor-list', 'inflection-lines', 'empty'];
const VOID = /^(area|base|br|col|embed|hr|img|input|link|meta|source|track|wbr)$/i;

// 直下の要素に分ける。タグの対応が崩れていたらnull（並べ替えずに元のまま出すため）
export function splitChildren(html) {
  const out = [];
  const tag = /<!--[\s\S]*?-->|<(\/?)([a-zA-Z][\w-]*)((?:"[^"]*"|'[^']*'|[^>"'])*)>/g;
  const stack = [];
  let start = 0, m;
  while ((m = tag.exec(html))) {
    if (!m[2]) continue;
    if (m[1]) {
      if (stack.pop() !== m[2].toLowerCase()) return null;
      if (!stack.length) { out.push(html.slice(start, tag.lastIndex)); start = tag.lastIndex; }
      continue;
    }
    if (!stack.length) {
      if (html.slice(start, m.index).trim()) return null; // 要素の外に文字がある
      start = m.index;
    }
    if (VOID.test(m[2]) || m[3].endsWith('/')) {
      if (!stack.length) { out.push(html.slice(start, tag.lastIndex)); start = tag.lastIndex; }
    } else stack.push(m[2].toLowerCase());
  }
  return stack.length || html.slice(start).trim() ? null : out;
}

const classesOf = (el) => (el.match(/^<[^>]*?\sclass="([^"]*)"/)?.[1] ?? '').split(/\s+/);

export function foldCard(article) {
  const m = article.match(/^(<article\b[^>]*>)([\s\S]*)(<\/article>)$/);
  const children = m && splitChildren(m[2]);
  if (!children) return article;
  const front = new Map(), rest = [], chips = [];
  let foot = '';
  for (const el of children) {
    const cls = classesOf(el);
    const slot = FRONT.find((c) => cls.includes(c));
    if (cls.includes('br')) continue;            // 四隅の飾り
    if (cls.includes('c-foot')) foot = el;
    else if (cls.includes('chip')) chips.push(el);
    else if (slot) front.set(slot, (front.get(slot) ?? '') + el);
    else rest.push(el);
  }
  if (chips.length) foot = foot ? foot.replace(/^<footer[^>]*>/, (t) => t + chips.join('')) : chips.join('');
  const key = `${m[1].match(/class="([^"]*)"/)?.[1].includes('precursor-card') ? 'p-' : ''}${article.match(/<span class="code">([^<]*)</)?.[1] ?? ''}`;
  const more = rest.length ? `<details class="more" data-key="${key}"><summary>${/exit-plan|why-now/.test(rest.join('')) ? '根拠・リスク・手放す目安' : 'くわしい数字'}</summary><div class="more-body">${rest.join('\n')}</div></details>` : '';
  return `${m[1]}${FRONT.map((c) => front.get(c) ?? '').join('\n')}${foot}${more}${m[3]}`;
}

// 文頭の飾りの絵文字を外す。色と文字で同じことを伝えているため。
// ⚠は注意の印なので残す。印だけの要素（3条件の🟢🔴など）も、消すと意味が無くなるので残す
export const stripIcon = (s) => s.replace(/^(\s*)(?!⚠)(?:\p{Regional_Indicator}{2}|\p{Extended_Pictographic}\uFE0F?)\s*(?=\S)/u, '$1');

// 札の英語を日本語にする。英字だけの札が8つ並び、何の数字か読めなかった
const LEVEL = { LOW: '低い', MED: '中くらい', MEDIUM: '中くらい', HIGH: '高い', UNKNOWN: '不明' };
const WORDS = [
  [/^BUY (?=[\d-])/, '買い評価 '], [/^EXPECTATION /, '期待 '], [/^SURPRISE /, 'サプライズ '], [/^UNPRICED /, '未織り込み '], [/^TIMING /, 'タイミング '],
  [/^RISK (\w+)$/, (_, v) => `リスク ${LEVEL[v] ?? v}`], [/^CONFIDENCE (\w+)$/, (_, v) => `情報の確かさ ${LEVEL[v] ?? v}`],
  [/^TOP PICK$/, '有力候補'], [/^SPECULATIVE$/, '高リスク候補'], [/^WATCH$/, '監視候補'], [/^REFERENCE$/, '参考'],
  [/^SHORT$/, '短期（1〜3か月）'], [/^SWING$/, '中期（3〜12か月）'],
];
export const plainWords = (s) => WORDS.reduce((t, [from, to]) => t.replace(from, to), s);

export function polishPage(html) {
  return html
    // 「中立」だけが2つ並び、何が中立なのか分からなかった
    .replace(/(<span class="chip[^"]*" title="(業種|コンセンサス比)[^"]*">)中立</g, (_, tag, what) => `${tag}${what === '業種' ? '業種の動き' : '市場予想比'} 中立<`)
    // 一覧ごとの長い説明は、見出しの下に畳む
    .replace(/(<summary class="sec-head">(?:(?!<\/summary>)[\s\S])*?)\s*<p>((?:(?!<\/p>)[\s\S])*)<\/p>\s*<\/summary>/g,
      (_, head, text) => `${head}</summary>\n    <details class="about"><summary>選び方と注意点</summary><p>${text}</p></details>`)
    .replace(/<article class="card[\s\S]*?<\/article>/g, (a) => foldCard(a).replace(/>([^<>]+)</g, (_, t) => `>${plainWords(stripIcon(t))}<`))
    .replace(/(<div class="subhead[^"]*">)([^<]*)/g, (_, t, s) => t + stripIcon(s));
}
