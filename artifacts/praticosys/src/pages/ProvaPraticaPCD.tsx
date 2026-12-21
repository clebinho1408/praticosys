import { User } from '../types';
import PCDCondutores from './PCDCondutores';
import AdminDashboard from './AdminDashboard';

interface Props {
  user: User | null;
  view: 'dashboard' | 'condutores';
}

export default function ProvaPraticaPCD({ user, view }: Props) {
  if (!user) return null;
  if (view === 'dashboard') return <AdminDashboard user={user} filterModule="pcd" />;
  if (view === 'condutores') return <PCDCondutores user={user} />;
  return null;
}
