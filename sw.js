// 인터넷 없이도 쓸 수 있게 페이지·음원을 휴대폰에 저장해 두는 서비스 워커
// - 페이지(html): 인터넷 되면 새로 받아 쓰고(받은 걸 저장), 안 되면 저장해 둔 것
// - 음원·아이콘: 저장해 둔 것을 바로 쓰고, 인터넷 되면 뒤에서 새 걸로 바꿔 둠
// - 음원은 아이폰이 구간(Range)으로 달라고 해서 저장본에서 잘라서 줌
const CACHE = 'song-offline-v2';
const FILES = [
  './',
  'index.html',
  '성탄 연습.html',
  '성탄 율동 동선.html',
  '성탄 공연 곡 _ 그 얘기 들어봤니.mp3',
  '성탄 공연 곡 _ 성탄의 별.mp3',
  '성탄 공연 곡 _ 두 곡 이어서.mp3',
  'favicon.svg',
  'apple-touch-icon.png',
];
const FONT_CSS = 'https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable-dynamic-subset.min.css';
const abs = f => new URL(f, self.registration.scope).href;

self.addEventListener('install', e => {
  e.waitUntil((async () => {
    const c = await caches.open(CACHE);
    await Promise.all(FILES.map(async f => {
      const r = await fetch(abs(f), { cache: 'no-cache' });
      if (r.ok) await c.put(abs(f), r);
    }));
    try { const r = await fetch(FONT_CSS); if (r.ok) await c.put(FONT_CSS, r); } catch {} // 글꼴은 없어도 됨
    self.skipWaiting();
  })());
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

const keyOf = req => { const u = new URL(req.url); u.hash = ''; u.search = ''; return u.href; };

// 인터넷에서 새로 받아 저장 (실패하면 undefined)
async function refresh(key) {
  try {
    const r = await fetch(key, { cache: 'no-cache' });
    if (r.ok && r.status === 200) { await (await caches.open(CACHE)).put(key, r.clone()); return r; }
  } catch {}
}

// 저장본에서 Range 요청만큼 잘라 206으로 돌려줌
async function rangeResponse(res, range) {
  const buf = await res.arrayBuffer(), size = buf.byteLength;
  const m = /bytes=(\d*)-(\d*)/.exec(range || '');
  if (!m) return new Response(buf, { status: 200, headers: { 'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg', 'Content-Length': size, 'Accept-Ranges': 'bytes' } });
  let start, end;
  if (m[1] === '') { start = Math.max(0, size - +m[2]); end = size - 1; } // bytes=-N (끝에서 N바이트)
  else { start = +m[1]; end = m[2] === '' ? size - 1 : Math.min(+m[2], size - 1); }
  if (start >= size || start > end) return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } });
  return new Response(buf.slice(start, end + 1), {
    status: 206,
    headers: {
      'Content-Type': res.headers.get('Content-Type') || 'audio/mpeg',
      'Content-Length': end - start + 1,
      'Content-Range': `bytes ${start}-${end}/${size}`,
      'Accept-Ranges': 'bytes',
    },
  });
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const same = url.origin === self.location.origin;
  if (!same && req.url !== FONT_CSS && url.hostname !== 'cdn.jsdelivr.net') return;
  const key = keyOf(req);

  // 페이지: 인터넷 먼저, 안 되면 저장본
  if (req.mode === 'navigate' || /\.html$|\/$/.test(url.pathname)) {
    e.respondWith((async () => {
      const net = refresh(key);
      const saved = await caches.match(key);
      // 저장본이 있으면 인터넷이 느려도 4초까지만 기다림 (받아지면 다음에 열 때 새 걸로)
      const r = saved ? await Promise.race([net, new Promise(ok => setTimeout(ok, 4000))]) : await net;
      if (r) return r;
      if (saved) { e.waitUntil(net); return saved; }
      const c = await caches.match(abs('성탄 연습.html'));
      return c || new Response('인터넷에 연결되어 있지 않아요. 연결된 상태에서 한 번 열어 주세요.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
    })());
    return;
  }

  // 음원: 저장본 먼저 (Range 지원), 없으면 받아서 저장
  if (/\.mp3$/i.test(url.pathname)) {
    e.respondWith((async () => {
      let r = await caches.match(key);
      if (r) e.waitUntil(refreshOncePerRun(key));
      else r = await refresh(key);
      if (!r) return fetch(req);
      return rangeResponse(r, req.headers.get('range'));
    })());
    return;
  }

  // 나머지(아이콘·글꼴 등): 저장본 먼저, 뒤에서 새로 받아 둠
  e.respondWith((async () => {
    const c = await caches.match(key);
    const net = (async () => {
      try { const r = await fetch(req); if (r.ok) await (await caches.open(CACHE)).put(key, r.clone()); return r; } catch {}
    })();
    if (c) { e.waitUntil(net); return c; }
    return (await net) || Response.error();
  })());
});

// 음원은 크니까 서비스 워커가 깨어 있는 동안 곡마다 한 번만 새로 확인
const checked = new Set();
function refreshOncePerRun(key) {
  if (checked.has(key)) return Promise.resolve();
  checked.add(key);
  return refresh(key);
}
