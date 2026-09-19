import { useEffect, useRef, useState } from "react";
import ReactMarkdown from "react-markdown";
import remarkGfm from "remark-gfm";
import {
  Activity,
  Bot,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Clock3,
  Code2,
  Database,
  FileText,
  Image as ImageIcon,
  LoaderCircle,
  MessageSquareText,
  Paperclip,
  Plus,
  RefreshCw,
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
import { CreditCost } from "./credit-preview.jsx";
import { PromptEditor } from "./PromptEditor.jsx";
import { ModelResultHeader } from "./ModelResultHeader.jsx";
import { VideoWorkspaceHeading } from "./VideoWorkspaceHeading.jsx";
import { InputCardHeading } from "./InputCardHeading.jsx";
import { RecordSourceBadge, RecordSourceFilter } from "./RecordSource.jsx";
import RecordDeleteDialog from "./RecordDeleteDialog.jsx";

const FALLBACK_MODELS = [
  { id: "qwen3.8-flash", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
  { id: "qwen3.8-max", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
  { id: "qwen3.8-27b", ownedBy: "system", capabilities: { chat: true, thinking: "optional", vision: false } },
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
  { id: "qwen3.8-27b", name: "均衡文本", description: "较强文字能力，同时兼顾延迟与调用成本", badge: "均衡", categories: ["quality", "value"] },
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
  return <article className={`text-message ${assistant ? "assistant" : "user"}`}>
    <span className="text-message-avatar">{assistant ? <Bot/> : <UserRound/>}</span>
    <div>
      <header><b>{assistant ? "Assistant" : "User"}</b><small>{message.time || "刚刚"}</small></header>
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
    <input type="number" value={value} min={min} max={max} step={step} placeholder={placeholder} onChange={(event) => onChange(event.target.value)}/>
  </label>;
}

export function TextWorkspace({ currentUser, notify, openSettings }) {
  const [savedSession] = useState(() => readTextSession(currentUser?.id));
  const [systemPrompt, setSystemPrompt] = useState(savedSession.systemPrompt ?? DEFAULT_SYSTEM_MESSAGE);
  const [prompt, setPrompt] = useState(savedSession.prompt || "");
  const [attachments, setAttachments] = useState([]);
  const [provider, setProvider] = useState(null);
  const [models, setModels] = useState(FALLBACK_MODELS);
  const [modelsLoading, setModelsLoading] = useState(false);
  const [model, setModel] = useState(savedSession.model || "qwen3.8-flash");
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
  const [messages, setMessages] = useState([]);
  const [conversations, setConversations] = useState([]);
  const [sourceScope, setSourceScope] = useState("direct");
  const sourceScopeRef = useRef(sourceScope);
  sourceScopeRef.current = sourceScope;
  const [activeConversation, setActiveConversation] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const historyRequestSequence = useRef(0);
  const restoredSession = useRef(false);
  const [conversationId, setConversationId] = useState(savedSession.conversationId || null);
  const [sending, setSending] = useState(false);
  const selectedConversation = conversationId ? conversations.find(item => item.id === conversationId) || activeConversation : null;
  const canDeleteConversation = Boolean(selectedConversation);
  const [dragging, setDragging] = useState(false);
  const [streamInfo, setStreamInfo] = useState({ chunks: 0, firstTokenMs: null });
  const fileInput = useRef(null);
  const modelMenuRoot = useRef(null);
  const messageViewport = useRef(null);
  const requestStartedAt = useRef(null);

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
    getProvider().then((providerData) => {
      setProvider(providerData);
      setModel(savedSession.model || providerData.defaultModel || "qwen3.8-flash");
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
      else if (savedSession.conversationId) setConversationId(null);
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
    viewport.scrollTo({ top: viewport.scrollHeight, behavior: "smooth" });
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

  async function addFiles(fileList) {
    const incoming = [...fileList].slice(0, Math.max(0, 6 - attachments.length));
    const next = [];
    let totalSize = attachments.reduce((sum, file) => sum + file.size, 0);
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
      const data = await readFile(file);
      next.push({
        id: createClientId(),
        name: file.name,
        type: file.type || "text/plain",
        size: file.size,
        kind: isImage ? "image" : "text",
        ...(isImage ? { dataUrl: data } : { content: data }),
      });
      totalSize += file.size;
    }
    setAttachments((items) => [...items, ...next]);
    if (next.length) notify(`已加入 ${next.length} 个素材`);
  }

  async function submit() {
    if (!prompt.trim() || sending) return;
    if (!provider?.hasApiKey) {
      notify("请先在设置中配置服务商 API Key");
      openSettings();
      return;
    }

    const displayPrompt = prompt;
    const currentAttachments = attachments;
    const streamMessageId = createClientId("stream-");
    const history = messages.filter((item) => !item.pending).map(({ role, content }) => ({ role, content }));
    const userMessage = {
      role: "user",
      content: displayPrompt,
      attachments: currentAttachments.map(({ name, type, size, kind }) => ({ name, type, size, kind })),
    };
    setMessages((items) => [...items, userMessage, { id: streamMessageId, role: "assistant", content: "", pending: true }]);
    setPrompt("");
    setAttachments([]);
    setSending(true);
    setStreamInfo({ chunks: 0, firstTokenMs: null });
    requestStartedAt.current = performance.now();

    const body = {
      conversationId,
      systemPrompt,
      prompt: displayPrompt,
      attachments: currentAttachments,
      model,
      temperature,
      topP,
      maxTokens,
      thinking,
      thinkingBudget,
      presencePenalty,
      frequencyPenalty,
      seed,
      responseFormat,
      stop: stop.split(",").map((item) => item.trim()).filter(Boolean),
      history,
    };

    try {
      await streamApiRequest("/api/chat/stream", body, (event, data) => {
        if (event === "delta") {
          setStreamInfo((current) => ({
            chunks: current.chunks + 1,
            firstTokenMs: current.firstTokenMs ?? Math.round(performance.now() - requestStartedAt.current),
          }));
          setMessages((items) => items.map((item) => item.id === streamMessageId
            ? { ...item, content: item.content + data.content }
            : item));
        }
        if (event === "done") {
          setConversationId(data.conversationId);
          setMessages((items) => items.map((item) => item.id === streamMessageId ? data.message : item));
        }
      });
      await refreshConversations();
      notify("流式调用完成，消息与运行指标已写入 SQLite");
    } catch (error) {
      setMessages((items) => items.map((item) => item.id === streamMessageId
        ? { ...item, pending: false, content: `请求失败：${error.message}` }
        : item));
      notify(error.message);
    } finally {
      setSending(false);
    }
  }

  async function openConversation(id) {
    try {
      const conversation = await apiRequest(`/api/conversations/${encodeURIComponent(id)}`);
      setActiveConversation(conversation);
      setConversationId(id);
      setMessages(conversation.messages);
      setModel(conversation.model);
      setSystemPrompt(conversation.systemPrompt ?? "");
      const run = conversation.runs?.at(-1);
      const parameters = run?.parameters || {};
      setTemperature(parameters.temperature?.toString() ?? "");
      setTopP(parameters.top_p?.toString() ?? "");
      setMaxTokens(parameters.max_tokens?.toString() ?? "");
      setPresencePenalty(parameters.presence_penalty?.toString() ?? "");
      setFrequencyPenalty(parameters.frequency_penalty?.toString() ?? "");
      setSeed(parameters.seed?.toString() ?? "");
      setResponseFormat(parameters.response_format?.type === "json_object" ? "json_object" : "text");
      setStop(Array.isArray(parameters.stop) ? parameters.stop.join(", ") : parameters.stop || "");
      setThinking(parameters.enable_thinking === true ? "on" : parameters.enable_thinking === false ? "off" : "default");
      setThinkingBudget(parameters.thinking_budget?.toString() ?? "");
    } catch (error) {
      notify(error.message);
    }
  }

  function newConversation() {
    setConversationId(null);
    setActiveConversation(null);
    setSystemPrompt(DEFAULT_SYSTEM_MESSAGE);
    setMessages([]);
    setPrompt("");
    setAttachments([]);
    setTemperature("");
    setTopP("");
    setMaxTokens("");
    setPresencePenalty("");
    setFrequencyPenalty("");
    setSeed("");
    setResponseFormat("text");
    setStop("");
    setThinking(thinkingSupport === "optional" ? "off" : "default");
    setThinkingBudget("");
  }

  async function removeConversation({ deleteLocalFiles }) {
    if (!conversationId || !canDeleteConversation) return;
    await apiRequest(`/api/conversations/${encodeURIComponent(conversationId)}`, { method: "DELETE", body: JSON.stringify({ deleteLocalFiles }) });
    historyRequestSequence.current += 1;
    newConversation();
    setConfirmDelete(false);
    setConversations((items) => items.filter((item) => item.id !== conversationId));
    notify("对话已删除，账单与审计保留，不自动退款");
  }

  return <div className="text-tool-layout developer-playground model-tool-workspace">
    <div className="model-create-column">
      <VideoWorkspaceHeading as="header" intro icon={MessageSquareText} title="文本模型调用" description="输入需求，生成与续写文字内容"/>
    <aside className="text-input-panel">
      <nav className="text-input-stage-tabs" aria-label="输入配置阶段">
        <button type="button" className={inputStage === "basic" ? "active" : ""} onClick={() => setInputStage("basic")}><span>1</span>基础参数</button>
        <button type="button" className={inputStage === "advanced" ? "active" : ""} onClick={() => setInputStage("advanced")}><span>2</span>高级参数</button>
      </nav>
      <div className="text-input-scroll">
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
            <input ref={fileInput} className="sr-only" type="file" multiple accept="image/*,.txt,.md,.csv,.json" onChange={(event) => addFiles(event.target.files)}/>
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
              onKeyDown={(event) => {
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") submit();
              }}
              placeholder="输入要直接发送给模型的问题或测试内容…"
              minHeight={150}
              countLimit={8000}
            />
          </section>

        </div>}

        {inputStage === "advanced" && <div className="text-stage-content" key="advanced">
          <section className="text-input-card options-card developer-options model-card curated-model-card" ref={modelMenuRoot}>
            <InputCardHeading icon={Bot} title="模型" actions={<button className="model-refresh-button" type="button" onClick={() => refreshModels()} aria-label="刷新模型目录">{modelsLoading ? <LoaderCircle className="rotating"/> : <RefreshCw/>}</button>}/>
            <div className="text-model-selector">
              <span className="text-model-field-label"><b>精选模型</b><small>从 {models.length} 个目录型号中筛选</small></span>
              <button type="button" className="text-model-popover-trigger" aria-haspopup="menu" aria-expanded={modelMenuOpen} onClick={() => setModelMenuOpen((open) => !open)}>
                <span><b>{selectedRecommendation.name}<em>{selectedRecommendation.badge}</em></b><small>{model}</small></span><ChevronDown/>
              </button>
              {modelMenuOpen && <div className="text-model-menu" role="menu" aria-label="选择推荐文本模型">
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
            <div className="model-capability-row">
              <span><Activity/>{curatedModels.length} 个精选</span>
              <span className={thinkingSupport === "optional" ? "supported" : ""}>Thinking · {thinkingSupport === "optional" ? "支持" : thinkingSupport === "unsupported" ? "不支持" : "未声明"}</span>
              {selectedModel?.capabilities?.vision && <span className="supported">可识别图像</span>}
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

          <section className="text-input-card options-card developer-options">
            <InputCardHeading icon={Code2} title="高级兼容参数"/>
            <div className="developer-parameter-grid">
              <NumberParameter label="presence_penalty" value={presencePenalty} onChange={setPresencePenalty} min="-2" max="2" hint="部分 Qwen"/>
              <NumberParameter label="frequency_penalty" value={frequencyPenalty} onChange={setFrequencyPenalty} min="-2" max="2" hint="兼容扩展"/>
              <NumberParameter label="seed" value={seed} onChange={setSeed} min="0" max="9007199254740991" step="1" hint="best effort"/>
              <label className="developer-parameter"><span><code>response_format</code><small>模型相关</small></span><select value={responseFormat} onChange={(event) => setResponseFormat(event.target.value)}><option value="text">default · 不发送</option><option value="json_object">json_object</option></select></label>
            </div>
            <label className="stop-field"><span><code>stop</code><small>逗号分隔，最多 4 个</small></span><input value={stop} onChange={(event) => setStop(event.target.value)} placeholder="END, ###"/></label>
          </section>
          <section className="text-input-card parameter-guide-card">
            <InputCardHeading icon={CircleHelp} title="调用规则"/>
            <div className="parameter-compatibility-note"><CircleHelp/><span>{thinkingSupport === "optional" ? "当前模型默认明确发送 enable_thinking: false；只有手动切换为 on 才会启用思考。" : "当前模型未确认支持 Thinking，因此完全不发送相关字段，避免兼容性错误。"} 其他留空参数也不会出现在请求中。</span></div>
          </section>
          <section className="text-input-card parameter-guide-card">
            <InputCardHeading icon={FileText} title="参数说明"/>
            <div className="parameter-reference">
              <p><code>temperature / top_p</code><span>都控制随机性，通常只调其中一个；留空时由当前模型决定默认值。</span></p>
              <p><code>max_tokens</code><span>只限制最大输出，实际可用上限取决于模型。</span></p>
              <p><code>presence_penalty</code><span>降低整段内容的重复，百炼仅对部分千问模型明确支持。</span></p>
              <p><code>frequency_penalty / response_format</code><span>作为 OpenAI 兼容扩展保留，默认省略；模型不支持时上游会直接返回错误。</span></p>
              <p><code>seed / stop</code><span>seed 只提供尽力复现；stop 在生成指定字符串前停止。</span></p>
              <a href="https://help.aliyun.com/zh/model-studio/compatibility-of-openai-with-dashscope" target="_blank" rel="noreferrer">查看百炼 OpenAI Chat 官方参数文档</a>
            </div>
          </section>
        </div>}
      </div>
      <footer className="video-submit-footer video-generation-submit">
        <button type="button" className="video-generation-primary" disabled={!prompt.trim() || sending} onClick={submit}>
          {sending ? <LoaderCircle className="rotating"/> : <Zap/>}<span>{sending ? "正在生成" : "开始生成"}</span>
        </button>
        <p className="video-generation-caption"><i aria-hidden="true"/><span>鲸鱼AI</span>{prompt.trim() && !sending && <><span aria-hidden="true">·</span><CreditCost action="model.text.generate" details={{ model }}/></>}</p>
      </footer>
    </aside>
    </div>

    <section className="text-conversation-panel">
      <ModelResultHeader title="对话记录" summary={`${conversations.length} 个对话`}>
        <RecordSourceFilter value={sourceScope} onChange={setSourceScope} currentUser={currentUser} disabled={sending}/>
        <button className="danger" type="button" aria-label="删除对话" title="删除对话" disabled={!canDeleteConversation || sending} onClick={() => setConfirmDelete(true)}><Trash2/><span className="model-action-label">删除对话</span></button>
        <button type="button" aria-label="新对话" title="新对话" onClick={newConversation}><Plus/><span className="model-action-label">新对话</span></button>
      </ModelResultHeader>

      <>
        {conversations.length > 0 && <div className="text-history-strip">
          <span><Clock3/>对话记录</span>
          <div>{conversations.map((item) => {
            const previewTitle = conversationPreviewTitle(item);
            return <button type="button" className={item.id === conversationId ? "active" : ""} key={item.id} onClick={() => openConversation(item.id)}>
              <b title={previewTitle}>{previewTitle}</b>
              <small title={item.model || ""}>{item.ownerDisplayName ? `${item.ownerDisplayName} · ` : ""}{item.model || "未知模型"}</small>
              <RecordSourceBadge record={item}/>
            </button>;
          })}</div>
        </div>}
        <div className="text-messages" ref={messageViewport}>
          {selectedConversation && <RecordSourceBadge record={selectedConversation} link/>}
          {messages.length === 0 ? <div className="text-empty-state developer-empty">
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
        <span><Database/>SQLite 已持久化 · conversations / messages / model_runs</span>
        <b>{sending ? `Streaming · ${streamInfo.chunks} chunks` : model}</b>
      </footer>
    </section>
    <RecordDeleteDialog open={confirmDelete} type="conversation" recordId={conversationId} title={selectedConversation?.title || "当前对话"} onClose={() => setConfirmDelete(false)} onConfirm={removeConversation}/>
  </div>;
}
import { SquarePen } from "lucide-react";
