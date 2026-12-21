import {useState} from 'react';
import {ChevronDown,Server,Save} from 'lucide-react';
import {apiRequest} from './api.js';

export function ActivationProviderSetup({disabled,onBusyChange,endpoint='/api/software-license/provider'}) {
  const [baseUrl,setBaseUrl]=useState('');
  const [apiKey,setApiKey]=useState('');
  const [saving,setSaving]=useState(false);
  const [notice,setNotice]=useState('');
  async function save() {
    if(saving)return;
    setSaving(true);onBusyChange(true);setNotice('');
    try {
      await apiRequest(endpoint,{method:'PUT',body:JSON.stringify({baseUrl,apiKey}),timeoutMs:15000});
      setApiKey('');setNotice('已保存到模型服务商设置，可继续激活。');
    } catch(error) {setNotice(error.message)}
    finally {setSaving(false);onBusyChange(false)}
  }
  return <details className="license-provider-setup">
    <summary><Server size={16} aria-hidden="true"/><span>模型服务配置</span><small>可选</small><ChevronDown size={16} aria-hidden="true"/></summary>
    <div className="license-provider-fields" onKeyDown={event=>{
      // This section sits inside the activation form. Editing a provider field
      // must not implicitly submit that parent form or save provider settings.
      if(event.key==='Enter'&&event.target.tagName==='INPUT')event.preventDefault();
    }}>
      <label htmlFor="activation-provider-url">OpenAI 兼容地址</label>
      <input id="activation-provider-url" name="provider-base-url" type="text" inputMode="url" autoComplete="off" spellCheck={false} placeholder="https://服务地址/v1…" value={baseUrl} disabled={disabled||saving} onChange={event=>{setBaseUrl(event.target.value);setNotice('')}}/>
      <label htmlFor="activation-provider-key">API Key</label>
      <input id="activation-provider-key" name="provider-api-key" type="password" autoComplete="new-password" spellCheck={false} placeholder="填写 API Key…" value={apiKey} disabled={disabled||saving} onChange={event=>{setApiKey(event.target.value);setNotice('')}}/>
      <div className="license-provider-save"><p>留空不更改配置。保存后密钥加密存储，不回显。</p><button type="button" disabled={disabled||saving||!baseUrl.trim()||!apiKey.trim()} onClick={save}><Save size={16} aria-hidden="true"/>{saving?'正在保存…':'保存配置'}</button></div>
      {notice&&<p className="license-feedback" role="status">{notice}</p>}
    </div>
  </details>;
}
