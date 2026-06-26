import { useLiveQuery } from 'dexie-react-hooks';
import { db } from '../db/db';
import { todayStr } from '../lib/studyLog';

export default function Heatmap() {
  const logs = useLiveQuery(async () => {
    return await db.study_log.where('skill').equals('vocab').toArray();
  }, []);

  if (!logs) return null;

  const logsByDate = new Map<string, number>();
  logs.forEach(l => {
    logsByDate.set(l.date, (logsByDate.get(l.date) || 0) + l.items_done);
  });

  const today = new Date();
  const days = [];
  for (let i = 29; i >= 0; i--) {
    const d = new Date();
    d.setDate(today.getDate() - i);
    days.push(todayStr(d));
  }

  return (
    <div className="heatmap-container">
      <h3 style={{ fontSize: 16, marginBottom: 8 }}>Hoạt động (30 ngày qua)</h3>
      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
        {days.map(d => {
          const count = logsByDate.get(d) || 0;
          let color = '#ebedf0';
          if (count > 0) color = '#9be9a8';
          if (count > 20) color = '#40c463';
          if (count > 50) color = '#30a14e';
          if (count > 100) color = '#216e39';

          return (
            <div
              key={d}
              title={`${d}: ${count} thẻ`}
              style={{
                width: 14,
                height: 14,
                backgroundColor: color,
                borderRadius: 2,
                cursor: 'pointer'
              }}
            />
          );
        })}
      </div>
      <div style={{ marginTop: 8, fontSize: 13, color: '#666' }}>
        Tổng số thẻ đã học: {Array.from(logsByDate.values()).reduce((a, b) => a + b, 0)}
      </div>
    </div>
  );
}
