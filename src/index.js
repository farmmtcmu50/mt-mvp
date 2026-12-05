// MT-MVP Worker: REST API (/api/*) + static assets (public/)
import {
  allocateSales, computeContractLedger, contractPeriods, contractTCV, contractEndDate,
  currentPeriod, todayISO, addMonths, trailingShortfallStreak, trendPct,
} from './ledger.js';

// ---------- helpers ----------
const json = (data, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json; charset=utf-8' } });

class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
const bad = (msg) => { throw new HttpError(400, msg); };
const notFound = (msg = 'ไม่พบข้อมูล') => { throw new HttpError(404, msg); };

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const num = (v, def = 0) => (v === '' || v === null || v === undefined ? def : Number(v));
const str = (v) => (v === undefined || v === null || String(v).trim() === '' ? null : String(v).trim());

async function body(request) {
  try { return await request.json(); } catch { bad('รูปแบบข้อมูล JSON ไม่ถูกต้อง'); }
}

function pick(src, fields) {
  const out = {};
  for (const f of fields) if (f in src) out[f] = src[f];
  return out;
}

async function insert(db, table, data) {
  const keys = Object.keys(data);
  const sql = `INSERT INTO ${table} (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')}) RETURNING id`;
  const row = await db.prepare(sql).bind(...keys.map((k) => data[k])).first();
  return row.id;
}

async function update(db, table, id, data, touch = true) {
  const keys = Object.keys(data);
  if (!keys.length) return;
  const sets = keys.map((k) => `${k} = ?`);
  if (touch) sets.push("updated_at = datetime('now')");
  const res = await db.prepare(`UPDATE ${table} SET ${sets.join(', ')} WHERE id = ?`).bind(...keys.map((k) => data[k]), id).run();
  if (!res.meta.changes) notFound();
}

const all = async (db, sql, ...args) => (await db.prepare(sql).bind(...args).all()).results;
const one = (db, sql, ...args) => db.prepare(sql).bind(...args).first();

async function getSettings(db) {
  const rows = await all(db, 'SELECT key, value FROM settings');
  return Object.fromEntries(rows.map((r) => [r.key, r.value]));
}

function wrapUnique(e, msg) {
  if (String(e.message).includes('UNIQUE')) throw new HttpError(409, msg);
  throw e;
}

// ---------- validation ----------
const CUSTOMER_FIELDS = ['code', 'name', 'tax_id', 'province', 'contact_name', 'phone', 'flowaccount_id', 'note'];
function validateCustomer(b, partial = false) {
  const d = pick(b, CUSTOMER_FIELDS);
  for (const k of Object.keys(d)) d[k] = str(d[k]);
  if (!partial || 'code' in d) if (!d.code) bad('กรุณาระบุรหัสลูกค้า');
  if (!partial || 'name' in d) if (!d.name) bad('กรุณาระบุชื่อลูกค้า');
  return d;
}

const INSTRUMENT_FIELDS = ['model', 'serial_no', 'cost', 'received_date', 'status', 'note'];
const INSTRUMENT_STATUS = ['stock', 'installed', 'returned', 'repair', 'retired'];
function validateInstrument(b, partial = false) {
  const d = pick(b, INSTRUMENT_FIELDS);
  if ('model' in d) d.model = str(d.model);
  if ('serial_no' in d) d.serial_no = str(d.serial_no);
  if ('note' in d) d.note = str(d.note);
  if ('received_date' in d) {
    d.received_date = str(d.received_date);
    if (d.received_date && !DATE_RE.test(d.received_date)) bad('วันที่รับเข้าไม่ถูกต้อง (YYYY-MM-DD)');
  }
  if ('cost' in d) { d.cost = num(d.cost); if (!(d.cost >= 0)) bad('ต้นทุนเครื่องต้องไม่ติดลบ'); }
  if ('status' in d && !INSTRUMENT_STATUS.includes(d.status)) bad('สถานะเครื่องไม่ถูกต้อง');
  if (!partial || 'model' in d) if (!d.model) bad('กรุณาระบุรุ่นเครื่อง');
  if (!partial || 'serial_no' in d) if (!d.serial_no) bad('กรุณาระบุ Serial No.');
  return d;
}

const CONTRACT_FIELDS = ['contract_no', 'customer_id', 'instrument_id', 'contract_type', 'start_date', 'months',
  'monthly_rent', 'min_reagent', 'min_period', 'shortfall_policy', 'sale_price', 'salesperson', 'status',
  'end_date_actual', 'note'];
function validateContract(b, existing = null) {
  const d = pick(b, CONTRACT_FIELDS);
  const m = { ...(existing || {}), ...d };
  for (const k of ['contract_no', 'salesperson', 'note', 'end_date_actual']) if (k in d) d[k] = str(d[k]);
  for (const k of ['monthly_rent', 'min_reagent', 'sale_price']) if (k in d) {
    d[k] = num(d[k]); if (!(d[k] >= 0)) bad('จำนวนเงินต้องไม่ติดลบ');
  }
  if ('months' in d) d.months = num(d.months);
  if ('customer_id' in d) d.customer_id = num(d.customer_id, null);
  if ('instrument_id' in d) d.instrument_id = num(d.instrument_id, null);
  Object.assign(m, d);
  if (!m.contract_no) bad('กรุณาระบุเลขที่สัญญา');
  if (!m.customer_id) bad('กรุณาเลือกลูกค้า');
  if (!['purchase', 'rental', 'placement'].includes(m.contract_type)) bad('ประเภทสัญญาไม่ถูกต้อง');
  if (!DATE_RE.test(m.start_date || '')) bad('วันเริ่มสัญญาไม่ถูกต้อง (YYYY-MM-DD)');
  if (!Number.isInteger(m.months) || m.months < 1 || m.months > 240) bad('จำนวนเดือนต้องเป็นจำนวนเต็ม 1–240');
  if (m.end_date_actual && !DATE_RE.test(m.end_date_actual)) bad('วันสิ้นสุดจริงไม่ถูกต้อง');
  if (m.min_period && !['monthly', 'quarterly', 'yearly'].includes(m.min_period)) bad('งวดประเมินขั้นต่ำไม่ถูกต้อง');
  if (m.shortfall_policy && !['bill', 'carry_forward'].includes(m.shortfall_policy)) bad('เงื่อนไขส่วนที่ขาดไม่ถูกต้อง');
  if (m.status && !['draft', 'active', 'ended', 'terminated'].includes(m.status)) bad('สถานะสัญญาไม่ถูกต้อง');
  if (m.contract_type === 'rental' && !(m.monthly_rent > 0)) bad('สัญญาเช่าต้องระบุค่าเช่าต่อเดือน');
  if (m.contract_type === 'placement' && !(m.min_reagent > 0)) bad('สัญญาวางเครื่องต้องระบุยอดน้ำยาขั้นต่ำต่อเดือน');
  if (m.contract_type === 'purchase' && !(m.sale_price > 0)) bad('สัญญาซื้อขาดต้องระบุราคาขาย');
  return d;
}

function validateSale(b) {
  const d = {
    customer_id: num(b.customer_id, null),
    contract_id: num(b.contract_id, null),
    period: str(b.period),
    doc_date: str(b.doc_date),
    doc_no: str(b.doc_no),
    sku: str(b.sku),
    sku_name: str(b.sku_name),
    qty: num(b.qty),
    amount: num(b.amount),
    cost: b.cost === '' || b.cost === null || b.cost === undefined ? null : Number(b.cost),
    source: ['manual', 'import', 'flowaccount'].includes(b.source) ? b.source : 'manual',
    external_id: str(b.external_id),
  };
  if (!d.period && d.doc_date) d.period = d.doc_date.slice(0, 7);
  if (!d.customer_id) bad('กรุณาเลือกลูกค้า');
  if (!PERIOD_RE.test(d.period || '')) bad('งวดไม่ถูกต้อง (YYYY-MM)');
  if (d.doc_date && !DATE_RE.test(d.doc_date)) bad('วันที่เอกสารไม่ถูกต้อง');
  if (!Number.isFinite(d.amount)) bad('ยอดเงินไม่ถูกต้อง');
  if (d.cost !== null && !Number.isFinite(d.cost)) bad('ต้นทุนไม่ถูกต้อง');
  return d;
}

// ---------- ledger recompute ----------
export async function recomputeAll(env) {
  const db = env.DB;
  const tz = env.TIMEZONE || 'Asia/Bangkok';
  const now = currentPeriod(new Date(), tz);
  const settings = await getSettings(db);
  const margin = num(settings.default_reagent_margin_pct, 40) / 100;

  const contracts = await all(db, "SELECT * FROM contracts WHERE status != 'draft'");
  const sales = await all(db,
    `SELECT customer_id, contract_id, period,
            SUM(amount) AS amount,
            SUM(CASE WHEN cost IS NULL THEN amount * ? ELSE amount - cost END) AS profit
       FROM reagent_sales GROUP BY customer_id, contract_id, period`, margin);
  const alloc = allocateSales(contracts, sales);

  const stmts = [];
  const upsert = db.prepare(`
    INSERT INTO monthly_ledger (contract_id, period, month_index, expected_sale, expected_rent, min_required,
      actual_reagent, reagent_profit, carry_in, shortfall, billable_shortfall, carry_out, is_eval_month, is_open, status, updated_at)
    VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?, datetime('now'))
    ON CONFLICT (contract_id, period) DO UPDATE SET
      month_index = excluded.month_index, expected_sale = excluded.expected_sale, expected_rent = excluded.expected_rent,
      min_required = excluded.min_required, actual_reagent = excluded.actual_reagent, reagent_profit = excluded.reagent_profit,
      carry_in = excluded.carry_in, shortfall = excluded.shortfall, billable_shortfall = excluded.billable_shortfall,
      carry_out = excluded.carry_out, is_eval_month = excluded.is_eval_month, is_open = excluded.is_open,
      status = excluded.status, updated_at = excluded.updated_at`);

  for (const c of contracts) {
    const rows = computeContractLedger(c, alloc[c.id] || {}, now, now);
    for (const r of rows) {
      stmts.push(upsert.bind(c.id, r.period, r.month_index, r.expected_sale, r.expected_rent, r.min_required,
        r.actual_reagent, r.reagent_profit, r.carry_in, r.shortfall, r.billable_shortfall, r.carry_out,
        r.is_eval_month, r.is_open, r.status));
    }
    // ลบงวดที่อยู่นอกช่วงสัญญา (เช่นแก้วันเริ่ม/จำนวนเดือน) — เว้นแถวที่มีการบันทึกรับค่าเช่าแล้ว
    const valid = rows.map((r) => r.period);
    if (valid.length) {
      stmts.push(db.prepare(
        `DELETE FROM monthly_ledger WHERE contract_id = ? AND rent_paid = 0 AND period NOT IN (${valid.map(() => '?').join(',')})`,
      ).bind(c.id, ...valid));
    } else {
      stmts.push(db.prepare('DELETE FROM monthly_ledger WHERE contract_id = ? AND rent_paid = 0').bind(c.id));
    }
  }
  stmts.push(db.prepare(
    "DELETE FROM monthly_ledger WHERE rent_paid = 0 AND contract_id IN (SELECT id FROM contracts WHERE status = 'draft')"));
  // D1 batch จำกัดจำนวนคำสั่งต่อครั้ง — แบ่งเป็นชุด
  for (let i = 0; i < stmts.length; i += 400) await db.batch(stmts.slice(i, i + 400));
  return { contracts: contracts.length, statements: stmts.length, period: now };
}

// ---------- dashboard & alerts ----------
const TYPE_LABEL = { purchase: 'ซื้อขาด', rental: 'เช่า', placement: 'วางเครื่อง' };

async function dashboard(env) {
  const db = env.DB;
  const tz = env.TIMEZONE || 'Asia/Bangkok';
  const now = currentPeriod(new Date(), tz);
  const contracts = await all(db, "SELECT * FROM contracts WHERE status IN ('active','ended','terminated')");
  const ledger = await all(db, `
    SELECT contract_id, SUM(expected_sale) es, SUM(expected_rent) er, SUM(rent_paid) rp,
           SUM(actual_reagent) ar, SUM(reagent_profit) rpf, SUM(CASE WHEN is_open = 0 THEN billable_shortfall ELSE 0 END) bs
      FROM monthly_ledger GROUP BY contract_id`);
  const byC = new Map(ledger.map((l) => [l.contract_id, l]));

  const byType = {};
  for (const t of ['purchase', 'rental', 'placement']) {
    byType[t] = { type: t, label: TYPE_LABEL[t], contracts: 0, active: 0, tcv: 0, committed_to_date: 0, actual_to_date: 0,
      equipment_revenue: 0, rent_received: 0, reagent_revenue: 0, shortfall_billable: 0 };
  }
  for (const c of contracts) {
    const t = byType[c.contract_type];
    const l = byC.get(c.id) || {};
    t.contracts++;
    if (c.status === 'active') t.active++;
    t.tcv += contractTCV(c);
    // นับเฉพาะเดือนที่ปิดงวดแล้ว (ก่อนเดือนปัจจุบัน) เพื่อเทียบกับยอดจริงได้ตรงกัน
    const elapsed = contractPeriods(c).filter((p) => p < now).length;
    if (c.contract_type === 'purchase') t.committed_to_date += c.sale_price;
    if (c.contract_type === 'rental') t.committed_to_date += c.monthly_rent * elapsed;
    if (c.contract_type === 'placement') t.committed_to_date += c.min_reagent * elapsed;
    t.equipment_revenue += l.es || 0;
    t.rent_received += l.rp || 0;
    t.reagent_revenue += l.ar || 0;
    t.shortfall_billable += l.bs || 0;
  }
  for (const t of Object.values(byType)) {
    // Actual = รายได้ที่เกิดขึ้นจริงที่เทียบได้กับภาระผูกพันของสัญญาประเภทนั้น
    if (t.type === 'purchase') t.actual_to_date = t.equipment_revenue;
    if (t.type === 'rental') t.actual_to_date = t.rent_received;
    if (t.type === 'placement') t.actual_to_date = t.reagent_revenue;
  }
  const totals = Object.values(byType).reduce((a, t) => {
    for (const k of ['contracts', 'active', 'tcv', 'committed_to_date', 'actual_to_date', 'reagent_revenue', 'rent_received', 'equipment_revenue', 'shortfall_billable']) a[k] = (a[k] || 0) + t[k];
    return a;
  }, {});

  const fleet = await all(db, `
    SELECT i.model, COALESCE(c.contract_type, CASE i.status WHEN 'stock' THEN 'stock' ELSE i.status END) AS bucket, COUNT(*) n
      FROM instruments i
      LEFT JOIN contracts c ON c.instrument_id = i.id AND c.status = 'active'
     WHERE i.status != 'retired'
     GROUP BY i.model, bucket ORDER BY i.model`);

  // ยอดน้ำยารายเดือน 12 เดือน เทียบขั้นต่ำรวมของสัญญาวางเครื่อง
  const from = addMonths(now, -11);
  const monthly = await all(db, `
    SELECT period, SUM(amount) amount FROM reagent_sales WHERE period BETWEEN ? AND ? GROUP BY period`, from, now);
  const minByP = await all(db, `
    SELECT l.period, SUM(c.min_reagent) min_total, SUM(l.actual_reagent) placement_actual
      FROM monthly_ledger l JOIN contracts c ON c.id = l.contract_id
     WHERE c.contract_type = 'placement' AND l.period BETWEEN ? AND ? GROUP BY l.period`, from, now);
  const mMap = new Map(monthly.map((r) => [r.period, r.amount]));
  const minMap = new Map(minByP.map((r) => [r.period, r]));
  const trend = Array.from({ length: 12 }, (_, i) => {
    const p = addMonths(from, i);
    return { period: p, reagent_total: mMap.get(p) || 0, placement_min: minMap.get(p)?.min_total || 0,
      placement_actual: minMap.get(p)?.placement_actual || 0 };
  });

  const alerts = await computeAlerts(env);
  return { period: now, totals, by_type: Object.values(byType), fleet, trend,
    alert_counts: Object.fromEntries(Object.entries(alerts).filter(([k]) => Array.isArray(alerts[k])).map(([k, v]) => [k, v.length])) };
}

async function computeAlerts(env) {
  const db = env.DB;
  const tz = env.TIMEZONE || 'Asia/Bangkok';
  const now = currentPeriod(new Date(), tz);
  const today = todayISO(new Date(), tz);
  const s = await getSettings(db);
  const streakN = num(s.alert_shortfall_consecutive, 2);
  const expiryDays = num(s.alert_expiry_days, 90);
  const inactiveN = num(s.alert_inactive_months, 2);
  const declinePct = num(s.alert_decline_pct, 20);

  const contracts = await all(db, `
    SELECT c.*, cu.name customer_name, cu.code customer_code, i.serial_no, i.model
      FROM contracts c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN instruments i ON i.id = c.instrument_id
     WHERE c.status = 'active'`);
  const ledger = await all(db, `
    SELECT l.* FROM monthly_ledger l JOIN contracts c ON c.id = l.contract_id
     WHERE c.status = 'active' ORDER BY l.contract_id, l.period`);
  const byC = new Map();
  for (const r of ledger) { if (!byC.has(r.contract_id)) byC.set(r.contract_id, []); byC.get(r.contract_id).push(r); }

  const shortfall = [], rent_overdue = [], expiring = [], inactive = [];
  for (const c of contracts) {
    const rows = byC.get(c.id) || [];
    const base = { contract_id: c.id, contract_no: c.contract_no, customer_id: c.customer_id, customer_name: c.customer_name,
      model: c.model, serial_no: c.serial_no, contract_type: c.contract_type };
    if (c.contract_type === 'placement') {
      const streak = trailingShortfallStreak(rows);
      if (streak >= streakN) {
        const recent = rows.filter((r) => !r.is_open && r.is_eval_month).slice(-streak);
        shortfall.push({ ...base, streak, min_reagent: c.min_reagent,
          // ยกยอด: ยอดล่าสุดรวมยอดยกมาแล้ว จึงใช้ค่าล่าสุด, เรียกเก็บรายงวด: รวมทุกงวด
          total_shortfall: c.shortfall_policy === 'carry_forward' ? (recent.at(-1)?.shortfall ?? 0) : recent.reduce((a, r) => a + r.shortfall, 0),
          last_actual: recent.at(-1)?.actual_reagent ?? 0, severity: streak >= streakN + 1 ? 'critical' : 'warning' });
      }
    }
    if (c.contract_type === 'rental') {
      const due = rows.filter((r) => r.period < now && r.expected_rent - r.rent_paid > 0.009);
      if (due.length) {
        rent_overdue.push({ ...base, months: due.length, outstanding: due.reduce((a, r) => a + r.expected_rent - r.rent_paid, 0),
          periods: due.map((r) => r.period), severity: due.length >= 2 ? 'critical' : 'warning' });
      }
    }
    const end = contractEndDate(c);
    const days = Math.round((Date.parse(end) - Date.parse(today)) / 86400000);
    if (days >= 0 && days <= expiryDays) {
      expiring.push({ ...base, end_date: end, days_left: days, tcv: contractTCV(c), severity: days <= 30 ? 'critical' : 'warning' });
    }
    if (c.contract_type === 'purchase') {
      const closed = rows.filter((r) => !r.is_open);
      const tail = closed.slice(-inactiveN);
      if (tail.length >= inactiveN && tail.every((r) => r.actual_reagent <= 0)) {
        const lastBuy = [...closed].reverse().find((r) => r.actual_reagent > 0);
        inactive.push({ ...base, months: inactiveN, last_purchase_period: lastBuy?.period || null, severity: 'warning' });
      }
    }
  }

  // ลูกค้าที่ยอดน้ำยาลดลง (ทุกประเภทสัญญา): 3 เดือนล่าสุดที่ปิดงวด vs 3 เดือนก่อนหน้า
  const from = addMonths(now, -6);
  const sales = await all(db, `
    SELECT cu.id customer_id, cu.name customer_name, rs.period, SUM(rs.amount) amount
      FROM reagent_sales rs JOIN customers cu ON cu.id = rs.customer_id
     WHERE rs.period >= ? AND rs.period < ? GROUP BY cu.id, rs.period`, from, now);
  const series = new Map();
  for (const r of sales) {
    if (!series.has(r.customer_id)) series.set(r.customer_id, { name: r.customer_name, m: {} });
    series.get(r.customer_id).m[r.period] = r.amount;
  }
  const declining = [];
  for (const [cid, v] of series) {
    const arr = Array.from({ length: 6 }, (_, i) => v.m[addMonths(from, i)] || 0);
    const pct = trendPct(arr);
    if (pct !== null && pct <= -declinePct) {
      declining.push({ customer_id: cid, customer_name: v.name, change_pct: pct,
        last3_avg: arr.slice(3).reduce((a, b) => a + b, 0) / 3, prev3_avg: arr.slice(0, 3).reduce((a, b) => a + b, 0) / 3,
        severity: pct <= -declinePct * 2 ? 'critical' : 'warning' });
    }
  }

  shortfall.sort((a, b) => b.streak - a.streak || b.total_shortfall - a.total_shortfall);
  rent_overdue.sort((a, b) => b.outstanding - a.outstanding);
  expiring.sort((a, b) => a.days_left - b.days_left);
  declining.sort((a, b) => a.change_pct - b.change_pct);
  return { period: now, settings: { streakN, expiryDays, inactiveN, declinePct }, shortfall, rent_overdue, expiring, inactive, declining };
}

// ---------- entity handlers ----------
async function customerDetail(env, id) {
  const db = env.DB;
  const cu = await one(db, 'SELECT * FROM customers WHERE id = ?', id);
  if (!cu) notFound('ไม่พบลูกค้า');
  const now = currentPeriod(new Date(), env.TIMEZONE);
  const from = addMonths(now, -11);
  const sales = await all(db, 'SELECT period, SUM(amount) amount FROM reagent_sales WHERE customer_id = ? AND period BETWEEN ? AND ? GROUP BY period', id, from, now);
  const minRows = await all(db, `SELECT l.period, SUM(l.min_required) min_required, SUM(c.min_reagent) min_reagent
      FROM monthly_ledger l JOIN contracts c ON c.id = l.contract_id
     WHERE c.customer_id = ? AND c.contract_type = 'placement' AND l.period BETWEEN ? AND ? GROUP BY l.period`, id, from, now);
  const sMap = new Map(sales.map((r) => [r.period, r.amount]));
  const mMap = new Map(minRows.map((r) => [r.period, r.min_reagent]));
  const series = Array.from({ length: 12 }, (_, i) => {
    const p = addMonths(from, i);
    return { period: p, amount: sMap.get(p) || 0, min_reagent: mMap.get(p) || 0 };
  });
  const closed = series.filter((r) => r.period < now).map((r) => r.amount);
  const contracts = await all(db, `SELECT c.*, i.model, i.serial_no FROM contracts c LEFT JOIN instruments i ON i.id = c.instrument_id
     WHERE c.customer_id = ? ORDER BY c.start_date DESC`, id);
  const skus = await all(db, `SELECT COALESCE(sku,'-') sku, COALESCE(MAX(sku_name),'') sku_name, SUM(qty) qty, SUM(amount) amount
      FROM reagent_sales WHERE customer_id = ? AND period BETWEEN ? AND ? GROUP BY COALESCE(sku,'-') ORDER BY amount DESC LIMIT 20`, id, from, now);
  return { customer: cu, series, trend_pct: trendPct(closed), contracts: contracts.map((c) => ({ ...c, tcv: contractTCV(c), end_date: contractEndDate(c) })), skus };
}

async function instrumentDetail(env, id) {
  const db = env.DB;
  const ins = await one(db, `SELECT i.*, cu.name current_customer_name FROM instruments i LEFT JOIN customers cu ON cu.id = i.current_customer_id WHERE i.id = ?`, id);
  if (!ins) notFound('ไม่พบเครื่อง');
  const events = await all(db, `SELECT e.*, cu.name customer_name, c.contract_no FROM instrument_events e
      LEFT JOIN customers cu ON cu.id = e.customer_id LEFT JOIN contracts c ON c.id = e.contract_id
     WHERE e.instrument_id = ? ORDER BY e.event_date DESC, e.id DESC`, id);
  const contracts = await all(db, `SELECT c.*, cu.name customer_name,
        (SELECT COALESCE(SUM(expected_sale),0) FROM monthly_ledger WHERE contract_id = c.id) sale_rev,
        (SELECT COALESCE(SUM(rent_paid),0) FROM monthly_ledger WHERE contract_id = c.id) rent_rev,
        (SELECT COALESCE(SUM(actual_reagent),0) FROM monthly_ledger WHERE contract_id = c.id) reagent_rev,
        (SELECT COALESCE(SUM(reagent_profit),0) FROM monthly_ledger WHERE contract_id = c.id) reagent_profit,
        (SELECT COUNT(*) FROM monthly_ledger WHERE contract_id = c.id) months_elapsed
      FROM contracts c JOIN customers cu ON cu.id = c.customer_id WHERE c.instrument_id = ? ORDER BY c.start_date DESC`, id);
  const roi = roiFor(ins, contracts);
  return { instrument: ins, events, contracts, roi };
}

function roiFor(ins, contracts) {
  const sale = contracts.reduce((a, c) => a + (c.sale_rev || 0), 0);
  const rent = contracts.reduce((a, c) => a + (c.rent_rev || 0), 0);
  const reagentProfit = contracts.reduce((a, c) => a + (c.reagent_profit || 0), 0);
  const reagentRev = contracts.reduce((a, c) => a + (c.reagent_rev || 0), 0);
  const months = contracts.reduce((a, c) => a + (c.months_elapsed || 0), 0);
  const totalReturn = sale + rent + reagentProfit;
  const cost = Number(ins.cost) || 0;
  const net = totalReturn - cost;
  const monthlyReturn = months > 0 ? (rent + reagentProfit) / months : 0;
  return {
    cost, sale_revenue: sale, rent_received: rent, reagent_revenue: reagentRev, reagent_profit: reagentProfit,
    total_return: totalReturn, net, roi_pct: cost > 0 ? (net / cost) * 100 : null, months_in_service: months,
    payback_months_remaining: net >= 0 ? 0 : monthlyReturn > 0 ? Math.ceil(-net / monthlyReturn) : null,
  };
}

async function createContract(env, b) {
  const db = env.DB;
  const d = validateContract(b);
  d.contract_type = b.contract_type;
  d.start_date = b.start_date;
  d.min_period = b.min_period || 'monthly';
  d.shortfall_policy = b.shortfall_policy || 'bill';
  d.status = b.status || 'active';
  if (!(await one(db, 'SELECT id FROM customers WHERE id = ?', d.customer_id))) bad('ไม่พบลูกค้าที่เลือก');
  if (d.instrument_id) {
    const ins = await one(db, 'SELECT * FROM instruments WHERE id = ?', d.instrument_id);
    if (!ins) bad('ไม่พบเครื่องที่เลือก');
    const busy = await one(db, "SELECT contract_no FROM contracts WHERE instrument_id = ? AND status = 'active'", d.instrument_id);
    if (busy && d.status === 'active') throw new HttpError(409, `เครื่องนี้ผูกกับสัญญา ${busy.contract_no} ที่ยัง active อยู่`);
  }
  let id;
  try { id = await insert(db, 'contracts', d); } catch (e) { wrapUnique(e, 'เลขที่สัญญานี้มีอยู่แล้ว'); }
  if (d.instrument_id && d.status === 'active') {
    const newStatus = 'installed';
    await db.batch([
      db.prepare("UPDATE instruments SET status = ?, current_customer_id = ?, updated_at = datetime('now') WHERE id = ?").bind(newStatus, d.customer_id, d.instrument_id),
      db.prepare("INSERT INTO instrument_events (instrument_id, event_date, event_type, customer_id, contract_id, note) VALUES (?,?,?,?,?,?)")
        .bind(d.instrument_id, d.start_date, 'install', d.customer_id, id, `ติดตั้งตามสัญญา ${d.contract_no} (${TYPE_LABEL[d.contract_type]})`),
    ]);
  }
  await recomputeAll(env);
  return id;
}

async function endContract(env, id, b) {
  const db = env.DB;
  const c = await one(db, 'SELECT * FROM contracts WHERE id = ?', id);
  if (!c) notFound('ไม่พบสัญญา');
  const date = str(b.date) || todayISO(new Date(), env.TIMEZONE);
  if (!DATE_RE.test(date)) bad('วันที่ไม่ถูกต้อง');
  const status = b.status === 'terminated' ? 'terminated' : 'ended';
  const stmts = [db.prepare("UPDATE contracts SET status = ?, end_date_actual = ?, updated_at = datetime('now') WHERE id = ?")
    .bind(status, status === 'terminated' ? date : c.end_date_actual, id)];
  // เครื่องที่ไม่ใช่ซื้อขาด กลับเข้าคลังเมื่อจบสัญญา (ถ้าเลือก return_instrument)
  if (c.instrument_id && c.contract_type !== 'purchase' && b.return_instrument !== false) {
    stmts.push(db.prepare("UPDATE instruments SET status = 'returned', current_customer_id = NULL, updated_at = datetime('now') WHERE id = ?").bind(c.instrument_id));
    stmts.push(db.prepare("INSERT INTO instrument_events (instrument_id, event_date, event_type, customer_id, contract_id, note) VALUES (?,?,?,?,?,?)")
      .bind(c.instrument_id, date, 'return', c.customer_id, id, str(b.note) || `ส่งคืนเมื่อสิ้นสุดสัญญา ${c.contract_no}`));
  }
  await db.batch(stmts);
  await recomputeAll(env);
}

async function addInstrumentEvent(env, id, b) {
  const db = env.DB;
  const ins = await one(db, 'SELECT * FROM instruments WHERE id = ?', id);
  if (!ins) notFound('ไม่พบเครื่อง');
  const types = ['receive', 'install', 'move', 'return', 'repair', 'retire', 'note'];
  if (!types.includes(b.event_type)) bad('ประเภทเหตุการณ์ไม่ถูกต้อง');
  if (!DATE_RE.test(b.event_date || '')) bad('วันที่ไม่ถูกต้อง');
  const customerId = num(b.customer_id, null);
  if (['install', 'move'].includes(b.event_type) && !customerId) bad('กรุณาเลือกลูกค้าที่ติดตั้ง');
  const stmts = [db.prepare('INSERT INTO instrument_events (instrument_id, event_date, event_type, customer_id, contract_id, note) VALUES (?,?,?,?,?,?)')
    .bind(id, b.event_date, b.event_type, customerId, num(b.contract_id, null), str(b.note))];
  const next = { install: ['installed', customerId], move: ['installed', customerId], return: ['returned', null],
    receive: ['stock', null], repair: ['repair', ins.current_customer_id], retire: ['retired', null] }[b.event_type];
  if (next) stmts.push(db.prepare("UPDATE instruments SET status = ?, current_customer_id = ?, updated_at = datetime('now') WHERE id = ?").bind(next[0], next[1], id));
  await db.batch(stmts);
}

// ---------- router ----------
const routes = [];
const route = (method, pattern, handler) => {
  const keys = [];
  const re = new RegExp('^' + pattern.replace(/:(\w+)/g, (_, k) => { keys.push(k); return '(\\d+)'; }) + '$');
  routes.push({ method, re, keys, handler });
};

route('GET', '/api/health', async () => ({ ok: true }));
route('GET', '/api/dashboard', ({ env }) => dashboard(env));
route('GET', '/api/alerts', ({ env }) => computeAlerts(env));
route('POST', '/api/recompute', ({ env }) => recomputeAll(env));

route('GET', '/api/settings', ({ env }) => getSettings(env.DB));
route('PUT', '/api/settings', async ({ env, request }) => {
  const b = await body(request);
  const allowed = ['default_reagent_margin_pct', 'alert_shortfall_consecutive', 'alert_expiry_days', 'alert_inactive_months', 'alert_decline_pct'];
  const stmts = [];
  for (const k of allowed) if (k in b) {
    const v = Number(b[k]);
    if (!Number.isFinite(v) || v < 0) bad(`ค่า ${k} ไม่ถูกต้อง`);
    stmts.push(env.DB.prepare('INSERT INTO settings (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value').bind(k, String(v)));
  }
  if (stmts.length) await env.DB.batch(stmts);
  await recomputeAll(env);
  return getSettings(env.DB);
});

// customers
route('GET', '/api/customers', async ({ env }) => all(env.DB, `
  SELECT cu.*,
    (SELECT COUNT(*) FROM contracts c WHERE c.customer_id = cu.id AND c.status = 'active') active_contracts,
    (SELECT COALESCE(SUM(amount),0) FROM reagent_sales rs WHERE rs.customer_id = cu.id AND rs.period >= ?) reagent_12m,
    (SELECT MAX(period) FROM reagent_sales rs WHERE rs.customer_id = cu.id) last_period
  FROM customers cu ORDER BY cu.name`, addMonths(currentPeriod(new Date(), env.TIMEZONE), -11)));
route('POST', '/api/customers', async ({ env, request }) => {
  const d = validateCustomer(await body(request));
  try { return { id: await insert(env.DB, 'customers', d) }; } catch (e) { wrapUnique(e, 'รหัสลูกค้านี้มีอยู่แล้ว'); }
});
route('GET', '/api/customers/:id', ({ env, params }) => customerDetail(env, params.id));
route('PUT', '/api/customers/:id', async ({ env, request, params }) => {
  const d = validateCustomer(await body(request), true);
  try { await update(env.DB, 'customers', params.id, d); } catch (e) { if (e instanceof HttpError) throw e; wrapUnique(e, 'รหัสลูกค้านี้มีอยู่แล้ว'); }
  return { ok: true };
});
route('DELETE', '/api/customers/:id', async ({ env, params }) => {
  const used = await one(env.DB, 'SELECT (SELECT COUNT(*) FROM contracts WHERE customer_id = ?1) + (SELECT COUNT(*) FROM reagent_sales WHERE customer_id = ?1) n', params.id);
  if (used.n > 0) throw new HttpError(409, 'ลบไม่ได้: ลูกค้ามีสัญญาหรือยอดขายน้ำยาอยู่');
  await env.DB.prepare('DELETE FROM customers WHERE id = ?').bind(params.id).run();
  return { ok: true };
});

// instruments
route('GET', '/api/instruments', async ({ env }) => {
  const rows = await all(env.DB, `
    SELECT i.*, cu.name current_customer_name,
      (SELECT contract_type FROM contracts c WHERE c.instrument_id = i.id AND c.status = 'active' LIMIT 1) active_contract_type,
      (SELECT contract_no FROM contracts c WHERE c.instrument_id = i.id AND c.status = 'active' LIMIT 1) active_contract_no,
      (SELECT COALESCE(SUM(l.expected_sale + l.rent_paid + l.reagent_profit),0) FROM monthly_ledger l JOIN contracts c ON c.id = l.contract_id WHERE c.instrument_id = i.id) total_return
    FROM instruments i LEFT JOIN customers cu ON cu.id = i.current_customer_id ORDER BY i.model, i.serial_no`);
  return rows.map((r) => ({ ...r, roi_pct: r.cost > 0 ? ((r.total_return - r.cost) / r.cost) * 100 : null }));
});
route('POST', '/api/instruments', async ({ env, request }) => {
  const d = validateInstrument(await body(request));
  d.status = 'stock';
  let id;
  try { id = await insert(env.DB, 'instruments', d); } catch (e) { wrapUnique(e, 'Serial No. นี้มีอยู่แล้ว'); }
  await env.DB.prepare("INSERT INTO instrument_events (instrument_id, event_date, event_type, note) VALUES (?,?,'receive','รับเข้าคลัง')")
    .bind(id, d.received_date || todayISO(new Date(), env.TIMEZONE)).run();
  return { id };
});
route('GET', '/api/instruments/:id', ({ env, params }) => instrumentDetail(env, params.id));
route('PUT', '/api/instruments/:id', async ({ env, request, params }) => {
  const d = validateInstrument(await body(request), true);
  delete d.status; // เปลี่ยนสถานะผ่าน events เท่านั้น
  try { await update(env.DB, 'instruments', params.id, d); } catch (e) { if (e instanceof HttpError) throw e; wrapUnique(e, 'Serial No. นี้มีอยู่แล้ว'); }
  return { ok: true };
});
route('POST', '/api/instruments/:id/events', async ({ env, request, params }) => {
  await addInstrumentEvent(env, params.id, await body(request));
  return { ok: true };
});

// contracts
route('GET', '/api/contracts', async ({ env }) => {
  const rows = await all(env.DB, `
    SELECT c.*, cu.name customer_name, cu.code customer_code, i.model, i.serial_no,
      (SELECT COALESCE(SUM(actual_reagent),0) FROM monthly_ledger WHERE contract_id = c.id) actual_reagent,
      (SELECT COALESCE(SUM(rent_paid),0) FROM monthly_ledger WHERE contract_id = c.id) rent_paid,
      (SELECT COALESCE(SUM(expected_rent - rent_paid),0) FROM monthly_ledger WHERE contract_id = c.id AND is_open = 0) rent_outstanding,
      (SELECT COALESCE(SUM(billable_shortfall),0) FROM monthly_ledger WHERE contract_id = c.id AND is_open = 0) shortfall_billable
    FROM contracts c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN instruments i ON i.id = c.instrument_id
    ORDER BY c.status = 'active' DESC, c.start_date DESC`);
  return rows.map((c) => ({ ...c, tcv: contractTCV(c), end_date: contractEndDate(c) }));
});
route('POST', '/api/contracts', async ({ env, request }) => ({ id: await createContract(env, await body(request)) }));
route('GET', '/api/contracts/:id', async ({ env, params }) => {
  const c = await one(env.DB, `SELECT c.*, cu.name customer_name, cu.code customer_code, i.model, i.serial_no
    FROM contracts c JOIN customers cu ON cu.id = c.customer_id LEFT JOIN instruments i ON i.id = c.instrument_id WHERE c.id = ?`, params.id);
  if (!c) notFound('ไม่พบสัญญา');
  const ledger = await all(env.DB, 'SELECT * FROM monthly_ledger WHERE contract_id = ? ORDER BY period', params.id);
  return { contract: { ...c, tcv: contractTCV(c), end_date: contractEndDate(c) }, ledger };
});
route('PUT', '/api/contracts/:id', async ({ env, request, params }) => {
  const existing = await one(env.DB, 'SELECT * FROM contracts WHERE id = ?', params.id);
  if (!existing) notFound('ไม่พบสัญญา');
  const d = validateContract(await body(request), existing);
  delete d.instrument_id; // ย้ายเครื่องให้ทำผ่านหน้าเครื่อง/จบสัญญา เพื่อรักษาประวัติ
  try { await update(env.DB, 'contracts', params.id, d); } catch (e) { if (e instanceof HttpError) throw e; wrapUnique(e, 'เลขที่สัญญานี้มีอยู่แล้ว'); }
  await recomputeAll(env);
  return { ok: true };
});
route('POST', '/api/contracts/:id/end', async ({ env, request, params }) => {
  await endContract(env, params.id, await body(request));
  return { ok: true };
});
route('DELETE', '/api/contracts/:id', async ({ env, params }) => {
  const paid = await one(env.DB, 'SELECT COALESCE(SUM(rent_paid),0) s FROM monthly_ledger WHERE contract_id = ?', params.id);
  if (paid.s > 0) throw new HttpError(409, 'ลบไม่ได้: มีการบันทึกรับค่าเช่าแล้ว ให้ใช้ "สิ้นสุด/ยกเลิกสัญญา" แทน');
  await env.DB.batch([
    env.DB.prepare('UPDATE instrument_events SET contract_id = NULL WHERE contract_id = ?').bind(params.id),
    env.DB.prepare('UPDATE reagent_sales SET contract_id = NULL WHERE contract_id = ?').bind(params.id),
    env.DB.prepare('DELETE FROM monthly_ledger WHERE contract_id = ?').bind(params.id),
    env.DB.prepare('DELETE FROM contracts WHERE id = ?').bind(params.id),
  ]);
  await recomputeAll(env);
  return { ok: true };
});

// ledger (บันทึกรับค่าเช่า / หมายเหตุ)
route('PUT', '/api/ledger/:id', async ({ env, request, params }) => {
  const b = await body(request);
  const d = {};
  if ('rent_paid' in b) { d.rent_paid = num(b.rent_paid); if (!(d.rent_paid >= 0)) bad('ยอดรับชำระไม่ถูกต้อง'); }
  if ('rent_paid_date' in b) { d.rent_paid_date = str(b.rent_paid_date); if (d.rent_paid_date && !DATE_RE.test(d.rent_paid_date)) bad('วันที่รับชำระไม่ถูกต้อง'); }
  if ('note' in b) d.note = str(b.note);
  await update(env.DB, 'monthly_ledger', params.id, d);
  return { ok: true };
});

// reagent sales
route('GET', '/api/reagent-sales', async ({ env, url }) => {
  const period = url.searchParams.get('period');
  const customer = url.searchParams.get('customer_id');
  const where = [], args = [];
  if (period) { if (!PERIOD_RE.test(period)) bad('งวดไม่ถูกต้อง'); where.push('rs.period = ?'); args.push(period); }
  if (customer) { where.push('rs.customer_id = ?'); args.push(Number(customer)); }
  return all(env.DB, `SELECT rs.*, cu.name customer_name, cu.code customer_code, c.contract_no
      FROM reagent_sales rs JOIN customers cu ON cu.id = rs.customer_id LEFT JOIN contracts c ON c.id = rs.contract_id
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY rs.period DESC, cu.name, rs.id DESC LIMIT 1000`, ...args);
});
route('POST', '/api/reagent-sales', async ({ env, request }) => {
  const b = await body(request);
  const items = Array.isArray(b) ? b : Array.isArray(b.items) ? b.items : [b];
  if (!items.length) bad('ไม่มีรายการ');
  if (items.length > 2000) bad('นำเข้าได้ครั้งละไม่เกิน 2,000 รายการ');
  // รองรับการอ้างอิงลูกค้าด้วยรหัส (customer_code) สำหรับการนำเข้า CSV
  const codes = await all(env.DB, 'SELECT id, code FROM customers');
  const byCode = new Map(codes.map((c) => [c.code, c.id]));
  const rows = items.map((it, i) => {
    const x = { ...it };
    if (!x.customer_id && x.customer_code) {
      x.customer_id = byCode.get(String(x.customer_code).trim());
      if (!x.customer_id) bad(`แถวที่ ${i + 1}: ไม่พบรหัสลูกค้า ${x.customer_code}`);
    }
    try { return validateSale(x); } catch (e) { if (items.length > 1) e.message = `แถวที่ ${i + 1}: ${e.message}`; throw e; }
  });
  const stmts = rows.map((d) => {
    const keys = Object.keys(d);
    return env.DB.prepare(`INSERT INTO reagent_sales (${keys.join(',')}) VALUES (${keys.map(() => '?').join(',')})
      ON CONFLICT DO NOTHING`).bind(...keys.map((k) => d[k]));
  });
  for (let i = 0; i < stmts.length; i += 400) await env.DB.batch(stmts.slice(i, i + 400));
  await recomputeAll(env);
  return { inserted: rows.length };
});
route('DELETE', '/api/reagent-sales/:id', async ({ env, params }) => {
  await env.DB.prepare('DELETE FROM reagent_sales WHERE id = ?').bind(params.id).run();
  await recomputeAll(env);
  return { ok: true };
});

// ---------- auth (optional Basic Auth when APP_PASSWORD is set) ----------
function authorized(request, env) {
  if (!env.APP_PASSWORD) return true;
  const h = request.headers.get('authorization') || '';
  if (!h.startsWith('Basic ')) return false;
  try {
    // ตัดเฉพาะ ':' ตัวแรก (ชื่อผู้ใช้) เพื่อให้รหัสผ่านมีเครื่องหมาย ':' ได้ และรองรับอักษรไทย (UTF-8)
    const decoded = new TextDecoder().decode(Uint8Array.from(atob(h.slice(6)), (ch) => ch.charCodeAt(0)));
    const pass = decoded.slice(decoded.indexOf(':') + 1);
    return pass === env.APP_PASSWORD;
  } catch { return false; }
}

export default {
  async fetch(request, env) {
    if (!authorized(request, env)) {
      return new Response('ต้องเข้าสู่ระบบ', { status: 401, headers: { 'www-authenticate': 'Basic realm="MT-MVP", charset="UTF-8"' } });
    }
    const url = new URL(request.url);
    if (!url.pathname.startsWith('/api/')) return env.ASSETS.fetch(request);
    const r = routes.find((x) => x.method === request.method && x.re.test(url.pathname));
    if (!r) return json({ error: 'ไม่พบ endpoint' }, 404);
    const m = url.pathname.match(r.re);
    const params = Object.fromEntries(r.keys.map((k, i) => [k, Number(m[i + 1])]));
    try {
      return json(await r.handler({ env, request, url, params }));
    } catch (e) {
      if (e instanceof HttpError) return json({ error: e.message }, e.status);
      console.error(e);
      return json({ error: 'เกิดข้อผิดพลาดภายในระบบ', detail: String(e.message || e) }, 500);
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(recomputeAll(env));
  },
};
