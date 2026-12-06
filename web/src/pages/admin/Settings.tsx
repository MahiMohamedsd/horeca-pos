/**
 * Licence and paid options of the restaurant, as Evolvit IT set them (read-only for the
 * restaurant). Name, address and business-day cut-off are edited from the Evolvit console.
 */
import { useAuth } from '../../app/auth';
import { Loading, useLoad } from '../../components/ui';
import { useI18n } from '../../i18n';
import { api } from '../../lib/api';

interface LicenceInfo {
  licence: { status: string; validUntil: string; graceDays: number } | null;
  subscriptions: { featureCode: string; startsOn: string; endsOn: string; status: string }[];
  writable: boolean;
  features: string[];
}

export function Settings() {
  const { t } = useI18n();
  const { restaurant } = useAuth();
  const info = useLoad(() => api<LicenceInfo>('GET', '/licence'), []);
  if (!info.data) return <Loading />;
  const l = info.data.licence;
  return (
    <div className="stack">
      <div className="page-head"><h1>{t('admin.settings')}</h1></div>
      <div className="card stack tight">
        <b>{restaurant?.name}</b>
        <span className="small">{t('settings.licence')}: {l ? `${t(`licence.${l.status}`)} · ${t('settings.until')} ${l.validUntil.slice(0, 10)}` : t('licence.NOT_ACTIVATED')}</span>
        {!info.data.writable && <div className="alert warn">{t('admin.licenceInactive')}</div>}
      </div>
      <div className="card flat stack tight small">
        <b>{t('settings.features')}</b>
        {info.data.subscriptions.length === 0 && <span>—</span>}
        {info.data.subscriptions.map((s) => (
          <span key={s.featureCode}>{t(`feature.${s.featureCode}`)} · {s.startsOn.slice(0, 10)} → {s.endsOn.slice(0, 10)} · {t(`licence.${s.status}`)}</span>
        ))}
      </div>
    </div>
  );
}
