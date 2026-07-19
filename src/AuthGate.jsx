import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight, Check, LoaderCircle, LogIn, Plus, RotateCcw, UserRoundPlus, X,
} from "lucide-react";
import {
  AUTH_SESSION_INVALID_EVENT, createAuthUser, getAuthSession, getAuthUsers, getDeviceId, loginAsUser, logoutAuthSession,
} from "./api.js";

const AVATAR_TONES = ["cobalt", "sky", "slate", "cyan", "indigo", "steel"];

function userId(user) {
  return String(user?.id ?? user?.userId ?? "");
}

function userInitials(name = "") {
  const clean = String(name).trim();
  if (!clean) return "?";
  if (/^[\x00-\x7F]+$/.test(clean)) {
    return clean.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  }
  return clean.slice(-2);
}

function toneForUser(user) {
  const source = `${userId(user)}:${user?.name || ""}`;
  const score = Array.from(source).reduce((total, char) => total + char.charCodeAt(0), 0);
  return AVATAR_TONES[score % AVATAR_TONES.length];
}

function roleLabel(role) {
  return String(role).toLowerCase() === "admin" ? "管理员" : "成员";
}

function payloadBoundUserId(payload) {
  const binding = payload?.deviceBinding;
  return String(
    payload?.boundUserId
    ?? binding?.userId
    ?? binding?.boundUserId
    ?? binding?.user?.id
    ?? "",
  );
}

function bindingState(sessionPayload, usersPayload) {
  const explicitBoundUserId = payloadBoundUserId(usersPayload) || payloadBoundUserId(sessionPayload);
  const hasBindingContract = [usersPayload, sessionPayload].some(payload => (
    payload && (
      Object.hasOwn(payload, "boundUserId")
      || Object.hasOwn(payload, "canCreateIdentity")
      || Object.hasOwn(payload, "deviceBinding")
    )
  ));
  const legacySuggestedUserId = String(sessionPayload?.suggestedUserId || "");
  const boundUserId = explicitBoundUserId || (!hasBindingContract ? legacySuggestedUserId : "");
  const canCreateIdentity = usersPayload?.canCreateIdentity
    ?? sessionPayload?.canCreateIdentity
    ?? !boundUserId;

  return {
    boundUserId,
    canCreateIdentity: Boolean(canCreateIdentity && !boundUserId),
    deviceBinding: usersPayload?.deviceBinding ?? sessionPayload?.deviceBinding ?? null,
  };
}

function IdentityChooser({ users, suggestedUserId, boundUserId, canCreateIdentity, deviceId, busy, error, onLogin, onCreate, onRetry }) {
  const [selectedId, setSelectedId] = useState("");
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState("");
  const [formError, setFormError] = useState("");

  const isSelectable = useCallback((user) => {
    const id = userId(user);
    if (canCreateIdentity && !boundUserId) return false;
    if (boundUserId && id !== String(boundUserId)) return false;
    return user?.selectable !== false;
  }, [boundUserId, canCreateIdentity]);

  const selectableUsers = useMemo(
    () => users.filter(isSelectable),
    [isSelectable, users],
  );

  useEffect(() => {
    const validSuggested = selectableUsers.some(user => userId(user) === String(suggestedUserId || ""));
    const validBound = selectableUsers.some(user => userId(user) === String(boundUserId || ""));
    setSelectedId(current => {
      if (selectableUsers.some(user => userId(user) === current)) return current;
      if (validBound) return String(boundUserId);
      if (validSuggested) return String(suggestedUserId);
      return selectableUsers[0] ? userId(selectableUsers[0]) : "";
    });
  }, [boundUserId, selectableUsers, suggestedUserId]);

  useEffect(() => {
    if (!canCreateIdentity) {
      setCreating(false);
      return;
    }
    if (!selectableUsers.length) setCreating(true);
  }, [canCreateIdentity, selectableUsers.length]);

  const selectedUser = useMemo(
    () => users.find(user => userId(user) === selectedId && isSelectable(user)) || null,
    [isSelectable, selectedId, users],
  );

  const submitCreate = async (event) => {
    event.preventDefault();
    const cleanName = name.trim();
    if (!cleanName) {
      setFormError("请输入身份名称");
      return;
    }
    setFormError("");
    try {
      const created = await onCreate(cleanName);
      if (created) {
        setSelectedId(userId(created));
        setName("");
        setCreating(false);
      }
    } catch (createError) {
      setFormError(createError.message || "创建身份失败");
    }
  };

  const normalizedDeviceId = String(deviceId || "");
  const shortDeviceId = normalizedDeviceId ? `${normalizedDeviceId.slice(0, 8)}…${normalizedDeviceId.slice(-6)}` : "正在识别";
  const needsIdentity = canCreateIdentity && !boundUserId;

  return <div className="auth-screen">
    <div className="auth-ambient auth-ambient-one" />
    <div className="auth-ambient auth-ambient-two" />
    <main className="auth-panel" aria-labelledby="auth-title">
      <div className="auth-brand"><img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" /></div>
      <header className="auth-heading">
        <h1 id="auth-title">{needsIdentity ? "创建本机身份" : "选择你的身份"}</h1>
        <p>{needsIdentity ? "当前设备尚未绑定身份，创建后即可进入。" : "请选择当前设备已绑定的身份。"}</p>
      </header>

      <section className={`identity-section ${creating ? "is-creating" : ""}`} aria-label="身份列表">
        {creating && <form className="identity-create" onSubmit={submitCreate}>
          <div>
            <span><UserRoundPlus />新建身份</span>
            <button type="button" aria-label="取消创建" onClick={() => { setCreating(false); setFormError(""); }}><X /></button>
          </div>
          <label>
            <span>身份名称</span>
            <input autoFocus value={name} maxLength={24} placeholder="例如：小林" onChange={event => setName(event.target.value)} disabled={busy} />
          </label>
          {formError && <p className="auth-error">{formError}</p>}
          <button className="identity-create-submit" type="submit" disabled={busy || !name.trim()}>
            {busy ? <LoaderCircle className="auth-spin" /> : <Plus />}创建并绑定本机
          </button>
        </form>}

        <div className="identity-list">
          {canCreateIdentity && !creating && <button className="identity-option identity-add" type="button" onClick={() => { setCreating(true); setFormError(""); }} disabled={busy}>
            <span className="identity-avatar"><Plus /></span>
            <b>创建身份</b>
            <small>绑定到本机</small>
          </button>}
          {users.map(user => {
            const id = userId(user);
            const selected = id === selectedId;
            const selectable = isSelectable(user);
            const isBound = id === String(boundUserId || "");
            return <button
              className={`identity-option ${selected ? "is-selected" : ""} ${selectable ? "" : "is-unavailable"}`}
              type="button"
              key={id}
              aria-pressed={selected}
              aria-label={`${user.name}，${selectable ? "可选择" : "不可选择"}`}
              title={selectable ? `${user.name} · 本机身份` : `${user.name} · 当前设备不可使用`}
              onClick={() => selectable && setSelectedId(id)}
              disabled={busy || !selectable}
            >
              <span className={`identity-avatar tone-${toneForUser(user)}`}>{userInitials(user.name)}</span>
              <b>{user.name}</b>
              <small>{roleLabel(user.role)}</small>
              {(isBound || !selectable) && <em>{isBound ? "本机身份" : "不可选择"}</em>}
              {selected && <i><Check /></i>}
            </button>;
          })}
        </div>

        {!needsIdentity && !selectableUsers.length && <p className="auth-binding-error">当前设备的绑定身份暂不可用，请联系管理员。</p>}
      </section>

      {error && <div className="auth-error auth-error-block"><span>{error}</span><button type="button" onClick={onRetry}><RotateCcw />重试</button></div>}

      <button className="auth-submit" type="button" disabled={!selectedUser || busy} onClick={() => selectedUser && onLogin(selectedUser)}>
        {busy ? <><LoaderCircle className="auth-spin" />正在进入</> : <><LogIn />以 {selectedUser?.name || "本机身份"} 进入<ArrowRight /></>}
      </button>

      <footer title={deviceId || undefined}>本机标识（应用生成） {shortDeviceId}</footer>
    </main>
  </div>;
}

function LoadingGate() {
  return <div className="auth-screen auth-loading"><div><img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" /><LoaderCircle className="auth-spin" /><span>正在确认本机身份…</span></div></div>;
}

export function AuthGate({ children }) {
  const initialLoadStarted = useRef(false);
  const [state, setState] = useState({
    loading: true,
    busy: false,
    user: null,
    users: [],
    suggestedUserId: "",
    boundUserId: "",
    canCreateIdentity: false,
    deviceBinding: null,
    deviceId: getDeviceId(),
    error: "",
  });

  const loadAuth = useCallback(async ({ showLoading = true } = {}) => {
    setState(current => ({ ...current, loading: showLoading, error: "" }));
    try {
      // Establish the server-issued device cookie before asking for the roster.
      // Two parallel first-load requests could otherwise be assigned different cookies.
      const sessionPayload = await getAuthSession();
      const usersPayload = await getAuthUsers();
      const binding = bindingState(sessionPayload, usersPayload);
      setState({
        loading: false,
        busy: false,
        user: sessionPayload?.authenticated ? sessionPayload.user : null,
        users: Array.isArray(usersPayload?.users) ? usersPayload.users : [],
        suggestedUserId: sessionPayload?.suggestedUserId || "",
        ...binding,
        deviceId: sessionPayload?.device?.id || getDeviceId(),
        error: "",
      });
    } catch (loadError) {
      setState(current => ({ ...current, loading: false, busy: false, user: null, error: loadError.message || "身份服务暂时不可用" }));
    }
  }, []);

  useEffect(() => {
    if (initialLoadStarted.current) return;
    initialLoadStarted.current = true;
    loadAuth();
  }, [loadAuth]);

  useEffect(() => {
    const handleInvalidSession = () => {
      setState(current => ({ ...current, loading: false, busy: false, user: null, error: "会话已失效，请重新选择身份" }));
      loadAuth({ showLoading: false });
    };
    window.addEventListener(AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
    return () => window.removeEventListener(AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
  }, [loadAuth]);

  const login = async (user) => {
    setState(current => ({ ...current, busy: true, error: "" }));
    try {
      const payload = await loginAsUser(userId(user));
      setState(current => ({ ...current, busy: false, user: payload?.user || user, error: "" }));
    } catch (loginError) {
      setState(current => ({ ...current, busy: false, error: loginError.message || "进入工作台失败" }));
    }
  };

  const createUser = async (name) => {
    setState(current => ({ ...current, busy: true, error: "" }));
    try {
      const payload = await createAuthUser(name);
      const created = payload?.user;
      if (!created) throw new Error("身份已创建，但服务未返回身份信息");
      const nextBoundUserId = payloadBoundUserId(payload) || userId(created);
      const boundCreated = { ...created, selectable: true };
      setState(current => ({
        ...current,
        busy: false,
        users: current.users.some(user => userId(user) === userId(created))
          ? current.users.map(user => ({ ...user, selectable: userId(user) === nextBoundUserId }))
          : [...current.users.map(user => ({ ...user, selectable: false })), boundCreated],
        boundUserId: nextBoundUserId,
        canCreateIdentity: false,
        deviceBinding: payload?.deviceBinding ?? current.deviceBinding,
        user: payload?.authenticated ? (payload.user || created) : current.user,
        error: "",
      }));
      return boundCreated;
    } catch (createError) {
      setState(current => ({ ...current, busy: false }));
      throw createError;
    }
  };

  const endSession = async () => {
    setState(current => ({ ...current, busy: true, error: "" }));
    try {
      const payload = await logoutAuthSession();
      setState(current => ({
        ...current,
        busy: false,
        user: null,
        suggestedUserId: payload?.suggestedUserId || userId(current.user),
        boundUserId: payloadBoundUserId(payload) || current.boundUserId,
        canCreateIdentity: payload?.canCreateIdentity ?? current.canCreateIdentity,
        deviceBinding: payload?.deviceBinding ?? current.deviceBinding,
        error: "",
      }));
    } catch (logoutError) {
      setState(current => ({ ...current, busy: false, error: logoutError.message || "退出登录失败" }));
    }
  };

  if (state.loading) return <LoadingGate />;
  if (!state.user) return <IdentityChooser
    users={state.users}
    suggestedUserId={state.suggestedUserId}
    boundUserId={state.boundUserId}
    canCreateIdentity={state.canCreateIdentity}
    deviceId={state.deviceId}
    busy={state.busy}
    error={state.error}
    onLogin={login}
    onCreate={createUser}
    onRetry={loadAuth}
  />;

  return children({ currentUser: state.user, switchIdentity: endSession, logout: endSession });
}

export { roleLabel as authRoleLabel, toneForUser as authToneForUser, userInitials as authUserInitials };
