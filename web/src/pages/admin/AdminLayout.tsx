/**
 * The manager's back office: a side menu of sections and the selected section. Sections
 * that depend on an optional subscription feature appear only when the restaurant has it,
 * so a manager never opens a screen that would answer FEATURE_UNAVAILABLE.
 */
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../../app/auth';
import { Shell } from '../../components/Shell';
import { useI18n } from '../../i18n';
import { Activation } from './Activation';

interface Section { to: string; key: string; feature?: string }

const SECTIONS: Section[] = [
  { to: '/admin', key: 'admin.dashboard' },
  { to: '/admin/reports', key: 'admin.reports' },
  { to: '/admin/menu', key: 'admin.menu' },
  { to: '/admin/ingredients', key: 'admin.ingredients' },
  { to: '/admin/stock', key: 'admin.stock', feature: 'STOCK' },
  { to: '/admin/purchases', key: 'admin.purchases', feature: 'PURCHASES' },
  { to: '/admin/expenses', key: 'admin.expenses' },
  { to: '/admin/tables', key: 'admin.tables' },
  { to: '/admin/reservations', key: 'admin.reservations' },
  { to: '/admin/staff', key: 'admin.staff' },
  { to: '/admin/promotions', key: 'admin.promotions' },
  { to: '/admin/partners', key: 'admin.partners', feature: 'PARTNERS' },
  { to: '/admin/printing', key: 'admin.printing' },
  { to: '/admin/settings', key: 'admin.settings' },
];

export function AdminLayout() {
  const { t } = useI18n();
  const { has, restaurant } = useAuth();
  return (
    <Shell>
      <Activation />
      {restaurant && restaurant.licenceStatus === 'SUSPENDED' && (
        <div className="alert warn" style={{ marginBottom: 16 }}>{t('admin.licenceInactive')}</div>
      )}
      <div className="admin">
        <nav className="sidenav" aria-label={t('nav.sections')}>
          {SECTIONS.filter((s) => !s.feature || has(s.feature)).map((s) => (
            <NavLink key={s.to} to={s.to} end={s.to === '/admin'}>{t(s.key)}</NavLink>
          ))}
        </nav>
        <div className="grow"><Outlet /></div>
      </div>
    </Shell>
  );
}
