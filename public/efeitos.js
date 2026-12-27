// Céu, pétalas, corações e abraço. Sem pedidos de rede nem bibliotecas.
const $ = selector => document.querySelector(selector);
const root = document.documentElement;
const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const still = () => reduced.matches || root.classList.contains('motion-paused');

// O céu -----------------------------------------------------------------------
// hora: [topo, meio, horizonte, monte distante, monte próximo]
const sky = [
  [0, '#150c2b', '#2b1a4a', '#4a2a5e', '#1d1433', '#120b22'],
  [4.5, '#1c1138', '#432456', '#8a4260', '#251839', '#160e26'],
  [6, '#4a2458', '#9c3f5c', '#f59a63', '#5a2f55', '#2b1735'],
  [8.5, '#1e5f8c', '#2c7699', '#f6d9a0', '#4d8a66', '#1f4a3c'],
  [13, '#135b8f', '#25749f', '#bfe3dc', '#57935d', '#1f523c'],
  [16, '#2a5583', '#8a5a78', '#ffc46b', '#7a7047', '#33432f'],
  [17.6, '#6b2350', '#b83d3f', '#ffb03b', '#7c3042', '#35152f'],
  [18.8, '#371a4d', '#7d2f58', '#ef7a4d', '#4a2246', '#22112c'],
  [20.5, '#170d2f', '#301c50', '#5b3065', '#21163a', '#130b24'],
  [24, '#150c2b', '#2b1a4a', '#4a2a5e', '#1d1433', '#120b22'],
];
const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
const hero = $('#inicio');
const slider = $('#sky-hour');
let night = false;

function paint(hour) {
  const next = Math.max(1, sky.findIndex(stop => stop[0] >= hour));
  const a = sky[next - 1], b = sky[next];
  const t = (hour - a[0]) / (b[0] - a[0]);
  ['--c1', '--c2', '--c3', '--h1', '--h2'].forEach((name, i) => {
    const from = rgb(a[i + 1]), to = rgb(b[i + 1]);
    hero.style.setProperty(name, `rgb(${from.map((v, k) => Math.round(v + (to[k] - v) * t)).join(' ')})`);
  });
  const sun = (hour - 5.3) / (18.9 - 5.3);
  const moon = ((hour - 18.6 + 24) % 24) / 11.2;
  const place = (name, p) => {
    hero.style.setProperty(`--${name}-x`, (8 + 84 * p) + '%');
    hero.style.setProperty(`--${name}-y`, (100 - 88 * Math.sin(Math.PI * Math.min(1, Math.max(0, p)))) + '%');
    hero.style.setProperty(`--${name}-o`, p > -.03 && p < 1.03 ? 1 : 0);
  };
  place('sun', sun);
  place('moon', moon);
  const dark = hour < 5 ? 1 : hour < 6.5 ? (6.5 - hour) / 1.5 : hour > 20 ? 1 : hour > 18 ? (hour - 18) / 2 : 0;
  hero.style.setProperty('--stars', dark);
  night = dark > .5;
  const h = Math.floor(hour) % 24, m = Math.floor(hour % 1 * 60);
  slider.setAttribute('aria-valuetext', `${h}h${String(m).padStart(2, '0')}`);
}
const now = new Date();
slider.value = now.getHours() + now.getMinutes() / 60;
slider.addEventListener('input', () => paint(Number(slider.value)));
paint(Number(slider.value));

// Pétalas de dia, pirilampos à noite --------------------------------------------
const canvas = $('#petals');
const context = canvas.getContext('2d');
let width = 0, height = 0, frame = 0, visible = false, last = 0;
const bits = Array.from({ length: matchMedia('(max-width: 600px)').matches ? 16 : 30 }, () => ({
  x: Math.random(), y: Math.random(), s: 5 + Math.random() * 8, v: .02 + Math.random() * .035, a: Math.random() * 6.3, w: .4 + Math.random(),
}));
const tones = ['#ffb8a8', '#ff8d7a', '#ffd9c7', '#ffc24d'];

function draw(time) {
  frame = 0;
  if (!visible || document.hidden || still()) { context.clearRect(0, 0, width, height); return; }
  const dt = Math.min(.05, (time - last) / 1000);
  last = time;
  context.clearRect(0, 0, width, height);
  bits.forEach((bit, i) => {
    bit.a += dt * bit.w;
    if (night) {
      const x = (bit.x + Math.sin(bit.a * .6) * .03) * width, y = (.5 + bit.y * .45 + Math.cos(bit.a * .5) * .03) * height;
      context.globalAlpha = Math.max(0, Math.sin(bit.a * 1.6)) * .9;
      const glow = context.createRadialGradient(x, y, 0, x, y, bit.s);
      glow.addColorStop(0, '#fff2b0'); glow.addColorStop(1, '#ffd34d00');
      context.fillStyle = glow;
      context.beginPath(); context.arc(x, y, bit.s, 0, 7); context.fill();
      return;
    }
    bit.y += bit.v * dt * 1.6;
    if (bit.y > 1.05) { bit.y = -.05; bit.x = Math.random(); }
    context.save();
    context.globalAlpha = .85;
    context.translate((bit.x + Math.sin(bit.a) * .025) * width, bit.y * height);
    context.rotate(bit.a);
    context.scale(1, .45 + Math.abs(Math.sin(bit.a * 1.3)) * .55);
    context.fillStyle = tones[i % tones.length];
    context.beginPath();
    context.moveTo(0, -bit.s);
    context.bezierCurveTo(bit.s, -bit.s * .6, bit.s * .7, bit.s * .7, 0, bit.s);
    context.bezierCurveTo(-bit.s * .7, bit.s * .7, -bit.s, -bit.s * .6, 0, -bit.s);
    context.fill();
    context.restore();
  });
  frame = requestAnimationFrame(draw);
}
function wake() { if (!frame && visible && !document.hidden) { last = performance.now(); frame = requestAnimationFrame(draw); } }
new ResizeObserver(() => {
  width = canvas.clientWidth; height = canvas.clientHeight;
  const scale = Math.min(2, devicePixelRatio || 1);
  canvas.width = width * scale; canvas.height = height * scale;
  context.setTransform(scale, 0, 0, scale, 0, 0);
}).observe(canvas);
new IntersectionObserver(([entry]) => { visible = entry.isIntersecting; wake(); }).observe(canvas);
document.addEventListener('visibilitychange', wake);
new MutationObserver(wake).observe(root, { attributeFilter: ['class'] });

// Corações ----------------------------------------------------------------------
export function burst(target, amount = 14) {
  if (still() || !target?.isConnected) return;
  const box = target.getBoundingClientRect();
  const host = target.closest('dialog') || document.body;
  for (let i = 0; i < amount; i++) {
    const heart = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    heart.setAttribute('class', 'flying-heart');
    heart.setAttribute('aria-hidden', 'true');
    heart.innerHTML = '<use href="#i-heart"/>';
    heart.style.left = box.left + box.width / 2 + 'px';
    heart.style.top = box.top + box.height / 2 + 'px';
    heart.style.color = ['#e2472f', '#ffb627', '#ff8d7a', '#8b2252'][i % 4];
    host.append(heart);
    const angle = -Math.PI / 2 + (Math.random() - .5) * 2.4, reach = 70 + Math.random() * 130, size = .5 + Math.random();
    heart.animate([
      { transform: 'translate(-50%,-50%) scale(.2)', opacity: 1 },
      { transform: `translate(${Math.cos(angle) * reach}px,${Math.sin(angle) * reach}px) scale(${size}) rotate(${Math.random() * 60 - 30}deg)`, opacity: 1, offset: .55 },
      { transform: `translate(${Math.cos(angle) * reach * 1.15}px,${Math.sin(angle) * reach + 70}px) scale(${size * .7})`, opacity: 0 },
    ], { duration: 1100 + Math.random() * 500, easing: 'cubic-bezier(.2,.7,.3,1)' }).finished.finally(() => heart.remove());
  }
}
$('#couple').addEventListener('click', event => burst(event.currentTarget, 22));

// Abraço ------------------------------------------------------------------------
const embrace = $('#hug-dialog');
let hugTimer;
export function hug(message) {
  $('#hug-text').textContent = message;
  if (embrace.open) embrace.close();
  // Não interromper quem está a ver uma fotografia ou a escrever num diálogo.
  if (document.querySelector('dialog[open]')) {
    const other = document.querySelector('dialog[open]');
    other.addEventListener('close', () => hug(message), { once: true });
    return;
  }
  embrace.showModal();
  clearTimeout(hugTimer);
  hugTimer = setTimeout(() => { if (embrace.open) burst($('#hug-art'), 26); }, 1300);
}
embrace.addEventListener('close', () => clearTimeout(hugTimer));
window.addEventListener('session-expired', () => { if (embrace.open) embrace.close(); });
