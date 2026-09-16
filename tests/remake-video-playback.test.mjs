import test from 'node:test';
import assert from 'node:assert/strict';
import { createComparisonPlayback } from '../src/remake-video-playback.js';

class Media extends EventTarget {
  duration = 10; currentTime = 0; readyState = 4; seeking = false; paused = true; fail = false;
  play() { if (this.fail) return Promise.reject(new Error('cannot play')); this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  fire(type) { this.dispatchEvent(new Event(type)); }
}
const flush = () => new Promise(resolve => setImmediate(resolve));

test('comparison jointly plays, pauses, seeks, corrects drift and stops at the shorter end', async () => {
  const source = new Media(), result = new Media(); result.duration = 17;
  let state;
  const transport = createComparisonPlayback(source,result,value => {state=value;});
  assert.equal(state.duration,10);
  transport.play(); await flush();
  assert.equal(state.playing,true); assert.equal(source.paused,false); assert.equal(result.paused,false);
  transport.pause(); assert.equal(source.paused,true); assert.equal(result.paused,true);
  transport.seek(4); assert.equal(source.currentTime,4); assert.equal(result.currentTime,4);
  transport.play(); await flush();
  source.currentTime = 4; result.currentTime = 4.5; result.fire('timeupdate');
  assert.equal(source.currentTime,4.5);
  result.currentTime=10; result.fire('timeupdate');
  assert.equal(source.paused,true); assert.equal(result.paused,true); assert.equal(state.playing,false);
  transport.play(); await flush(); assert.equal(result.currentTime,0); assert.equal(source.currentTime,0);
  transport.dispose(); assert.equal(source.paused,true); assert.equal(result.paused,true);
});

test('buffering suspends both and resumes only when both are ready; user pause cancels resumption', async () => {
  const source = new Media(), result = new Media(); let state;
  const transport = createComparisonPlayback(source,result,s=>{state=s;});
  transport.play(); await flush();
  source.readyState=2; source.fire('waiting');
  assert.equal(state.waiting,true); assert.equal(result.paused,true); assert.equal(source.paused,true);
  source.readyState=4; source.fire('canplay'); await flush();
  assert.equal(state.playing,true);
  source.readyState=2; source.fire('waiting'); transport.pause();
  source.readyState=4; source.fire('canplay'); await flush();
  assert.equal(state.playing,false); assert.equal(source.paused,true);
  transport.dispose();
});

test('one rejected playback or unavailable media pauses the other instead of continuing alone', async () => {
  const source = new Media(), result = new Media(); let state;
  const transport = createComparisonPlayback(source,result,s=>{state=s;});
  source.fail=true; transport.play(); await flush();
  assert.match(state.error,/无法同时播放/); assert.equal(result.paused,true);
  source.fail=false; transport.play(); await flush(); assert.equal(state.playing,true);
  source.fire('error'); assert.match(state.error,/原视频加载失败/); assert.equal(result.paused,true);
  transport.dispose();
});

test('seeking remains enabled with metadata only, while playback waits for decoded frames', async () => {
  const source = new Media(), result = new Media(); let state;
  const transport = createComparisonPlayback(source,result,s=>{state=s;});
  source.readyState = result.readyState = 1;
  source.seeking = result.seeking = true;
  transport.seek(1);
  assert.equal(state.ready,true);
  transport.seek(2);
  assert.equal(state.time,2);
  assert.equal(source.currentTime,2);
  transport.play(); await flush();
  assert.equal(state.waiting,true);
  assert.equal(source.paused,true); assert.equal(result.paused,true);
  source.readyState = result.readyState = 4;
  source.seeking = result.seeking = false;
  result.fire('seeked'); await flush();
  assert.equal(state.playing,true);
  transport.dispose();
});
