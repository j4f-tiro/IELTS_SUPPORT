import { lazy, Suspense, useEffect, useState } from 'react';
import { useLiveQuery } from 'dexie-react-hooks';
import { db } from './db/db';
import { countDue } from './db/srs';
import type { Skill } from './db/types';
import Home from './features/home/Home';

// Code-split: mỗi feature chỉ tải JS khi mở tab đó → bundle ban đầu nhỏ, load tức thì.
// Home để eager vì là trang đáp xuống đầu tiên.
const Vocab = lazy(() => import('./features/vocab/Vocab'));
const Reading = lazy(() => import('./features/reading/Reading'));
const Writing = lazy(() => import('./features/writing/Writing'));
const Listening = lazy(() => import('./features/listening/Listening'));
const Speaking = lazy(() => import('./features/speaking/Speaking'));
const Stats = lazy(() => import('./features/stats/Stats'));
const Roadmap = lazy(() => import('./features/roadmap/Roadmap'));
const Grammar = lazy(() => import('./features/grammar/Grammar'));
const AIProviders = lazy(() => import('./components/AIProviders'));

type Tab = 'home' | Skill | 'stats' | 'roadmap' | 'settings';

const NAV: { tab: Tab; label: string; icon: string }[] = [
  { tab: 'home', label: 'Trang chủ', icon: '🏠' },
  { tab: 'roadmap', label: 'Lộ trình', icon: '🗺️' },
  { tab: 'vocab', label: 'Từ vựng', icon: '📚' },
  { tab: 'grammar', label: 'Ngữ pháp', icon: '🔤' },
  { tab: 'reading', label: 'Reading', icon: '📖' },
  { tab: 'listening', label: 'Listening', icon: '🎧' },
  { tab: 'writing', label: 'Writing', icon: '✍️' },
  { tab: 'speaking', label: 'Speaking', icon: '🗣️' },
  { tab: 'stats', label: 'Tiến độ', icon: '📊' },
  { tab: 'settings', label: 'Cài đặt', icon: '⚙️' },
];

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(
    () => (localStorage.getItem('theme') as 'light' | 'dark') || 'light',
  );
  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('theme', theme);
  }, [theme]);
  return { theme, toggle: () => setTheme((t) => (t === 'light' ? 'dark' : 'light')) };
}

function useSeeding() {
  const [seeding, setSeeding] = useState(false);
  useEffect(() => {
    const start = () => setSeeding(true);
    const done = () => setSeeding(false);
    window.addEventListener('ielts:seed-start', start);
    window.addEventListener('ielts:seed-done', done);
    return () => {
      window.removeEventListener('ielts:seed-start', start);
      window.removeEventListener('ielts:seed-done', done);
    };
  }, []);
  return seeding;
}

export default function App() {
  const [tab, setTab] = useState<Tab>('home');
  const [openRef, setOpenRef] = useState<string | undefined>(undefined); // id mục cần mở thẳng khi điều hướng
  const { theme, toggle } = useTheme();
  const seeding = useSeeding();

  // Điều hướng có kèm địa chỉ mục cụ thể (deep-link từ Lộ trình / Trang chủ).
  const navigate = (t: Tab, ref?: string) => { setTab(t); setOpenRef(ref); };

  // Badge số thẻ vocab tới hạn (gồm cả thẻ mới chưa học).
  const vocabDue = useLiveQuery(async () => {
    const total = await db.vocab.count();
    return countDue('vocab', total);
  }, []);

  return (
    <div className="app">
      <nav className="sidebar">
        <div className="brand">🎯 IELTS Trainer</div>
        {NAV.map((n) => (
          <button
            key={n.tab}
            className={`nav-btn ${tab === n.tab ? 'active' : ''}`}
            onClick={() => navigate(n.tab)}
          >
            <span>{n.icon}</span>
            <span>{n.label}</span>
            {n.tab === 'vocab' && !!vocabDue && <span className="badge">{vocabDue}</span>}
          </button>
        ))}
        <button className="nav-btn theme-toggle" onClick={toggle}>
          <span>{theme === 'light' ? '🌙' : '☀️'}</span>
          <span>{theme === 'light' ? 'Tối' : 'Sáng'}</span>
        </button>
      </nav>

      <main className="main">
        {seeding && (
          <div className="banner" style={{ marginBottom: 16 }}>
            <span className="spinner" /> Đang nạp dữ liệu lần đầu (từ vựng có ~6000 thẻ)… bạn có thể bắt đầu học Ngữ pháp / Reading ngay, các phần khác sẽ hiện dần.
          </div>
        )}
        <Suspense fallback={<p><span className="spinner" /> Đang mở…</p>}>
          {tab === 'home' && <Home go={navigate} />}
          {tab === 'roadmap' && <Roadmap go={navigate} />}
          {tab === 'vocab' && <Vocab />}
          {tab === 'grammar' && <Grammar openId={openRef} />}
          {tab === 'reading' && <Reading openId={openRef} />}
          {tab === 'listening' && <Listening openId={openRef} />}
          {tab === 'writing' && <Writing openId={openRef} />}
          {tab === 'speaking' && <Speaking openId={openRef} />}
          {tab === 'stats' && <Stats />}
          {tab === 'settings' && <AIProviders />}
        </Suspense>
      </main>
    </div>
  );
}
