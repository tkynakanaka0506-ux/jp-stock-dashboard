// ページ全体の動き(GSAP ScrollTrigger)。「灯りの並ぶ回廊を、奥へ歩いていく」という1つの見立てでそろえる。
//   進む … 最初の画面で奥へ近づき、左右の壁の灯りが通り過ぎ、銘柄の石板が手前で起き上がる
//   灯る … 見出しの線、石板の縁、SCOREの灯りと数字、株価の線が、差しかかったときに1回だけ点く
//   応える … カーソルの光が石板を照らし、上のメニューや下のタブの灯りが選んだ所へ移る
// 守ること:
//   ・GSAPが読めなくても、動きを減らす設定でも、完成した状態がそのまま見える
//   ・60秒ごとの再読み込みで、同じ動きをもう一度再生しない
//   ・株価や騰落率の数字は動かさない(途中の値を本当の株価と見間違えるため)。数え上がるのは点数と件数だけ
document.addEventListener('DOMContentLoaded', function(){
  if(!window.gsap || !window.ScrollTrigger){ return; }
  gsap.registerPlugin(ScrollTrigger);
  var root = document.documentElement, PC = '#desktop-view ';
  var T = {fast: 0.2, base: 0.45, slow: 0.9, step: 0.05, ease: 'power3.out'};   // 速さはここだけで決める
  var firstVisit = root.classList.contains('lights-off');
  function all(sel, el){ return gsap.utils.toArray((el || document).querySelectorAll(sel)); }

  // 60秒ごとの再読み込みで元の位置へ戻るときに、通り過ぎた分の動きをまとめて再生しない
  var quiet = true;
  window.addEventListener('load', function(){ setTimeout(function(){ quiet = false; root.classList.add('motion-ready'); }, 400); });
  function once(targets, play){
    ScrollTrigger.batch(targets, {start: 'top bottom', once: true, onEnter: function(els){ if(!quiet){ els.forEach(play); } }});
  }

  // ---- 進む ----
  function walk(hero){
    gsap.timeline({scrollTrigger: {trigger: hero, start: 'top top', end: 'bottom top', scrub: 0.4}})
      .fromTo(hero.querySelector('.hero-stage'), {'--walk': 0}, {'--walk': 1, duration: 1, ease: 'none'}, 0)
      .fromTo(hero.querySelector('.hero-lead'), {opacity: 1}, {opacity: 0, duration: 0.3, ease: 'none'}, 0.6);
  }
  // 石板が起き上がる。時間ではなく画面内の位置で決まるので、再読み込みしても同じ姿になる。
  // clamp()は、ページの一番下にある物が起き上がりきらず暗いまま残るのを防ぐ。
  // 開いた時点で見えている物は、最初から起き上がった姿にしておく(暗いまま止まって読めないため)
  function raise(el, late, deep){
    if(el.getBoundingClientRect().top + scrollY < innerHeight){ return; }
    gsap.fromTo(el, {y: deep, rotationX: -26, opacity: 0.2, transformPerspective: 1100, transformOrigin: '50% 0'},
      {y: 0, rotationX: 0, opacity: 1, ease: 'power2.out', scrollTrigger: {trigger: el, scrub: true,
        start: function(){ return 'top bottom-=' + late(); }, end: function(){ return 'clamp(top bottom-=' + (late() + innerHeight * 0.24) + ')'; }}});
  }
  function aisle(){
    var box = document.createElement('div');
    box.className = 'aisle'; box.setAttribute('aria-hidden', 'true'); box.innerHTML = '<i></i><i></i>';
    document.getElementById('desktop-view').prepend(box);
    var layers = [[box.children[0], 0.45], [box.children[1], 1.15]].map(function(p){ return [gsap.quickSetter(p[0], 'y', 'px'), p[1]]; });
    function move(self){ layers.forEach(function(p){ p[0](-(self.scroll() * p[1] % 640)); }); }
    ScrollTrigger.create({start: 0, end: 'max', onUpdate: move, onRefresh: move});
    return box;
  }

  // ---- 灯る ----
  function countUp(el, delay){
    var end = Number(el.textContent);
    if(!(end > 0)){ return; }
    var n = {v: 0};
    gsap.set(el, {display: 'inline-block', minWidth: el.offsetWidth});
    el.textContent = 0;
    gsap.to(n, {v: end, duration: T.slow, delay: delay, ease: 'power2.out',
      onUpdate: function(){ el.textContent = Math.round(n.v); },
      onComplete: function(){ el.textContent = end; gsap.set(el, {clearProps: 'display,minWidth'}); }});
  }
  function gauge(el){
    var on = el.querySelectorAll('.gauge-lamp .on');
    if(!on.length){ return; }
    gsap.fromTo(on, {opacity: 0}, {opacity: 1, duration: T.fast, delay: 0.25, stagger: 0.12, clearProps: 'opacity'});
    countUp(el.querySelector('.gauge-v'), 0.25);
  }
  function spark(svg){
    var line = svg.querySelector('polyline'), len = line && line.getTotalLength();
    if(!len){ return; }
    gsap.timeline({delay: 0.3})
      .fromTo(line, {strokeDasharray: len, strokeDashoffset: len}, {strokeDashoffset: 0, duration: 1.1, ease: 'power2.inOut', clearProps: 'strokeDasharray,strokeDashoffset'})
      .fromTo(svg.querySelectorAll('polygon'), {opacity: 0}, {opacity: 1, duration: T.base, clearProps: 'opacity'}, 0.75)
      .fromTo(svg.querySelectorAll('circle'), {scale: 0, transformOrigin: '50% 50%'}, {scale: 1, duration: T.base, ease: 'back.out(3)', clearProps: 'all'}, 1);
  }
  function edge(card){ gsap.fromTo(card, {'--pass': '-70%'}, {'--pass': '170%', duration: 1.3, delay: 0.2, ease: 'power1.inOut', clearProps: '--pass'}); }
  function lightCard(card){ all('.gauge', card).forEach(gauge); all('.spark', card).forEach(spark); }
  function scoreBar(row){
    var fill = row.querySelector('.m-score-fill');
    if(fill){ gsap.fromTo(fill, {scaleX: 0}, {scaleX: 1, transformOrigin: '0 50%', duration: 0.7, delay: 0.15, ease: T.ease, clearProps: 'transform,transformOrigin'}); }
  }
  // 右から出すと、スマホで画面の幅が一瞬広がって全体が縮む。左から出す
  function cascade(els){ if(els.length){ gsap.fromTo(els, {x: -22, opacity: 0}, {x: 0, opacity: 1, duration: T.base, stagger: {each: T.step, amount: Math.min(0.4, els.length * T.step)}, ease: T.ease, clearProps: 'transform,opacity'}); } }

  // ---- 応える ----
  // 選んでいる項目の灯り。1つの灯りが、前の項目から次の項目へ移る
  function movingLamp(box, place){
    var lamp = document.createElement('i'), at = null;
    lamp.className = 'lamp-mark'; lamp.setAttribute('aria-hidden', 'true');
    box.appendChild(lamp); box.classList.add('has-lamp');
    function to(el, now){
      if(!el){ at = null; gsap.to(lamp, {opacity: 0, duration: T.fast}); return; }
      var pos = Object.assign(place(el), {opacity: 1});
      if(!at || now || quiet){ gsap.killTweensOf(lamp); gsap.set(lamp, pos); }
      else{ gsap.to(lamp, Object.assign(pos, {duration: T.base, ease: T.ease, overwrite: true})); }
      at = el;
    }
    return {to: to, again: function(){ if(at){ to(at, true); } }, remove: function(){ gsap.killTweensOf(lamp); lamp.remove(); box.classList.remove('has-lamp'); }};
  }
  function spotlight(card){
    card.addEventListener('pointerenter', function(){ gsap.to(card, {'--glow': 1, duration: T.base, overwrite: 'auto'}); });
    card.addEventListener('pointerleave', function(){ gsap.to(card, {'--glow': 0, duration: 0.6, overwrite: 'auto'}); });
    card.addEventListener('pointermove', function(e){
      var r = card.getBoundingClientRect();
      card.style.setProperty('--mx', (e.clientX - r.left).toFixed(0) + 'px'); card.style.setProperty('--my', (e.clientY - r.top).toFixed(0) + 'px');
    });
  }
  function lookAround(hero){
    var stage = hero.querySelector('.hero-stage');
    function lean(x, y, near){ gsap.to(stage, {'--px': x, '--py': y, '--near': near, duration: 1.1, ease: T.ease, overwrite: 'auto'}); }
    hero.addEventListener('pointermove', function(e){ lean(e.clientX / innerWidth * 2 - 1, e.clientY / hero.offsetHeight * 2 - 1, 1); });
    hero.addEventListener('pointerleave', function(){ lean(0, 0, 0); });
  }

  var mm = gsap.matchMedia(), nav = document.querySelector('.sec-nav'), navLamp = null;
  mm.add('(min-width: 521px)', function(){
    var links = document.querySelectorAll('.sec-nav a');
    function current(link){
      links.forEach(function(a){ if(a === link){ a.setAttribute('aria-current', 'true'); }else{ a.removeAttribute('aria-current'); } });
      if(navLamp){ navLamp.to(link); }
    }
    links.forEach(function(link, i){
      var sec = document.querySelector(link.getAttribute('href'));
      if(!sec){ return; }
      ScrollTrigger.create({trigger: sec, start: 'top 35%', end: 'bottom 35%',
        onEnter: function(){ current(link); }, onEnterBack: function(){ current(link); },
        onLeaveBack: function(){ if(i === 0){ current(null); } }});
    });
    return function(){ current(null); };
  });
  mm.add('(min-width: 521px) and (prefers-reduced-motion: no-preference)', function(){
    var hero = document.querySelector('.hero-pc'), box = aisle();
    walk(hero);
    navLamp = movingLamp(nav, function(a){ return {x: a.offsetLeft, y: a.offsetTop + a.offsetHeight - 2, width: a.offsetWidth}; });
    if(matchMedia('(hover: hover)').matches){ lookAround(hero); all(PC + '.card').forEach(spotlight); }
    if(firstVisit){ gsap.fromTo('.hero-counts', {opacity: 0}, {opacity: 1, duration: T.base, delay: 1.6, clearProps: 'opacity'}); all('.hero-counts b').forEach(function(el, i){ countUp(el, 1.7 + i * 0.12); }); }   // 門の灯りが点くのに合わせる
    all(PC + '.card').forEach(function(card){
      // 横に並ぶ石板は、左から順に少しずつ遅れて起き上がる
      raise(card, function(){ return Math.round(card.offsetLeft / Math.max(card.offsetWidth, 1)) * 36; }, 70);
    });
    once(PC + '.sec-head', function(el){
      gsap.fromTo(el, {'--run': 0}, {'--run': 1, duration: T.slow, delay: 0.1, ease: T.ease, clearProps: '--run'});
      gsap.fromTo(el.querySelectorAll('h2, .sec-badge'), {x: -22, opacity: 0}, {x: 0, opacity: 1, duration: 0.7, delay: 0.15, stagger: 0.12, ease: T.ease, clearProps: 'transform,opacity'});
    });
    once(PC + '.card', edge);
    once(PC + '.card .gauge', gauge);
    once(PC + '.card .spark', spark);
    return function(){ box.remove(); navLamp.remove(); navLamp = null; };
  });
  mm.add('(max-width: 520px) and (prefers-reduced-motion: no-preference)', function(){
    var app = document.getElementById('mobile-app'), bar = app.querySelector('.m-tabbar'), sheet = document.getElementById('m-modal-body');
    var tabLamp = movingLamp(bar, function(tab){ return {x: tab.offsetLeft + tab.offsetWidth / 2 - 20, y: 0, width: 40}; }), shown = app.querySelector('.m-screen.is-active');
    walk(document.querySelector('.hero-sp'));
    tabLamp.to(bar.querySelector('.is-active'), true);
    all('[data-screen="home"] :is(.m-row, .m-market, .m-stat-row, .m-cta)').forEach(function(el){ raise(el, function(){ return 60; }, 36); });
    once('[data-screen="home"] .m-row', scoreBar);
    once('[data-screen="home"] .m-stat-n', function(el){ countUp(el, 0.2); });
    // 画面の切り替えと詳細の表示は、今あるmobileGoTo・mobileShowDesktopCardの結果を見て動かす
    var tabs = new MutationObserver(function(){
      var next = app.querySelector('.m-screen.is-active');
      if(next === shown){ return; }
      shown = next; tabLamp.to(bar.querySelector('.is-active')); remeasure();
      if(next.dataset.screen !== 'home'){ cascade(all('.m-h2, .m-search, .m-row, .m-settings-row, .m-note', next).slice(0, 14)); all('.m-row', next).slice(0, 12).forEach(scoreBar); }
    });
    tabs.observe(app, {subtree: true, attributes: true, attributeFilter: ['class']});
    var cards = new MutationObserver(function(){
      var card = sheet.querySelector('.card');
      if(card){ lightCard(card); cascade(gsap.utils.toArray(card.children).slice(0, 8)); }
    });
    cards.observe(sheet, {childList: true});
    return function(){ tabs.disconnect(); cards.disconnect(); tabLamp.remove(); };
  });

  // 開閉や絞り込みで長さが変わったら、位置を測り直す(開く動きが終わってから)
  var timer;
  function remeasure(){ clearTimeout(timer); timer = setTimeout(function(){ ScrollTrigger.refresh(); if(navLamp){ navLamp.again(); } }, 420); }
  document.addEventListener('toggle', remeasure, true);
  window.addEventListener('resize', remeasure);
  document.querySelectorAll('.credit-filter-bar button').forEach(function(b){ b.addEventListener('click', remeasure); });
});
