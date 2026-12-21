import './globals.css';
import Shell from '../components/Shell';
export const metadata = { title: 'EnterpriseX', description: 'Integrated finance, procurement, inventory and sales ERP' };
export default function Layout({ children }: { children: React.ReactNode }) {
  return <html lang="en"><body><Shell>{children}</Shell></body></html>;
}
