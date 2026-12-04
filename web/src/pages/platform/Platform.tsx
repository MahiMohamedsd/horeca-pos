/**
 * Evolvit IT's platform console (SaaS administration): restaurants, their licence, one-time
 * activation codes and optional features. Support staff (PLATFORM_SUPPORT) see everything
 * read-only; only the Super Admin changes anything (the backend enforces it).
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Shell } from '../../components/Shell';
import { Confirm, Dialog, Empty, Field, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface Subscription { feature: string; status: string; endsOn: string | null }
interface Restaurant { id: string; name: string; address: string | null; phone: string | null; status: string; licenceStatus: string; licenceValidUntil: string | null; subscriptions: Subscription[]; createdAt: string }
interface Feature { code: string; name: string; description: string }

export function Platform() {
  const { t } = useI18n();
  const { me } = useAuth();
  const admin = me?.role === 'SUPER_ADMIN';
  const list = useLoad(() => api<Restaurant[]>('GET', '/api/platform/restaurants'));
  const features = useLoad(() => api<Feature[]>('GET', '/api/platform/features'));
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Restaurant | null>(null);
  return (
    <Shell>
      <div className="page-head">
        <h1>{t('platform.title')}</h1>
        {admin && <button className="btn primary" onClick={() => setCreating(true)}>{t('platform.newRestaurant')}</button>}
      </div>
      {!list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('platform.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('platform.status')}</th><th>{t('settings.licence')}</th><th>{t('settings.features')}</th></tr></thead>
            <tbody>
              {list.data.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                  <td>{r.name}<div className="muted small">{r.phone}</div></td>
                  <td><span className={`badge ${r.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`restaurantStatus.${r.status}`)}</span></td>
                  <td><span className={`badge ${r.licenceStatus === 'ACTIVE' ? 'ok' : r.licenceStatus === 'SUSPENDED' ? 'bad' : 'warn'}`}>{t(`licence.${r.licenceStatus}`)}</span>{r.licenceValidUntil ? <span className="muted small"> → {r.licenceValidUntil}</span> : null}</td>
                  <td className="small">{r.subscriptions.filter((s) => s.status === 'ACTIVE').map((s) => t(`feature.${s.feature}`)).join(', ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <CreateRestaurant onClose={() => { setCreating(false); void list.reload(); }} />}
      {open && <RestaurantDialog restaurant={open} admin={admin} features={features.data ?? []} onClose={() => { setOpen(null); void list.reload(); }} />}
    </Shell>
  );
}

function CreateRestaurant({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: '', address: '', phone: '', managerUsername: '', managerFullName: '', managerPassword: '' });
  const valid = f.name.trim() && /^[a-zA-Z0-9._-]{3,40}$/.test(f.managerUsername) && f.managerFullName.trim() && f.managerPassword.length >= 8;
  return (
    <Dialog title={t('platform.newRestaurant')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={async () => {
        if (await run(() => api('POST', '/api/platform/restaurants', f), t('common.saved')) !== undefined) onClose();
      }}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid">
          <Field label={t('common.address')}><input className="input" maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label={t('common.phone')}><input className="input" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
        <h3>{t('platform.firstManager')}</h3>
        <Field label={t('staff.fullName')}><input className="input" maxLength={120} value={f.managerFullName} onChange={(e) => setF({ ...f, managerFullName: e.target.value })} /></Field>
        <div className="grid">
          <Field label={t('login.username')} hint={t('staff.usernameHint')}><input className="input" autoCapitalize="none" value={f.managerUsername} onChange={(e) => setF({ ...f, managerUsername: e.target.value })} /></Field>
          <Field label={t('login.password')} hint={t('staff.passwordHint')}><input className="input" type="password" autoComplete="new-password" value={f.managerPassword} onChange={(e) => setF({ ...f, managerPassword: e.target.value })} /></Field>
        </div>
      </div>
    </Dialog>
  );
}

function RestaurantDialog({ restaurant, admin, features, onClose }: { restaurant: Restaurant; admin: boolean; features: Feature[]; onClose(): void }) {
  const { t, lang } = useI18n();
  const { busy, run } = useAction();
  const [r, setR] = useState(restaurant);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [confirm, setConfirm] = useState<{ path: string; title: string } | null>(null);
  const [until, setUntil] = useState(restaurant.licenceValidUntil ?? '');
  const refresh = async () => setR(await api<Restaurant>('GET', `/api/platform/restaurants/${r.id}`));
  const sub = (f: string) => r.subscriptions.find((s) => s.feature === f);
  return (
    <Dialog wide title={r.name} onClose={onClose}>
      <div className="stack">
        <div className="row wrap">
          <span className={`badge ${r.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`restaurantStatus.${r.status}`)}</span>
          <span className={`badge ${r.licenceStatus === 'ACTIVE' ? 'ok' : 'warn'}`}>{t('settings.licence')}: {t(`licence.${r.licenceStatus}`)}</span>
        </div>
        {admin && (
          <>
            <div className="row wrap">
              <button className="btn" disabled={busy} onClick={async () => {
                const c = await run(() => api<{ code: string; expiresAt: string }>('POST', `/api/platform/restaurants/${r.id}/activation-codes`, { validDays: 7 }));
                if (c) setCode(c);
              }}>{t('platform.issueCode')}</button>
              {r.status === 'ACTIVE'
                ? <button className="btn danger" onClick={() => setConfirm({ path: 'suspend', title: t('platform.suspend') })}>{t('platform.suspend')}</button>
                : <button className="btn" onClick={() => setConfirm({ path: 'reactivate', title: t('platform.reactivate') })}>{t('platform.reactivate')}</button>}
              {r.licenceStatus === 'ACTIVE' && <button className="btn danger" onClick={() => setConfirm({ path: 'licence/suspend', title: t('platform.suspendLicence') })}>{t('platform.suspendLicence')}</button>}
              {r.licenceStatus === 'SUSPENDED' && <button className="btn" onClick={() => setConfirm({ path: 'licence/reactivate', title: t('platform.reactivateLicence') })}>{t('platform.reactivateLicence')}</button>}
            </div>
            {code && (
              <div className="alert warn stack tight">
                <b>{t('platform.codeOnce')}</b>
                <code className="num" style={{ fontSize: '1.3rem', letterSpacing: 2 }}>{code.code}</code>
                <span className="small">{t('platform.codeExpires')} {new Date(code.expiresAt).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang)}</span>
              </div>
            )}
            <div className="row" style={{ alignItems: 'flex-end' }}>
              <Field label={t('platform.licenceUntil')}><input className="input" type="date" value={until} onChange={(e) => setUntil(e.target.value)} /></Field>
              <button className="btn" disabled={busy} onClick={() => run(() => api('PUT', `/api/platform/restaurants/${r.id}/licence/validity`, { validUntil: until || null }), t('common.saved')).then(refresh)}>{t('common.save')}</button>
            </div>
          </>
        )}
        <h3>{t('settings.features')}</h3>
        <div className="stack tight">
          {features.map((f) => {
            const s = sub(f.code);
            const on = s?.status === 'ACTIVE';
            return (
              <div key={f.code} className="row between card flat" style={{ padding: 10 }}>
                <div><b>{t(`feature.${f.code}`)}</b><div className="muted small">{f.description}</div></div>
                {admin ? (
                  <button className={`btn small${on ? ' selected' : ''}`} disabled={busy} onClick={() => run(() => api('PUT', `/api/platform/restaurants/${r.id}/subscriptions/${f.code}`, { status: on ? 'SUSPENDED' : 'ACTIVE' }), t('common.saved')).then(refresh)}>
                    {on ? t('platform.featureOn') : t('platform.featureOff')}
                  </button>
                ) : <span className={`badge ${on ? 'ok' : ''}`}>{on ? t('platform.featureOn') : t('platform.featureOff')}</span>}
              </div>
            );
          })}
        </div>
      </div>
      {confirm && <Confirm title={confirm.title} danger={confirm.path.includes('suspend')} needReason onClose={() => setConfirm(null)}
        onConfirm={async (reason) => { await api('POST', `/api/platform/restaurants/${r.id}/${confirm.path}`, { reason }); await refresh(); }} />}
    </Dialog>
  );
}
