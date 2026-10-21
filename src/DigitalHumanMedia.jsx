import { forwardRef, useEffect, useState } from "react";
import { RefreshCw } from "lucide-react";
import { apiUrl, fetchAuthenticatedMedia, usesHeaderAuthTransport } from "./api.js";
import { GlassVideo } from "./GlassVideo.jsx";

// A tiny cancellable loader kept separate from UI decisions. Only an explicitly
// selected local URL is loaded; errors never fall back to an upstream URL.
export function createDigitalHumanMediaLoader({ fetchMedia, createObjectUrl, revokeObjectUrl, onChange }) {
  let version = 0;
  let objectUrl = "";
  let disposed = false;
  function release() {
    if (objectUrl) revokeObjectUrl(objectUrl);
    objectUrl = "";
  }
  return {
    async load(source) {
      if (disposed) return;
      const current = ++version;
      release();
      onChange({ source, status: "loading", url: "" });
      try {
        const blob = await fetchMedia(source);
        if (disposed || current !== version) return;
        objectUrl = createObjectUrl(blob);
        onChange({ source, status: "ready", url: objectUrl });
      } catch (error) {
        if (!disposed && current === version) onChange({ source, status: "error", url: "", error });
      }
    },
    dispose() { disposed = true; version += 1; release(); },
  };
}

export function isDigitalHumanProtectedMedia(source, apiPrefix, origin) {
  if (String(source || "").startsWith("/api/")) return true;
  try {
    const target = new URL(source, origin);
    const api = new URL(apiPrefix, origin);
    return target.origin === api.origin && target.pathname.startsWith("/api/");
  } catch { return false; }
}

function useDigitalHumanMedia(src) {
  const source = String(src || "");
  const protectedSource = isDigitalHumanProtectedMedia(source, apiUrl("/api/"), window.location.href);
  const authenticated = protectedSource && usesHeaderAuthTransport();
  const [attempt, setAttempt] = useState(0);
  const [result, setResult] = useState(null);
  const [nativeError, setNativeError] = useState(null);
  useEffect(() => {
    if (!source || !authenticated) return undefined;
    const loader = createDigitalHumanMediaLoader({
      fetchMedia: fetchAuthenticatedMedia,
      createObjectUrl: blob => URL.createObjectURL(blob),
      revokeObjectUrl: value => URL.revokeObjectURL(value),
      onChange: value => setResult({ ...value, attempt }),
    });
    loader.load(source);
    return () => loader.dispose();
  }, [source, authenticated, attempt]);
  const current = result?.source === source && result?.attempt === attempt ? result : null;
  const failed = nativeError?.source === source && nativeError?.attempt === attempt || authenticated && current?.status === "error";
  return {
    source,
    // Comparing source and attempt during render prevents an old Blob or frame
    // appearing even for the render before the new effect has run.
    url: failed ? "" : authenticated ? current?.url || "" : source,
    loading: Boolean(source && authenticated && !failed && current?.status !== "ready"),
    failed: Boolean(failed),
    key: `${source}:${attempt}`,
    retry: () => setAttempt(value => value + 1),
    onError: () => setNativeError({ source, attempt }),
  };
}

function MediaState({ kind, media, compact, className, style, width, height }) {
  const label = kind === "video" ? "视频" : "图片";
  const fullVideo = kind === "video" && !compact;
  return <span className={`dh-media-load-state${className ? ` ${className}` : ""}`}
    role={compact ? undefined : "status"} aria-live={compact ? undefined : "polite"}
    style={{ display: "grid", placeContent: "center", justifyItems: "center", gap: 8,
      width: width || "100%", height: height || (fullVideo ? undefined : "100%"), minHeight: fullVideo ? undefined : compact ? 0 : 96,
      maxWidth: "100%", padding: compact ? 4 : 12, boxSizing: "border-box",
      background: "#eef1f6", color: "#526078", fontSize: 12, textAlign: "center", overflowWrap: "anywhere", ...style }}>
    <span>{media.loading ? `正在读取${label}…` : `${label}暂时无法读取`}</span>
    {!compact && media.failed && <button type="button" className="dh-text-action"
      aria-label={`重新读取${label}`} onClick={media.retry}><RefreshCw aria-hidden="true"/>重新加载</button>}
  </span>;
}

export const DigitalHumanImage = forwardRef(function DigitalHumanImage({ src, compact = false, onError, ...props }, ref) {
  const media = useDigitalHumanMedia(src);
  if (media.loading || media.failed) return <MediaState kind="image" media={media} compact={compact} {...props}/>;
  return <img {...props} key={media.key} ref={ref} src={media.url || undefined}
    onError={event => { media.onError(); onError?.(event); }}/>;
});

export const DigitalHumanVideo = forwardRef(function DigitalHumanVideo({ src, compact = false, onError, ...props }, ref) {
  const media = useDigitalHumanMedia(src);
  if (media.loading || media.failed) return <MediaState kind="video" media={media} compact={compact} {...props}/>;
  return <GlassVideo {...props} key={media.key} ref={ref} src={media.url || undefined}
    onError={event => { media.onError(); onError?.(event); }}/>;
});
