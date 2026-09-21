export function digitalHumanPrice(duration, resolution = "720P") {
  const rate = { "480P": 5, "720P": 10, "1080P": 15 }[String(resolution).toUpperCase()];
  if (!rate) throw new Error("不支持的口播画质");
  const seconds = Math.ceil(Number(duration));
  if (!Number.isFinite(seconds) || seconds <= 0) throw new Error("无效的视频时长");
  return 10 + seconds * rate;
}
