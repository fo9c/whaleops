import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { DigitalHumanWorkspace } from '../../src/DigitalHumanWorkspace.jsx';
import '../../src/styles.css';
import '../../src/video-generation.css';
import '../../src/video-replacement.css';
import '../../src/text-tool.css';
import '../../src/audio-transcription.css';
import '../../src/image-tool.css';
import '../../src/image-decomposer.css';
import '../../src/asset-library.css';
import '../../src/collection-libraries.css';
import '../../src/auth.css';
import '../../src/data-collection.css';
import '../../src/credit-preview.css';
import '../../src/video-workspace.css';
import '../../src/prompt-editor.css';
import '../../src/model-tool-workspace.css';
import '../../src/typography-system.css';
import '../../src/workspace-scrollbars.css';
import '../../src/input-card-heading.css';
import '../../src/layout-system.css';
import '../../src/upload-dropzone-system.css';

function Fixture() {
  const [notice, notify] = useState('隔离验证：无正式数据、真实模型调用或扣费');
  const [recordRequest, setRecordRequest] = useState(null);
  const [snapshot, setSnapshot] = useState(null);
  const [mounted, setMounted] = useState(true);
  async function control(action) {
    const result = await fetch('/__qa/control', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) });
    setSnapshot(await result.json());
  }
  async function installAvatar() {
    const response = await fetch('/api/qa/avatar.png');
    const file = new File([await response.blob()], '隔离人物.png', { type: 'image/png' });
    const input = document.querySelector('.dh-create-column input[type="file"]');
    if (!input) { notify('先回到新建页面再装入隔离人物'); return; }
    const files = new DataTransfer(); files.items.add(file); input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }
  useEffect(() => {
    const update = () => fetch('/__qa/state').then(response => response.json()).then(setSnapshot);
    update(); const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, []);
  return <div className="app-shell" style={{ display: 'block' }}>
    <aside aria-label="隔离验证控制" style={{ padding: 12, display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 8, background: '#eef3fa', borderBottom: '1px solid #d7dfe9' }}>
      <b style={{ fontSize: 13 }}>数字人口播隔离验证</b>
      {[['fixture-rules', '规则记录'], ['fixture-storyboard', '待提交分镜'], ['fixture-unknown', '状态未知'], ['fixture-submitting', '提交待确认'], ['fixture-completed', '本地已完成']].map(([id, name]) => <button type="button" key={id} onClick={() => setRecordRequest({ id, nonce: Date.now() })}>{name}</button>)}
      <button type="button" onClick={() => control('fail-save')}>下一次规则保存失败</button>
      <button type="button" onClick={installAvatar}>装入隔离人物</button>
      <button type="button" onClick={() => setMounted(value => !value)}>{mounted ? '切换到其他功能' : '返回数字人口播'}</button>
      <span role="status" style={{ fontSize: 12 }}>模拟模型请求 {snapshot?.fakeModelCalls || 0} · 模拟视频提交 {snapshot?.fakeVideoCalls || 0} · {snapshot?.failNextSave ? '已安排保存失败' : '保存正常'} · 真实扣费 0</span>
    </aside>
    <main className="main-shell digital-human-main" style={{ marginLeft: 0, width: '100%', height: 'calc(100dvh - 110px)' }}>
      <div hidden={!mounted}>
        <DigitalHumanWorkspace notify={notify} openSettings={() => notify('隔离验证无需设置真实服务商')} openRecordRequest={recordRequest}/>
      </div>
      {!mounted && <p>隔离功能切换页：数字人口播继续保留原状态。</p>}
    </main>
    <p role="status" aria-label="隔离验证反馈" style={{ margin: 0, padding: '8px 16px', fontSize: 13 }}>{notice}</p>
  </div>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
