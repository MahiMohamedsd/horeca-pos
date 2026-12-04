/**
 * Restaurant settings (FR-ADM-06): name, contact, logo, brand colour, default language,
 * accepted payment methods and the receipt footer. The colour and logo appear on every staff
 * screen and on the customers' table page.
 */
import { useState } from 'react';
import { useAuth } from '../../app/auth';
import { Field, useAction } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

export function Settings() {
  const { t } = useI18n();
  const { restaurant, refreshRestaurant } = useAuth();
  const { busy, run } = useAction();
  const s = restaurant?.settings;
  const [f, setF] = useState({
    name: s?.name ?? '', address: s?.address ?? '', phone: s?.phone ?? '', logoUrl: s?.logoUrl ?? '', primaryColor: s?.primaryColor ?? '#166534',
    defaultLanguage: s?.defaultLanguage ?? 'fr', paymentMethods: s?.paymentMethods ?? ['CASH', 'CARD'], receiptFooter: s?.receiptFooter ?? '',
  });
  const toggle = (m: string) => setF({ ...f, paymentMethods: f.paymentMethods.includes(m) ? f.paymentMethods.filter((x) => x !== m) : [...f.paymentMethods, m] });
  const save = async () => {
    const body = { ...f, name: f.name.trim(), address: f.address.trim() || null, phone: f.phone.trim() || null, logoUrl: f.logoUrl.trim() || null, receiptFooter: f.receiptFooter.trim() || null };
    if (await run(() => api('PUT', '/api/restaurant/settings', body), t('common.saved')) !== undefined) await refreshRestaurant();
  };
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.settings')}</h1></div>
      <div className="card stack">
        <div className="grid">
          <Field label={t('common.name')}><input className="input" maxLength={120} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
          <Field label={t('common.phone')}><input className="input" maxLength={40} value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        </div>
        <Field label={t('common.address')}><input className="input" maxLength={300} value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <div className="grid">
          <Field label={t('settings.logoUrl')}><input className="input" maxLength={500} value={f.logoUrl} placeholder="https://…" onChange={(e) => setF({ ...f, logoUrl: e.target.value })} /></Field>
          <Field label={t('settings.color')}><input className="input" type="color" value={f.primaryColor} onChange={(e) => setF({ ...f, primaryColor: e.target.value })} /></Field>
          <Field label={t('settings.language')}>
            <select className="input" value={f.defaultLanguage} onChange={(e) => setF({ ...f, defaultLanguage: e.target.value })}>
              {['fr', 'en', 'ar'].map((l) => <option key={l} value={l}>{t(`lang.${l}`)}</option>)}
            </select>
          </Field>
        </div>
        <div className="stack tight">
          <b className="small">{t('settings.paymentMethods')}</b>
          <div className="row wrap">
            {['CASH', 'CARD', 'QR'].map((m) => <label key={m} className="check"><input type="checkbox" checked={f.paymentMethods.includes(m)} onChange={() => toggle(m)} />{t(`method.${m}`)}</label>)}
          </div>
        </div>
        <Field label={t('settings.receiptFooter')}><textarea className="input" maxLength={500} value={f.receiptFooter} onChange={(e) => setF({ ...f, receiptFooter: e.target.value })} /></Field>
        <div><button className="btn primary" disabled={busy || !f.name.trim() || f.paymentMethods.length === 0} onClick={save}>{t('common.save')}</button></div>
      </div>
      {restaurant && (
        <div className="card flat stack tight small">
          <b>{t('settings.subscription')}</b>
          <span>{t('settings.licence')}: {t(`licence.${restaurant.licenceStatus}`)}{restaurant.licenceValidUntil ? ` · ${t('settings.until')} ${restaurant.licenceValidUntil}` : ''}</span>
          <span>{t('settings.features')}: {restaurant.features.length ? restaurant.features.map((x) => t(`feature.${x}`)).join(', ') : '—'}</span>
        </div>
      )}
    </div>
  );
}
