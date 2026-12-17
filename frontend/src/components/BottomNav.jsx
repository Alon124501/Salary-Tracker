import { useEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { clearCache } from '../hooks/useFetch.js';
import { unsubscribePush } from '../push.js';

const items = [
  { path: '/', icon: 'home', label: 'בית' },
  { path: '/entry', icon: 'add_circle', label: 'דיווח' },
  { path: '/screening-locations', icon: 'business', label: 'סקר' },
  { path: '/portal', icon: 'hub', label: 'פורטל' },
];

export default function BottomNav() {
  const navigate = useNavigate();
  const location = useLocation();
  // Admin page has a 64px tab rail on the right edge (mobile): keep the pill in the content area beside it
  const besideRail = location.pathname.startsWith('/admin');

  // Hide on scroll down, show on scroll up / near the top. Stays hidden at the
  // bottom of the page (iOS bounce there must not bring it back over the last row).
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);
  useEffect(() => {
    lastY.current = window.scrollY;
    setHidden(false); // new page: always start visible
    function onScroll() {
      const y = window.scrollY;
      const delta = y - lastY.current;
      if (Math.abs(delta) < 8) return; // ignore jitter
      const atBottom = window.innerHeight + y >= document.documentElement.scrollHeight - 4;
      if (y < 64) setHidden(false);
      else if (delta > 0) setHidden(true);
      else if (!atBottom) setHidden(false);
      lastY.current = y;
    }
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, [location.pathname]);

  function logout() {
    unsubscribePush().finally(() => {
      clearCache();
      localStorage.removeItem('token');
      localStorage.removeItem('username');
      window.location.href = '/login';
    });
  }

  return (
    <nav className="lg:hidden fixed bottom-5 z-50 max-w-md flex items-center justify-around px-2 py-2 bg-white/95 backdrop-blur-2xl rounded-3xl border border-white/80 transition-transform duration-300 ease-out motion-reduce:transition-none"
      aria-hidden={hidden || undefined}
      style={{
        boxShadow: '0 8px 32px rgba(0,0,0,0.12), 0 2px 8px rgba(0,0,0,0.06)',
        left: besideRail ? 'calc(50% - 32px)' : '50%',
        width: besideRail ? 'calc(100% - 64px - 2.5rem)' : 'calc(100% - 2.5rem)',
        transform: `translate(-50%, ${hidden ? 'calc(100% + 2rem)' : '0'})`,
      }}>
      {items.map(item => {
        const active = location.pathname === item.path || (item.path !== '/' && location.pathname.startsWith(item.path));
        return (
          <button
            key={item.path}
            onClick={() => navigate(item.path)}
            className={`flex flex-col items-center justify-center px-4 py-2 rounded-2xl transition-all duration-200 active:scale-95 ${
              active
                ? 'brand-gradient text-white scale-[1.02]'
                : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
            }`}
            style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.35)' } : {}}
          >
            <span
              className="material-symbols-outlined text-[22px]"
              style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}
            >{item.icon}</span>
            <span className="text-[10px] font-semibold tracking-wide mt-0.5">
              {item.label}
            </span>
          </button>
        );
      })}

    </nav>
  );
}
