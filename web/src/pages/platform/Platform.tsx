/**
 * Evolvit IT console (SUP, AD-03/04/05): client restaurants with their status, licence,
 * one-time activation codes and paid options; and the Evolvit team.
 * Evolvit staff never see a restaurant's money (decision 7): the sheet shows activity only.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Shell } from '../../components/Shell';
import { Confirm, Dialog, Empty, Field, LoadError, Loading, useAction, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface Row { id: string; name: string; status: 'ACTIVE' | 'SUSPENDED'; phone: string | null; licenceValidUntil: string | null }
interface Feature { code: string; name: string }
interface Subscription { featureCode: string; status: 'ACTIVE' | 'SUSPENDED' | 'CANCELLED'; startsOn: string; endsOn: string; price: string }
interface Licence { id: string; status: string; validUntil: string; activatedAt: string }
interface Code { id: string; status: 'NEW' | 'USED' | 'REVOKED'; validMonths: number; expiresAt: string; usedAt: string | null; createdAt: string }
interface Sheet {
  restaurant: { id: string; name: string; address: string | null; phone: string | null; status: string; dayCutoff: string; createdAt: string };
  licences: Licence[]; subscriptions: Subscription[]; activeUsers: number; incidents: { failedPrints: number }; lastActivityAt: string | null; codes: Code[];
}
interface Member { id: string; username: string; fullName: string; active: boolean }

type Tab = 'restaurants' | 'team';
const USERNAME = /^[a-z0-9._-]{3,40}$/;

function useWhen() {
  const { lang } = useI18n();
  return (iso: string | null | undefined, time = true) =>
    iso ? new Date(iso).toLocaleString(lang === 'ar' ? 'ar-DZ' : lang, time ? { dateStyle: 'short', timeStyle: 'short' } : { dateStyle: 'short' }) : '—';
}

export function Platform() {
  const { t } = useI18n();
  const { can } = useAuth();
  const [tab, setTab] = useState<Tab>('restaurants');
  const tabs: Tab[] = can('platform.team') ? ['restaurants', 'team'] : ['restaurants'];
  return (
    <Shell>
      <div className="page-head"><h1>{t('platform.console')}</h1></div>
      <div className="chips" style={{ marginBottom: 16 }}>
        {tabs.map((x) => <button key={x} className={`chip${tab === x ? ' active' : ''}`} onClick={() => setTab(x)}>{t(`platform.tab.${x}`)}</button>)}
      </div>
      {tab === 'restaurants' && <RestaurantsTab />}
      {tab === 'team' && <TeamTab />}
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

function RestaurantsTab() {
  const { t } = useI18n();
  const when = useWhen();
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const list = useLoad(() => api<Row[]>('GET', `/platform/restaurants?status=${status}&q=${encodeURIComponent(q.trim())}`), [status, q]);
  const [creating, setCreating] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  if (list.error) return <LoadError error={list.error} retry={list.reload} />;
  const rows = list.data ?? [];
  const soon = Date.now() + 30 * 86_400_000;
  return (
    <div className="stack">
      <div className="grid" style={{ ['--min' as string]: '170px' }}>
        <Stat label={t('platform.dash.restaurants')} value={rows.length} />
        <Stat label={t('restaurantStatus.ACTIVE')} value={rows.filter((r) => r.status === 'ACTIVE').length} tone="ok" />
        <Stat label={t('restaurantStatus.SUSPENDED')} value={rows.filter((r) => r.status === 'SUSPENDED').length} tone="bad" />
        <Stat label={t('restaurantStatus.PENDING_ACTIVATION')} value={rows.filter((r) => !r.licenceValidUntil).length} tone="warn" />
        <Stat label={t('platform.dash.ending30')} value={rows.filter((r) => r.licenceValidUntil && new Date(r.licenceValidUntil).getTime() < soon).length} tone="warn" />
      </div>
      <div className="row wrap between">
        <div className="row">
          <input className="input" type="search" placeholder={t('common.search')} value={q} onChange={(e) => setQ(e.target.value)} />
          <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">{t('platform.allStatuses')}</option>
            <option value="ACTIVE">{t('restaurantStatus.ACTIVE')}</option>
            <option value="SUSPENDED">{t('restaurantStatus.SUSPENDED')}</option>
          </select>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>{t('platform.newRestaurant')}</button>
      </div>
      {!list.data ? <Loading /> : rows.length === 0 ? <Empty>{t('platform.none')}</Empty> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('platform.restaurant')}</th><th>{t('platform.status')}</th><th>{t('platform.licenceUntil')}</th><th /></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.id}>
                  <td><b>{r.name}</b>{r.phone ? <span className="muted small"> · <bdi>{r.phone}</bdi></span> : null}</td>
                  <td><span className={`badge ${r.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`restaurantStatus.${r.status}`)}</span></td>
                  <td>{r.licenceValidUntil ? when(r.licenceValidUntil, false) : <span className="badge warn">{t('restaurantStatus.PENDING_ACTIVATION')}</span>}</td>
                  <td className="end"><button className="btn ghost small" onClick={() => setOpen(r.id)}>{t('common.open')}</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {creating && <CreateRestaurant onClose={() => { setCreating(false); void list.reload(); }} />}
      {open && <RestaurantSheet id={open} onClose={() => { setOpen(null); void list.reload(); }} />}
    </div>
  );
}

/** A new client restaurant comes with its first manager account (who then enters the code). */
function CreateRestaurant({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ name: '', address: '', phone: '', fullName: '', username: '', password: '' });
  const valid = f.name.trim().length >= 2 && f.fullName.trim().length >= 2 && USERNAME.test(f.username) && f.password.length >= 8;
  const save = async () => {
    const body = {
      name: f.name.trim(), ...(f.address.trim() ? { address: f.address.trim() } : {}), ...(f.phone.trim() ? { phone: f.phone.trim() } : {}),
      manager: { fullName: f.fullName.trim(), username: f.username, password: f.password },
    };
    if (await run(() => api('POST', '/platform/restaurants', body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('platform.newRestaurant')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('common.name')}><input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        <div className="grid">
          <Field label={t('common.address')}><input className="input" maxLength={250} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
          <Field label={t('common.phone')}><input className="input" maxLength={30} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
        <h3>{t('platform.firstManager')}</h3>
        <Field label={t('staff.fullName')}><input className="input" maxLength={80} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('login.username')} hint={t('staff.usernameHint')}><input className="input" autoCapitalize="none" maxLength={40} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></Field>
        <Field label={t('login.password')} hint={t('staff.passwordHint')}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}

/** Sheet of one restaurant: status, licence, activation codes, paid options, activity. */
function RestaurantSheet({ id, onClose }: { id: string; onClose(): void }) {
  const { t } = useI18n();
  const when = useWhen();
  const { can } = useAuth();
  const sheet = useLoad(() => api<Sheet>('GET', `/platform/restaurants/${id}`));
  const features = useLoad(() => api<Feature[]>('GET', '/platform/features'));
  const { busy, run } = useAction();
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [months, setMonths] = useState('12');
  const [statusChange, setStatusChange] = useState<'suspend' | 'reactivate' | null>(null);
  const [editingSub, setEditingSub] = useState<Feature | null>(null);
  if (sheet.error) return <Dialog title="…" onClose={onClose}><LoadError error={sheet.error} retry={sheet.reload} /></Dialog>;
  if (!sheet.data) return <Dialog title="…" onClose={onClose}><Loading /></Dialog>;
  const s = sheet.data;
  const licence = s.licences.find((l) => l.status === 'ACTIVE');
  const sub = (f: string) => s.subscriptions.find((x) => x.featureCode === f);

  const issue = async () => {
    const r = await run(() => api<{ code: string; expiresAt: string }>('POST', `/platform/restaurants/${id}/activation-codes`, { validMonths: Number(months) }));
    if (r) { setCode(r); void sheet.reload(); }
  };

  return (
    <Dialog wide title={s.restaurant.name} onClose={onClose}>
      <div className="stack">
        <div className="row wrap between">
          <span className={`badge ${s.restaurant.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`restaurantStatus.${s.restaurant.status}`)}</span>
          {can('platform.status') && (s.restaurant.status === 'ACTIVE'
            ? <button className="btn small danger" onClick={() => setStatusChange('suspend')}>{t('platform.suspend')}</button>
            : <button className="btn small" onClick={() => setStatusChange('reactivate')}>{t('platform.reactivate')}</button>)}
        </div>
        <div className="grid" style={{ ['--min' as string]: '170px' }}>
          <div><span className="muted small">{t('platform.licenceUntil')}</span><div>{licence ? when(licence.validUntil, false) : t('restaurantStatus.PENDING_ACTIVATION')}</div></div>
          <div><span className="muted small">{t('platform.lastActivity')}</span><div>{when(s.lastActivityAt)}</div></div>
          <div><span className="muted small">{t('platform.activeUsers')}</span><div className="num">{s.activeUsers}</div></div>
          <div><span className="muted small">{t('platform.openIncidents')}</span><div className="num">{s.incidents.failedPrints}</div></div>
        </div>

        {can('platform.licences') && (
          <section className="card flat stack tight">
            <h3>{t('platform.issueCode')}</h3>
            <div className="row wrap">
              <Field label={t('platform.codeMonths')}>
                <select className="input" value={months} onChange={(e) => setMonths(e.target.value)}>{['1', '3', '6', '12', '24', '36'].map((m) => <option key={m} value={m}>{m}</option>)}</select>
              </Field>
              <button className="btn primary" style={{ alignSelf: 'flex-end' }} disabled={busy} onClick={issue}>{t('platform.issueCode')}</button>
            </div>
            {code && (
              <div className="alert warn stack tight">
                <b>{t('platform.codeOnce')}</b>
                <code className="num" style={{ fontSize: '1.4rem', letterSpacing: 2 }}>{code.code}</code>
                <span className="small">{t('platform.codeExpires')} {when(code.expiresAt)}</span>
              </div>
            )}
            <h4 style={{ margin: 0 }}>{t('platform.codes')}</h4>
            {s.codes.length === 0 ? <span className="muted small">{t('platform.noCode')}</span> : (
              <div className="table-wrap">
                <table className="data">
                  <thead><tr><th>{t('platform.createdAt')}</th><th>{t('platform.status')}</th><th className="n">{t('platform.codeMonths')}</th><th>{t('platform.expiresAt')}</th><th>{t('platform.usedAt')}</th><th /></tr></thead>
                  <tbody>
                    {s.codes.map((c) => (
                      <tr key={c.id}>
                        <td>{when(c.createdAt)}</td>
                        <td>{t(`codeStatus.${c.status === 'NEW' ? 'ISSUED' : c.status}`)}</td>
                        <td className="n">{c.validMonths}</td>
                        <td>{when(c.expiresAt)}</td>
                        <td>{when(c.usedAt)}</td>
                        <td className="end">{c.status === 'NEW' && <button className="btn ghost small danger" disabled={busy} onClick={() => run(() => api('POST', `/platform/activation-codes/${c.id}/revoke`), t('common.saved')).then(sheet.reload)}>{t('platform.revoke')}</button>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        <section className="stack tight">
          <h3>{t('platform.options')}</h3>
          <div className="table-wrap">
            <table className="data">
              <thead><tr><th>{t('platform.option')}</th><th>{t('platform.status')}</th><th>{t('platform.from')}</th><th>{t('platform.to')}</th><th className="n">{t('platform.price')}</th><th /></tr></thead>
              <tbody>
                {(features.data ?? []).map((f) => {
                  const x = sub(f.code);
                  return (
                    <tr key={f.code}>
                      <td>{t(`featureName.${f.code}`)}</td>
                      <td>{x ? <span className={`badge ${x.status === 'ACTIVE' ? 'ok' : 'bad'}`}>{t(`subStatus.${x.status}`)}</span> : <span className="muted">{t('platform.featureOff')}</span>}</td>
                      <td>{x ? x.startsOn.slice(0, 10) : '—'}</td>
                      <td>{x ? x.endsOn.slice(0, 10) : '—'}</td>
                      <td className="n num">{x ? Number(x.price).toFixed(2) : '—'}</td>
                      <td className="end">{can('platform.options') && <button className="btn ghost small" onClick={() => setEditingSub(f)}>{t('common.edit')}</button>}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <span className="muted small">{t('platform.dash.noMoney')}</span>
        </section>
      </div>
      {statusChange && (
        <Confirm title={t(statusChange === 'suspend' ? 'platform.suspend' : 'platform.reactivate')} needReason danger={statusChange === 'suspend'}
          onClose={() => setStatusChange(null)}
          onConfirm={async (reason) => { await api('POST', `/platform/restaurants/${id}/${statusChange}`, { reason }); void sheet.reload(); }} />
      )}
      {editingSub && <SubscriptionDialog restaurantId={id} feature={editingSub} current={sub(editingSub.code)} onClose={() => { setEditingSub(null); void sheet.reload(); }} />}
    </Dialog>
  );
}

/** Turns a paid option on for a period (or suspends / cancels it). */
function SubscriptionDialog({ restaurantId, feature, current, onClose }: { restaurantId: string; feature: Feature; current?: Subscription; onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const today = new Date().toISOString().slice(0, 10);
  const inAYear = new Date(Date.now() + 365 * 86_400_000).toISOString().slice(0, 10);
  const [f, setF] = useState({
    startsOn: current?.startsOn.slice(0, 10) ?? today, endsOn: current?.endsOn.slice(0, 10) ?? inAYear,
    price: current ? String(Number(current.price)) : '0', status: current?.status ?? 'ACTIVE',
  });
  const valid = f.startsOn && f.endsOn && f.startsOn <= f.endsOn && Number(f.price.replace(',', '.')) >= 0;
  const save = async () => {
    const body = { ...f, price: Number(f.price.replace(',', '.')).toFixed(2) };
    if (await run(() => api('PUT', `/platform/restaurants/${restaurantId}/subscriptions/${feature.code}`, body), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t(`featureName.${feature.code}`)} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="grid">
        <Field label={t('platform.from')}><input className="input" type="date" value={f.startsOn} onChange={(e) => setF({ ...f, startsOn: e.target.value })} /></Field>
        <Field label={t('platform.to')}><input className="input" type="date" value={f.endsOn} onChange={(e) => setF({ ...f, endsOn: e.target.value })} /></Field>
        <Field label={t('platform.price')}><input className="input num" inputMode="decimal" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} /></Field>
        <Field label={t('platform.status')}>
          <select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Subscription['status'] })}>
            {(['ACTIVE', 'SUSPENDED', 'CANCELLED'] as const).map((x) => <option key={x} value={x}>{t(`subStatus.${x}`)}</option>)}
          </select>
        </Field>
      </div>
    </Dialog>
  );
}

function TeamTab() {
  const { t } = useI18n();
  const team = useLoad(() => api<Member[]>('GET', '/platform/team'));
  const [adding, setAdding] = useState(false);
  if (team.error) return <LoadError error={team.error} retry={team.reload} />;
  return (
    <div className="stack">
      <div className="row wrap between">
        <span className="muted small">{t('platform.teamHint')}</span>
        <button className="btn primary" onClick={() => setAdding(true)}>{t('platform.newMember')}</button>
      </div>
      {!team.data ? <Loading /> : (
        <div className="table-wrap">
          <table className="data">
            <thead><tr><th>{t('common.name')}</th><th>{t('login.username')}</th><th>{t('platform.status')}</th></tr></thead>
            <tbody>
              {team.data.map((m) => (
                <tr key={m.id}><td>{m.fullName}</td><td className="num">{m.username}</td><td>{m.active ? t('common.active') : t('common.inactive')}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {adding && <NewMember onClose={() => { setAdding(false); void team.reload(); }} />}
    </div>
  );
}

function NewMember({ onClose }: { onClose(): void }) {
  const { t } = useI18n();
  const { busy, run } = useAction();
  const [f, setF] = useState({ fullName: '', username: '', password: '' });
  const valid = f.fullName.trim().length >= 2 && USERNAME.test(f.username) && f.password.length >= 8;
  const save = async () => {
    if (await run(() => api('POST', '/platform/team', { ...f, fullName: f.fullName.trim() }), t('common.saved')) !== undefined) onClose();
  };
  return (
    <Dialog title={t('platform.newMember')} onClose={onClose} footer={
      <><button className="btn" onClick={onClose}>{t('common.cancel')}</button><button className="btn primary" disabled={busy || !valid} onClick={save}>{t('common.save')}</button></>
    }>
      <div className="stack">
        <Field label={t('staff.fullName')}><input className="input" maxLength={80} value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
        <Field label={t('login.username')} hint={t('staff.usernameHint')}><input className="input" autoCapitalize="none" maxLength={40} value={f.username} onChange={(e) => setF({ ...f, username: e.target.value.toLowerCase() })} /></Field>
        <Field label={t('login.password')} hint={t('staff.passwordHint')}><input className="input" type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
      </div>
    </Dialog>
  );
}
