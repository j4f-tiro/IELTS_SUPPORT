// Banner nhắc cấu hình API key cho các chức năng cần AI (Writing/Speaking).
// App vẫn dùng được Vocab/Reading/Listening/Grammar khi không có key.
export default function ApiKeyNotice({ feature, goSettings }: { feature: string; goSettings?: () => void }) {
  return (
    <div className="banner warn" style={{ marginBottom: 16 }}>
      🔑 <b>{feature}</b> cần ít nhất 1 AI provider.{' '}
      {goSettings ? (
        <button className="btn-link" onClick={goSettings}>Vào Cài đặt → AI Providers</button>
      ) : (
        <span>Mở tab <b>Cài đặt</b> → <b>AI Providers</b> để thêm key.</span>
      )}
      <br />
      <small>Từ vựng · Reading · Listening · Grammar vẫn dùng bình thường không cần key.</small>
    </div>
  );
}
