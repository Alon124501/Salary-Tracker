import { useState, useEffect } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import api from '../api.js';
import { clearCache } from '../hooks/useFetch.js';
import { unsubscribePush } from '../push.js';

const navItems = [
  { path: '/', icon: 'home', label: 'בית' },
  { path: '/entry', icon: 'add_circle', label: 'דיווח' },
  { path: '/screening-locations', icon: 'business', label: 'סקר' },
  { path: '/portal', icon: 'hub', label: 'פורטל' },
];

export default function Navbar() {
  const navigate = useNavigate();
  const location = useLocation();
  const [displayName, setDisplayName] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);

  useEffect(() => {
    api.get('/auth/me').then(({ data }) => {
      const first = data.first_name || '';
      const last = data.last_name || '';
      setDisplayName(first || last ? `${first} ${last}`.trim() : data.username || '');
      setIsAdmin(!!data.is_admin);
    }).catch(() => {
      setDisplayName(localStorage.getItem('username') || '');
    });
  }, []);

  function logout() {
    unsubscribePush().finally(() => {
      clearCache();
      localStorage.removeItem('token');
      localStorage.removeItem('username');
      window.location.href = '/login';
    });
  }

  return (
    <header className="fixed top-0 w-full z-50 bg-slate-50/95 backdrop-blur-2xl">
      <div className="flex items-center h-[72px] px-4 sm:px-6">

        {/* Right edge (RTL start): logout (edge) + settings + admin + greeting — same colors as BottomNav: slate glyphs, active = gradient pill */}
        <div className="flex items-center gap-1 flex-shrink-0">
          <button
            onClick={logout}
            className="flex items-center justify-center w-10 h-10 rounded-full text-slate-400 hover:text-slate-600 hover:bg-slate-100 transition-all duration-200 active:scale-95"
            title="התנתקות"
          >
            <span className="material-symbols-outlined text-[22px]">logout</span>
          </button>
          <button
            onClick={() => navigate('/settings')}
            className={`flex items-center justify-center w-10 h-10 rounded-full transition-all duration-200 active:scale-95 ${
              location.pathname === '/settings' ? 'brand-gradient text-white' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
            }`}
            title="הגדרות"
          >
            <span
              className="material-symbols-outlined text-[22px]"
              style={{ fontVariationSettings: location.pathname === '/settings' ? "'FILL' 1" : "'FILL' 0" }}
            >manage_accounts</span>
          </button>
          {isAdmin && (
            <button
              onClick={() => navigate('/admin')}
              className={`flex items-center justify-center w-10 h-10 rounded-full transition-all duration-200 active:scale-95 ${
                location.pathname === '/admin' ? 'brand-gradient text-white' : 'text-slate-400 hover:text-slate-600 hover:bg-slate-100'
              }`}
              title="מנהל"
            >
              <span
                className="material-symbols-outlined text-[22px]"
                style={{ fontVariationSettings: location.pathname === '/admin' ? "'FILL' 1" : "'FILL' 0" }}
              >admin_panel_settings</span>
            </button>
          )}
          {displayName && (
            <span className="text-sm font-semibold text-slate-600 hidden sm:block ms-2">
              שלום, <span className="brand-gradient-text">{displayName}</span>
            </span>
          )}
        </div>

        {/* Center: nav items — desktop only */}
        <div className="hidden lg:flex flex-1 items-center justify-center gap-2">
          {navItems.map(item => {
            const active = location.pathname === item.path || (item.path !== '/' && location.pathname.startsWith(item.path));
            return (
              <button
                key={item.path}
                onClick={() => navigate(item.path)}
                className={`flex flex-col items-center justify-center px-5 py-2 rounded-2xl transition-all duration-200 active:scale-95 ${
                  active
                    ? 'brand-gradient text-white scale-[1.02]'
                    : 'text-slate-400 hover:text-slate-600 hover:bg-slate-50'
                }`}
                style={active ? { boxShadow: '0 4px 14px rgba(139,53,217,0.35)' } : {}}
              >
                <span
                  className="material-symbols-outlined text-[26px]"
                  style={{ fontVariationSettings: active ? "'FILL' 1" : "'FILL' 0" }}
                >{item.icon}</span>
                <span className="text-[10px] font-bold tracking-wide mt-0.5">{item.label}</span>
              </button>
            );
          })}
        </div>

        {/* Left edge (RTL end): company logo. ms-auto pushes it to the far left */}
        <div className="flex items-center cursor-pointer flex-shrink-0 ms-auto" onClick={() => navigate('/')}>
          <img src="/logo-wide.png" alt="MPCHECK" className="h-12 w-auto object-contain" />
        </div>
      </div>
    </header>
  );
}
