/**
 * Routes of the screens.
 *
 *   /login           sign-in for every account
 *   /server          server app: floor plan, then one table
 *   /pos             cashier's till
 *   /admin/...       manager's back office
 *   /platform        Evolvit IT console
 *   /t/{qrToken}     customer's table page (public, no account)
 *
 * One app for every profile (CDC v1.4): what a person sees follows their permissions. The API
 * checks permissions again on every call, so the routing only spares people screens they cannot use.
 */
import type { ReactNode } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { Loading } from '../components/ui';
import { canCash, homeOf, managesRestaurant, takesOrders, type Me } from '../lib/session';
import { Login } from '../pages/Login';
import { AdminLayout } from '../pages/admin/AdminLayout';
import { Partners, Promotions } from '../pages/admin/Commercial';
import { Expenses } from '../pages/admin/Expenses';
import { Ingredients } from '../pages/admin/Ingredients';
import { Menu } from '../pages/admin/Menu';
import { Printing } from '../pages/admin/Printing';
import { Purchases } from '../pages/admin/Purchases';
import { Dashboard, Reports } from '../pages/admin/Reports';
import { Reservations } from '../pages/admin/Reservations';
import { Settings } from '../pages/admin/Settings';
import { Staff } from '../pages/admin/Staff';
import { Stock } from '../pages/admin/Stock';
import { Tables } from '../pages/admin/Tables';
import { Platform } from '../pages/platform/Platform';
import { Pos } from '../pages/pos/Pos';
import { Floor } from '../pages/server/Floor';
import { TableScreen } from '../pages/server/TableScreen';
import { TablePage } from '../pages/table/TablePage';
import { useAuth } from './auth';


/** Lets a person in when signed in and allowed; otherwise sends them to login or their home. */
function Guard({ allow, children }: { allow(me: Me): boolean; children: ReactNode }) {
  const { me, ready } = useAuth();
  if (!ready) return <Loading />;
  if (!me) return <Navigate to="/login" replace />;
  if (!allow(me)) return <Navigate to={homeOf(me)} replace />;
  return <>{children}</>;
}

const manager = (me: Me) => !me.platform && managesRestaurant(me);
const platform = (me: Me) => me.platform;
const staff = (check: (me: Me) => boolean) => (me: Me) => !me.platform && check(me);

function Home() {
  const { me, ready } = useAuth();
  if (!ready) return <Loading />;
  return <Navigate to={me ? homeOf(me) : '/login'} replace />;
}

export function App() {
  return (
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/login" element={<Login />} />
        <Route path="/t/:qrToken" element={<TablePage />} />
        <Route path="/server" element={<Guard allow={staff(takesOrders)}><Floor /></Guard>} />
        <Route path="/server/tables/:tableId" element={<Guard allow={staff(takesOrders)}><TableScreen /></Guard>} />
        <Route path="/pos" element={<Guard allow={staff(canCash)}><Pos /></Guard>} />
        <Route path="/platform" element={<Guard allow={platform}><Platform /></Guard>} />
        <Route path="/admin" element={<Guard allow={manager}><AdminLayout /></Guard>}>
          <Route index element={<Dashboard />} />
          <Route path="reports" element={<Reports />} />
          <Route path="menu" element={<Menu />} />
          <Route path="ingredients" element={<Ingredients />} />
          <Route path="stock" element={<Stock />} />
          <Route path="purchases" element={<Purchases />} />
          <Route path="expenses" element={<Expenses />} />
          <Route path="tables" element={<Tables />} />
          <Route path="reservations" element={<Reservations />} />
          <Route path="staff" element={<Staff />} />
          <Route path="promotions" element={<Promotions />} />
          <Route path="partners" element={<Partners />} />
          <Route path="printing" element={<Printing />} />
          <Route path="settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Home />} />
      </Routes>
    </BrowserRouter>
  );
}
