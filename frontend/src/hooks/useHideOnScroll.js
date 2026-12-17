import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';

// Shared rule for floating mobile controls (BottomNav, Dashboard "+" button) so they
// hide and return together: hide on scroll down, show on scroll up / near the top.
// Stays hidden at the bottom of the page (iOS bounce there must not bring it back
// over the last row). Resets to visible on every route change.
export function useHideOnScroll() {
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState(false);
  const lastY = useRef(0);

  useEffect(() => {
    lastY.current = window.scrollY;
    setHidden(false);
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
  }, [pathname]);

  return hidden;
}
