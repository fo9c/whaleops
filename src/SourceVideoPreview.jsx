import { GlassVideo } from "./GlassVideo.jsx";
import { UploadCloud } from "lucide-react";
import "./source-video-preview.css";

export function SourceVideoPreview({ src, name, duration, width, height, onReupload, disabled = false, videoRef, muted = false, onLoadedMetadata, onError, onDrop }) {
  const facts = [Number(duration) > 0 ? `${Number(duration).toFixed(2)} 秒` : "正在读取视频", width && height ? `${width}×${height}` : ""].filter(Boolean).join(" · ");
  return <div className="source-video-preview" onDragOver={onDrop ? event => event.preventDefault() : undefined} onDrop={onDrop}>
    <GlassVideo ref={videoRef} src={src} controls playsInline muted={muted} preload="metadata" onLoadedMetadata={onLoadedMetadata} onError={onError}/>
    <div className="source-video-info">
      <div className="source-video-meta"><span className="source-video-name" title={name}>{name}</span><small className="source-video-facts">{facts}</small></div>
      <button type="button" className="source-video-reupload" aria-label="重新上传视频" disabled={disabled} onClick={onReupload}><UploadCloud aria-hidden="true"/><span>重新上传</span></button>
    </div>
  </div>;
}
