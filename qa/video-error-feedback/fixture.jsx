import React from 'react';
import { createRoot } from 'react-dom/client';
import { VideoGeneration } from '../../src/VideoGeneration.jsx';
import '../../src/styles.css';
import '../../src/video-generation.css';
import '../../src/text-tool.css';
import '../../src/image-tool.css';
import '../../src/asset-library.css';
import '../../src/video-workspace.css';
import '../../src/prompt-editor.css';
import '../../src/model-tool-workspace.css';
import '../../src/typography-system.css';
import '../../src/workspace-scrollbars.css';
import '../../src/input-card-heading.css';
import '../../src/layout-system.css';
function Fixture() {
  const [notice, setNotice] = React.useState('隔离样例：未连接正式数据或模型服务');
  return <main className="app-shell" style={{ display: 'block', padding: 18, height: '100dvh', overflow: 'auto' }}>
    <p role="status" style={{ margin: '0 0 12px', color: '#526078', fontSize: 12 }}>{notice}</p>
    <VideoGeneration currentUser={{ id: 'fixture-user', role: 'workspace-user' }} notify={setNotice} openAssets={() => setNotice('隔离验证不访问正式资产库')}/>
  </main>;
}
createRoot(document.getElementById('root')).render(<Fixture/>);
