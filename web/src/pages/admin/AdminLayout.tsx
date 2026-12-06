/**
 * The manager's back office: a side menu of sections and the selected section. Sections
 * that depend on an optional subscription feature appear only when the restaurant has it,
 * and only when the account holds the permission, so nobody opens a screen that would
 * answer FEATURE_NOT_SUBSCRIBED or PERMISSION_DENIED.
 */
import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../../app/auth';
import { Shell } from '../../components/Shell';
import { useI18n } from '../../i18n';
import { Activation } from './Activation';

interface Section { to: string; key: string; feature?: string; perm: string }

const SECTIONS: Section[] = [
  { to: '/admin', key: 'admin.dashboard', perm: 'reports.view' },
  { to: '/admin/reports', key: 'admin.reports', perm: 'reports.view' },
  { to: '/admin/menu', key: 'admin.menu', perm: 'catalog.manage' },
  { to: '/admin/ingredients', key: 'admin.ingredients', perm: 'catalog.manage' },
  { to: '/admin/stock', key: 'admin.stock', feature: 'STOCK', perm: 'stock.view' },
  { to: '/admin/purchases', key: 'admin.purchases', feature: 'PURCHASES', perm: 'purchases.manage' },
  { to: '/admin/expenses', key: 'admin.expenses', perm: 'finance.manage' },
  { to: '/admin/tables', key: 'admin.tables', perm: 'space.manage' },
  { to: '/admin/reservations', key: 'admin.reservations', perm: 'reservations.manage' },
  { to: '/admin/staff', key: 'admin.staff', perm: 'users.manage' },
  { to: '/admin/promotions', key: 'admin.promotions', perm: 'promo.manage' },
  { to: '/admin/partners', key: 'admin.partners', feature: 'PARTNERS', perm: 'finance.manage' },
  { to: '/admin/printing', key: 'admin.printing', perm: 'printers.manage' },
  { to: '/admin/settings', key: 'admin.settings', perm: 'licence.activate' },
];

export function AdminLayout() {
  const { t } = useI18n();
  const { has, can, restaurant } = useAuth();
  return (
    <Shell>
      <Activation />
      {restaurant && restaurant.status !== 'ACTIVE' && (
        <div className="alert warn" style={{ marginBottom: 16 }}>{t('admin.licenceInactive')}</div>
      )}
      <div className="admin">
        <nav className="sidenav" aria-label={t('nav.sections')}>
          {SECTIONS.filter((s) => (!s.feature || has(s.feature)) && can(s.perm)).map((s) => (
            <NavLink key={s.to} to={s.to} end={s.to === '/admin'}>{t(s.key)}</NavLink>
          ))}
        </nav>
        <div className="grow"><Outlet /></div>
      </div>
    </Shell>
  );
}
