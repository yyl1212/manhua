import { requireAdmin } from '@/lib/auth-http'
import SiteHeader from '@/components/SiteHeader'
import './studio.css'
export default async function PrivateLayout({ children }: { children: React.ReactNode }) {
  const admin = await requireAdmin()
  return (
    <>
      <SiteHeader admin={admin} />
      {children}
    </>
  )
}
