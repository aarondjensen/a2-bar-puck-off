import { useEffect, useState } from "react";

// A small card saying a newer build is live. Compares the entry file named in the live index.html with the one
// this page loaded, when the app comes back to the front and every 10 minutes. Never reloads on its own.
const ENTRY = /\/assets\/index-[\w-]+\.js/;

export default function UpdateBanner() {
  const [stale, setStale] = useState(false);

  useEffect(() => {
    const running = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute("src")?.match(ENTRY)?.[0];
    if (!running) return undefined; // development server
    const check = async () => {
      if (document.visibilityState !== "visible") return;
      try {
        const res = await fetch("/index.html", { cache: "no-store" });
        const latest = res.ok && (await res.text()).match(ENTRY)?.[0];
        if (latest && latest !== running) setStale(true);
      } catch { /* offline: try again later */ }
    };
    const timer = setInterval(check, 10 * 60000);
    document.addEventListener("visibilitychange", check);
    return () => { clearInterval(timer); document.removeEventListener("visibilitychange", check); };
  }, []);

  if (!stale) return null;
  return (
    <div role="status" style={{
      position: 'fixed', left: 12, right: 12, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 5rem)', zIndex: 950, maxWidth: 384, margin: '0 auto',
      display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderRadius: 16,
      background: '#111827', color: '#fff', fontSize: '14px', textAlign: 'left', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.25)',
    }}>
      <span style={{ flex: 1 }}>A new version is available.</span>
      <button type="button" onClick={() => window.location.reload()} style={{
        border: 0, borderRadius: 999, height: 36, padding: '0 16px', background: '#fff', color: '#111827',
        font: 'inherit', fontWeight: 700, cursor: 'pointer',
      }}>Reload</button>
    </div>
  );
}
