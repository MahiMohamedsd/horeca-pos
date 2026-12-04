/**
 * The frame of every staff screen: restaurant name and logo, the sections this person may
 * open, notifications, language and sign-out.
 */
import { useState, type ReactNode } from 'react';
import { NavLink, useNavigate } from 'react-router-dom';
import { useAuth } from '../app/auth';
import { LANGS, useI18n, type Lang } from '../i18n';
import { canCash } from '../lib/session';
import { Notifications } from './Notifications';

export function Shell({ children, full }: { children: ReactNode; full?: boolean }) {
  const { me, restaurant, signOut, has } = useAuth();
  const { t, lang, setLang } = useI18n();
  const navigate = useNavigate();
  const [bell, setBell] = useState(false);
  if (!me) return null;
  const manager = me.role === 'MANAGER';
  const name = restaurant?.settings.name ?? restaurant?.name ?? 'HORECA POS';
  const logo = restaurant?.settings.logoUrl;

  return (
    <div className="shell">
      <header className="topbar">
        <div className="brand">
          {logo ? <img src={logo} alt="" /> : <span className="logo-dot">{name.slice(0, 1).toUpperCase()}</span>}
          <span className="grow" style={{ whiteSpace: 'nowrap' }}>{name}</span>
        </div>
        <nav className="grow" aria-label={t('nav.sections')}>
          {(me.role === 'SERVER' || canCash(me)) && <NavLink to="/server">{t('nav.server')}</NavLink>}
          {canCash(me) && <NavLink to="/pos">{t('nav.pos')}</NavLink>}
          {manager && <NavLink to="/admin">{t('nav.admin')}</NavLink>}
        </nav>
        {has('NOTIFICATIONS') && (
          <Notifications open={bell} onToggle={() => setBell((b) => !b)} />
        )}
        <select
          className="input"
          style={{ width: 'auto', minHeight: 36 }}
          aria-label={t('nav.language')}
          value={lang}
          onChange={(e) => setLang(e.target.value as Lang)}
        >
          {LANGS.map((l) => (
            <option key={l} value={l}>{t(`lang.${l}`)}</option>
          ))}
        </select>
        <button
          className="btn ghost small"
          title={me.fullName || me.username}
          onClick={() => {
            signOut();
            navigate('/login');
          }}
        >
          {t('nav.signOut')}
        </button>
      </header>
      <main className={`content${full ? ' full' : ''}`}>{children}</main>
    </div>
  );
}
