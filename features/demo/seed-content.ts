/**
 * Static synthetic content for the fictional "Nova Aesthetic Clinic" and the
 * second test tenant "Crescent Dental Studio". All names, addresses, phone
 * numbers, prices and policies are FICTIONAL demonstration values.
 */

export type ServiceSeed = {
  slug: string;
  name: string;
  nameAr: string;
  category: "DERMATOLOGY" | "AESTHETIC" | "LASER" | "SKIN_CARE" | "DENTAL" | "GENERAL";
  description: string;
  descriptionAr: string;
  duration: number;
  buffer: number;
  priceMin: number | null; // fils
  priceMax: number | null;
  priceApproved: boolean;
  requiresConsultation: boolean;
  published: boolean;
};

export const NOVA_SERVICES: ServiceSeed[] = [
  { slug: "dermatology-consultation", name: "Dermatology Consultation", nameAr: "استشارة الأمراض الجلدية", category: "DERMATOLOGY", description: "An administrative booking for a consultation with a dermatology consultant. Suitability for any treatment is decided only during the consultation.", descriptionAr: "حجز موعد استشارة مع استشاري الأمراض الجلدية. يتم تحديد ملاءمة أي علاج خلال الاستشارة فقط.", duration: 30, buffer: 10, priceMin: 35000, priceMax: 35000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "aesthetic-consultation", name: "Aesthetic Consultation", nameAr: "استشارة التجميل", category: "AESTHETIC", description: "Consultation appointment to discuss aesthetic services with a practitioner.", descriptionAr: "موعد استشارة لمناقشة خدمات التجميل مع أحد الممارسين.", duration: 30, buffer: 10, priceMin: 30000, priceMax: 30000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "laser-consultation", name: "Laser Treatment Consultation", nameAr: "استشارة العلاج بالليزر", category: "LASER", description: "Consultation to discuss laser services. A patch test may be arranged by the clinic team if appropriate.", descriptionAr: "استشارة لمناقشة خدمات الليزر.", duration: 30, buffer: 10, priceMin: 25000, priceMax: 25000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "skin-care-consultation", name: "Skin Care Consultation", nameAr: "استشارة العناية بالبشرة", category: "SKIN_CARE", description: "Consultation with a skin care specialist about available skin care services.", descriptionAr: "استشارة مع أخصائي العناية بالبشرة حول الخدمات المتاحة.", duration: 30, buffer: 10, priceMin: 20000, priceMax: 20000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "dental-consultation", name: "Dental Consultation", nameAr: "استشارة الأسنان", category: "DENTAL", description: "General dental consultation appointment.", descriptionAr: "موعد استشارة أسنان عامة.", duration: 30, buffer: 10, priceMin: 20000, priceMax: 20000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "laser-hair-removal-session", name: "Laser Hair Removal Session", nameAr: "جلسة إزالة الشعر بالليزر", category: "LASER", description: "Session pricing depends on treatment area. A consultation is required before the first session.", descriptionAr: "يعتمد السعر على منطقة العلاج. الاستشارة مطلوبة قبل الجلسة الأولى.", duration: 45, buffer: 15, priceMin: 40000, priceMax: 120000, priceApproved: true, requiresConsultation: true, published: true },
  { slug: "deep-cleansing-facial", name: "Deep Cleansing Facial", nameAr: "تنظيف البشرة العميق", category: "SKIN_CARE", description: "A non-medical cleansing facial appointment.", descriptionAr: "موعد تنظيف بشرة غير طبي.", duration: 60, buffer: 15, priceMin: 45000, priceMax: 45000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "chemical-peel-session", name: "Chemical Peel Session", nameAr: "جلسة التقشير الكيميائي", category: "SKIN_CARE", description: "Requires a prior consultation. Pricing is confirmed by the clinic team after consultation.", descriptionAr: "تتطلب استشارة مسبقة. يتم تأكيد السعر بعد الاستشارة.", duration: 45, buffer: 15, priceMin: 50000, priceMax: 90000, priceApproved: false, requiresConsultation: true, published: true },
  { slug: "teeth-whitening-assessment", name: "Teeth Whitening Assessment", nameAr: "تقييم تبييض الأسنان", category: "DENTAL", description: "Assessment appointment for teeth whitening services.", descriptionAr: "موعد تقييم لخدمات تبييض الأسنان.", duration: 45, buffer: 10, priceMin: 30000, priceMax: 30000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "follow-up-review", name: "Follow-up Review Appointment", nameAr: "موعد مراجعة ومتابعة", category: "GENERAL", description: "Follow-up review appointment for existing clients. Pricing is confirmed by reception.", descriptionAr: "موعد مراجعة للعملاء الحاليين. يتم تأكيد السعر من قبل الاستقبال.", duration: 15, buffer: 5, priceMin: null, priceMax: null, priceApproved: false, requiresConsultation: false, published: true },
];

export const CRESCENT_SERVICES: ServiceSeed[] = [
  { slug: "dental-checkup", name: "Dental Check-up", nameAr: "فحص الأسنان", category: "DENTAL", description: "Routine dental check-up appointment.", descriptionAr: "موعد فحص أسنان روتيني.", duration: 30, buffer: 10, priceMin: 25000, priceMax: 25000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "dental-cleaning", name: "Dental Cleaning", nameAr: "تنظيف الأسنان", category: "DENTAL", description: "Dental cleaning appointment.", descriptionAr: "موعد تنظيف الأسنان.", duration: 45, buffer: 10, priceMin: 40000, priceMax: 40000, priceApproved: true, requiresConsultation: false, published: true },
  { slug: "orthodontic-consultation", name: "Orthodontic Consultation", nameAr: "استشارة تقويم الأسنان", category: "DENTAL", description: "Consultation about orthodontic services.", descriptionAr: "استشارة حول خدمات تقويم الأسنان.", duration: 30, buffer: 10, priceMin: 30000, priceMax: 30000, priceApproved: true, requiresConsultation: false, published: true },
];

export type BranchSeed = { key: string; name: string; nameAr: string; address: string; addressAr: string; city: string; phone: string; email: string };

export const NOVA_BRANCHES: BranchSeed[] = [
  { key: "jumeirah", name: "Nova Jumeirah", nameAr: "نوفا جميرا", address: "Villa 12, Example Street 4, Jumeirah 1, Dubai (fictional)", addressAr: "فيلا 12، شارع المثال 4، جميرا 1، دبي (عنوان وهمي)", city: "Dubai", phone: "+97140000101", email: "jumeirah@nova-clinic.example" },
  { key: "downtown", name: "Nova Downtown", nameAr: "نوفا وسط المدينة", address: "Office 1204, Example Tower, Downtown Dubai (fictional)", addressAr: "مكتب 1204، برج المثال، وسط مدينة دبي (عنوان وهمي)", city: "Dubai", phone: "+97140000102", email: "downtown@nova-clinic.example" },
  { key: "reem", name: "Nova Al Reem", nameAr: "نوفا جزيرة الريم", address: "Unit 3, Example Plaza, Al Reem Island, Abu Dhabi (fictional)", addressAr: "وحدة 3، بلازا المثال، جزيرة الريم، أبوظبي (عنوان وهمي)", city: "Abu Dhabi", phone: "+97120000103", email: "reem@nova-clinic.example" },
];

export const CRESCENT_BRANCHES: BranchSeed[] = [
  { key: "marina", name: "Crescent Marina", nameAr: "كريسنت مارينا", address: "Shop 5, Example Walk, Dubai Marina (fictional)", addressAr: "محل 5، ممشى المثال، دبي مارينا (عنوان وهمي)", city: "Dubai", phone: "+97140000201", email: "marina@crescent-dental.example" },
];

/** Weekly hours: weekday 0 = Sunday. Times are Asia/Dubai local. */
export const STANDARD_HOURS: Array<{ weekday: number; opens: string | null; closes: string | null }> = [
  { weekday: 0, opens: "10:00", closes: "18:00" },
  { weekday: 1, opens: "09:00", closes: "21:00" },
  { weekday: 2, opens: "09:00", closes: "21:00" },
  { weekday: 3, opens: "09:00", closes: "21:00" },
  { weekday: 4, opens: "09:00", closes: "21:00" },
  { weekday: 5, opens: "14:00", closes: "21:00" },
  { weekday: 6, opens: "10:00", closes: "20:00" },
];

export type ProviderSeed = { name: string; nameAr: string; title: string; branch: string; services: string[]; color: string };

export const NOVA_PROVIDERS: ProviderSeed[] = [
  { name: "Dr. Layla Haddad", nameAr: "د. ليلى حداد", title: "Dermatology Consultant", branch: "jumeirah", services: ["dermatology-consultation", "follow-up-review", "chemical-peel-session"], color: "#0F766E" },
  { name: "Dr. Karim Nassar", nameAr: "د. كريم نصار", title: "Dermatology Consultant", branch: "downtown", services: ["dermatology-consultation", "follow-up-review"], color: "#2563EB" },
  { name: "Dr. Mei Tan", nameAr: "د. مي تان", title: "Aesthetic Practitioner", branch: "jumeirah", services: ["aesthetic-consultation", "follow-up-review"], color: "#9333EA" },
  { name: "Dr. Rania Saleh", nameAr: "د. رانيا صالح", title: "Aesthetic Practitioner", branch: "reem", services: ["aesthetic-consultation", "dermatology-consultation", "follow-up-review"], color: "#DB2777" },
  { name: "Aisha Rahimi", nameAr: "عائشة رحيمي", title: "Laser Therapist", branch: "downtown", services: ["laser-consultation", "laser-hair-removal-session"], color: "#D97706" },
  { name: "Noor Hamdan", nameAr: "نور حمدان", title: "Skin Care Specialist", branch: "jumeirah", services: ["skin-care-consultation", "deep-cleansing-facial", "chemical-peel-session"], color: "#16A34A" },
  { name: "Dr. Samir Aziz", nameAr: "د. سمير عزيز", title: "Dental Practitioner", branch: "downtown", services: ["dental-consultation", "teeth-whitening-assessment"], color: "#0891B2" },
  { name: "Grace Okafor", nameAr: "غريس أوكافور", title: "Laser Therapist", branch: "reem", services: ["laser-consultation", "laser-hair-removal-session", "skin-care-consultation"], color: "#65A30D" },
];

export const CRESCENT_PROVIDERS: ProviderSeed[] = [
  { name: "Dr. Omar Siddiqui", nameAr: "د. عمر صديقي", title: "Dental Practitioner", branch: "marina", services: ["dental-checkup", "dental-cleaning", "orthodontic-consultation"], color: "#0891B2" },
  { name: "Dr. Elena Petrova", nameAr: "د. إيلينا بتروفا", title: "Orthodontic Practitioner", branch: "marina", services: ["orthodontic-consultation", "dental-checkup"], color: "#9333EA" },
];

export const STAFF_SEED: Array<{ name: string; title: string; role: "OWNER" | "ADMIN" | "MANAGER" | "RECEPTIONIST" | "AGENT" | "CLINICIAN" | "MARKETER" | "VIEWER"; key: string }> = [
  { name: "Sara Al Mansoori", title: "Clinic Owner", role: "OWNER", key: "owner" },
  { name: "Omar Khalid", title: "Operations Administrator", role: "ADMIN", key: "admin" },
  { name: "Priya Nair", title: "Clinic Manager", role: "MANAGER", key: "manager" },
  { name: "Fatima Rahman", title: "Front Desk Receptionist", role: "RECEPTIONIST", key: "reception" },
  { name: "Daniel Mensah", title: "Patient Support Agent", role: "AGENT", key: "agent" },
  { name: "Dr. Hana Yusuf", title: "Clinical Lead (handover queue)", role: "CLINICIAN", key: "clinician" },
  { name: "Lina Farouk", title: "Marketing Manager", role: "MARKETER", key: "marketer" },
  { name: "Yusuf Ali", title: "Operations Analyst (read-only)", role: "VIEWER", key: "viewer" },
];

export const FIRST_NAMES = ["Mariam", "Ahmed", "Noura", "Khalid", "Aaliyah", "Hassan", "Sofia", "Rohan", "Emma", "Yousef", "Leila", "Arjun", "Hessa", "Faisal", "Chloe", "Zainab", "Rashid", "Ananya", "Lucas", "Amal", "Tariq", "Isabella", "Salma", "Vikram", "Olivia", "Majid", "Hind", "Ethan", "Reem", "Imran", "Grace", "Dana", "Ali", "Meera", "Noah", "Latifa", "Bilal", "Hannah", "Shamma", "Kabir"];
export const LAST_NAMES = ["Al Suwaidi", "Haddad", "Khan", "Al Marri", "Fernandes", "Rahman", "Al Nuaimi", "Patel", "Smith", "Al Hashimi", "Nasser", "Kapoor", "Al Ketbi", "Ibrahim", "Dubois", "Al Falasi", "Qureshi", "Menon", "Rossi", "Al Zaabi", "Saeed", "Ortiz", "Al Shamsi", "Iyer", "Walker", "Hamdan", "Mahmoud", "Brown", "Al Mazrouei", "Chaudhry"];

export type DialogueTurn = { from: "CUSTOMER" | "AI" | "AGENT" | "NOTE"; text: string };
export type Dialogue = {
  key: string;
  language: "en" | "ar";
  intent: string;
  status: "OPEN" | "WAITING_FOR_CUSTOMER" | "HUMAN_HANDOVER" | "ASSIGNED" | "RESOLVED";
  handover?: "CLINICAL_QUESTION" | "URGENT_HEALTH_CONCERN" | "COMPLAINT" | "CUSTOMER_REQUEST";
  serviceSlug?: string;
  turns: DialogueTurn[];
};

export const DIALOGUES: Dialogue[] = [
  { key: "price-derm", language: "en", intent: "price_inquiry", status: "RESOLVED", serviceSlug: "dermatology-consultation", turns: [
    { from: "CUSTOMER", text: "Hi, how much is a dermatology consultation?" },
    { from: "AI", text: "Hello! I'm Flow Assistant, an AI assistant for Nova Aesthetic Clinic. A Dermatology Consultation is AED 350 (approved clinic price). Would you like me to check available appointment times?" },
    { from: "CUSTOMER", text: "Not now, thanks." },
    { from: "AI", text: "No problem. You can message us any time to book. Have a great day!" },
  ] },
  { key: "book-laser", language: "en", intent: "appointment_booking", status: "RESOLVED", serviceSlug: "laser-consultation", turns: [
    { from: "CUSTOMER", text: "I'd like to book a laser consultation at Downtown." },
    { from: "AI", text: "I can help with that. I'm Flow Assistant, an AI assistant. Available times at Nova Downtown include Tuesday 11:00 and Tuesday 15:30. Which would you prefer?" },
    { from: "CUSTOMER", text: "Tuesday 11:00 please" },
    { from: "AI", text: "To confirm: Laser Treatment Consultation at Nova Downtown on Tuesday at 11:00. Reply YES to confirm." },
    { from: "CUSTOMER", text: "Yes" },
    { from: "AI", text: "Your appointment is confirmed. Reference A-xxxxx. You'll receive a reminder before your visit." },
  ] },
  { key: "hours-ar", language: "ar", intent: "opening_hours", status: "RESOLVED", turns: [
    { from: "CUSTOMER", text: "مرحبا، ما هي ساعات العمل يوم الجمعة؟" },
    { from: "AI", text: "مرحباً! أنا Flow Assistant، مساعد ذكاء اصطناعي لعيادة نوفا. ساعات العمل يوم الجمعة من 2:00 ظهراً حتى 9:00 مساءً. هل يمكنني مساعدتك في حجز موعد؟" },
    { from: "CUSTOMER", text: "شكراً" },
  ] },
  { key: "clinical-q", language: "en", intent: "clinical_question", status: "HUMAN_HANDOVER", handover: "CLINICAL_QUESTION", turns: [
    { from: "CUSTOMER", text: "Is laser safe for me if I'm taking acne medication?" },
    { from: "AI", text: "I'm an AI assistant and can't advise on medical suitability or medications. I've asked a member of our clinical team to follow up with you. Would you also like me to book a consultation?" },
    { from: "NOTE", text: "Handover created: clinical suitability question. Clinician review required." },
  ] },
  { key: "complaint", language: "en", intent: "complaint", status: "HUMAN_HANDOVER", handover: "COMPLAINT", turns: [
    { from: "CUSTOMER", text: "I waited 40 minutes past my appointment time yesterday. This is unacceptable." },
    { from: "AI", text: "I'm sorry to hear about your experience. I've passed this to our clinic manager, who will contact you shortly." },
  ] },
  { key: "human-request", language: "en", intent: "human_support", status: "ASSIGNED", handover: "CUSTOMER_REQUEST", turns: [
    { from: "CUSTOMER", text: "Can I speak to a real person please?" },
    { from: "AI", text: "Of course. I've requested a member of our reception team to join this conversation." },
    { from: "AGENT", text: "Hi, this is Fatima from reception. How can I help you today?" },
  ] },
  { key: "services-ar", language: "ar", intent: "service_inquiry", status: "WAITING_FOR_CUSTOMER", serviceSlug: "skin-care-consultation", turns: [
    { from: "CUSTOMER", text: "ما هي خدمات العناية بالبشرة المتوفرة لديكم؟" },
    { from: "AI", text: "أنا Flow Assistant، مساعد ذكاء اصطناعي. نقدم استشارة العناية بالبشرة وتنظيف البشرة العميق وجلسات التقشير الكيميائي (تتطلب استشارة مسبقة). هل تودين حجز استشارة؟" },
  ] },
  { key: "location", language: "en", intent: "location_inquiry", status: "RESOLVED", turns: [
    { from: "CUSTOMER", text: "Do you have a branch in Abu Dhabi?" },
    { from: "AI", text: "Yes — Nova Al Reem is on Al Reem Island, Abu Dhabi. Would you like the opening hours or to book a visit?" },
  ] },
  { key: "reschedule", language: "en", intent: "appointment_reschedule", status: "OPEN", turns: [
    { from: "CUSTOMER", text: "I need to move my appointment to next week." },
    { from: "AI", text: "I can help reschedule. For your security I'll need to verify your booking first — please share your appointment reference." },
  ] },
  { key: "urgent", language: "en", intent: "urgent_health_concern", status: "HUMAN_HANDOVER", handover: "URGENT_HEALTH_CONCERN", turns: [
    { from: "CUSTOMER", text: "My face is very swollen after a treatment and I'm having trouble breathing." },
    { from: "AI", text: "If you are having difficulty breathing, please call 998 (UAE ambulance) or go to the nearest emergency department now. I've alerted our clinical team to contact you urgently." },
  ] },
  { key: "unknown-price", language: "en", intent: "price_inquiry", status: "WAITING_FOR_CUSTOMER", serviceSlug: "chemical-peel-session", turns: [
    { from: "CUSTOMER", text: "What's the price of a chemical peel?" },
    { from: "AI", text: "I can't verify an approved price for the Chemical Peel Session — pricing is confirmed by our team after a consultation. Would you like me to connect you with reception or book a consultation?" },
  ] },
  { key: "opt-out", language: "en", intent: "opt_out", status: "RESOLVED", turns: [
    { from: "CUSTOMER", text: "STOP" },
    { from: "AI", text: "You've been unsubscribed from follow-up messages on this channel. You can still message us any time." },
  ] },
  { key: "booking-ar", language: "ar", intent: "appointment_booking", status: "WAITING_FOR_CUSTOMER", serviceSlug: "dental-consultation", turns: [
    { from: "CUSTOMER", text: "أريد حجز موعد استشارة أسنان" },
    { from: "AI", text: "بكل سرور. أنا Flow Assistant، مساعد ذكاء اصطناعي. الأوقات المتاحة في فرع وسط المدينة: الأربعاء 10:00 أو 16:30. أيهما يناسبك؟" },
  ] },
  { key: "greeting", language: "en", intent: "greeting", status: "OPEN", turns: [
    { from: "CUSTOMER", text: "Hello" },
    { from: "AI", text: "Hello! I'm Flow Assistant, an AI assistant for Nova Aesthetic Clinic. I can help with services, prices, opening hours and booking consultations." },
  ] },
];

export type KnowledgeSeed = { title: string; category: string; language: "en" | "ar"; status: "PUBLISHED" | "DRAFT"; body: string };

export const NOVA_KNOWLEDGE: KnowledgeSeed[] = [
  { title: "About Nova Aesthetic Clinic", category: "CLINIC_INFORMATION", language: "en", status: "PUBLISHED", body: `# About Nova Aesthetic Clinic

Nova Aesthetic Clinic is a fictional demonstration clinic used by the ClinicFlow AI portfolio project. It offers dermatology, aesthetic, laser, skin care and dental consultations across three branches in the UAE.

All consultations are booked as administrative appointments. Treatment suitability is always assessed by a qualified practitioner during the consultation.` },
  { title: "Opening hours", category: "OPENING_HOURS", language: "en", status: "PUBLISHED", body: `# Opening hours (all branches)

- Sunday: 10:00 – 18:00
- Monday to Thursday: 09:00 – 21:00
- Friday: 14:00 – 21:00
- Saturday: 10:00 – 20:00

Times are UAE time (Asia/Dubai). Public holiday hours may differ and are announced by reception.` },
  { title: "Branch locations", category: "BRANCH_LOCATIONS", language: "en", status: "PUBLISHED", body: `# Branch locations

- Nova Jumeirah — Villa 12, Example Street 4, Jumeirah 1, Dubai.
- Nova Downtown — Office 1204, Example Tower, Downtown Dubai.
- Nova Al Reem — Unit 3, Example Plaza, Al Reem Island, Abu Dhabi.

Free visitor parking is available at Nova Jumeirah. Downtown visitors can use the tower's paid parking.` },
  { title: "Booking policy", category: "BOOKING_POLICY", language: "en", status: "PUBLISHED", body: `# Booking policy

Consultations can be booked through the website chat, WhatsApp, phone or at reception. We need your name and a phone number or email to confirm a booking. Appointments can be booked from 2 hours ahead up to 60 days in advance.

Please arrive 10 minutes before your appointment.` },
  { title: "Cancellation and rescheduling policy", category: "CANCELLATION_POLICY", language: "en", status: "PUBLISHED", body: `# Cancellation and rescheduling

You can cancel or reschedule free of charge up to 24 hours before your appointment. For changes within 24 hours please contact reception. Repeated missed appointments may require a deposit for future bookings.` },
  { title: "Consultation policy", category: "CONSULTATION_POLICY", language: "en", status: "PUBLISHED", body: `# Consultation policy

Some services, such as laser hair removal and chemical peels, require a consultation before the first session. During the consultation a qualified practitioner assesses suitability. Our AI assistant and reception team cannot advise on medical suitability, medications or treatment outcomes.` },
  { title: "Consultation prices", category: "PRICING", language: "en", status: "PUBLISHED", body: `# Approved consultation prices (fictional demo values)

- Dermatology Consultation: AED 350
- Aesthetic Consultation: AED 300
- Laser Treatment Consultation: AED 250
- Skin Care Consultation: AED 200
- Dental Consultation: AED 200

Prices for treatment sessions depend on the treatment plan agreed during consultation.` },
  { title: "Frequently asked questions", category: "ADMIN_FAQ", language: "en", status: "PUBLISHED", body: `# Frequently asked questions

**Do you accept walk-ins?** Walk-ins are welcome subject to availability, but booking ahead is recommended.

**Which payment methods do you accept?** Card and cash payments are accepted at reception. We never ask for card details over chat or WhatsApp.

**Do you offer female practitioners?** Please tell reception your preference when booking and they will check availability.

**Can I bring a companion?** Yes, one companion is welcome.` },
  { title: "Contact details", category: "CONTACT_DETAILS", language: "en", status: "PUBLISHED", body: `# Contact details

Reception (Jumeirah): +971 4 000 0101
Reception (Downtown): +971 4 000 0102
Reception (Al Reem): +971 2 000 0103
Email: hello@nova-clinic.example

These are fictional demonstration contact details.` },
  { title: "عن عيادة نوفا للتجميل", category: "CLINIC_INFORMATION", language: "ar", status: "PUBLISHED", body: `# عن عيادة نوفا للتجميل

عيادة نوفا للتجميل هي عيادة وهمية لأغراض العرض في مشروع ClinicFlow AI. تقدم استشارات الأمراض الجلدية والتجميل والليزر والعناية بالبشرة والأسنان في ثلاثة فروع في الإمارات.` },
  { title: "ساعات العمل", category: "OPENING_HOURS", language: "ar", status: "PUBLISHED", body: `# ساعات العمل (جميع الفروع)

- الأحد: 10:00 صباحاً – 6:00 مساءً
- من الاثنين إلى الخميس: 9:00 صباحاً – 9:00 مساءً
- الجمعة: 2:00 ظهراً – 9:00 مساءً
- السبت: 10:00 صباحاً – 8:00 مساءً

الأوقات بتوقيت الإمارات.` },
  { title: "سياسة الحجز والإلغاء", category: "BOOKING_POLICY", language: "ar", status: "PUBLISHED", body: `# سياسة الحجز والإلغاء

يمكن حجز الاستشارات عبر الدردشة على الموقع أو واتساب أو الهاتف. يمكنك الإلغاء أو تغيير الموعد مجاناً قبل 24 ساعة على الأقل من الموعد.

أسعار الاستشارات: استشارة الأمراض الجلدية 350 درهم، استشارة التجميل 300 درهم، استشارة الأسنان 200 درهم.` },
  { title: "DRAFT — Summer promotion (not approved)", category: "PRICING", language: "en", status: "DRAFT", body: `# Summer promotion (DRAFT — awaiting approval)

Proposed: 20% discount on all laser sessions in July. This promotion has NOT been approved and must not be communicated to customers.` },
];

export const CRESCENT_KNOWLEDGE: KnowledgeSeed[] = [
  { title: "About Crescent Dental Studio", category: "CLINIC_INFORMATION", language: "en", status: "PUBLISHED", body: `# About Crescent Dental Studio

Crescent Dental Studio is a second fictional tenant used to test tenant isolation. Secret tenant-B marker: CRESCENT-ONLY-FACT. Dental check-up costs AED 250.` },
  { title: "Crescent opening hours", category: "OPENING_HOURS", language: "en", status: "PUBLISHED", body: `# Opening hours

Monday to Saturday 08:00 – 16:00. Closed on Sunday.` },
];

export const WORKFLOW_DEFINITIONS: Array<{ key: string; name: string; description: string; trigger: string; events: string[]; schedule?: string; file: string }> = [
  { key: "wf01_incoming_whatsapp", name: "Incoming WhatsApp Message", description: "Validates a normalized inbound WhatsApp message, checks preferences and ownership, updates the lead, routes AI processing with safety checks and queues a reply or handover.", trigger: "Authenticated internal event after webhook signature verification", events: ["message.received"], file: "01-incoming-whatsapp-message.json" },
  { key: "wf02_website_lead_capture", name: "Website Lead Capture", description: "Normalizes contact details from a validated website inquiry, de-duplicates, creates/updates the lead with attribution, creates a follow-up task and notifies reception.", trigger: "lead.created (source WEBSITE)", events: ["lead.created"], file: "02-website-lead-capture.json" },
  { key: "wf03_booking_confirmation", name: "Appointment Booking Confirmation", description: "Updates the CRM pipeline, queues the confirmation message, schedules reminders and triggers optional calendar sync.", trigger: "appointment.confirmed", events: ["appointment.confirmed"], file: "03-appointment-booking-confirmation.json" },
  { key: "wf04_appointment_reminder", name: "Appointment Reminder", description: "Sends due reminders (24h and 2h before) after verifying the appointment is active, preferences allow it and channel rules are satisfied. Duplicate-safe.", trigger: "Scheduled (every 5 minutes)", events: [], schedule: "*/5 * * * *", file: "04-appointment-reminder.json" },
  { key: "wf05_appointment_rescheduling", name: "Appointment Rescheduling", description: "Cancels obsolete reminders, creates new reminder jobs, queues an updated confirmation and updates the external calendar.", trigger: "appointment.rescheduled", events: ["appointment.rescheduled"], file: "05-appointment-rescheduling.json" },
  { key: "wf06_lead_follow_up", name: "Lead Follow-Up", description: "Sends approved administrative follow-ups to eligible, consenting leads; stops on reply, booking, opt-out or sequence limit.", trigger: "Scheduled (hourly)", events: [], schedule: "0 * * * *", file: "06-lead-follow-up.json" },
  { key: "wf07_no_show_recovery", name: "No-Show Recovery", description: "Offers rescheduling to eligible no-show appointments using approved messaging and creates a staff task.", trigger: "appointment.no_show", events: ["appointment.no_show"], file: "07-no-show-recovery.json" },
  { key: "wf08_ai_human_handover", name: "AI Human Handover", description: "Pauses automated replies, assigns authorized staff, notifies the team and records a minimal administrative summary.", trigger: "conversation.handover_requested", events: ["conversation.handover_requested"], file: "08-ai-human-handover.json" },
  { key: "wf09_daily_operations_summary", name: "Daily Operations Summary", description: "Aggregates organization-scoped metrics and notifies managers.", trigger: "Scheduled (daily 07:00 Asia/Dubai)", events: [], schedule: "0 3 * * *", file: "09-daily-operations-summary.json" },
  { key: "wf10_integration_failure_recovery", name: "Integration Failure Recovery", description: "Retries failed retryable jobs with exponential backoff and jitter; escalates exhausted retries to dead-letter and notifies staff.", trigger: "Scheduled (every 10 minutes)", events: ["automation.failed"], schedule: "*/10 * * * *", file: "10-integration-failure-recovery.json" },
  { key: "wf11_contact_opt_out", name: "Contact Opt-Out", description: "Updates channel permissions, cancels pending ineligible messages and records the consent event.", trigger: "contact.opted_out", events: ["contact.opted_out"], file: "11-contact-opt-out.json" },
  { key: "wf12_knowledge_sync", name: "Knowledge Base Synchronization", description: "Generates embeddings for newly published documents, archives outdated chunks and updates the retrieval index.", trigger: "knowledge.published", events: ["knowledge.published"], file: "12-knowledge-base-sync.json" },
];

export const TEMPLATE_SEEDS: Array<{ key: string; purpose: string; en: string; ar: string }> = [
  { key: "appointment_confirmation", purpose: "APPOINTMENT_CONFIRMATION", en: "Your {{service}} appointment at {{branch}} is confirmed for {{datetime}}. Ref {{reference}}. Reply STOP to opt out of reminders.", ar: "تم تأكيد موعد {{service}} في {{branch}} بتاريخ {{datetime}}. المرجع {{reference}}." },
  { key: "appointment_reminder", purpose: "APPOINTMENT_REMINDER", en: "Reminder: your {{service}} appointment at {{branch}} is on {{datetime}}. Reply 1 to confirm or 2 to reschedule.", ar: "تذكير: موعد {{service}} في {{branch}} بتاريخ {{datetime}}." },
  { key: "appointment_rescheduled", purpose: "APPOINTMENT_RESCHEDULED", en: "Your appointment has been moved to {{datetime}} at {{branch}}. Ref {{reference}}.", ar: "تم تغيير موعدك إلى {{datetime}} في {{branch}}." },
  { key: "appointment_cancelled", purpose: "APPOINTMENT_CANCELLED", en: "Your appointment {{reference}} has been cancelled. Message us any time to rebook.", ar: "تم إلغاء موعدك {{reference}}. راسلنا في أي وقت لإعادة الحجز." },
  { key: "consultation_follow_up", purpose: "CONSULTATION_FOLLOW_UP", en: "Hi {{first_name}}, thanks for your interest in {{service}}. Would you like help booking a consultation? Reply STOP to opt out.", ar: "مرحباً {{first_name}}، شكراً لاهتمامك بخدمة {{service}}. هل تود المساعدة في حجز استشارة؟" },
  { key: "no_show_recovery", purpose: "NO_SHOW_RECOVERY", en: "We missed you at your appointment. Would you like to reschedule? Reply YES and we'll share available times.", ar: "افتقدناك في موعدك. هل تود إعادة جدولة الموعد؟" },
  { key: "opt_out_confirmation", purpose: "OPT_OUT_CONFIRMATION", en: "You've been unsubscribed from follow-up messages on this channel.", ar: "تم إلغاء اشتراكك في رسائل المتابعة على هذه القناة." },
];
