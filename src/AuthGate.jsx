import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowRight, LoaderCircle, LogIn, RotateCcw,
} from "lucide-react";
import {
  AUTH_SESSION_INVALID_EVENT, getAuthSession, loginWithPassword, logoutAuthSession,
} from "./api.js";

const INTERNAL_ACCESS_PASSWORD = "jingyu@ai";

const AVATAR_TONES = ["cobalt", "sky", "slate", "cyan", "indigo", "steel"];

function userInitials(name = "") {
  const clean = String(name).trim();
  if (!clean) return "?";
  if (/^[\x00-\x7F]+$/.test(clean)) {
    return clean.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join("").toUpperCase();
  }
  return clean.slice(-2);
}

function toneForUser(user) {
  const source = `${user?.id ?? user?.userId ?? ""}:${user?.name || ""}`;
  const score = Array.from(source).reduce((total, char) => total + char.charCodeAt(0), 0);
  return AVATAR_TONES[score % AVATAR_TONES.length];
}

function roleLabel(role) {
  return String(role).toLowerCase() === "admin" ? "管理员" : "成员";
}

function PasswordLogin({ busy, error, onLogin, onRetry }) {
  const [password, setPassword] = useState("");

  const submit = (event) => {
    event.preventDefault();
    if (password.trim()) onLogin(password);
  };

  return <div className="auth-screen">
    <div className="auth-ambient auth-ambient-one" />
    <div className="auth-ambient auth-ambient-two" />
    <form className="auth-panel" aria-labelledby="auth-title" onSubmit={submit}>
      <div className="auth-brand"><img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" /></div>
      <header className="auth-heading">
        <h1 id="auth-title">登录工作台</h1>
        <p>请输入访问密码以继续</p>
      </header>

      <label className="password-field">
        <span>访问密码</span>
        <input autoFocus type="password" value={password} onChange={event => setPassword(event.target.value)} placeholder="请输入密码" autoComplete="current-password" disabled={busy} />
      </label>

      {error && <div className="auth-error auth-error-block"><span>{error}</span><button type="button" onClick={onRetry}><RotateCcw />重试</button></div>}

      <button className="auth-submit" type="submit" disabled={!password.trim() || busy}>
        {busy ? <><LoaderCircle className="auth-spin" />正在验证</> : <><LogIn />登录<ArrowRight /></>}
      </button>
    </form>
  </div>;
}

function LoadingGate() {
  return <div className="auth-screen auth-loading"><div><img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" /><LoaderCircle className="auth-spin" /><span>正在确认登录状态（最多 12 秒）…</span></div></div>;
}

export function AuthGate({ children }) {
  const initialLoadStarted = useRef(false);
  const [state, setState] = useState({
    loading: true,
    busy: false,
    user: null,
    error: "",
  });

  const loadAuth = useCallback(async ({ showLoading = true } = {}) => {
    setState(current => ({ ...current, loading: showLoading, error: "" }));
    try {
      let sessionPayload = await getAuthSession();
      if (!sessionPayload?.authenticated) {
        sessionPayload = await loginWithPassword(INTERNAL_ACCESS_PASSWORD);
      }
      setState({
        loading: false,
        busy: false,
        user: sessionPayload?.authenticated ? sessionPayload.user : null,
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
      setState(current => ({ ...current, loading: false, busy: false, user: null, error: "会话已失效，请重新登录" }));
      loadAuth({ showLoading: false });
    };
    window.addEventListener(AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
    return () => window.removeEventListener(AUTH_SESSION_INVALID_EVENT, handleInvalidSession);
  }, [loadAuth]);

  const login = async (password) => {
    setState(current => ({ ...current, busy: true, error: "" }));
    try {
      const payload = await loginWithPassword(password);
      setState(current => ({ ...current, busy: false, user: payload?.user || null, error: "" }));
    } catch (loginError) {
      setState(current => ({ ...current, busy: false, error: loginError.message || "进入工作台失败" }));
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
        error: "",
      }));
    } catch (logoutError) {
      setState(current => ({ ...current, busy: false, error: logoutError.message || "退出登录失败" }));
    }
  };

  if (state.loading) return <LoadingGate />;
  if (!state.user) return <div className="auth-screen auth-loading"><div>
    <img src="./assets/whale-ai-logo.png" alt="鲸鱼 AI" />
    <span>{state.error || "正在连接本地服务…"}</span>
    <button className="auth-retry" type="button" onClick={() => loadAuth()} disabled={state.busy}><RotateCcw />重试</button>
  </div></div>;

  return children({ currentUser: state.user, switchIdentity: endSession, logout: endSession });
}

export { roleLabel as authRoleLabel, toneForUser as authToneForUser, userInitials as authUserInitials };
