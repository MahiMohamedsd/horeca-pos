/** Sign-in screen, shared by every role; each role then lands on its own screen. */
import { useState, type FormEvent } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { Field } from '../components/ui';
import { LANGS, useI18n, type Lang } from '../i18n';
import { homeOf } from '../lib/session';

export function Login() {
  const { me, signIn } = useAuth();
  const { t, lang, setLang, error } = useI18n();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');

  if (me) return <Navigate to={homeOf(me)} replace />;

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const m = await signIn(username.trim(), password);
      navigate(homeOf(m), { replace: true });
    } catch (ex) {
      setErr(error(ex));
      setPassword('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login">
      <form className="card stack" onSubmit={submit}>
        <div className="row between">
          <h1>HORECA POS</h1>
          <select className="input" style={{ width: 'auto', minHeight: 36 }} value={lang} aria-label={t('nav.language')}
            onChange={(e) => setLang(e.target.value as Lang)}>
            {LANGS.map((l) => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}
          </select>
        </div>
        <p className="muted" style={{ margin: 0 }}>{t('login.subtitle')}</p>
        <Field label={t('login.username')}>
          <input className="input" autoComplete="username" autoCapitalize="none" value={username} onChange={(e) => setUsername(e.target.value)} required />
        </Field>
        <Field label={t('login.password')}>
          <input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required />
        </Field>
        {err && <div className="alert bad" role="alert">{err}</div>}
        <button className="btn primary big" disabled={busy || !username || !password}>{t('login.submit')}</button>
      </form>
    </div>
  );
}
