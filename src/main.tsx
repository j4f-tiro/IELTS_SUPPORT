import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import { seedCore } from './db/seed';
import './styles.css';

// Render NGAY — không chặn chờ dữ liệu.
ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);

// Seed phần NHỎ ở nền (Reading/Listening/Grammar/Writing/Speaking ~900KB).
// Vocab 4.4MB KHÔNG seed ở đây — chỉ tải khi mở Từ vựng / Lộ trình (ensureVocab).
seedCore().catch((e) => console.error('Seed lỗi:', e));
