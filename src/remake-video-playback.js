// A shared, absolute-time transport: no time-stretching or simultaneous audio.
// Media remains local/authenticated through the workspace's existing URLs.
export function createComparisonPlayback(source, result, onChange) {
  const videos = [source, result];
  let wanted = false, playing = false, waiting = false, disposed = false, pending = false, version = 0, error = '';
  const duration = () => videos.every(v => Number.isFinite(v.duration) && v.duration > 0) ? Math.min(...videos.map(v => v.duration)) : 0;
  // Seeking temporarily drops readyState to HAVE_METADATA. Keep transport
  // controls enabled: disabling the range here steals keyboard/pointer focus.
  // resume() separately waits for actual playable data from both videos.
  const emit = () => { if (!disposed) onChange({ playing, waiting, error, duration: duration(), time: Math.min(result.currentTime || 0, duration()), ready: duration() > 0 && !error }); };
  function stop(keepIntent = false) {
    ++version; pending = false; playing = false; waiting = keepIntent;
    if (!keepIntent) wanted = false;
    videos.forEach(v => v.pause());
    emit();
  }
  async function resume() {
    if (disposed || !wanted || pending || playing || error) return;
    if (!duration() || videos.some(v => v.readyState < 3 || v.seeking)) { waiting = true; emit(); return; }
    const attempt = ++version;
    pending = true; waiting = true; emit();
    try {
      await Promise.all(videos.map(v => v.play()));
      if (disposed || attempt !== version || !wanted) return;
      pending = false; waiting = false; playing = true; emit();
    } catch {
      if (disposed || attempt !== version) return;
      error = '无法同时播放，请检查两段视频是否可播放，或点击重试。';
      stop();
    }
  }
  function seek(time) {
    const target = Math.max(0, Math.min(Number(time) || 0, duration()));
    const shouldResume = wanted;
    stop(shouldResume);
    videos.forEach(v => { v.currentTime = target; });
    emit();
    if (shouldResume) void resume();
  }
  function play() {
    error = ''; wanted = true;
    if (duration() && result.currentTime >= duration() - .05) seek(0);
    else if (Math.abs(source.currentTime - result.currentTime) > .1) source.currentTime = result.currentTime;
    void resume();
  }
  const listeners = [];
  const listen = (v, event, callback) => { v.addEventListener(event, callback); listeners.push(() => v.removeEventListener(event, callback)); };
  for (const v of videos) {
    for (const event of ['loadedmetadata', 'loadeddata', 'durationchange', 'canplay', 'seeked']) listen(v, event, () => { emit(); void resume(); });
    for (const event of ['waiting', 'stalled']) listen(v, event, () => { if (wanted && v.readyState < 3) stop(true); });
    listen(v, 'error', () => { error = v === source ? '原视频加载失败，可以切回仅看成片。' : '生成视频加载失败，请稍后重新打开记录。'; stop(); });
    listen(v, 'ended', () => stop());
    listen(v, 'timeupdate', () => {
      if (duration() && (source.currentTime >= duration() || result.currentTime >= duration())) { stop(); return; }
      if (v === result && playing && !source.seeking && !result.seeking && Math.abs(source.currentTime - result.currentTime) > .2) source.currentTime = result.currentTime;
      emit();
    });
  }
  emit();
  return { play, pause: () => stop(), seek, dispose() { disposed = true; stop(); listeners.forEach(remove => remove()); } };
}
