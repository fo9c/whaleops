const film = document.querySelector('#film');
const status = document.querySelector('#playback-status');
const downloadStatus = document.querySelector('#download-status');
const versionButtons = [...document.querySelectorAll('[data-version]')];
const chapters = [...document.querySelectorAll('[data-time]')];
const sources = {
  music: '/out/whale-ai-company-film-60s.mp4',
  silent: '/out/whale-ai-company-film-60s-silent.mp4',
};
const initialUrl = new URL(location.href);
const safeTime = value => { const seconds = Number(value); return Number.isFinite(seconds) ? Math.min(59.9, Math.max(0, seconds)) : 0; };
let version = initialUrl.searchParams.get('version') === 'silent' ? 'silent' : 'music';
let pendingSeek = safeTime(initialUrl.searchParams.get('t'));
let ready = false;
let refreshTimer;
let controller = new AbortController();

function updateLocation(time = film.currentTime || pendingSeek) {
  const url = new URL(location.href);
  url.searchParams.set('version', version);
  if (time > 0) url.searchParams.set('t', String(Math.round(time * 10) / 10));
  else url.searchParams.delete('t');
  history.replaceState(null, '', url);
}

function markVersion() {
  for (const button of versionButtons) button.setAttribute('aria-pressed', String(button.dataset.version === version));
}

function setSource() {
  if (!ready) return;
  film.src = sources[version];
  film.load();
}

function seekTo(seconds) {
  pendingSeek = safeTime(seconds);
  if (ready && film.readyState > 0) film.currentTime = pendingSeek;
  updateLocation(pendingSeek);
}

markVersion();
for (const button of versionButtons) {
  button.addEventListener('click', () => {
    if (version === button.dataset.version) return;
    pendingSeek = film.currentTime || pendingSeek;
    film.pause();
    version = button.dataset.version;
    markVersion();
    updateLocation(pendingSeek);
    setSource();
    status.textContent = ready ? `已切换${version === 'music' ? '配乐版' : '无配乐版'}，点击播放器继续观看。` : '视频正在准备，完成后可播放。';
  });
}
for (const chapter of chapters) {
  chapter.addEventListener('click', () => {
    film.pause();
    // Land after the brief entrance animation so paused chapters remain readable.
    seekTo(Number(chapter.dataset.time) + 0.75);
    status.textContent = ready ? `已定位到“${chapter.lastElementChild.textContent}”，点击播放器观看。` : '已选择片段，视频准备完成后可播放。';
  });
}
film.addEventListener('loadedmetadata', () => {
  if (pendingSeek > 0) film.currentTime = Math.min(film.duration || 60, pendingSeek);
  status.textContent = `${version === 'music' ? '配乐版' : '无配乐版'}已就绪，点击播放器观看。`;
});
film.addEventListener('playing', () => { status.textContent = `正在播放${version === 'music' ? '配乐版' : '无配乐版'}。`; });
film.addEventListener('pause', () => {
  updateLocation();
  if (!film.ended) status.textContent = '已暂停，可拖动进度或选择片段。';
});
film.addEventListener('ended', () => { status.textContent = '播放结束，可重新播放或保存文件。'; });
film.addEventListener('error', () => {
  status.textContent = '视频暂时无法播放，请刷新页面，或通过下方入口下载 MP4。';
});
film.addEventListener('timeupdate', () => {
  let current = chapters[0];
  for (const chapter of chapters) if (Number(chapter.dataset.time) <= film.currentTime) current = chapter;
  for (const chapter of chapters) {
    if (chapter === current) chapter.setAttribute('aria-current', 'true');
    else chapter.removeAttribute('aria-current');
  }
});
window.addEventListener('popstate', () => {
  const url = new URL(location.href);
  const nextVersion = url.searchParams.get('version') === 'silent' ? 'silent' : 'music';
  pendingSeek = safeTime(url.searchParams.get('t'));
  film.pause();
  if (version !== nextVersion) { version = nextVersion; markVersion(); setSource(); }
  else seekTo(pendingSeek);
});
window.addEventListener('pagehide', () => { clearTimeout(refreshTimer); controller.abort(); film.pause(); });
window.addEventListener('pageshow', event => {
  if (event.persisted) { controller = new AbortController(); refreshAvailability(); }
});

async function refreshAvailability() {
  try {
    const response = await fetch('/status.json', {cache: 'no-store', signal: controller.signal});
    if (!response.ok) throw new Error('Status unavailable');
    const files = await response.json();
    for (const link of document.querySelectorAll('[data-file]')) link.hidden = !files[link.dataset.file];
    if (files.music && files.silent && !ready) { ready = true; setSource(); }
    downloadStatus.hidden = Boolean(files.music && files.silent && files.source);
    if (files.music && files.silent && !files.source) downloadStatus.textContent = '视频已完成，可编辑源码正在整理。';
    if (!downloadStatus.hidden) refreshTimer = setTimeout(refreshAvailability, 5000);
  } catch (error) {
    if (error.name === 'AbortError') return;
    status.textContent = '连接暂时中断，请刷新页面重新加载。';
    refreshTimer = setTimeout(refreshAvailability, 10000);
  }
}
refreshAvailability();
