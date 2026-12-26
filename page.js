// 最初の画面(光の回廊)の動き。ニュースサイトのHERO_JSと同じもの。画像の作り方は
// jp-news-dashboardのdesign/README.md。ページに埋め込むのでブラウザで動く書き方にする。
var HERO_PEAK = [5.2, 3.0, 2.0, 1.65, 1.45, 1.35, 1.3, 1.25];
var HERO_END = 2.8;
function heroEase(x){ x = Math.max(0, Math.min(1, x)); return 1 - Math.pow(1 - x, 3); }
function heroLights(t){
  var out = [];
  for(var k = 0; k < 8; k++){
    var s = t - (0.12 + 1.3 * Math.pow(k / 7, 0.72));      // 奥へ行くほど間隔が詰まる
    if(s <= 0){ out.push(0); continue; }
    var rise = heroEase(s / 0.24), settle = Math.exp(-Math.max(0, s - 0.24) * 4.2);
    out.push(rise * (1 + (HERO_PEAK[k] - 1) * settle));    // 通り過ぎたら完成状態の明るさへ落ち着く
  }
  out.push(0.12 + 0.88 * heroEase((t - 0.3) / 1.9));       // 補助光
  if(t >= HERO_END){ out = out.map(function(){ return 1; }); }
  return {lights: out, door: heroEase((t - 1.5) / 0.7),
          text: [0, 1, 2].map(function(i){ return heroEase((t - 1.62 - i * 0.14) / 0.75); })};
}

(function(){
  var root = document.documentElement;
  if(!root.classList.contains('lights-off')){ return; }
  var stage = Array.prototype.filter.call(document.querySelectorAll('.hero-stage'), function(el){ return el.offsetParent; })[0];
  var started = false;
  function finish(){ root.classList.remove('lights-off'); }
  // 途中まで読み進めた位置で開かれたときは再生しない
  if(!stage || window.scrollY > 200){ finish(); return; }
  var limit = setTimeout(function(){ if(!started){ started = true; finish(); } }, 2500);
  var sheet = new Image();
  sheet.onerror = function(){ clearTimeout(limit); if(!started){ started = true; finish(); } };
  sheet.onload = function(){
    Promise.all([sheet.decode ? sheet.decode() : 0, stage.querySelector('img').decode()]).then(function(){
      if(started){ return; }
      started = true; clearTimeout(limit);
      try{ play(); }catch(e){ finish(); }
    }, function(){ sheet.onerror(); });
  };
  sheet.src = stage.dataset.lights;

  function play(){
    var canvas = document.createElement('canvas');
    canvas.width = sheet.naturalWidth / 3; canvas.height = sheet.naturalHeight / 3;
    var gl = canvas.getContext('webgl', {alpha: false, antialias: false, depth: false, powerPreference: 'low-power'});
    if(!gl || Math.max(sheet.naturalWidth, sheet.naturalHeight) > gl.getParameter(gl.MAX_TEXTURE_SIZE)){ finish(); return; }
    function shader(type, src){
      var s = gl.createShader(type); gl.shaderSource(s, src); gl.compileShader(s);
      if(!gl.getShaderParameter(s, gl.COMPILE_STATUS)){ throw new Error(gl.getShaderInfoLog(s)); }
      return s;
    }
    var prog = gl.createProgram();
    gl.attachShader(prog, shader(gl.VERTEX_SHADER,
      'attribute vec2 p; varying vec2 v; void main(){ v = vec2(p.x, 1.0 - p.y); gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0); }'));
    gl.attachShader(prog, shader(gl.FRAGMENT_SHADER, [
      'precision highp float; varying vec2 v; uniform sampler2D sheet; uniform float k[9]; uniform vec2 size;',
      'float lamp(float i){',
      '  vec2 cell = vec2(mod(i, 3.0), floor(i / 3.0));',
      '  vec2 q = clamp(v, 0.5 / size, 1.0 - 0.5 / size);',
      '  return 6.0 * pow(texture2D(sheet, (cell + q) / 3.0).r, 2.8);',
      '}',
      'void main(){',
      '  float L = 0.0;',
      '  for(int i = 0; i < 9; i++){ L += k[i] * lamp(float(i)); }',
      '  float x = clamp((pow(1.0 - exp(-L * 1.15), 1.0 / 2.2) - 0.012) / 0.988, 0.0, 1.0);',
      '  x = x * x * 1.03 / (x + 0.03);',
      '  float n = fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5;',
      '  x += n * 0.02 * (1.0 - x);',
      '  gl_FragColor = vec4(x * 0.965, x * 0.985 + 0.002, x + 0.006, 1.0);',
      '}'].join('\n')));
    gl.linkProgram(prog);
    if(!gl.getProgramParameter(prog, gl.LINK_STATUS)){ throw new Error(gl.getProgramInfoLog(prog)); }
    gl.useProgram(prog);
    gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([0, 0, 1, 0, 0, 1, 1, 1]), gl.STATIC_DRAW);
    var loc = gl.getAttribLocation(prog, 'p'); gl.enableVertexAttribArray(loc); gl.vertexAttribPointer(loc, 2, gl.FLOAT, false, 0, 0);
    gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
    [[gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
     [gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR]].forEach(function(o){ gl.texParameteri(gl.TEXTURE_2D, o[0], o[1]); });
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.LUMINANCE, gl.LUMINANCE, gl.UNSIGNED_BYTE, sheet);
    gl.uniform2f(gl.getUniformLocation(prog, 'size'), canvas.width, canvas.height);
    var uK = gl.getUniformLocation(prog, 'k[0]');
    var door = stage.querySelector('.hero-door'), parts = stage.querySelectorAll('.hero-lead > *');

    function draw(t){
      var s = heroLights(t);
      gl.uniform1fv(uK, new Float32Array(s.lights));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      door.style.setProperty('--lit', s.door.toFixed(4));
      parts.forEach(function(el, i){ el.style.opacity = s.text[Math.min(i, 2)].toFixed(4); });
    }
    draw(0);
    stage.insertBefore(canvas, door);
    // 縦長の画面では手前の2本が画面の外にあるので、見える枠が点く少し前から始める
    var time = stage.closest('.hero-sp') ? 0.42 : 0, last = 0, stopped = false;
    function end(){
      if(stopped){ return; }
      stopped = true; draw(HERO_END); finish();
      canvas.style.opacity = 0;                             // 同じ絵の静止画像へ溶け込ませる
      setTimeout(function(){
        canvas.remove(); door.style.removeProperty('--lit');
        parts.forEach(function(el){ el.style.opacity = ''; });
        var lose = gl.getExtension('WEBGL_lose_context'); if(lose){ lose.loseContext(); }
      }, 700);
    }
    canvas.addEventListener('webglcontextlost', end);
    function frame(now){
      if(stopped){ return; }
      // 読み込み中に画面が固まっても、途中が飛ばないように1コマの進みを抑える
      time += last ? Math.min(0.05, (now - last) / 1000) : 0; last = now;
      if(time >= HERO_END){ end(); return; }
      draw(time); requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);
  }
})();

// 最終更新からの経過。止まったまま気づかないことが無いよう、4日を超えたら知らせる
// (土日と祝日が続いても4日以内には更新がある)
(function(){
  function show(){
    document.querySelectorAll('.fresh').forEach(function(el){
      var min = Math.floor((Date.now() - Number(el.dataset.ts)) / 60000);
      if(!(min >= 0)){ return; }
      var ago = min < 1 ? 'たった今' : min < 60 ? min + '分前' : min < 1440 ? Math.floor(min / 60) + '時間前' : Math.floor(min / 1440) + '日前';
      el.querySelector('.fresh-ago').textContent = ago + 'に更新';
      el.classList.toggle('is-old', min > 4 * 1440);
    });
  }
  show(); setInterval(show, 30000);
})();

// 開いた「詳しく見る」を覚えておく(60秒ごとの再読み込みで閉じてしまわないように)
(function(){
  var KEY = 'ambush.openCards', open = [];
  try{ open = JSON.parse(sessionStorage.getItem(KEY) || '[]'); }catch(e){}
  document.querySelectorAll('#desktop-view .more[data-key]').forEach(function(el){
    if(open.indexOf(el.dataset.key) >= 0){ el.open = true; }
    el.addEventListener('toggle', function(){
      open = open.filter(function(k){ return k !== el.dataset.key; });
      if(el.open){ open.push(el.dataset.key); }
      try{ sessionStorage.setItem(KEY, JSON.stringify(open)); }catch(e){}
    });
  });
})();
