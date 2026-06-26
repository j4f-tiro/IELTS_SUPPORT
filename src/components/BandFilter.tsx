// Bộ lọc band dùng chung cho các màn kỹ năng (Reading/Listening/Writing/Speaking).
// Mỗi đề/bài có band_level; hiện chip "Tất cả" + từng band có dữ liệu, bấm để lọc.
// Trả về band đang chọn (null = tất cả). Sắp xếp danh sách theo band tăng dần là việc của caller.

interface BandFilterProps {
  bands: number[]; // các band có trong dữ liệu (chưa cần unique/sort, component tự xử lý)
  value: number | null;
  onChange: (band: number | null) => void;
}

// Map band → tên chặng (đồng bộ với roadmap/stages.ts) để người học biết band thuộc chặng nào.
function stageOf(band: number): string {
  if (band <= 3.5) return 'Chặng 0';
  if (band <= 4) return 'Chặng 1';
  if (band <= 4.5) return 'Chặng 2';
  if (band <= 5) return 'Chặng 3';
  return 'Chặng 4';
}

export default function BandFilter({ bands, value, onChange }: BandFilterProps) {
  const unique = [...new Set(bands)].sort((a, b) => a - b);
  if (unique.length <= 1) return null; // chỉ một band thì không cần lọc

  return (
    <div className="band-filter">
      <button
        className={`chip${value === null ? ' active' : ''}`}
        onClick={() => onChange(null)}
      >
        Tất cả
      </button>
      {unique.map((b) => (
        <button
          key={b}
          className={`chip${value === b ? ' active' : ''}`}
          onClick={() => onChange(b)}
          title={stageOf(b)}
        >
          Band {b}
        </button>
      ))}
    </div>
  );
}

export { stageOf };
