/**
 * Staff accounts (FR-ADM-01 to 05): servers, cashiers and other managers. A manager can also
 * hold the till ("cashier role"); without it, a manager cannot take payments. Accounts are
 * deactivated, never deleted, so their history stays attributed.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Confirm, Dialog, Field, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface User { id: string; username: string; fullName: string; role: string; canCash: boolean; active: boolean; createdAt: string }

export function Staff() {
  const { t } = useI18n();
  const { me } = useAuth();
  const users = useLoad(() => api<User[]>('GET', '/api/users'));
  const [adding, setAdding] = useState(false);
  const [deactivating, setDeactivating] = useState<User | null>(null);
  const { run } = useAction();
  return (
    <div className="stack">
      <div className="page-head">
        <h1>{t('admin.staff')}</h1>
        <button className="btn primary" onClick={() => setAdding(true)}>{t('staff.new')}</button>
      </div>
      {!users.data ? <Loading /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('login.username')}</th><th>{t('staff.role')}</th><th /></tr></thead>
            <tbody>
              {users.data.map((u) => (
                <tr key={u.id} style={u.active ? undefined : { opacity: 0.5 }}>
                  <td>{u.fullName} {!u.active && <span className="badge">{t('common.inactive')}</span>}</td>
                  <td className="num">{u.username}</td>
                  <td>{t(`role.${u.role}`)}{u.role === 'MANAGER' && u.canCash ? ` + ${t('role.CASHIER')}` : ''}</td>
                  <td className="end">
                    <div className="row" style={{ justifyContent: 'flex-end' }}>
                      {u.role === 'MANAGER' && u.active && (
                        <button className="btn ghost small" onClick={() => run(() => api('PUT', `/api/users/${u.id}/cashier`, { canCash: !u.canCash }), t('common.saved')).then(users.reload)}>
                          {u.canCash ? t('staff.removeTill') : t('staff.giveTill')}
                        </button>
                      )}
                      {u.active && u.id !== me?.userId && <button className="btn ghost small danger" onClick={() => setDeactivating(u)}>{t('staff.deactivate')}</button>}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <NewUser onClose={() => { setAdding(false); void users.reload(); }} />}
      {deactivating && <Confirm title={t('staff.deactivate')} danger message={t('staff.deactivateMessage', { name: deactivating.fullName })}
        onClose={() => setDeactivating(null)}
        onConfirm={async () => { await api('POST', `/api/users/${deactivating.id}/deactivate`); void users.reload(); }} />}
    </div>
  );
}

function NewUser({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ fullName: '', username: '', password: '', role: 'SERVER' });
  const validUsername = /^[a-zA-Z0-9._-]{3,40}$/.test(f.username);
  const save = async () => {
    if (await run(() => api('POST', '/api/users', { ...f, fullName: f.fullName.trim() }), t('staff.created')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('staff.new')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !f.fullName.trim() || !validUsername || f.password.length < 8} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('staff.fullName')}><input className="input" maxLength={120} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('login.username')} hint={t('staff.usernameHint')}><input className="input" autoCapitalize="none" maxLength={40} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
        <Field label={t('login.password')} hint={t('staff.passwordHint')}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
        <Field label={t('staff.role')}>
          <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {['SERVER', 'CASHIER', 'MANAGER'].map((r) => <option key={r} value={r}>{t(`role.${r}`)}</option>)}
          </select>
        </Field>
      </div>
    </Dialog>
  );
}
