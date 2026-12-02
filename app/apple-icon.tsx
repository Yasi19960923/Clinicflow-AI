import { ImageResponse } from "next/og";

export const size = { width: 180, height: 180 };
export const contentType = "image/png";

export default function AppleIcon() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#0F766E" }}>
        <svg width="140" height="140" viewBox="0 0 32 32"><path d="M16 7.5v17M7.5 16H14c3.3 0 6-2.7 6-6V9.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" /><circle cx="20" cy="8.6" r="2.7" fill="#5EEAD4" /><circle cx="24.4" cy="16" r="2.1" fill="#fff" /></svg>
      </div>
    ),
    size,
  );
}
