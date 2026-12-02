import { ImageResponse } from "next/og";

export const alt = "ClinicFlow AI — Every Inquiry. Every Appointment. One Intelligent Platform.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpengraphImage() {
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", justifyContent: "space-between", padding: 72, background: "linear-gradient(135deg, #F8FAFC 0%, #E6FFFB 100%)", fontFamily: "sans-serif" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 18 }}>
          <svg width="72" height="72" viewBox="0 0 32 32"><rect width="32" height="32" rx="8" fill="#0F766E" /><path d="M16 7.5v17M7.5 16H14c3.3 0 6-2.7 6-6V9.5" stroke="#fff" strokeWidth="3" strokeLinecap="round" fill="none" /><circle cx="20" cy="8.6" r="2.7" fill="#5EEAD4" /><circle cx="24.4" cy="16" r="2.1" fill="#fff" /></svg>
          <div style={{ fontSize: 40, fontWeight: 700, color: "#0F172A" }}>ClinicFlow AI</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 20 }}>
          <div style={{ fontSize: 64, fontWeight: 700, color: "#0F172A", lineHeight: 1.1, maxWidth: 980 }}>Every Inquiry. Every Appointment. One Intelligent Platform.</div>
          <div style={{ fontSize: 28, color: "#475569" }}>AI customer service · CRM · Booking · Automation — for UAE clinics</div>
        </div>
        <div style={{ fontSize: 22, color: "#0F766E" }}>Connect. Automate. Convert. · Portfolio project with synthetic data</div>
      </div>
    ),
    size,
  );
}
