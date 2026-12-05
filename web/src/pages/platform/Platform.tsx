/**
 * Evolvit IT's platform console (SaaS administration), in tabs:
 * - Dashboard: counts of restaurants, licences, activity and incidents (SUP-04);
 * - Restaurants: search and filters (SUP-01), each with its sheet, licence and codes (SUP-02, SUP-03);
 * - Licences: every licence with masked reference, type, price, dates (SUP-16);
 * - Incidents: failed tickets and payments by restaurant and period (SUP-05);
 * - Journal: the audit trail of global actions;
 * - Evolvit team: internal accounts and their rights (SUP-06, Super Admin only).
 * Support staff (PLATFORM_SUPPORT) see everything read-only; the backend enforces it.
 * Evolvit IT never sees a restaurant's money (DEC-04): activity is shown in orders only.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Shell } from '../../components/Shell';
import { Confirm, Dialog, Empty, Field, Loading, Money, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';
import { parseAmount } from '../../lib/money';

interface Subscription { feature: string; status: string; endsOn: string | null; price: number | null; startsOn: string | null }
interface Restaurant { id: string; name: string; address: string | null; phone: string | null; status: string; licenceStatus: string; licenceValidUntil: string | null; licenceKind: string | null; licencePrice: number | null; subscriptions: Subscription[]; createdAt: string }
interface Feature { code: string; name: string; description: string }
interface Dashboard { restaurants: number; active: number; suspended: number; pendingActivation: number; newLast30Days: number; licences: Record<string, number>; licencesEndingIn30Days: number; ordersLast7Days: number; activeRestaurantsLast7Days: number; incidentsLast7Days: number }
interface UserLine { id: string; username: string; fullName: string; role: string; active: boolean; lastLoginAt: string | null; createdAt: string }
interface CodeLine { reference: string; status: string; createdAt: string; expiresAt: string; usedAt: string | null }
interface LicenceLine { restaurantId: string; restaurantName: string; reference: string; status: string; kind: string; price: number | null; createdAt: string; activatedAt: string | null; validUntil: string | null }
interface Sheet { lastActivity: string | null; activeUsers: number; users: UserLine[]; codes: CodeLine[]; printBridgeLastSeen: string | null; openIncidents: number; licence: LicenceLine | null }
interface Incident { type: string; restaurantId: string; restaurantName: string; at: string; what: string; status: string; detail: string | null }
interface AuditLine { id: number; at: string; restaurantId: string | null; actorRole: string | null; action: string; objectType: string; outcome: string; reason: string | null; details: string | null }

type Tab = 'dashboard' | 'restaurants' | 'licences' | 'incidents' | 'journal' | 'team';

/** Date and time in the reader's language, or a dash. */
function useWhen() {
  const { lang } = useI18n();
  return (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang, { dateStyle: 'short', timeStyle: 'short' }) : '—');
}

const licenceBadge = (s: string) => (s === 'ACTIVE' ? 'ok' : s === 'SUSPENDED' || s === 'EXPIRED' ? 'bad' : 'warn');

export function Platform() {
  const { t } = useI18n();
  const { me } = useAuth();
  const admin = me?.role === 'SUPER_ADMIN';
  const [tab, setTab] = useState<Tab>('dashboard');
  const tabs: Tab[] = admin ? ['dashboard', 'restaurants', 'licences', 'incidents', 'journal', 'team'] : ['dashboard', 'restaurants', 'licences', 'incidents', 'journal'];
  return (
    <Shell>
      <div className="page-head"><h1>{t('platform.console')}</h1></div>
      <div className="chips" style={{ marginBottom: 16 }}>
        {tabs.map((x) => <button key={x} className={`chip${tab === x ? ' active' : ''}`} onClick={() => setTab(x)}>{t(`platform.tab.${x}`)}</button>)}
      </div>
      {tab === 'dashboard' && <DashboardTab />}
      {tab === 'restaurants' && <RestaurantsTab admin={admin} />}
      {tab === 'licences' && <LicencesTab />}
      {tab === 'incidents' && <IncidentsTab />}
      {tab === 'journal' && <JournalTab />}
      {tab === 'team' && admin && <TeamTab />}
    </Shell>
  );
}

function Stat({ label, value, tone }: { label: string; value: number; tone?: 'ok' | 'bad' | 'warn' }) {
  return (
    <div className="card stack tight">
      <span className="muted small">{label}</span>
      <b className={`num${tone && value > 0 ? ` tone-${tone}` : ''}`} style={{ fontSize: '1.8rem' }}>{value}</b>
    </div>
  );
}

function DashboardTab() {
  const { t } = useI18n();
  const d = useLoad(() => api<Dashboard>('GET', '/api/platform/dashboard'));
  if (!d.data) return <Loading />;
  const x = d.data;
  return (
    <div className="stack">
      <div className="grid" style={{ ['--min' as string]: '170px' }}>
        <Stat label={t('platform.dash.restaurants')} value={x.restaurants} />
        <Stat label={t('restaurantStatus.ACTIVE')} value={x.active} tone="ok" />
        <Stat label={t('restaurantStatus.SUSPENDED')} value={x.suspended} tone="bad" />
        <Stat label={t('restaurantStatus.PENDING_ACTIVATION')} value={x.pendingActivation} tone="warn" />
        <Stat label={t('platform.dash.new30')} value={x.newLast30Days} />
      </div>
      <h3>{t('platform.tab.licences')}</h3>
      <div className="grid" style={{ ['--min' as string]: '170px' }}>
        {['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED'].map((s) => <Stat key={s} label={t(`licenceShown.${s}`)} value={x.licences[s] ?? 0} tone={licenceBadge(s) as 'ok' | 'bad' | 'warn'} />)}
        <Stat label={t('platform.dash.ending30')} value={x.licencesEndingIn30Days} tone="warn" />
      </div>
      <h3>{t('platform.dash.activity')}</h3>
      <div className="grid" style={{ ['--min' as string]: '170px' }}>
        <Stat label={t('platform.dash.orders7')} value={x.ordersLast7Days} />
        <Stat label={t('platform.dash.activeRestaurants7')} value={x.activeRestaurantsLast7Days} />
        <Stat label={t('platform.dash.incidents7')} value={x.incidentsLast7Days} tone={x.incidentsLast7Days > 0 ? 'bad' : undefined} />
      </div>
      <p className="muted small">{t('platform.dash.noMoney')}</p>
    </div>
  );
}

function RestaurantsTab({ admin }: { admin: boolean }) {
  const { t } = useI18n();
  const when = useWhen();
  const list = useLoad(() => api<Restaurant[]>('GET', '/api/platform/restaurants'));
  const features = useLoad(() => api<Feature[]>('GET', '/api/platform/features'));
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<Restaurant | null>(null);
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const shown = (list.data ?? []).filter((r) => (!status || r.status === status)
    && (!q.trim() || `${r.name} ${r.address ?? ''} ${r.phone ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())));
  return (
    <div className="stack">
      <div className="row wrap between">
        <div className="row wrap">
          <input className="input" style={{ width: 240 }} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('platform.allStatuses')}</option>
            {['ACTIVE', 'PENDING_ACTIVATION', 'SUSPENDED'].map((s) => <option key={s} value={s}>{t(`restaurantStatus.${s}`)}</option>)}
          </select>
        </div>
        {admin && <button className="btn primary" onClick={() => setCreating(true)}>{t('platform.newRestaurant')}</button>}
      </div>
      {!list.data ? <Loading /> : shown.length === 0 ? <Empty>{t('platform.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('common.address')}</th><th>{t('platform.status')}</th><th>{t('settings.licence')}</th><th>{t('settings.features')}</th><th>{t('platform.createdAt')}</th></tr></thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.id} className="clickable" onClick={() => setOpen(r)}>
                  <td>{r.name}<div className="muted small num">{r.phone}</div></td>
                  <td className="small">{r.address}</td>
                  <td><span className={`badge ${r.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`restaurantStatus.${r.status}`)}</span></td>
                  <td><span className={`badge ${licenceBadge(r.licenceStatus)}`}>{t(`licence.${r.licenceStatus}`)}</span>{r.licenceValidUntil ? <span className="muted small num"> → {r.licenceValidUntil}</span> : null}</td>
                  <td className="small">{r.subscriptions.filter((s) => s.status === 'ACTIVE').map((s) => t(`feature.${s.feature}`)).join(', ') || '—'}</td>
                  <td className="small num">{when(r.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <CreateRestaurant onClose={() => { setCreating(false); void list.reload(); }} />}
      {open && <RestaurantDialog restaurant={open} admin={admin} features={features.data ?? []} onClose={() => { setOpen(null); void list.reload(); }} />}
    </div>
  );
}

function LicencesTab() {
  const { t } = useI18n();
  const when = useWhen();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const list = useLoad(() => api<LicenceLine[]>('GET', `/api/platform/licences?status=${encodeURIComponent(status)}&q=${encodeURIComponent(q)}`), [status, q]);
  return (
    <div className="stack">
      <div className="row wrap">
        <input className="input" style={{ width: 240 }} placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" style={{ width: 'auto' }} value={status} onChange={(e) => setStatus(e.target.value)}>
          <option value="">{t('platform.allStatuses')}</option>
          {['PENDING', 'ACTIVE', 'SUSPENDED', 'EXPIRED'].map((s) => <option key={s} value={s}>{t(`licenceShown.${s}`)}</option>)}
        </select>
      </div>
      {!list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('platform.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('platform.restaurant')}</th><th>{t('platform.reference')}</th><th>{t('platform.status')}</th><th>{t('platform.kind')}</th><th className="n">{t('platform.price')}</th><th>{t('platform.createdAt')}</th><th>{t('platform.activatedAt')}</th><th>{t('platform.validUntil')}</th></tr></thead>
            <tbody>
              {list.data.map((l) => (
                <tr key={l.restaurantId}>
                  <td>{l.restaurantName}</td><td className="num">{l.reference}</td>
                  <td><span className={`badge ${licenceBadge(l.status)}`}>{t(`licenceShown.${l.status}`)}</span></td>
                  <td>{l.kind}</td><td className="n">{l.price == null ? '—' : <Money value={l.price} currency />}</td>
                  <td className="small num">{when(l.createdAt)}</td><td className="small num">{when(l.activatedAt)}</td><td className="small num">{l.validUntil ?? t('platform.noEnd')}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function IncidentsTab() {
  const { t } = useI18n();
  const when = useWhen();
  const restaurants = useLoad(() => api<Restaurant[]>('GET', '/api/platform/restaurants'));
  const today = new Date().toISOString().slice(0, 10);
  const monthAgo = new Date(Date.now() - 30 * 864e5).toISOString().slice(0, 10);
  const [f, setF] = useState({ restaurantId: '', from: monthAgo, to: today });
  const list = useLoad(() => api<Incident[]>('GET', `/api/platform/incidents?from=${f.from}&to=${f.to}${f.restaurantId ? `&restaurantId=${f.restaurantId}` : ''}`), [f.restaurantId, f.from, f.to]);
  return (
    <div className="stack">
      <div className="row wrap" style={{ alignItems: 'flex-end' }}>
        <Field label={t('platform.restaurant')}>
          <select className="input" value={f.restaurantId} onChange={(e) => setF({ ...f, restaurantId: e.target.value })}>
            <option value="">{t('platform.allRestaurants')}</option>
            {(restaurants.data ?? []).map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </Field>
        <Field label={t('platform.from')}><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
        <Field label={t('platform.to')}><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
      </div>
      {!list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('platform.noIncident')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.date')}</th><th>{t('platform.restaurant')}</th><th>{t('platform.incidentType')}</th><th>{t('platform.what')}</th><th>{t('platform.status')}</th><th>{t('platform.detail')}</th></tr></thead>
            <tbody>
              {list.data.map((x, i) => (
                <tr key={i}>
                  <td className="small num">{when(x.at)}</td><td>{x.restaurantName}</td>
                  <td>{t(`platform.incident.${x.type}`)}</td><td className="small">{x.what}</td>
                  <td><span className="badge bad">{x.status}</span></td><td className="small">{x.detail ?? '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function JournalTab() {
  const { t } = useI18n();
  const when = useWhen();
  const list = useLoad(() => api<AuditLine[]>('GET', '/api/platform/audit?limit=200'));
  return !list.data ? <Loading /> : list.data.length === 0 ? <Empty>{t('platform.none')}</Empty> : (
    <div className="table-wrap">
      <table className="data">
        <thead><tr><th>{t('common.date')}</th><th>{t('platform.actor')}</th><th>{t('platform.action')}</th><th>{t('platform.status')}</th><th>{t('common.reason')}</th><th>{t('platform.detail')}</th></tr></thead>
        <tbody>
          {list.data.map((a) => (
            <tr key={a.id}>
              <td className="small num">{when(a.at)}</td><td className="small">{a.actorRole ? t(`role.${a.actorRole}`) : '—'}</td>
              <td className="small num">{a.action}</td>
              <td><span className={`badge ${a.outcome === 'OK' ? 'ok' : 'bad'}`}>{a.outcome}</span></td>
              <td className="small">{a.reason ?? ''}</td><td className="small num">{a.details ?? ''}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function TeamTab() {
  const { t } = useI18n();
  const when = useWhen();
  const { me } = useAuth();
  const { busy, run } = useAction();
  const list = useLoad(() => api<UserLine[]>('GET', '/api/platform/staff'));
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ username: '', fullName: '', password: '', role: 'PLATFORM_SUPPORT' });
  const [confirm, setConfirm] = useState<UserLine | null>(null);
  const valid = /^[a-zA-Z0-9._-]{3,40}$/.test(f.username) && f.fullName.trim() && f.password.length >= 10;
  return (
    <div className="stack">
      <div className="row between"><p className="muted small" style={{ margin: 0 }}>{t('platform.teamHint')}</p><button className="btn primary" onClick={() => setAdding(true)}>{t('platform.newMember')}</button></div>
      {!list.data ? <Loading /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('staff.fullName')}</th><th>{t('login.username')}</th><th>{t('platform.role')}</th><th>{t('platform.lastLogin')}</th><th>{t('platform.status')}</th><th /></tr></thead>
            <tbody>
              {list.data.map((u) => (
                <tr key={u.id}>
                  <td>{u.fullName}</td><td className="num">{u.username}</td><td>{t(`role.${u.role}`)}</td><td className="small num">{when(u.lastLoginAt)}</td>
                  <td><span className={`badge ${u.active ? 'ok' : ''}`}>{u.active ? t('common.active') : t('common.inactive')}</span></td>
                  <td>{u.id !== me?.userId && <button className={`btn small${u.active ? ' danger' : ''}`} onClick={() => setConfirm(u)}>{u.active ? t('platform.deactivate') : t('platform.activate')}</button>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && (
        <Dialog title={t('platform.newMember')} onClose={() => setAdding(false)} footer={
          <><button className="btn" onClick={() => setAdding(false)}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={async () => {
            if (await run(() => api('POST', '/api/platform/staff', f), t('common.saved')) !== undefined) { setAdding(false); setF({ username: '', fullName: '', password: '', role: 'PLATFORM_SUPPORT' }); void list.reload(); }
          }}>{t('common.save')}</button></>
        }>
          <div className="stack">
            <Field label={t('staff.fullName')}><input className="input" maxLength={120} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
            <div className="grid">
              <Field label={t('login.username')} hint={t('staff.usernameHint')}><input className="input" autoCapitalize="none" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} /></Field>
              <Field label={t('login.password')} hint={t('platform.passwordHint')}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
            </div>
            <Field label={t('platform.role')}>
              <div className="chips">
                {['PLATFORM_SUPPORT', 'SUPER_ADMIN'].map((r) => <button key={r} className={`chip${f.role === r ? ' active' : ''}`} onClick={() => setF({ ...f, role: r })}>{t(`role.${r}`)}</button>)}
              </div>
            </Field>
          </div>
        </Dialog>
      )}
      {confirm && <Confirm title={confirm.active ? t('platform.deactivate') : t('platform.activate')} danger={confirm.active} needReason onClose={() => setConfirm(null)}
        onConfirm={async (reason) => { await api('POST', `/api/platform/staff/${confirm.id}/${confirm.active ? 'deactivate' : 'activate'}`, { reason }); await list.reload(); }} />}
    </div>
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
  const [terms, setTerms] = useState({ kind: restaurant.licenceKind ?? 'STANDARD', price: restaurant.licencePrice == null ? '' : String(restaurant.licencePrice) });
  const [editSub, setEditSub] = useState<{ feature: string; status: string; startsOn: string; endsOn: string; price: string } | null>(null);
  const sheet = useLoad(() => api<Sheet>('GET', `/api/platform/restaurants/${restaurant.id}/sheet`));
  const when = useWhen();
  const refresh = async () => { setR(await api<Restaurant>('GET', `/api/platform/restaurants/${r.id}`)); void sheet.reload(); };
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
        {sheet.data && (
          <div className="grid" style={{ ['--min' as string]: '200px' }}>
            <div className="card flat stack tight"><span className="muted small">{t('platform.lastActivity')}</span><b className="num">{when(sheet.data.lastActivity)}</b></div>
            <div className="card flat stack tight"><span className="muted small">{t('platform.activeUsers')}</span><b className="num">{sheet.data.activeUsers}</b></div>
            <div className="card flat stack tight"><span className="muted small">{t('platform.printBridge')}</span><b className="num">{when(sheet.data.printBridgeLastSeen)}</b></div>
            <div className="card flat stack tight"><span className="muted small">{t('platform.openIncidents')}</span><b className={`num${sheet.data.openIncidents ? ' tone-bad' : ''}`}>{sheet.data.openIncidents}</b></div>
          </div>
        )}
        <h3>{t('settings.licence')}</h3>
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          {sheet.data?.licence && <span className="muted small num">{t('platform.reference')} {sheet.data.licence.reference}</span>}
          <Field label={t('platform.kind')}><input className="input" disabled={!admin} style={{ width: 160 }} value={terms.kind} onChange={(e) => setTerms({ ...terms, kind: e.target.value })} /></Field>
          <Field label={`${t('platform.price')} (DA)`}><input className="input" disabled={!admin} inputMode="decimal" style={{ width: 160 }} value={terms.price} onChange={(e) => setTerms({ ...terms, price: e.target.value })} /></Field>
          {admin && <button className="btn" disabled={busy || !/^[A-Za-z0-9_-]{2,30}$/.test(terms.kind)} onClick={() => run(() => api('PUT', `/api/platform/restaurants/${r.id}/licence/terms`, { kind: terms.kind, price: terms.price.trim() ? parseAmount(terms.price) : null }), t('common.saved')).then(refresh)}>{t('common.save')}</button>}
        </div>
        <h3>{t('settings.features')}</h3>
        <div className="stack tight">
          {features.map((f) => {
            const s = sub(f.code);
            const on = s?.status === 'ACTIVE';
            return (
              <div key={f.code} className="row between card flat" style={{ padding: 10 }}>
                <div><b>{t(`feature.${f.code}`)}</b><div className="muted small">{f.description}</div>
                  {s && (s.price != null || s.startsOn || s.endsOn) && <div className="small num">{s.startsOn ?? '…'} → {s.endsOn ?? t('platform.noEnd')}{s.price != null ? <> · <Money value={s.price} currency /></> : null}</div>}
                </div>
                <div className="row">
                {admin && <button className="btn small ghost" onClick={() => setEditSub({ feature: f.code, status: s?.status ?? 'ACTIVE', startsOn: s?.startsOn ?? '', endsOn: s?.endsOn ?? '', price: s?.price == null ? '' : String(s.price) })}>{t('common.edit')}</button>}
                {admin ? (
                  <button className={`btn small${on ? ' selected' : ''}`} disabled={busy} onClick={() => run(() => api('PUT', `/api/platform/restaurants/${r.id}/subscriptions/${f.code}`, { status: on ? 'SUSPENDED' : 'ACTIVE' }), t('common.saved')).then(refresh)}>
                    {on ? t('platform.featureOn') : t('platform.featureOff')}
                  </button>
                ) : <span className={`badge ${on ? 'ok' : ''}`}>{on ? t('platform.featureOn') : t('platform.featureOff')}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </div>
      {sheet.data && (
        <div className="stack" style={{ marginTop: 16 }}>
          <h3>{t('platform.accounts')}</h3>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('staff.fullName')}</th><th>{t('login.username')}</th><th>{t('platform.role')}</th><th>{t('platform.lastLogin')}</th><th>{t('platform.status')}</th></tr></thead>
              <tbody>{sheet.data.users.map((u) => (
                <tr key={u.id}><td>{u.fullName}</td><td className="num">{u.username}</td><td>{t(`role.${u.role}`)}</td><td className="small num">{when(u.lastLoginAt)}</td>
                  <td><span className={`badge ${u.active ? 'ok' : ''}`}>{u.active ? t('common.active') : t('common.inactive')}</span></td></tr>
              ))}</tbody>
            </table>
          </div>
          <h3>{t('platform.codes')}</h3>
          {sheet.data.codes.length === 0 ? <Empty>{t('platform.noCode')}</Empty> : (
            <div className="table-wrap">
              <table className="data">
                <thead><tr><th>{t('platform.reference')}</th><th>{t('platform.status')}</th><th>{t('platform.createdAt')}</th><th>{t('platform.expiresAt')}</th><th>{t('platform.usedAt')}</th></tr></thead>
                <tbody>{sheet.data.codes.map((c) => (
                  <tr key={c.reference + c.createdAt}><td className="num">{c.reference}</td><td>{t(`codeStatus.${c.status}`)}</td><td className="small num">{when(c.createdAt)}</td><td className="small num">{when(c.expiresAt)}</td><td className="small num">{when(c.usedAt)}</td></tr>
                ))}</tbody>
              </table>
            </div>
          )}
        </div>
      )}
      {editSub && (
        <Dialog title={t(`feature.${editSub.feature}`)} onClose={() => setEditSub(null)} footer={
          <><button className="btn" onClick={() => setEditSub(null)}>{t('common.cancel')}</button><button className="btn primary" disabled={busy} onClick={async () => {
            const done = await run(() => api('PUT', `/api/platform/restaurants/${r.id}/subscriptions/${editSub.feature}`, {
              status: editSub.status, startsOn: editSub.startsOn || null, endsOn: editSub.endsOn || null,
              price: editSub.price.trim() ? parseAmount(editSub.price) : null,
            }), t('common.saved'));
            if (done !== undefined) { setEditSub(null); await refresh(); }
          }}>{t('common.save')}</button></>
        }>
          <div className="stack">
            <div className="chips">
              {['ACTIVE', 'SUSPENDED', 'EXPIRED'].map((st) => <button key={st} className={`chip${editSub.status === st ? ' active' : ''}`} onClick={() => setEditSub({ ...editSub, status: st })}>{t(`subscriptionStatus.${st}`)}</button>)}
            </div>
            <div className="grid">
              <Field label={t('platform.from')}><input className="input" type="date" value={editSub.startsOn} onChange={(e) => setEditSub({ ...editSub, startsOn: e.target.value })} /></Field>
              <Field label={t('platform.to')}><input className="input" type="date" value={editSub.endsOn} onChange={(e) => setEditSub({ ...editSub, endsOn: e.target.value })} /></Field>
            </div>
            <Field label={`${t('platform.price')} (DA)`}><input className="input" inputMode="decimal" value={editSub.price} onChange={(e) => setEditSub({ ...editSub, price: e.target.value })} /></Field>
          </div>
        </Dialog>
      )}
      {confirm && <Confirm title={confirm.title} danger={confirm.path.includes('suspend')} needReason onClose={() => setConfirm(null)}
        onConfirm={async (reason) => { await api('POST', `/api/platform/restaurants/${r.id}/${confirm.path}`, { reason }); await refresh(); }} />}
    </Dialog>
  );
}
