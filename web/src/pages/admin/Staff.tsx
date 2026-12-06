/**
 * Staff accounts and their permissions (ADM-01 to 05, CDC v1.4 §permissions).
 * Nothing is allowed unless ticked (default deny). Waiter, Cashier and Manager are only starting
 * profiles: the manager ticks or unticks each action per person, and the change reaches that
 * person's screen at once. Accounts are deactivated, never deleted, so history stays attributed.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Confirm, Dialog, Field, LoadError, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface User { id: string; username: string; fullName: string; active: boolean; presetId: string | null; lastLoginAt: string | null; hasPin: boolean }
interface Preset { id: string; name: string; editable: boolean; codes: string[] }
interface Perm { code: string; module: string; action: string }

const USERNAME = /^[a-z0-9._-]{3,40}$/;
const PIN = /^\d{4,6}$/;

export function Staff() {
  const { t, lang } = useI18n();
  const { me, can } = useAuth();
  const users = useLoad(() => api<User[]>('GET', '/users'));
  const presets = useLoad(() => (can('permissions.manage') ? api<Preset[]>('GET', '/presets') : Promise.resolve([] as Preset[])));
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'edit'; user: User } | { kind: 'perms'; user: User } | null>(null);
  const [deactivating, setDeactivating] = useState<User | null>(null);
  if (users.error) return <LoadError error={users.error} retry={users.reload} />;
  if (!users.data) return <Loading />;
  const presetName = (id: string | null) => {
    const p = presets.data?.find((x) => x.id === id);
    return p ? t(`preset.${p.name}`) === `preset.${p.name}` ? p.name : t(`preset.${p.name}`) : t('staff.custom');
  };
  const close = () => { setDialog(null); void users.reload(); };
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.staff')}</h1>
        <button className="btn primary" onClick={() => setDialog({ kind: 'new' })}>{t('staff.new')}</button>
      </div>
      <div className="table-wrap">
        <table className="data">
          <thead><tr><th>{t('common.name')}</th><th>{t('login.username')}</th><th>{t('staff.preset')}</th><th>{t('staff.lastLogin')}</th><th /></tr></thead>
          <tbody>
            {users.data.map((u) => (
              <tr key={u.id} style={u.active ? undefined : { opacity: 0.5 }}>
                <td>{u.fullName} {!u.active && <span className="badge">{t('common.inactive')}</span>} {u.hasPin && <span className="badge info">{t('staff.hasPin')}</span>}</td>
                <td className="num">{u.username}</td>
                <td>{presetName(u.presetId)}</td>
                <td className="muted small">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang) : '—'}</td>
                <td className="end">
                  <div className="row" style={{ justifyContent: 'flex-end' }}>
                    {u.active && can('permissions.manage') && <button className="btn ghost small" onClick={() => setDialog({ kind: 'perms', user: u })}>{t('staff.permissions')}</button>}
                    {u.active && <button className="btn ghost small" onClick={() => setDialog({ kind: 'edit', user: u })}>{t('common.edit')}</button>}
                    {u.active && u.id !== me?.user.id && <button className="btn ghost small danger" onClick={() => setDeactivating(u)}>{t('staff.deactivate')}</button>}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {dialog?.kind === 'new' && <UserDialog presets={presets.data ?? []} onClose={close} />}
      {dialog?.kind === 'edit' && <UserDialog user={dialog.user} presets={[]} onClose={close} />}
      {dialog?.kind === 'perms' && <PermissionsDialog user={dialog.user} presets={presets.data ?? []} onClose={close} />}
      {deactivating && <Confirm title={t('staff.deactivate')} danger message={t('staff.deactivateMessage', { name: deactivating.fullName })}
        onClose={() => setDeactivating(null)}
        onConfirm={async () => { await api('POST', `/users/${deactivating.id}/deactivate`); void users.reload(); }} />}
    </div>
  );
}

/** New account (name, sign-in, password, optional PIN, starting profile) or changes to one. */
function UserDialog({ user, presets, onClose }: { user?: User; presets: Preset[]; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ fullName: user?.fullName ?? '', username: '', password: '', pin: '', presetId: presets.find((p) => p.name === 'Waiter')?.id ?? presets[0]?.id ?? '' });
  const okName = f.fullName.trim().length >= 2;
  const okPassword = user ? f.password === '' || f.password.length >= 8 : f.password.length >= 8;
  const okPin = f.pin === '' || PIN.test(f.pin);
  const valid = okName && okPassword && okPin && (user || USERNAME.test(f.username));
  const save = async () => {
    const body: Record<string, unknown> = { fullName: f.fullName.trim() };
    if (f.password) body.password = f.password;
    if (f.pin) body.pin = f.pin;
    if (!user) { body.username = f.username; if (f.presetId) body.presetId = f.presetId; }
    const ok = await run(() => (user ? api('PATCH', `/users/${user.id}`, body) : api('POST', '/users', body)), t(user ? 'common.saved' : 'staff.created'));
    if (ok !== undefined) onClose();
  };
  return (
    <Dialog title={user ? t('staff.edit') : t('staff.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('staff.fullName')}><input className="input" maxLength={80} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        {!user && (
          <Field label={t('login.username')} hint={t('staff.usernameHint')}>
            <input className="input" autoCapitalize="none" maxLength={40} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} />
          </Field>
        )}
        <Field label={user ? t('staff.newPassword') : t('login.password')} hint={t('staff.passwordHint')}>
          <input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
        </Field>
        <Field label={user ? t('staff.newPin') : t('staff.pin')}>
          <input className="input num" type="password" inputMode="numeric" autoComplete="off" maxLength={6} value={f.pin} onChange={(e) => setF({ ...f, pin: e.target.value.replace(/\D/g, '') })} />
        </Field>
        {!user && presets.length > 0 && (
          <Field label={t('staff.preset')}>
            <select className="input" value={f.presetId} onChange={(e) => setF({ ...f, presetId: e.target.value })}>
              {presets.map((p) => <option key={p.id} value={p.id}>{t(`preset.${p.name}`) === `preset.${p.name}` ? p.name : t(`preset.${p.name}`)}</option>)}
            </select>
          </Field>
        )}
      </div>
    </Dialog>
  );
}

/** One tick box per action, grouped by module; a profile button fills the boxes as a start. */
function PermissionsDialog({ user, presets, onClose }: { user: User; presets: Preset[]; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const catalogue = useLoad(() => api<Perm[]>('GET', '/permissions'));
  const current = useLoad(async () => new Set((await api<{ codes: string[] }>('GET', `/users/${user.id}/permissions`)).codes));
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const codes = picked ?? current.data;
  if (catalogue.error || current.error) return <Dialog title={t('staff.permissionsOf', { name: user.fullName })} onClose={onClose}><LoadError error={catalogue.error ?? current.error} retry={() => { void catalogue.reload(); void current.reload(); }} /></Dialog>;
  const modules = [...new Set((catalogue.data ?? []).map((p) => p.module))];
  const toggle = (code: string) => {
    const next = new Set(codes);
    if (next.has(code)) next.delete(code); else next.add(code);
    setPicked(next);
  };
  const save = async () => {
    if (await run(() => api('PUT', `/users/${user.id}/permissions`, { codes: [...codes!] }), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog wide title={t('staff.permissionsOf', { name: user.fullName })} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !codes} onClick={save}>{t('common.save')}</button></>
    }>
      {!catalogue.data || !codes ? <Loading /> : (
        <div className="stack">
          <p className="muted small" style={{ margin: 0 }}>{t('staff.permissionsHint')}</p>
          {presets.length > 0 && (
            <div className="row wrap">
              <span className="small">{t('staff.applyPreset')}:</span>
              {presets.map((p) => (
                <button key={p.id} className="btn small" onClick={() => setPicked(new Set(p.codes))}>
                  {t(`preset.${p.name}`) === `preset.${p.name}` ? p.name : t(`preset.${p.name}`)}
                </button>
              ))}
            </div>
          )}
          <div className="grid" style={{ ['--min' as string]: '260px' }}>
            {modules.map((m) => (
              <fieldset key={m} className="card flat stack tight" style={{ margin: 0 }}>
                <legend><b>{t(`permModule.${m}`)}</b></legend>
                {catalogue.data!.filter((p) => p.module === m).map((p) => (
                  <label key={p.code} className="check small">
                    <input type="checkbox" checked={codes.has(p.code)} onChange={() => toggle(p.code)} />{t(`perm.${p.code}`)}
                  </label>
                ))}
              </fieldset>
            ))}
          </div>
        </div>
      )}
    </Dialog>
  );
}
