import { useEffect, useRef, useState } from "react";
import { useHomePrefill } from './useHomePrefill.jsx';
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  Clock3,
  Code2,
  Database,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquareText,
  Paperclip,
  Plus,
  Settings2,
  ShieldCheck,
  Sparkles,
  Trash2,
  UploadCloud,
  UserRound,
  X,
  Zap,
} from "lucide-react";
import { apiRequest, createClientId, getProvider, streamApiRequest } from "./api.js";
import { formatJsonResponse } from "./text-response-format.js";
import { formatMessageRecordTime } from "./text-message-time.mjs";
import { createTextTaskSessions } from "./text-task-sessions.mjs";
import { CreditCost } from "./credit-preview.jsx";
import { PromptEditor } from "./PromptEditor.jsx";
import { ModelResultHeader } from "./ModelResultHeader.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { RecordSourceFilter } from "./RecordSource.jsx";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";

const FALLBACK_MODELS = [
  { id: "qwen3.8-flash", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
  { id: "qwen3.8-max", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
  { id: "qwen3.7-flash", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
];

const MODEL_CATEGORIES = [
  { id: "recommended", label: "推荐" },
  { id: "multimodal", label: "多模态" },
  { id: "quality", label: "强能力" },
  { id: "value", label: "高性价比" },
];

const RECOMMENDED_MODELS = [
  { id: "qwen3.8-flash", name: "通用首选", description: "速度、成本与文字质量均衡，适合日常接口测试", badge: "默认", categories: ["recommended", "value"] },
  { id: "qwen3.8-max", name: "高质量文本", description: "复杂写作、内容理解与高要求中文生成", badge: "文字", categories: ["recommended", "quality"] },
  { id: "deepseek-v4-pro", name: "复杂推理", description: "适合逻辑分析、复杂问题与长链路推理", badge: "推理", categories: ["recommended", "quality"] },
  { id: "kimi-k3", name: "长文理解", description: "适合长内容阅读、总结与中文资料处理", badge: "长文", categories: ["quality"] },
  { id: "qwen3-coder-plus", name: "代码开发", description: "代码生成、调试、解释与开发任务", badge: "代码", categories: ["quality"] },
  { id: "qwen3.5-omni-flash", name: "多模态首选", description: "可识别图像，适合低延迟的图文问答", badge: "全模态", categories: ["recommended", "multimodal", "value"] },
  { id: "qwen3.5-omni-plus", name: "全模态增强", description: "更强的图像、音频与视频内容理解", badge: "全模态", categories: ["multimodal", "quality"] },
  { id: "qwen3-vl-flash", name: "快速视觉", description: "图片识别、OCR 与批量视觉任务成本较低", badge: "可识图", categories: ["multimodal", "value"] },
  { id: "qwen3-vl-plus", name: "精细视觉", description: "复杂图片、图表与文档细节理解更强", badge: "可识图", categories: ["multimodal", "quality"] },
  { id: "qwen3.7-flash", name: "稳定低成本", description: "适合兼容性验证与高频批量文本调用", badge: "省成本", categories: ["value"] },
];

function getCuratedModels(models) {
  const available = new Map(models.filter((item) => item.capabilities?.chat !== false).map((item) => [item.id.toLowerCase(), item]));
  return RECOMMENDED_MODELS.flatMap((recommendation) => {
    const model = available.get(recommendation.id.toLowerCase());
    return model ? [{ ...recommendation, model }] : [];
  });
}

const DEFAULT_SYSTEM_MESSAGE = "你是鲸鱼AI的专业 GEO 企业助手。鲸鱼AI专注于生成式引擎优化（GEO），帮助品牌提升在 AI 搜索与智能问答中的可见度、理解度与引用机会。请准确、清晰、可执行地回答问题；信息不足时明确说明假设，不要编造事实。";
const QUICK_PROMPTS = [
  "请用一句话介绍鲸鱼AI这个专业的 GEO 品牌。",
];

function textSessionKey(userId) {
  return `yingyan.text-workspace-session.${String(userId || "anonymous")}`;
}

function readTextSession(userId) {
  try {
    const value = JSON.parse(window.sessionStorage.getItem(textSessionKey(userId)) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

// Conversation summaries come from the local API and may include legacy
// message-count suffixes (for example, "· 4 messages").  Keep the history
// rail focused on the user's original prompt and make sure malformed/long
// titles cannot change the card anatomy.
function conversationPreviewTitle(item) {
  const raw = String(item?.title || "");
  const cleaned = raw
    .replace(/\s*[·•|\-–—]\s*\d+\s*(?:messages?|条消息)\s*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
  return (cleaned || "未命名对话").slice(0, 42);
}

function readFile(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error(`${file.name} 读取失败`));
    reader.onload = () => resolve(reader.result);
    if (file.type.startsWith("image/")) reader.readAsDataURL(file);
    else reader.readAsText(file);
  });
}

function compactParagraphs(value = "") {
  return value.replace(/\n[ \t]*\n+/g, "\n");
}

function normalizeMarkdown(value = "") {
  return value.replace(/\n[ \t]*\n(?:[ \t]*\n)+/g, "\n\n");
}

function Message({ message }) {
  const assistant = message.role === "assistant";
  const formattedJson = assistant ? formatJsonResponse(message.content) : null;
  const recordTime = formatMessageRecordTime(message);
  return <article className={`text-message ${assistant ? "assistant" : "user"}`}>
    <span className="text-message-avatar">{assistant ? <Bot/> : <UserRound/>}</span>
    <div>
      <header><b translate="no">{assistant ? "鲸鱼AI智能助手" : "User"}</b><small title={recordTime.title}>{recordTime.dateTime ? <time dateTime={recordTime.dateTime}>{recordTime.text}</time> : recordTime.text}</small></header>
      {message.attachments?.length > 0 && <div className="text-message-files">
        {message.attachments.map((file) => <span key={file.name}><Paperclip/>{file.name}</span>)}
      </div>}
      {assistant && formattedJson ? <div className="message-content structured-json-response">
        <div className="structured-json-head"><span><Code2/>JSON</span></div>
        <pre><code>{formattedJson}</code></pre>
      </div> : assistant ? <div className="message-content markdown-content">
        <ReactMarkdown
          remarkPlugins={[remarkGfm]}
          skipHtml
          components={{
            a: ({ children, ...props }) => <a {...props} target="_blank" rel="noreferrer">{children}</a>,
            table: ({ children }) => <div className="markdown-table-wrap"><table>{children}</table></div>,
          }}
        >{normalizeMarkdown(message.content)}</ReactMarkdown>
      </div> : <p className="message-content message-plain">{compactParagraphs(message.content)}</p>}
    </div>
  </article>;
}

function NumberParameter({ label, value, onChange, min, max, step = 0.1, hint = "可选", placeholder = "不发送" }) {
  return <label className="developer-parameter">
    <span><code>{label}</code><small>{hint}</small></span>
    <input type="number" name={label} autoComplete="off" value={value} min={min} max={max} step={step} placeholder={placeholder} onChange={(event) => onChange(event.target.value)}/>
  </label>;
}

export function TextWorkspace({ homePrefill, currentUser, notify, openSettings }) {
  const [savedSession] = useState(() => readTextSession(currentUser?.id));
  const [systemPrompt, setSystemPrompt] = useState(savedSession.systemPrompt ?? DEFAULT_SYSTEM_MESSAGE);
  const [prompt, setPrompt] = useState(savedSession.prompt || "");
  const [attachments, setAttachments] = useState([]);
  const [provider, setProvider] = useState(null);
  const [models, setModels] = useState(FALLBACK_MODELS);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [model, setModel] = useState(currentUser?.role === "admin" ? (savedSession.model || "qwen3.8-flash") : "qwen3.8-flash");
  const [modelMenuOpen, setModelMenuOpen] = useState(false);
  const [modelCategory, setModelCategory] = useState("recommended");
  const [temperature, setTemperature] = useState(savedSession.temperature || "");
  const [topP, setTopP] = useState(savedSession.topP || "");
  const [maxTokens, setMaxTokens] = useState(savedSession.maxTokens || "");
  const [thinking, setThinking] = useState(savedSession.thinking || "off");
  const [thinkingBudget, setThinkingBudget] = useState(savedSession.thinkingBudget || "");
  const [presencePenalty, setPresencePenalty] = useState(savedSession.presencePenalty || "");
  const [frequencyPenalty, setFrequencyPenalty] = useState(savedSession.frequencyPenalty || "");
  const [seed, setSeed] = useState(savedSession.seed || "");
  const [responseFormat, setResponseFormat] = useState(savedSession.responseFormat === "json_object" ? "json_object" : "text");
  const [stop, setStop] = useState(savedSession.stop || "");
  const [inputStage, setInputStage] = useState(savedSession.inputStage === "advanced" ? "advanced" : "basic");
  const sessionsRef = useRef(null);
  if (!sessionsRef.current) sessionsRef.current = createTextTaskSessions(createClientId("text-session-"), { ...savedSession, attachments: [] }, savedSession.conversationId || null);
  const sessions = sessionsRef.current;
  const [, renderSessions] = useState(0);
  const session = sessions.current();
  const messages = session.messages;
  const conversationId = session.conversationId;
  const sending = session.task?.status === "running";
  const streamInfo = session.task || { chunks: 0, firstTokenMs: null };
  const [conversations, setConversations] = useState([]);
  const [sourceScope, setSourceScope] = useState("user");
  const sourceScopeRef = useRef(sourceScope);
  sourceScopeRef.current = sourceScope;
  const [confirmDelete, setConfirmDelete] = useState(false);
  const historyRequestSequence = useRef(0);
  const restoredSession = useRef(false);
  const selectedConversation = conversationId ? conversations.find(item => item.id === conversationId) || session.conversation || { title: session.title } : null;
  const canDeleteConversation = Boolean(selectedConversation);
  const [dragging, setDragging] = useState(false);
  const fileInput = useRef(null);
  const modelMenuRoot = useRef(null);
  const messageViewport = useRef(null);
  const draft = { prompt, attachments, systemPrompt, model, temperature, topP, maxTokens, thinking, thinkingBudget, presencePenalty, frequencyPenalty, seed, responseFormat, stop, inputStage };
  sessions.saveDraft(session.key, draft);
  const historyItems = sessions.history(conversations, sourceScope);
  const homePrefillDialog = useHomePrefill({request:homePrefill,dirty:Boolean(prompt.trim() || attachments.length || messages.length || conversationId),busy:sending || session.loading,notify,onApply:value=>newConversation(value)});

  const curatedModels = getCuratedModels(models);
  const visibleCuratedModels = curatedModels.filter((item) => item.categories.includes(modelCategory));
  const selectedModel = models.find((item) => item.id === model) || { id: model, capabilities: { chat: true, thinking: "unknown", vision: false } };
  const selectedRecommendation = RECOMMENDED_MODELS.find((item) => item.id.toLowerCase() === model.toLowerCase()) || {
    name: "已保存模型",
    description: "来自服务商默认配置或历史对话",
    badge: "自定义",
  };
  const thinkingSupport = selectedModel?.capabilities?.thinking || "unknown";

  useEffect(() => {
    const initialSessionKey = sessions.current().key;
    getProvider().then((providerData) => {
      setProvider(providerData);
      if (sessions.current().key === initialSessionKey && !sessions.current().conversationId) setModel(currentUser?.role === "admin" ? (savedSession.model || providerData.defaultModel || "qwen3.8-flash") : "qwen3.8-flash");
      refreshModels(false);
    }).catch(() => setProvider({ hasApiKey: false, defaultModel: "qwen3.8-flash" }));
  }, []);

  async function refreshConversations({ restore = false } = {}) {
    const sequence = ++historyRequestSequence.current;
    const scope = sourceScopeRef.current;
    const result = await apiRequest(`/api/conversations?sourceScope=${scope}`);
    if (sequence !== historyRequestSequence.current || scope !== sourceScopeRef.current) return;
    const items = result.conversations || [];
    setConversations(items);
    if (restore && !restoredSession.current) {
      restoredSession.current = true;
      if (savedSession.conversationId && items.some((item) => item.id === savedSession.conversationId)) openConversation(savedSession.conversationId);
      else if (savedSession.conversationId && sessions.current().conversationId === savedSession.conversationId) {
        sessions.detachArchive(sessions.current().key);
        updateSessions();
      }
    }
  }

  useEffect(() => {
    setConversations([]);
    refreshConversations({ restore: true }).catch((error) => notify(error.message));
    return () => { historyRequestSequence.current += 1; };
  }, [sourceScope]);

  useEffect(() => {
    try {
      window.sessionStorage.setItem(textSessionKey(currentUser?.id), JSON.stringify({
        conversationId, prompt, systemPrompt, model, temperature, topP, maxTokens,
        thinking, thinkingBudget, presencePenalty, frequencyPenalty, seed,
        responseFormat, stop, inputStage,
      }));
    } catch {
      // The active mounted workspace still keeps the draft for this login session.
    }
  }, [conversationId, prompt, systemPrompt, model, temperature, topP, maxTokens, thinking, thinkingBudget, presencePenalty, frequencyPenalty, seed, responseFormat, stop, inputStage, currentUser?.id]);

  useEffect(() => {
    const viewport = messageViewport.current;
    if (!viewport) return;
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }, [messages, sending]);

  useEffect(() => {
    if (thinkingSupport === "optional" && thinking === "default") setThinking("off");
    if (thinkingSupport !== "optional" && thinking !== "default") setThinking("default");
  }, [thinking, thinkingSupport]);

  useEffect(() => {
    if (!modelMenuOpen) return undefined;
    function closeModelMenu(event) {
      if (event.key === "Escape" || (event.type === "mousedown" && !modelMenuRoot.current?.contains(event.target))) setModelMenuOpen(false);
    }
    document.addEventListener("mousedown", closeModelMenu);
    document.addEventListener("keydown", closeModelMenu);
    return () => {
      document.removeEventListener("mousedown", closeModelMenu);
      document.removeEventListener("keydown", closeModelMenu);
    };
  }, [modelMenuOpen]);

  async function refreshModels(showNotice = true) {
    setModelsLoading(true);
    try {
      const result = await apiRequest("/api/models");
      const nextModels = result.models?.length ? result.models : FALLBACK_MODELS;
      setModels(nextModels);
      if (showNotice) notify(`已同步 ${result.models.length} 个目录模型，保留 ${getCuratedModels(nextModels).length} 个精选项`);
    } catch (error) {
      if (showNotice) notify(error.message);
    } finally {
      setModelsLoading(false);
    }
  }

  function updateSessions() {
    renderSessions(revision => revision + 1);
  }

  function restoreDraft(value = {}) {
    setPrompt(value.prompt || "");
    setAttachments(value.attachments || []);
    setModel(value.model || model);
    setSystemPrompt(value.systemPrompt ?? DEFAULT_SYSTEM_MESSAGE);
    setTemperature(value.temperature || "");
    setTopP(value.topP || "");
    setMaxTokens(value.maxTokens || "");
    setPresencePenalty(value.presencePenalty || "");
    setFrequencyPenalty(value.frequencyPenalty || "");
    setSeed(value.seed || "");
    setResponseFormat(value.responseFormat === "json_object" ? "json_object" : "text");
    setStop(value.stop || "");
    setThinking(value.thinking || (thinkingSupport === "optional" ? "off" : "default"));
    setThinkingBudget(value.thinkingBudget || "");
    setInputStage(value.inputStage === "advanced" ? "advanced" : "basic");
    setDragging(false);
    setConfirmDelete(false);
    updateSessions();
  }

  async function addFiles(fileList) {
    const targetKey = sessions.current().key;
    const target = sessions.get(targetKey);
    if (target.loading || target.loadError) return;
    const initialAttachments = target.draft.attachments || [];
    const incoming = [...fileList].slice(0, Math.max(0, 6 - initialAttachments.length));
    const next = [];
    let totalSize = initialAttachments.reduce((sum, file) => sum + file.size, 0);
    for (const file of incoming) {
      if (file.size > 4 * 1024 * 1024) {
        notify(`${file.name} 超过 4MB，已跳过`);
        continue;
      }
      if (totalSize + file.size > 8 * 1024 * 1024) {
        notify("素材总大小不能超过 8MB");
        continue;
      }
      const isImage = file.type.startsWith("image/");
      const isText = file.type.startsWith("text/") || /\.(md|csv|json)$/i.test(file.name);
      if (!isImage && !isText) {
        notify(`${file.name} 暂不支持，请上传图片、TXT、Markdown、CSV 或 JSON`);
        continue;
      }
      try {
        const data = await readFile(file);
        next.push({
          id: createClientId(), name: file.name, type: file.type || "text/plain",
          size: file.size, kind: isImage ? "image" : "text",
          ...(isImage ? { dataUrl: data } : { content: data }),
        });
        totalSize += file.size;
      } catch (error) {
        notify(error.message);
      }
    }
    const destination = sessions.get(targetKey);
    if (!destination) return;
    const merged = [...(destination.draft.attachments || [])];
    let mergedSize = merged.reduce((sum, file) => sum + file.size, 0);
    for (const file of next) {
      if (merged.length >= 6 || mergedSize + file.size > 8 * 1024 * 1024) continue;
      merged.push(file);
      mergedSize += file.size;
    }
    destination.draft = { ...destination.draft, attachments: merged };
    if (sessions.current().key === targetKey) setAttachments(merged);
    if (next.length) notify(`已加入素材到原对话`);
  }

  async function submit() {
    const origin = sessions.current();
    if (!prompt.trim() || origin.loading || origin.loadError || origin.task?.status === "running") return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }

    const taskId = createClientId("text-");
    const task = sessions.beginTask(origin.key, {
      id: taskId, streamMessageId: createClientId("stream-"),
      startedAt: performance.now(), createdAt: new Date().toISOString(),
      body: {
        systemPrompt, prompt, attachments, model, temperature, topP, maxTokens,
        thinking, thinkingBudget, presencePenalty, frequencyPenalty, seed, responseFormat,
        stop: stop.split(",").map(item => item.trim()).filter(Boolean),
        history: origin.messages.filter(item => !item.pending && !item.failed).map(({ role, content }) => ({ role, content })),
      },
    });
    if (!task) return;
    restoredSession.current = true;
    setPrompt("");
    setAttachments([]);
    updateSessions();

    try {
      await streamApiRequest("/api/chat/stream", task.body, (event, data) => {
        if (event === "delta" && sessions.delta(task, data.content, performance.now())) updateSessions();
        if (event === "done" && sessions.complete(task, data)) updateSessions();
      }, { idempotencyKey: taskId });
      if (task.status === "complete") {
        notify(task.archiveWarning ? "调用已完成，结果尚未归档，请保留当前页面" : "流式调用完成，消息已保存到原对话");
        refreshConversations().catch(error => notify(`对话列表刷新失败：${error.message}`));
      } else {
        // A stream ending without `done` does not confirm a saved result.
        sessions.fail(task, "响应已结束，但未收到完成确认，请检查原对话");
      }
    } catch (error) {
      sessions.fail(task, error.message);
      notify(sessions.current().key === task.sessionKey ? error.message : `“${conversationPreviewTitle(sessions.get(task.sessionKey))}”请求失败，可回原对话查看`);
    } finally {
      // This renders the registry; it cannot clear another session's task.
      updateSessions();
    }
  }

  function openLocalSession(key) {
    restoredSession.current = true;
    sessions.saveDraft(sessions.current().key, draft);
    const target = sessions.select(key);
    if (target) restoreDraft(target.draft);
  }

  async function openConversation(id) {
    restoredSession.current = true;
    sessions.saveDraft(sessions.current().key, draft);
    const { session: target, ticket } = sessions.beginLoad(id, createClientId("text-session-"), sourceScopeRef.current);
    restoreDraft(target.draft);
    if (!ticket) return;
    try {
      const conversation = await apiRequest(`/api/conversations/${encodeURIComponent(id)}`);
      const parameters = conversation.runs?.at(-1)?.parameters || {};
      const loaded = sessions.applyLoad(ticket, conversation, {
        model: conversation.model, systemPrompt: conversation.systemPrompt ?? "",
        temperature: parameters.temperature?.toString() ?? "",
        topP: parameters.top_p?.toString() ?? "", maxTokens: parameters.max_tokens?.toString() ?? "",
        presencePenalty: parameters.presence_penalty?.toString() ?? "",
        frequencyPenalty: parameters.frequency_penalty?.toString() ?? "", seed: parameters.seed?.toString() ?? "",
        responseFormat: parameters.response_format?.type === "json_object" ? "json_object" : "text",
        stop: Array.isArray(parameters.stop) ? parameters.stop.join(", ") : parameters.stop || "",
        thinking: parameters.enable_thinking === true ? "on" : parameters.enable_thinking === false ? "off" : "default",
        thinkingBudget: parameters.thinking_budget?.toString() ?? "",
      });
      if (loaded && sessions.current().key === target.key) restoreDraft(loaded.draft);
      else updateSessions();
    } catch (error) {
      if (sessions.failLoad(ticket, error.message)) updateSessions();
      notify(error.message);
    }
  }

  function newConversation(prefill = "") {
    restoredSession.current = true;
    sessions.saveDraft(sessions.current().key, draft);
    const target = sessions.newSession(createClientId("text-session-"), {
      model, systemPrompt: DEFAULT_SYSTEM_MESSAGE, prompt: typeof prefill === "string" ? prefill : "",
      thinking: thinkingSupport === "optional" ? "off" : "default",
    });
    restoreDraft(target.draft);
  }

  async function removeConversation({ deleteLocalFiles }) {
    const target = sessions.current();
    if (!target.conversationId || target.task?.status === "running") return;
    await apiRequest(`/api/conversations/${encodeURIComponent(target.conversationId)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
    historyRequestSequence.current += 1;
    if (sessions.current().key === target.key) newConversation();
    sessions.remove(target.key);
    setConfirmDelete(false);
    setConversations(items => items.filter(item => item.id !== target.conversationId));
    notify("对话已删除，账单与审计保留，不自动退款");
  }

  return <div className="text-tool-layout developer-playground model-tool-workspace">
    {homePrefillDialog}
    <div className="model-create-column">
      <VideoWorkspaceHeading as="header" intro icon={MessageSquareText} title="文本模型调用" description="输入需求，生成与续写文字内容"/>
    <aside className="text-input-panel">
      <nav className="text-input-stage-tabs" aria-label="输入配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => setInputStage("basic")}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => setInputStage("advanced")}><span>2</span>高级参数</button>
      </nav>
      <div className="text-input-scroll">
        <fieldset className="text-input-fields" disabled={session.loading || Boolean(session.loadError)}>
        {inputStage === "basic" && <div className="text-stage-content" key="basic">
          <section className="text-input-card upload-card">
            <InputCardHeading icon={Paperclip} title="参考素材"/>
            <button
              type="button"
              className={`text-dropzone ${dragging ? "dragging" : ""}`}
              onClick={() => fileInput.current?.click()}
              onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}
            >
              <UploadCloud/><b>拖入文件或点击选择</b><small>图片 / TXT / Markdown / CSV / JSON</small>
            </button>
            <input ref={fileInput} className="sr-only" type="file" name="text-attachments" aria-label="选择文字对话参考素材" multiple accept="image/*,.txt,.md,.csv,.json" onChange={(event) => { const files = [...event.target.files]; event.target.value = ""; addFiles(files); }}/>
            {attachments.length > 0 && <div className="text-files">
              {attachments.map((file) => <div key={file.id}>
                <span>{file.kind === "image" ? <ImageIcon/> : <FileText/>}</span>
                <p><b>{file.name}</b><small>{Math.max(1, Math.round(file.size / 1024))} KB</small></p>
                <button type="button" aria-label={`移除 ${file.name}`} onClick={() => setAttachments((items) => items.filter((item) => item.id !== file.id))}><X/></button>
              </div>)}
            </div>}
          </section>

          <section className="text-input-card prompt-card">
            <InputCardHeading icon={SquarePen} title="用户消息"/>
            <PromptEditor
              label="用户消息"
              value={prompt}
              onChange={(event) => setPrompt(event.target.value)}
              placeholder="输入要直接发送给模型的问题或测试内容…"
              minHeight={150}
              countLimit={8000}
            />
          </section>

        </div>}

        {inputStage === "advanced" && <div className="text-stage-content" key="advanced">
          <section className="text-input-card options-card developer-options model-card curated-model-card" ref={modelMenuRoot}>
            <InputCardHeading icon={Bot} title="模型"/>
            <div className="text-model-selector">
              <button type="button" className={`text-model-popover-trigger ${currentUser?.role !== "admin" ? "is-readonly" : ""}`} aria-haspopup="menu" aria-expanded={currentUser?.role === "admin" && modelMenuOpen} aria-disabled={currentUser?.role !== "admin"} onClick={() => { if (currentUser?.role === "admin") setModelMenuOpen((open) => !open); }}>
                <span><b>{selectedRecommendation.name}<em>{selectedRecommendation.badge}</em></b><small>{model}</small></span><ChevronDown/>
              </button>
              {currentUser?.role === "admin" && modelMenuOpen && <div className="text-model-menu" role="menu" aria-label="选择文本模型">
                <div className="text-model-category-tabs" role="tablist" aria-label="模型分类">
                  {MODEL_CATEGORIES.map((category) => <button type="button" role="tab" aria-selected={modelCategory === category.id} className={modelCategory === category.id ? "active" : ""} key={category.id} onClick={() => setModelCategory(category.id)}>{category.label}</button>)}
                </div>
                <div className="text-model-menu-list">
                  {visibleCuratedModels.map((item) => <button type="button" role="menuitemradio" aria-checked={model === item.id} className={model === item.id ? "active" : ""} key={item.id} onClick={() => { setModel(item.id); setModelMenuOpen(false); }}>
                    <span><b>{item.name}<em>{item.badge}</em></b><small>{item.description}</small><code>{item.id}</code></span>{model === item.id && <Check/>}
                  </button>)}
                </div>
              </div>}
            </div>
          </section>

          <section className="text-input-card system-card">
            <InputCardHeading icon={SquarePen} title="系统消息"/>
            <PromptEditor label="系统消息" value={systemPrompt} onChange={(event) => setSystemPrompt(event.target.value)} placeholder="留空则不发送系统消息" minHeight={98} countLimit={4000}/>
          </section>

          <section className="text-input-card options-card developer-options">
            <InputCardHeading icon={Settings2} title="生成参数"/>
            <div className="developer-parameter-grid">
              <NumberParameter label="temperature" value={temperature} onChange={setTemperature} min="0" max="1.99" hint="0 ≤ x < 2"/>
              <NumberParameter label="top_p" value={topP} onChange={setTopP} min="0.01" max="1" hint="0 < x ≤ 1"/>
              <NumberParameter label="max_tokens" value={maxTokens} onChange={setMaxTokens} min="1" max="131072" step="1" hint="模型相关"/>
              <label className="developer-parameter"><span><code>thinking</code><small>{thinkingSupport}</small></span><select value={thinking} onChange={(event) => setThinking(event.target.value)}>
                {thinkingSupport === "optional" ? <>
                  <option value="off">off（默认）· enable_thinking: false</option>
                  <option value="on">on · enable_thinking: true</option>
                </> : <option value="default">default · 不发送兼容字段</option>}
              </select></label>
            </div>
            {thinking === "on" && <NumberParameter label="thinking_budget" value={thinkingBudget} onChange={setThinkingBudget} min="1" max="131072" step="1" hint="tokens" placeholder="模型默认"/>}
          </section>

        </div>}
        </fieldset>
      </div>
      <footer className="video-submit-footer video-generation-submit">
        <button type="button" className="video-generation-primary" disabled={!prompt.trim() || sending || session.loading || Boolean(session.loadError)} onClick={submit}>
          {sending ? <LoaderCircle className="rotating" aria-hidden="true"/> : <Zap aria-hidden="true"/>}<span>{sending ? "正在生成…" : "开始生成"}</span>
        </button>
        <p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{prompt.trim() && !sending && <><span aria-hidden="true">·</span><CreditCost action="model.text.generate" details={{ model }}/></>}</p>
      </footer>
    </aside>
    </div>

    <section className="text-conversation-panel">
      <ModelResultHeader title="对话记录" summary={`${historyItems.length} 个对话`}>
        <RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser}/>
        <button className="danger" type="button" aria-label="删除对话" title="删除对话" disabled={!canDeleteConversation || sending || session.loading} onClick={() => setConfirmDelete(true)}><Trash2/><span className="model-action-label">删除对话</span></button>
        <button type="button" aria-label="新对话" title="新对话" onClick={newConversation}><Plus/><span className="model-action-label">新对话</span></button>
      </ModelResultHeader>

      <>
        {historyItems.length > 0 && <div className="text-history-strip">
          <span><Clock3/>对话记录</span>
          <div>{historyItems.map((item) => {
            const previewTitle = conversationPreviewTitle(item);
            return <button type="button" className={item.sessionKey === session.key || item.id === conversationId ? "active" : ""} aria-pressed={item.sessionKey === session.key || item.id === conversationId} key={item.id} onClick={() => item.local || item.running ? openLocalSession(item.sessionKey) : openConversation(item.id)}>
              <b title={previewTitle}>{previewTitle}</b>
              <small title={item.model || ""}>{item.running ? "正在生成 · " : item.failed ? "请求失败 · " : item.draft ? "未提交 · " : item.archiveWarning ? "尚未归档 · " : ""}{item.ownerDisplayName ? `${item.ownerDisplayName} · ` : ""}{item.model || "未知模型"}</small>
            </button>;
          })}</div>
        </div>}
        <div className="text-messages" ref={messageViewport}>
          {session.loading ? <div className="text-empty-state" role="status"><LoaderCircle className="rotating"/><p>正在读取所选对话…</p></div>
          : session.loadError ? <div className="text-empty-state" role="alert"><p>对话读取失败：{session.loadError}</p><button type="button" onClick={() => openConversation(conversationId)}>重新读取</button></div>
          : messages.length === 0 ? <div className="text-empty-state developer-empty">
            <div className="text-empty-icon"><MessageSquareText/></div>
            <h3>开始一次文本调用</h3>
            <p>输入用户消息，或使用下面的示例快速开始。</p>
            <button
              type="button"
              className="text-empty-quick-prompt"
              onClick={() => {
                setInputStage("basic");
                setPrompt(QUICK_PROMPTS[0]);
              }}
            >
              <Sparkles/>
              <span>{QUICK_PROMPTS[0]}</span>
              <ChevronRight/>
            </button>
          </div> : <div className="text-message-list">
            {messages.map((message, index) => <Message key={message.id || `${message.role}-${index}`} message={message}/>) }
            {sending && streamInfo.chunks === 0 && <div className="stream-waiting"><LoaderCircle className="rotating"/>等待首个 Token…</div>}
          </div>}
        </div>
      </>

      <footer className="text-workspace-footer developer-footer">
        <span><Database aria-hidden="true"/>{sending ? "结果将保存到原对话" : session.task?.archiveWarning ? "结果尚未归档，请保留当前页面" : conversationId && !session.loadError ? "对话已归档" : "新消息通过按钮提交"}</span>
        <b>{sending ? `Streaming · ${streamInfo.chunks} chunks` : model}</b>
      </footer>
    </section>
    <RecordDeleteDialog open={confirmDelete} type="conversation" recordId={conversationId} title={selectedConversation?.title || "当前对话"} onClose={() => setConfirmDelete(false)} onConfirm={removeConversation}/>
  </div>;
}
import { SquarePen } from "lucide-react";
