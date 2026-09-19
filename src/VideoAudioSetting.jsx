// Shared parameter control: keep typography, copy and anatomy identical across video tools.
export function VideoAudioSetting({ checked, onChange, disabled = false, label = "生成声音", hint = "开启生成声音，关闭生成无声视频" }) {
  return <div className={`video-basic-audio${checked ? " enabled" : ""}`}>
    <button className="image-toggle-parameter" type="button" role="switch" disabled={disabled} aria-checked={checked} onClick={() => onChange(!checked)}>
      <span><code>{label}</code><small>{hint}</small></span>
      <i className={checked ? "on" : ""}><em/></i>
    </button>
  </div>;
}
