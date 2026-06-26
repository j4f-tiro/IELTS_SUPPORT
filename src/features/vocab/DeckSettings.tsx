import { useEffect, useState } from 'react';
import { db } from '../../db/db';

interface Props {
  deckName: string;
  onClose: () => void;
}

export default function DeckSettingsModal({ deckName, onClose }: Props) {
  const [newPerDay, setNewPerDay] = useState(20);
  const [saved, setSaved] = useState(false);

  useEffect(() => {
    void db.deck_settings.get(deckName).then((s) => {
      if (s) setNewPerDay(s.new_cards_per_day);
    });
  }, [deckName]);

  const handleSave = async () => {
    await db.deck_settings.put({ name: deckName, new_cards_per_day: newPerDay });
    setSaved(true);
    setTimeout(() => onClose(), 600);
  };

  return (
    <div className="modal-overlay" onClick={onClose}>
      <div className="modal-content" onClick={(e) => e.stopPropagation()}>
        <h2 style={{ margin: '0 0 4px' }}>⚙️ Cài đặt Deck</h2>
        <p className="meta" style={{ margin: '0 0 20px' }}>{deckName}</p>

        <label className="settings-label">
          Số thẻ mới mỗi ngày
          <div className="settings-slider-row">
            <input
              type="range"
              min={0}
              max={100}
              value={newPerDay}
              onChange={(e) => { setNewPerDay(Number(e.target.value)); setSaved(false); }}
              className="settings-slider"
            />
            <input
              type="number"
              min={0}
              max={100}
              value={newPerDay}
              onChange={(e) => { setNewPerDay(Math.max(0, Number(e.target.value))); setSaved(false); }}
              className="settings-num-input"
            />
          </div>
          <div className="meta" style={{ marginTop: 4 }}>
            {newPerDay === 0 ? 'Chỉ ôn thẻ cũ, không thêm thẻ mới' : `Mỗi ngày học tối đa ${newPerDay} thẻ mới`}
          </div>
        </label>

        <div style={{ display: 'flex', gap: 10, marginTop: 24, justifyContent: 'flex-end' }}>
          <button className="btn ghost" onClick={onClose}>Đóng</button>
          <button className="btn primary" onClick={() => void handleSave()}>
            {saved ? '✓ Đã lưu' : 'Lưu'}
          </button>
        </div>
      </div>
    </div>
  );
}
