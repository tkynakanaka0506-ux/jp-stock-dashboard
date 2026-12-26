// スクロールに合わせた動き(GSAP ScrollTrigger)。飾りではなく、4つの役目だけに使う。
//   1. 最初の画面 … 進むほど回廊の奥へ近づく
//   2. 見出しの線 … 一覧に差しかかったことを知らせる
//   3. SCOREの灯り … 何段点くかで高さを見せる
//   4. 上のメニュー … いま見ている一覧に印を付ける
// GSAPが読めなくても、動きを減らす設定でも、完成した状態がそのまま見えるように書く
// (先に隠しておいて後から出す、という作りにしない)。
document.addEventListener('DOMContentLoaded', function(){
  if(!window.gsap || !window.ScrollTrigger){ return; }
  gsap.registerPlugin(ScrollTrigger);

  // 60秒ごとの再読み込みで元の位置へ戻るときに、通り過ぎた分の動きをまとめて再生しない
  var quiet = true;
  window.addEventListener('load', function(){ setTimeout(function(){ quiet = false; }, 400); });

  function walk(hero){
    gsap.timeline({scrollTrigger: {trigger: hero, start: 'top top', end: 'bottom top', scrub: 0.4}})
      .fromTo(hero.querySelector('.hero-stage'), {'--walk': 0}, {'--walk': 1, duration: 1, ease: 'none'}, 0)
      .fromTo(hero.querySelector('.hero-lead'), {opacity: 1}, {opacity: 0, duration: 0.3, ease: 'none'}, 0.6);
  }
  function once(targets, play){
    ScrollTrigger.batch(targets, {start: 'top bottom', once: true, onEnter: function(els){ if(!quiet){ els.forEach(play); } }});
  }

  var mm = gsap.matchMedia();
  mm.add('(min-width: 521px)', function(){
    var links = document.querySelectorAll('.sec-nav a');
    function current(link){
      links.forEach(function(a){ if(a === link){ a.setAttribute('aria-current', 'true'); }else{ a.removeAttribute('aria-current'); } });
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
    walk(document.querySelector('.hero-pc'));
    once('#desktop-view .sec-head', function(el){
      gsap.fromTo(el, {'--run': 0}, {'--run': 1, duration: 0.9, delay: 0.1, ease: 'power3.out', clearProps: '--run'});
    });
    once('#desktop-view .card', function(el){
      var on = el.querySelectorAll('.gauge-lamp .on');
      if(on.length){ gsap.fromTo(on, {opacity: 0}, {opacity: 1, duration: 0.2, delay: 0.25, stagger: 0.08, clearProps: 'opacity'}); }
    });
  });
  mm.add('(max-width: 520px) and (prefers-reduced-motion: no-preference)', function(){
    walk(document.querySelector('.hero-sp'));
    once('[data-screen="home"] .m-row', function(el){
      var fill = el.querySelector('.m-score-fill');
      if(fill){ gsap.fromTo(fill, {scaleX: 0}, {scaleX: 1, transformOrigin: '0 50%', duration: 0.6, delay: 0.15, ease: 'power3.out', clearProps: 'transform,transformOrigin'}); }
    });
  });

  // 開閉や絞り込みで長さが変わったら、位置を測り直す
  var timer;
  function remeasure(){ clearTimeout(timer); timer = setTimeout(function(){ ScrollTrigger.refresh(); }, 120); }
  document.addEventListener('toggle', remeasure, true);
  document.querySelectorAll('.credit-filter-bar button').forEach(function(b){ b.addEventListener('click', remeasure); });
});
