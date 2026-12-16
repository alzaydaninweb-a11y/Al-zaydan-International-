import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { AdminAuthProvider, useAdminAuth } from '../context/AdminAuthContext';
import AdminLogin from './AdminLogin';
import AdminLayout from './AdminLayout';
import AdminDashboard from './pages/AdminDashboard';
import AdminProducts from './pages/AdminProducts';
import AdminProductForm from './pages/AdminProductForm';
import AdminCategories from './pages/AdminCategories';
import AdminHomepage from './pages/AdminHomepage';
import AdminOrders from './pages/AdminOrders';
import AdminVideos from './pages/AdminVideos';
import AdminBlogs from './pages/AdminBlogs';
import AdminBlogForm from './pages/AdminBlogForm';
import AdminSettings from './pages/AdminSettings';
import AdminCustomerSupport from './pages/AdminCustomerSupport';
import AdminExpertProfile from './pages/AdminExpertProfile';
import AdminMarketing from './pages/AdminMarketing';
import AdminSitemap from './pages/AdminSitemap';
import AdminSEODashboard from './pages/AdminSEODashboard';
import AdminSEOBulk from './pages/AdminSEOBulk';
import AdminRedirects from './pages/AdminRedirects';
import AdminPageSEO from './pages/AdminPageSEO';
import { useSEO } from '../lib/useSEO';
import { ensureLiveListeners } from '../context/StoreContext';

function AdminRoutes() {
  const { isAuthenticated, loading, isIpAuthorized, ipLoading } = useAdminAuth();

  React.useEffect(() => {
    ensureLiveListeners();
  }, []);

  useSEO({
    title: 'Admin | Al Zaydan International',
    description: 'Internal administration panel.',
    canonical: 'https://alzaydaninternational.com/admin/',
    noIndex: true,
    noFollow: false,
  });

  // Wait for Firebase to resolve auth state & IP check (prevents login flash on refresh)
  if (loading || ipLoading) {
    return (
      <div
        style={{
          minHeight: '100vh',
          background: 'linear-gradient(140deg, #0a0f1e 0%, #0f172a 40%, #1a1040 100%)',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          flexDirection: 'column',
          gap: 16,
        }}
      >
        <div
          style={{
            width: 44,
            height: 44,
            border: '3px solid rgba(99,102,241,0.2)',
            borderTopColor: '#6366f1',
            borderRadius: '50%',
            animation: 'spin 0.8s linear infinite',
          }}
        />
        <p style={{ color: '#6366f1', fontSize: '0.82rem', fontFamily: 'Inter, sans-serif', fontWeight: 600 }}>
          Verifying security & credentials…
        </p>
        <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
      </div>
    );
  }

  // 1. IP restriction check
  if (!isIpAuthorized) {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col items-center justify-center p-6 text-center font-sans">
        <div className="max-w-md space-y-4">
          <h1 className="text-6xl font-extrabold text-slate-300 tracking-tight">404</h1>
          <h2 className="text-xl font-bold text-slate-800">Page no longer exists</h2>
          <p className="text-sm text-slate-500 leading-relaxed">
            The page you are looking for has been removed, had its name changed, or is temporarily unavailable.
          </p>
          <div className="pt-4">
            <a
              href="/"
              className="inline-flex items-center justify-center bg-blue-600 hover:bg-blue-700 text-white font-bold px-6 py-2.5 rounded-xl text-sm transition-colors shadow-sm"
            >
              Go to Homepage
            </a>
          </div>
        </div>
      </div>
    );
  }

  if (!isAuthenticated) {
    return <AdminLogin />;
  }

  return (
    <Routes>
      <Route element={<AdminLayout />}>
        <Route index element={<Navigate to="dashboard" replace />} />
        <Route path="dashboard"          element={<AdminDashboard />} />
        <Route path="products"           element={<AdminProducts />} />
        <Route path="products/new"       element={<AdminProductForm />} />
        <Route path="products/edit/:id"  element={<AdminProductForm />} />
        <Route path="categories"         element={<AdminCategories />} />
        <Route path="homepage"           element={<AdminHomepage />} />
        <Route path="orders"             element={<AdminOrders />} />
        <Route path="videos"             element={<AdminVideos />} />
        <Route path="blogs"              element={<AdminBlogs />} />
        <Route path="blogs/new"          element={<AdminBlogForm />} />
        <Route path="blogs/edit/:id"     element={<AdminBlogForm />} />
        <Route path="support"            element={<AdminCustomerSupport />} />
        <Route path="expert"             element={<AdminExpertProfile />} />
        <Route path="marketing"          element={<AdminMarketing />} />
        <Route path="sitemap"            element={<AdminSitemap />} />
        <Route path="seo-dashboard"      element={<AdminSEODashboard />} />
        <Route path="seo-bulk"           element={<AdminSEOBulk />} />
        <Route path="redirects"          element={<AdminRedirects />} />
        <Route path="page-seo"           element={<AdminPageSEO />} />
        <Route path="settings"           element={<AdminSettings />} />
        <Route path="*"                  element={<Navigate to="dashboard" replace />} />
      </Route>
    </Routes>
  );
}

export default function AdminApp() {
  return (
    <AdminAuthProvider>
      <AdminRoutes />
    </AdminAuthProvider>
  );
}
