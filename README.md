# Matcha Booth POS — Matcha @central ลำปาง

POS สำหรับบูธ: คิวเลขร่วมกันทุกเครื่อง (Supabase Postgres + Realtime), เมนูและผงมัทฉะตามไฟล์ PDF เมนู.

## เมนู / ผงมัทฉะ
- เมนู 27 รายการอยู่ใน `src/menu.ts` (ชื่ออังกฤษก่อน ไทยรอง)
- ผงมัทฉะ: **Uji (เกรดคาเฟ่) = ไม่บวกเพิ่ม** ส่วน Yame Kazane / Kamimachi Koke / Nishio Chowa บวกตามกลุ่มราคาของเครื่องดื่ม
  - `clear` (เคลียร์) / `latte` (นม โฟม ครีม) / `coldwhisk`
  - ปรับตัวเลขที่ `POWDERS[].add` ใน `src/menu.ts`
- เครื่องดื่มที่ไม่ใช่มัทฉะ (Cold Brew, Lemon, Tea/Cocoa/Milk) ไม่มีตัวเลือกผง

## ฟีเจอร์
- คิวเลขเดียวกันทุกเครื่อง, เวลารอ, ยกเลิก/กู้คืนออเดอร์ (ยกเลิกไม่นับยอด)
- เปลี่ยนวันขายอัตโนมัติ (04:00–04:00 เวลาไทย) เริ่มคิว #1 ใหม่ ดูรอบเก่าได้ในแท็บสรุป
- ใช้งานแบบ offline ได้ (เลขชั่วคราว T-n แล้วซิงก์ทีหลัง), Export CSV
- Responsive: มือถือใช้ตะกร้าแบบ bottom sheet

## ติดตั้ง
1. สร้างโปรเจกต์ Supabase แล้วรัน `supabase/migrations/001_init.sql` → `002_cancel_orders.sql` → `003_day_rollover.sql` **ทีละไฟล์**
2. คัดลอก `.env.example` เป็น `.env.local` แล้วใส่ URL และ anon key
3. `npm install && npm run dev`
4. Deploy: Vercel (`npm run build` → `dist`)

โหมด Artifact (Claude.ai, ใช้ `db` capability แทน Supabase): `npm run build:artifact` → `artifact/matcha-pos.html`

## ทดสอบ
- `npm test` — unit (vitest)
- `npm run build:artifact && npm run e2e` — Playwright กับ mock Supabase (ตั้ง `CHROMIUM_PATH` ถ้าจำเป็น)

## ความปลอดภัย
แอปไม่มีระบบล็อกอิน และใช้ anon key สาธารณะ — RLS จำกัดให้อ่านได้, แก้ได้เฉพาะ status/done_at/wait_min, และสร้างออเดอร์ผ่านฟังก์ชันเท่านั้น
ใครที่รู้ URL ก็ใช้งานได้ จึงควรเปิด Vercel Authentication หรือไม่เผยแพร่ลิงก์
