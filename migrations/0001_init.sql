-- MT-MVP: ระบบติดตามสัญญาเครื่องมือแพทย์ + ยอดน้ำยา
-- ตารางหลัก 5 ตาราง: customers, instruments, contracts, reagent_sales, monthly_ledger
-- ตารางเสริม: instrument_events (ประวัติติดตั้ง/ย้ายเครื่อง), settings
-- รูปแบบงวด (period) = 'YYYY-MM' ทุกตาราง, จำนวนเงินเป็นบาท (REAL)

PRAGMA foreign_keys = ON;

-- 1) ลูกค้า/คลินิก — code ใช้รหัสเดียวกับ FlowAccount (contact code) เพื่อ sync ในเฟส 2
CREATE TABLE customers (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  code              TEXT NOT NULL UNIQUE,
  name              TEXT NOT NULL,
  tax_id            TEXT,
  province          TEXT,
  contact_name      TEXT,
  phone             TEXT,
  flowaccount_id    TEXT,               -- id ภายในของ FlowAccount (ถ้ามี)
  note              TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 2) เครื่อง — 1 แถว = 1 เครื่อง (Serial No.)
CREATE TABLE instruments (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  model               TEXT NOT NULL,     -- iCARE-1300 / iCARE-2100 / FL-100
  serial_no           TEXT NOT NULL UNIQUE,
  cost                REAL NOT NULL DEFAULT 0,   -- ต้นทุนเครื่อง (ใช้คำนวณ ROI)
  received_date       TEXT,                      -- วันที่รับเข้าคลัง
  status              TEXT NOT NULL DEFAULT 'stock'
                      CHECK (status IN ('stock','installed','returned','repair','retired')),
  current_customer_id INTEGER REFERENCES customers(id),
  note                TEXT,
  created_at          TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at          TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ประวัติเครื่อง: รับเข้า / ติดตั้ง / ย้าย / ส่งคืน / ซ่อม
CREATE TABLE instrument_events (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  instrument_id  INTEGER NOT NULL REFERENCES instruments(id) ON DELETE CASCADE,
  event_date     TEXT NOT NULL,
  event_type     TEXT NOT NULL CHECK (event_type IN ('receive','install','move','return','repair','retire','note')),
  customer_id    INTEGER REFERENCES customers(id),
  contract_id    INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  note           TEXT,
  created_at     TEXT NOT NULL DEFAULT (datetime('now'))
);

-- 3) สัญญา — 3 ประเภท
--   purchase  = ซื้อขาด        : มูลค่าผูกพัน = sale_price (ครั้งเดียว)
--   rental    = เช่า            : มูลค่าผูกพัน = monthly_rent × months
--   placement = วางเครื่อง      : มูลค่าผูกพัน = min_reagent × months
-- min_period    : งวดประเมินยอดขั้นต่ำ monthly / quarterly / yearly (min_reagent เก็บเป็น "ต่อเดือน" เสมอ)
-- shortfall_policy : bill = เรียกเก็บส่วนที่ขาดทุกงวด, carry_forward = ยกยอดไปงวดถัดไป (เก็บงวดสุดท้าย)
CREATE TABLE contracts (
  id                INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_no       TEXT NOT NULL UNIQUE,
  customer_id       INTEGER NOT NULL REFERENCES customers(id),
  instrument_id     INTEGER REFERENCES instruments(id),
  contract_type     TEXT NOT NULL CHECK (contract_type IN ('purchase','rental','placement')),
  start_date        TEXT NOT NULL,              -- YYYY-MM-DD
  months            INTEGER NOT NULL DEFAULT 12 CHECK (months > 0),
  monthly_rent      REAL NOT NULL DEFAULT 0,
  min_reagent       REAL NOT NULL DEFAULT 0,    -- ยอดน้ำยาขั้นต่ำ ต่อเดือน
  min_period        TEXT NOT NULL DEFAULT 'monthly' CHECK (min_period IN ('monthly','quarterly','yearly')),
  shortfall_policy  TEXT NOT NULL DEFAULT 'bill' CHECK (shortfall_policy IN ('bill','carry_forward')),
  sale_price        REAL NOT NULL DEFAULT 0,
  salesperson       TEXT,                       -- ใช้คิดค่าคอม LSE
  status            TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('draft','active','ended','terminated')),
  end_date_actual   TEXT,                       -- วันที่สิ้นสุดจริง (กรณียกเลิกก่อนกำหนด)
  note              TEXT,
  created_at        TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at        TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_contracts_customer ON contracts(customer_id);
CREATE INDEX idx_contracts_instrument ON contracts(instrument_id);

-- 4) ยอดขายน้ำยา — MVP คีย์เอง, เฟส 2 sync จากใบกำกับภาษี FlowAccount (source='flowaccount')
--   contract_id ว่างได้: ระบบจะกระจายยอดไปยังสัญญาที่ active ของลูกค้าในเดือนนั้น
CREATE TABLE reagent_sales (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_id   INTEGER NOT NULL REFERENCES customers(id),
  contract_id   INTEGER REFERENCES contracts(id) ON DELETE SET NULL,
  period        TEXT NOT NULL,                  -- YYYY-MM
  doc_date      TEXT,
  doc_no        TEXT,                           -- เลขที่ใบกำกับภาษี
  sku           TEXT,
  sku_name      TEXT,
  qty           REAL NOT NULL DEFAULT 0,
  amount        REAL NOT NULL DEFAULT 0,        -- มูลค่าก่อน VAT
  cost          REAL,                           -- ต้นทุนน้ำยา (ถ้าไม่ระบุ ใช้ % กำไรขั้นต้นจาก settings)
  source        TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('manual','import','flowaccount')),
  external_id   TEXT,                           -- id บรรทัดเอกสารจาก FlowAccount (กันซ้ำตอน sync)
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX idx_reagent_customer_period ON reagent_sales(customer_id, period);
CREATE UNIQUE INDEX idx_reagent_external ON reagent_sales(source, external_id) WHERE external_id IS NOT NULL;

-- 5) สรุปรายเดือนต่อสัญญา — คำนวณโดยระบบ (ยกเว้น rent_paid / rent_paid_date / note ที่คีย์เอง)
CREATE TABLE monthly_ledger (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  contract_id         INTEGER NOT NULL REFERENCES contracts(id) ON DELETE CASCADE,
  period              TEXT NOT NULL,
  month_index         INTEGER NOT NULL,          -- เดือนที่ 1..months ของสัญญา
  expected_sale       REAL NOT NULL DEFAULT 0,   -- ราคาเครื่อง (ซื้อขาด, เดือนแรก)
  expected_rent       REAL NOT NULL DEFAULT 0,
  rent_paid           REAL NOT NULL DEFAULT 0,   -- คีย์เอง
  rent_paid_date      TEXT,
  min_required        REAL NOT NULL DEFAULT 0,   -- ยอดที่ต้องถึง ณ งวดประเมิน (รวมยอดยกมา)
  actual_reagent      REAL NOT NULL DEFAULT 0,
  reagent_profit      REAL NOT NULL DEFAULT 0,
  carry_in            REAL NOT NULL DEFAULT 0,
  shortfall           REAL NOT NULL DEFAULT 0,   -- ส่วนที่ขาด ณ งวดประเมิน
  billable_shortfall  REAL NOT NULL DEFAULT 0,   -- ส่วนที่ขาดที่ต้องออกใบแจ้งหนี้
  carry_out           REAL NOT NULL DEFAULT 0,
  is_eval_month       INTEGER NOT NULL DEFAULT 1,
  is_open             INTEGER NOT NULL DEFAULT 0, -- เดือนปัจจุบัน (ยังไม่ปิดงวด)
  status              TEXT NOT NULL DEFAULT 'ok',
  note                TEXT,
  updated_at          TEXT NOT NULL DEFAULT (datetime('now')),
  UNIQUE (contract_id, period)
);
CREATE INDEX idx_ledger_period ON monthly_ledger(period);

CREATE TABLE settings (
  key    TEXT PRIMARY KEY,
  value  TEXT NOT NULL
);
INSERT INTO settings (key, value) VALUES
  ('default_reagent_margin_pct', '40'),     -- % กำไรขั้นต้นน้ำยา (ใช้เมื่อไม่มีต้นทุนรายบรรทัด)
  ('alert_shortfall_consecutive', '2'),     -- เตือนเมื่อยอดต่ำกว่าขั้นต่ำติดกันกี่เดือน
  ('alert_expiry_days', '90'),              -- เตือนสัญญาหมดอายุภายในกี่วัน
  ('alert_inactive_months', '2'),           -- เตือนลูกค้าซื้อขาดที่ไม่ซื้อน้ำยากี่เดือน
  ('alert_decline_pct', '20');              -- เตือนลูกค้าที่ยอด 3 เดือนล่าสุดลดลงเกิน % เทียบ 3 เดือนก่อนหน้า
