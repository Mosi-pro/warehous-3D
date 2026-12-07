import { lazy, Suspense, useEffect } from 'react'
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom'
import Layout from './components/Layout'
import { Spinner } from './components/ui'
import CheckoutPage from './pages/Checkout'
import DashboardPage from './pages/Dashboard'
import LoginPage from './pages/Login'
import OrdersPage from './pages/Orders'
import ShopPage from './pages/Shop'
import StationPage from './pages/Station'
import { useAuth } from './store/auth'
import { connectLive, disconnectLive } from './store/live'

const WarehousePage = lazy(() => import('./pages/Warehouse'))
const AdminPage = lazy(() => import('./pages/Admin'))

function Protected() {
  const token = useAuth((s) => s.token)
  useEffect(() => {
    if (token) connectLive()
    return () => { if (!useAuth.getState().token) disconnectLive() }
  }, [token])
  if (!token) return <Navigate to="/login" replace />
  return <Layout />
}

function AdminOnly({ children }: { children: React.ReactNode }) {
  const role = useAuth((s) => s.user?.role)
  return role === 'admin' ? <>{children}</> : <Navigate to="/" replace />
}

const fallback = <div className="flex h-full items-center justify-center"><Spinner /></div>

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={fallback}>
        <Routes>
          <Route path="/login" element={<LoginPage />} />
          <Route element={<Protected />}>
            <Route index element={<DashboardPage />} />
            <Route path="shop" element={<ShopPage />} />
            <Route path="orders" element={<OrdersPage />} />
            <Route path="warehouse" element={<WarehousePage />} />
            <Route path="station" element={<StationPage />} />
            <Route path="checkout" element={<CheckoutPage />} />
            <Route path="admin" element={<AdminOnly><AdminPage /></AdminOnly>} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </BrowserRouter>
  )
}
