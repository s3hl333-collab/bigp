const CACHE = 'project-big-p-v12';
const SHELL = [
  './index.html', './app.mjs', './commands.mjs', './pet.mjs', './sound.mjs', './voice.mjs', './local-voice.mjs',
  './styles.css', './manifest.webmanifest',
  ...['idle.png', 'silence.png', 'cabbage.png', 'blink.webp', 'paw.webp', 'leaf.webp', 'meadow.webp',
    'cabbage-bite.webp', 'cabbage-last.webp', 'grain.png', 'icon-192.png', 'icon-512.png',
    'chime.wav', 'crunch-a.wav', 'crunch-b.wav', 'crunch-c.wav', 'shush.wav', 'rustle.wav']
    .map(name => './assets/' + name),
];
const shellUrls = new Set(SHELL.map(path => new URL(path, self.registration.scope).href));

const voiceModel = new URL('./voice-model/', self.registration.scope).href;

self.addEventListener('install', event => {
  event.waitUntil(caches.open(CACHE).then(cache => cache.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(
    keys.filter(key => key.startsWith('project-big-p-') && key !== CACHE).map(key => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener('fetch', event => {
  const { request } = event;
  if (request.method !== 'GET') return;
  if (request.mode === 'navigate' && request.url.startsWith(self.registration.scope)) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE);
      return cache.match('./index.html');
    }));
  } else if (request.url.startsWith(voiceModel)) {
    event.respondWith((async () => {
      const cache = await caches.open(CACHE);
      const cached = await cache.match(request);
      if (cached) return cached;
      const response = await fetch(request);
      if (response.ok) await cache.put(request, response.clone()).catch(() => {});
      return response;
    })());
  } else if (shellUrls.has(request.url)) {
    event.respondWith(fetch(request).catch(async () => {
      const cache = await caches.open(CACHE);
      return cache.match(request);
    }));
  }
});

