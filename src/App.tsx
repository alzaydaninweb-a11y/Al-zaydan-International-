import React, { lazy, Suspense, Component, ReactNode, useEffect } from 'react';
import { BrowserRouter, StaticRouter, Routes, Route, useLocation, useNavigate } from 'react-router-dom';

// ── Storefront pages — always eager (small, needed immediately) ───────────────
import Layout           from './components/Layout';
import Home             from './pages/Home';
import ProductPage      from './pages/ProductPage';
import CartPage         from './pages/CartPage';
import CheckoutPage     from './pages/CheckoutPage';
import OrderSuccessPage from './pages/OrderSuccessPage';
import SearchPage       from './pages/SearchPage';
import AboutPage        from './pages/AboutPage';
import SolutionsPage    from './pages/SolutionsPage';
import ContactPage      from './pages/ContactPage';
import LegalPage        from './pages/LegalPage';
import BlogPage         from './pages/BlogPage';
import BlogPostPage     from './pages/BlogPostPage';
import RFQPage          from './pages/RFQPage';
import CategoriesMobilePage from './pages/CategoriesMobilePage';
import ScrollToTop      from './components/ScrollToTop';
import TrafficSafetyPage        from './pages/TrafficSafetyPage';
import ReflectiveSheetingPage   from './pages/ReflectiveSheetingPage';
import PackagingMaterialsPage   from './pages/PackagingMaterialsPage';
import RoadSafetyPage           from './pages/RoadSafetyPage';

import { CartProvider }  from './context/CartContext';
import { StoreProvider, useStore } from './context/StoreContext';
import ScriptInjector    from './components/ScriptInjector';
import seoCatalogConfig  from './data/seoCatalogConfig.json';
import { trailingPath }  from './lib/seoUrl';

// ── Admin panel — lazy loaded (large, only needed by admins) ──────────────────
const AdminApp = lazy(() =>
  import('./admin/AdminApp').catch((err) => {
    console.warn('Failed to load AdminApp module, auto-refreshing page...', err);
    window.location.reload();
    return new Promise(() => {});
  })
);

// ── Admin loading fallback ────────────────────────────────────────────────────
const AdminFallback = () => (
  <div style={{
    minHeight: '100vh',
    background: 'linear-gradient(140deg, #0a0f1e 0%, #0f172a 40%, #1a1040 100%)',
    display: 'flex', alignItems: 'center', justifyContent: 'center',
  }}>
    <div style={{
      width: 40, height: 40,
      border: '3px solid rgba(99,102,241,0.2)',
      borderTopColor: '#6366f1',
      borderRadius: '50%',
      animation: 'spin 0.8s linear infinite',
    }} />
    <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>
  </div>
);

// ── Error Boundary — catches any crash and resets to homepage ─────────────────
// Prevents the blank white screen caused by unhandled render errors.
interface ErrorBoundaryState { hasError: boolean; error: Error | null; }
class AppErrorBoundary extends Component<{ children: ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, error: null };

  static getDerivedStateFromError(error: Error) {
    return { hasError: true, error };
  }

  componentDidCatch(err: Error, info: React.ErrorInfo) {
    console.error('[AppErrorBoundary] Caught error:', err, info);
  }

  handleReset = () => {
    this.setState({ hasError: false, error: null });
    window.location.href = '/';
  };

  render() {
    if (this.state.hasError) {
      return (
        <div style={{
          minHeight: '100vh', display: 'flex', flexDirection: 'column',
          alignItems: 'center', justifyContent: 'center',
          background: '#f8fafc', gap: 16, padding: 24
        }}>
          <div style={{ fontSize: 48 }}>⚠️</div>
          <h2 style={{ fontSize: 20, fontWeight: 800, color: '#0f172a', margin: 0 }}>
            Something went wrong
          </h2>
          <p style={{ color: '#ef4444', fontSize: 14, margin: 0, textAlign: 'center', fontFamily: 'monospace', background: '#fee2e2', padding: 12, borderRadius: 8, maxWidth: 600 }}>
            {this.state.error?.toString() || 'Unknown error'}
          </p>
          <pre style={{ color: '#475569', fontSize: 11, textAlign: 'left', background: '#e2e8f0', padding: 12, borderRadius: 8, maxWidth: 700, maxHeight: 200, overflow: 'auto' }}>
            {this.state.error?.stack || ''}
          </pre>
          <button
            onClick={this.handleReset}
            style={{
              background: '#2563eb', color: '#fff', border: 'none',
              padding: '10px 24px', borderRadius: 8, fontSize: 14,
              fontWeight: 700, cursor: 'pointer'
            }}
          >
            ← Back to Homepage
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// ── Redirects Controller — matches router paths against active & legacy redirects ─
function RedirectController() {
  const { redirects } = useStore();
  const location = useLocation();
  const navigate = useNavigate();

  useEffect(() => {
    const currentPath = location.pathname.toLowerCase().replace(/\/$/, '');

    // Check hardcoded legacy category 301s inside client-side SPA routing too
    if (currentPath.startsWith('/category/')) {
      const catSlug = currentPath.slice('/category/'.length);
      if (catSlug === 'bulk-deals' || catSlug === 'bulk-offers') {
        navigate('/search/', { replace: true });
        return;
      }
      const legacyTarget = (seoCatalogConfig.legacyCategoryRedirects as Record<string, string>)[catSlug];
      if (legacyTarget) {
        navigate(`/category/${legacyTarget}/`, { replace: true });
        return;
      }
    }

    // Removed / renamed product slug redirect
    if (currentPath === '/product/tesa-4338-tape') {
      navigate('/product/tesa-4338-high-performance-masking-tape-for-high-temperature-paint-masking/', { replace: true });
      return;
    }

    if (!redirects || redirects.length === 0) return;

    const matched = redirects.find(r => {
      if (!r.active) return false;
      const oldUrlClean = r.oldUrl.trim().toLowerCase().replace(/\/$/, '');
      return oldUrlClean === currentPath ||
             (oldUrlClean.startsWith('/') ? oldUrlClean : '/' + oldUrlClean) === currentPath;
    });

    if (matched) {
      let target = matched.newUrl.trim();
      if (target.startsWith('http')) {
        window.location.href = target;
      } else {
        navigate(trailingPath(target), { replace: true });
      }
    }
  }, [location.pathname, redirects, navigate]);

  return null;
}

// ── App ───────────────────────────────────────────────────────────────────────
export default function App({ ssrLocation }: { ssrLocation?: string } = {}) {
  const routerChildren = (
    <>
      <RedirectController />
      <ScrollToTop />
      <Routes>
        {/* Admin Panel — lazy loaded, scoped Suspense, separate from storefront */}
        <Route
          path="/admin/*"
          element={
            <AppErrorBoundary>
              <Suspense fallback={<AdminFallback />}>
                <AdminApp />
              </Suspense>
            </AppErrorBoundary>
          }
        />

        {/* DM Panel removed */}

        {/* Main Storefront — ALL EAGER, zero Suspense, zero blank flash */}
        <Route path="/" element={<Layout />}>
          <Route index                element={<Home />} />
          <Route path="about"         element={<AboutPage />} />
          <Route path="solutions"     element={<SolutionsPage />} />
          <Route path="contact"       element={<ContactPage />} />
          <Route path="legal"         element={<LegalPage />} />
          <Route path="search"        element={<SearchPage />} />
          <Route path="category/:slug/page/:page" element={<SearchPage />} />
          <Route path="category/:slug" element={<SearchPage />} />
          <Route path="categories"    element={<CategoriesMobilePage />} />
          <Route path="product/:slug" element={<ProductPage />} />
          <Route path="cart"          element={<CartPage />} />
          <Route path="checkout"      element={<CheckoutPage />} />
          <Route path="order-success" element={<OrderSuccessPage />} />
          <Route path="blog"          element={<BlogPage />} />
          <Route path="blog/:slug"    element={<BlogPostPage />} />
          <Route path="rfq"           element={<RFQPage />} />
          {/* SEO keyword landing pages */}
          <Route path="traffic-safety-equipment-uae"   element={<TrafficSafetyPage />} />
          <Route path="road-safety-products-uae"       element={<RoadSafetyPage />} />
          <Route path="reflective-sheeting-uae"        element={<ReflectiveSheetingPage />} />
          <Route path="packaging-materials-supplier-uae" element={<PackagingMaterialsPage />} />
          <Route path="*"             element={<Home />} />
        </Route>
      </Routes>
    </>
  );

  return (
    <AppErrorBoundary>
      <StoreProvider>
        <ScriptInjector />
        <CartProvider>
          {ssrLocation ? (
            <StaticRouter location={ssrLocation}>
              {routerChildren}
            </StaticRouter>
          ) : (
            <BrowserRouter>
              {routerChildren}
            </BrowserRouter>
          )}
        </CartProvider>
      </StoreProvider>
    </AppErrorBoundary>
  );
}
