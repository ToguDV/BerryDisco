import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, LoaderCircle } from 'lucide-react';
import type { ConnectResult } from '@berrydisco/contracts';
import { readDevCredentials } from '../lib/dev-credentials';
import { errorMessage } from '../lib/errors';
import { hostOf } from '../lib/format';
import { useSessionState } from '../lib/session';
import { Button, Field } from '../components/ui';

type Step = 'connect' | 'credentials';
type CheckState =
  | { kind: 'idle' }
  | { kind: 'checking' }
  | { kind: 'ok'; result: ConnectResult }
  | { kind: 'error'; message: string };

export function GateScreen(): ReactNode {
  const session = useSessionState();
  const queryClient = useQueryClient();
  // A dev build arrives with all three fields written and, once the effect below has run, already
  // signed in (`lib/dev-credentials.ts` says when the values exist at all).
  const dev = useMemo(() => readDevCredentials(), []);
  const [step, setStep] = useState<Step>(session?.serverUrl ? 'credentials' : 'connect');
  const [serverUrl, setServerUrl] = useState(
    session?.serverUrl ?? dev?.serverUrl ?? 'http://localhost:8080',
  );
  const [check, setCheck] = useState<CheckState>({ kind: 'idle' });
  const [email, setEmail] = useState(dev?.email ?? '');
  const [password, setPassword] = useState(dev?.password ?? '');
  const [loginError, setLoginError] = useState<string | null>(null);
  const [loginBusy, setLoginBusy] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const inFlight = useRef<{ key: string; promise: Promise<ConnectResult | null> } | null>(null);
  const checkSeq = useRef(0);

  const verify = (value: string): Promise<ConnectResult | null> => {
    const trimmed = value.trim();
    if (!trimmed) return Promise.resolve(null);
    if (inFlight.current?.key === trimmed) return inFlight.current.promise;
    const seq = ++checkSeq.current;
    setCheck({ kind: 'checking' });
    const promise = (async (): Promise<ConnectResult | null> => {
      const result = await window.berry.session.connect({ serverUrl: trimmed });
      if (seq !== checkSeq.current) return result.ok ? result.value : null;
      if (!result.ok) {
        setCheck({ kind: 'error', message: errorMessage(result.error.code) });
        return null;
      }
      setServerUrl(result.value.serverUrl);
      setCheck({ kind: 'ok', result: result.value });
      return result.value;
    })().finally(() => {
      if (inFlight.current?.key === trimmed) inFlight.current = null;
    });
    inFlight.current = { key: trimmed, promise };
    return promise;
  };

  const onConnect = async (): Promise<void> => {
    setConnecting(true);
    try {
      const verified = await verify(serverUrl);
      if (!verified) return;
      setStep('credentials');
      setPassword('');
      setLoginError(null);
    } finally {
      setConnecting(false);
    }
  };

  /**
   * The one sign-in path: the form's submit, and the dev auto-sign-in below. Two copies of
   * `session.login` would be two places to keep the cache clear and the error line in step.
   */
  const signInWith = async (url: string, who: string, secret: string): Promise<void> => {
    setLoginError(null);
    if (!who.trim() || !secret) {
      setLoginError(errorMessage('validation_failed'));
      return;
    }
    setLoginBusy(true);
    const result = await window.berry.session.login({
      serverUrl: url,
      email: who.trim(),
      password: secret,
    });
    setLoginBusy(false);
    if (!result.ok) {
      setLoginError(errorMessage(result.error.code));
      return;
    }
    // Keep the session query in the cache and set it directly: clearing the cache first
    // removes the active observer's query and lets its `session.get()` refetch race the
    // login result (the browser then stayed on Sign in when the mock/get answered unsigned).
    queryClient.setQueryData(['session'], result.value);
    queryClient.removeQueries({
      predicate: (candidate) => candidate.queryKey[0] !== 'session',
    });
  };

  const onLogin = async (): Promise<void> => {
    await signInWith(serverUrl, email, password);
  };

  // Dev builds only: check the `.env` server and sign the `.env` account in, once per launch, so
  // a cold start lands in the library with no taps. A refused check or refused credentials stops
  // here: the gate is already prefilled, and one failed attempt is not retried.
  const autoAttempted = useRef(false);
  useEffect(() => {
    if (!dev || autoAttempted.current) return;
    autoAttempted.current = true;
    void (async () => {
      const verified = await verify(dev.serverUrl);
      if (!verified) return;
      setStep('credentials');
      await signInWith(verified.serverUrl, dev.email, dev.password);
    })();
    // `verify` and `signInWith` are re-created per render and only touch state, so `dev` is the
    // only input that matters (this repo runs no `react-hooks/exhaustive-deps` rule).
  }, [dev]);

  const onBlurServer = (): void => {
    if (step === 'connect' && serverUrl.trim()) void verify(serverUrl);
  };

  return (
    <div className="gate">
      <main className="gate-card" aria-label="Connect">
        <div className="gate-brand">
          <span className="brand-mark" aria-hidden>
            <svg viewBox="0 0 24 24" fill="none">
              <circle cx="12" cy="12" r="8" stroke="currentColor" strokeWidth="1.8" />
              <circle cx="12" cy="12" r="2.2" fill="currentColor" />
              <path d="M12 4v2.4M20 12h-2.4" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
            </svg>
          </span>
          <span className="gate-brand-name">BerryDisco</span>
        </div>

        {step === 'connect' ? (
          <form
            className="gate-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onConnect();
            }}
          >
            <span className="eyebrow-sm gate-eyebrow">
              <span className="num">SERVER</span>
            </span>
            <h1 className="t-title-lg">Connect</h1>
            <Field label="Server">
              <input
                type="url"
                inputMode="url"
                autoFocus
                spellCheck={false}
                autoComplete="url"
                value={serverUrl}
                onChange={(event) => setServerUrl(event.target.value)}
                onBlur={onBlurServer}
              />
            </Field>
            {check.kind === 'checking' ? (
              <p className="status-line">
                <LoaderCircle className="icon-sm spin" aria-hidden />
                Checking…
              </p>
            ) : null}
            {check.kind === 'ok' ? (
              <p className="status-line is-ok">
                <Check className="icon-sm" aria-hidden />
                Reachable · BerryDisco {check.result.health.version}
              </p>
            ) : null}
            {check.kind === 'error' ? (
              <div className="status-line is-error" role="alert">
                <AlertTriangle className="icon-sm" aria-hidden />
                <span>{check.message}</span>
                <button type="button" className="link-button" onClick={() => void verify(serverUrl)}>
                  Test again
                </button>
              </div>
            ) : null}
            {check.kind === 'ok' && check.result.unencrypted ? (
              <p className="status-line is-warning">
                <AlertTriangle className="icon-sm" aria-hidden />
                Unencrypted connection
              </p>
            ) : null}
            <Button type="submit" variant="primary" loading={connecting}>
              Connect
            </Button>
          </form>
        ) : (
          <form
            className="gate-form"
            onSubmit={(event) => {
              event.preventDefault();
              void onLogin();
            }}
          >
            <span className="eyebrow-sm gate-eyebrow">
              <span className="num">ACCOUNT</span>
            </span>
            <h1 className="t-title-lg">Sign in</h1>
            <div className="server-summary">
              <span className="server-summary-host">{hostOf(serverUrl)}</span>
              <button
                type="button"
                className="link-button"
                onClick={() => {
                  setStep('connect');
                  setCheck({ kind: 'idle' });
                  setLoginError(null);
                }}
              >
                Edit
              </button>
            </div>
            <Field label="Email">
              <input
                type="email"
                autoComplete="username"
                autoFocus
                spellCheck={false}
                value={email}
                disabled={loginBusy}
                onChange={(event) => setEmail(event.target.value)}
              />
            </Field>
            <Field label="Password" error={loginError}>
              <input
                type="password"
                autoComplete="current-password"
                value={password}
                disabled={loginBusy}
                onChange={(event) => setPassword(event.target.value)}
              />
            </Field>
            <Button type="submit" variant="primary" loading={loginBusy}>
              Sign in
            </Button>
          </form>
        )}
      </main>
    </div>
  );
}
