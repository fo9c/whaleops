const timeOptions = {
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  hourCycle: "h23",
};
const localTimeFormatter = new Intl.DateTimeFormat("zh-CN", timeOptions);

// Display the archived timestamp without rewriting it or inferring a send time.
export function formatMessageRecordTime(message, { timeZone } = {}) {
  const createdAt = typeof message?.createdAt === "string" ? message.createdAt.trim() : "";
  const date = createdAt ? new Date(createdAt) : null;
  if (date && Number.isFinite(date.getTime())) {
    const formatter = timeZone ? new Intl.DateTimeFormat("zh-CN", { ...timeOptions, timeZone }) : localTimeFormatter;
    const text = formatter.format(date);
    return {
      text,
      dateTime: date.toISOString(),
      title: `归档时间（${timeZone || "本机时区"}）：${text}`,
    };
  }
  const legacyTime = typeof message?.time === "string" ? message.time.trim() : "";
  return {
    text: legacyTime || "时间未记录",
    dateTime: null,
    title: legacyTime ? "旧版记录时间" : "此消息没有有效的归档时间",
  };
}
