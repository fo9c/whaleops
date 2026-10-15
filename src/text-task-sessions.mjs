// A response belongs to the session that submitted it, independent of the
// selected view. Only IDs confirmed by `done` are sent back as conversation IDs.
export function createTextTaskSessions(initialKey, initialDraft = {}, restoredConversationId = null) {
  const sessions = new Map();
  let selectedKey = initialKey;

  function create(key, draft = {}, conversationId = null) {
    const session = {
      key, conversationId, conversation: null, messages: [], draft: { ...draft },
      task: null, revision: 0, loadToken: 0, loading: false, loadError: null,
      submitted: false, scope: "user", title: "未命名对话",
    };
    sessions.set(key, session);
    return session;
  }
  const initial = create(initialKey, initialDraft, restoredConversationId);
  initial.loading = Boolean(restoredConversationId);
  initial.restoredDraft = Boolean(restoredConversationId);

  function taskSession(task) {
    const session = sessions.get(task.sessionKey);
    return session?.task?.id === task.id ? session : null;
  }

  return {
    current: () => sessions.get(selectedKey),
    get: (key) => sessions.get(key),
    saveDraft(key, draft) {
      const session = sessions.get(key);
      if (session) session.draft = { ...draft };
    },
    detachArchive(key) {
      const session = sessions.get(key);
      if (!session || session.task?.status === "running") return false;
      session.conversationId = null;
      session.loading = false;
      session.loadError = null;
      return true;
    },
    select(key) {
      if (!sessions.has(key)) return null;
      selectedKey = key;
      return sessions.get(key);
    },
    newSession(key, draft) {
      create(key, draft);
      selectedKey = key;
      return sessions.get(key);
    },
    beginLoad(conversationId, key, scope) {
      const session = [...sessions.values()].find(item => item.conversationId === conversationId)
        || create(key, {}, conversationId);
      selectedKey = session.key;
      if (session.task?.status === "running") return { session, ticket: null };
      session.loading = true;
      session.loadError = null;
      session.scope = scope;
      const ticket = { sessionKey: session.key, token: ++session.loadToken, revision: session.revision };
      return { session, ticket };
    },
    applyLoad(ticket, conversation, draft) {
      const session = sessions.get(ticket.sessionKey);
      if (!session || session.loadToken !== ticket.token || session.revision !== ticket.revision || session.task?.status === "running") return null;
      const previouslyLoaded = Boolean(session.conversation);
      session.conversation = conversation;
      session.messages = conversation.messages || [];
      // Keep an existing unsent draft when revisiting a conversation.
      session.draft = previouslyLoaded || session.restoredDraft ? { ...draft, ...session.draft }
        : { ...session.draft, ...draft, prompt: session.draft.prompt || "", attachments: session.draft.attachments || [] };
      session.title = conversation.title || session.title;
      session.loading = false;
      session.loadError = null;
      session.revision += 1;
      return session;
    },
    failLoad(ticket, error) {
      const session = sessions.get(ticket.sessionKey);
      if (!session || session.loadToken !== ticket.token || session.revision !== ticket.revision) return null;
      session.loading = false;
      session.loadError = error;
      return session;
    },
    beginTask(key, { id, streamMessageId, body, startedAt, createdAt }) {
      const session = sessions.get(key);
      if (!session || session.loading || session.loadError || session.task?.status === "running") return null;
      const snapshot = structuredClone({ ...body, conversationId: session.conversationId });
      const task = {
        id, sessionKey: key, streamMessageId, body: snapshot, startedAt,
        status: "running", chunks: 0, firstTokenMs: null, archiveWarning: null,
      };
      session.task = task;
      session.submitted = true;
      if (!session.conversation) session.title = snapshot.prompt;
      session.messages = [...session.messages, {
        id: `${id}-user`, role: "user", content: snapshot.prompt, createdAt,
        attachments: snapshot.attachments.map(({ name, type, size, kind }) => ({ name, type, size, kind })),
      }, { id: streamMessageId, role: "assistant", content: "", pending: true, createdAt }];
      session.draft = { ...session.draft, prompt: "", attachments: [] };
      session.revision += 1;
      return task;
    },
    delta(task, content, now) {
      const session = taskSession(task);
      if (!session || task.status !== "running") return false;
      task.chunks += 1;
      task.firstTokenMs ??= Math.round(now - task.startedAt);
      session.messages = session.messages.map(item => item.id === task.streamMessageId
        ? { ...item, content: item.content + content } : item);
      session.revision += 1;
      return true;
    },
    complete(task, data) {
      const session = taskSession(task);
      if (!session || task.status !== "running") return false;
      session.conversationId = data.conversationId || session.conversationId;
      session.messages = session.messages.map(item => item.id === task.streamMessageId ? data.message : item);
      task.archiveWarning = data.archiveWarning || (!data.conversationId ? "结果尚未归档" : null);
      task.status = "complete";
      session.revision += 1;
      return true;
    },
    fail(task, error) {
      const session = taskSession(task);
      if (!session || task.status !== "running") return false;
      session.messages = session.messages.map(item => item.id === task.streamMessageId
        ? { ...item, pending: false, failed: true, content: `请求失败：${error}` } : item);
      task.status = "failed";
      session.revision += 1;
      return true;
    },
    remove(key) {
      if (sessions.get(key)?.task?.status === "running") return false;
      return sessions.delete(key);
    },
    history(remote, scope = "user") {
      const items = remote.map(item => ({ ...item, sessionKey: [...sessions.values()].find(session => session.conversationId === item.id)?.key }));
      for (const session of sessions.values()) {
        const hasDraft = Boolean(session.draft.prompt?.trim() || session.draft.attachments?.length);
        if (!session.submitted && !hasDraft) continue;
        const index = items.findIndex(item => item.id === session.conversationId);
        const running = session.task?.status === "running";
        if (index >= 0) {
          session.listed = true;
          items[index] = { ...items[index], running };
        } else if ((!session.listed || running || !session.conversationId) && (scope === "all" || session.scope === scope)) items.unshift({
          id: session.conversationId || session.key, sessionKey: session.key,
          title: session.submitted ? session.title : session.draft.prompt || "素材草稿", model: session.task?.body.model || session.draft.model,
          running, local: !session.conversationId, failed: session.task?.status === "failed",
          draft: !session.submitted,
          archiveWarning: session.task?.archiveWarning,
        });
      }
      return items;
    },
  };
}
