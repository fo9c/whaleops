import { forwardRef, useState } from "react";

// A single native player: the glass is a small, static background, never a second video.
export const GlassVideo = forwardRef(function GlassVideo({ src, style, onLoadedData, preload, ...props }, ref) {
  const [backdrop, setBackdrop] = useState(null);
  const capture = (event) => {
    const video = event.currentTarget;
    try {
      if (video.videoWidth && video.videoHeight) {
        const canvas = document.createElement("canvas");
        canvas.width = canvas.height = 240;
        const context = canvas.getContext("2d");
        context.fillStyle = "#eef1f6";
        context.fillRect(0, 0, 240, 240);
        context.globalAlpha = .62;
        context.filter = "blur(12px) saturate(1.55) brightness(1.08)";
        const scale = 300 / Math.min(video.videoWidth, video.videoHeight);
        const width = video.videoWidth * scale, height = video.videoHeight * scale;
        context.drawImage(video, (240 - width) / 2, (240 - height) / 2, width, height);
        setBackdrop({ src, image: canvas.toDataURL("image/jpeg", .65) });
      }
    } catch { /* Cross-origin media retains the neutral fallback without breaking playback. */ }
    onLoadedData?.(event);
  };
  // Metadata is enough for cards and history rows. Callers that need an
  // immediate preview can still opt into preload="auto" explicitly.
  return <video {...props} preload={preload || "metadata"} ref={ref} src={src} onLoadedData={capture} style={{
    ...style,
    backgroundColor: "#eef1f6",
    backgroundImage: backdrop && backdrop.src === src ? `url("${backdrop.image}")` : "none",
    backgroundPosition: "center",
    backgroundSize: "cover",
    backgroundRepeat: "no-repeat",
    objectFit: "contain",
  }}/>;
});
