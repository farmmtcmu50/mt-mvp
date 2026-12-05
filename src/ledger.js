// ตรรกะคำนวณมูลค่าสัญญาและ monthly ledger — เป็นฟังก์ชันล้วน (pure) เพื่อทดสอบได้โดยไม่ต้องมีฐานข้อมูล

export const WINDOW = { monthly: 1, quarterly: 3, yearly: 12 };

const round2 = (n) => Math.round((Number(n) || 0) * 100) / 100;

/** บวก/ลบเดือนให้ period รูปแบบ YYYY-MM */
export function addMonths(period, n) {
  const [y, m] = period.split('-').map(Number);
  const idx = y * 12 + (m - 1) + n;
  const ny = Math.floor(idx / 12);
  const nm = (idx % 12) + 1;
  return `${ny}-${String(nm).padStart(2, '0')}`;
}

/** จำนวนเดือนจาก a ถึง b (b − a) */
export function monthDiff(a, b) {
  const [ay, am] = a.split('-').map(Number);
  const [by, bm] = b.split('-').map(Number);
  return (by * 12 + bm) - (ay * 12 + am);
}

/** period ปัจจุบันตามเขตเวลา (ค่าเริ่มต้น Asia/Bangkok) */
export function currentPeriod(date = new Date(), timeZone = 'Asia/Bangkok') {
  return todayISO(date, timeZone).slice(0, 7);
}

export function todayISO(date = new Date(), timeZone = 'Asia/Bangkok') {
  // en-CA ให้รูปแบบ YYYY-MM-DD
  return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);
}

/** งวดทั้งหมดของสัญญา (ตัดที่ end_date_actual ถ้ามีการยกเลิกก่อนกำหนด) */
export function contractPeriods(c) {
  const start = c.start_date.slice(0, 7);
  let n = Number(c.months) || 0;
  if (c.end_date_actual) {
    const cut = monthDiff(start, c.end_date_actual.slice(0, 7)) + 1;
    n = Math.max(0, Math.min(n, cut));
  }
  return Array.from({ length: n }, (_, i) => addMonths(start, i));
}

/** วันสิ้นสุดสัญญาตามกำหนด (วันสุดท้ายของเดือนสุดท้าย) YYYY-MM-DD */
export function contractEndDate(c) {
  const last = addMonths(c.start_date.slice(0, 7), Number(c.months) - 1);
  const [y, m] = last.split('-').map(Number);
  const d = new Date(Date.UTC(y, m, 0)).getUTCDate();
  return `${last}-${String(d).padStart(2, '0')}`;
}

/** มูลค่าสัญญารวม (TCV) = มูลค่าที่ลูกค้าผูกพันตามสัญญา */
export function contractTCV(c) {
  const months = Number(c.months) || 0;
  switch (c.contract_type) {
    case 'purchase': return round2(c.sale_price);
    case 'rental': return round2(c.monthly_rent * months);
    case 'placement': return round2(c.min_reagent * months);
    default: return 0;
  }
}

/**
 * คำนวณ ledger รายเดือนของสัญญา 1 ฉบับ
 * @param {object} c สัญญา
 * @param {Record<string,{amount:number,profit:number}>} actualByPeriod ยอดน้ำยาที่ถูกจัดสรรให้สัญญานี้ รายเดือน
 * @param {string} uptoPeriod คำนวณถึงงวดนี้ (รวม) — ปกติคือเดือนปัจจุบัน
 * @param {string} openPeriod งวดที่ยังไม่ปิด (เดือนปัจจุบัน)
 * @returns {Array<object>} แถว ledger
 *
 * กติกาส่วนที่ขาด (เฉพาะสัญญาวางเครื่อง):
 *   - ประเมินทุกสิ้นงวด (min_period): monthly=1, quarterly=3, yearly=12 เดือน (งวดสุดท้ายอาจสั้นกว่า)
 *   - required  = min_reagent × จำนวนเดือนในงวด + carry_in
 *   - shortfall = max(0, required − ยอดจริงในงวด)
 *   - bill          : billable = shortfall, ไม่มียอดยกไป
 *   - carry_forward : ยกยอด shortfall ไปงวดถัดไป, เรียกเก็บ (billable) เฉพาะงวดสุดท้ายของสัญญา
 *   - ยอดที่เกินขั้นต่ำไม่ถูกนำไปหักงวดถัดไป
 */
export function computeContractLedger(c, actualByPeriod, uptoPeriod, openPeriod = uptoPeriod) {
  const periods = contractPeriods(c);
  const total = periods.length;
  const w = WINDOW[c.min_period] || 1;
  const rows = [];
  let carry = 0;
  let windowActual = 0;
  let windowMonths = 0;
  let windowCarryIn = 0;

  for (let i = 0; i < total; i++) {
    const period = periods[i];
    if (period > uptoPeriod) break;
    const a = actualByPeriod[period] || { amount: 0, profit: 0 };
    const actual = round2(a.amount);
    const row = {
      period,
      month_index: i + 1,
      expected_sale: c.contract_type === 'purchase' && i === 0 ? round2(c.sale_price) : 0,
      expected_rent: c.contract_type === 'rental' ? round2(c.monthly_rent) : 0,
      min_required: 0,
      actual_reagent: actual,
      reagent_profit: round2(a.profit),
      carry_in: 0,
      shortfall: 0,
      billable_shortfall: 0,
      carry_out: 0,
      is_eval_month: 1,
      is_open: period === openPeriod ? 1 : 0,
      status: 'ok',
    };

    if (c.contract_type === 'placement' && Number(c.min_reagent) > 0) {
      if (windowMonths === 0) windowCarryIn = carry;
      windowActual += actual;
      windowMonths += 1;
      const isLast = i === total - 1;
      const isEval = (i + 1) % w === 0 || isLast;
      row.is_eval_month = isEval ? 1 : 0;
      row.carry_in = round2(windowCarryIn);
      if (isEval) {
        const required = round2(c.min_reagent * windowMonths + windowCarryIn);
        const shortfall = round2(Math.max(0, required - windowActual));
        row.min_required = required;
        row.shortfall = shortfall;
        if (c.shortfall_policy === 'carry_forward' && !isLast) {
          row.carry_out = shortfall;
          carry = shortfall;
        } else {
          row.billable_shortfall = shortfall;
          carry = 0;
        }
        row.status = shortfall > 0 ? 'shortfall' : 'ok';
        windowActual = 0;
        windowMonths = 0;
      } else {
        // ระหว่างงวด (quarterly/yearly): แสดงเป้าสะสมเพื่อติดตาม
        row.min_required = round2(c.min_reagent * windowMonths + windowCarryIn);
        row.status = 'pending';
      }
    } else if (c.contract_type === 'purchase') {
      row.status = actual > 0 ? 'ok' : 'no_usage';
    } else if (c.contract_type === 'rental') {
      row.status = 'ok'; // สถานะค่าเช่าคำนวณจาก rent_paid ตอนแสดงผล
    }
    if (row.is_open && row.status === 'shortfall') row.status = 'open';
    rows.push(row);
  }
  return rows;
}

/**
 * กระจายยอดน้ำยาที่ไม่ได้ระบุสัญญา ไปยังสัญญาที่ active ของลูกค้าในเดือนนั้น
 * น้ำหนัก = min_reagent (ถ้ามีสัญญาที่กำหนดขั้นต่ำ) ไม่เช่นนั้นแบ่งเท่ากัน
 * @param {Array} contracts สัญญาทั้งหมด
 * @param {Array<{customer_id,contract_id,period,amount,profit}>} sales ยอดรวมกลุ่มแล้ว
 * @returns {Record<number, Record<string,{amount,profit}>>} contract_id → period → ยอด
 */
export function allocateSales(contracts, sales) {
  const result = {};
  const add = (cid, period, amount, profit) => {
    result[cid] ??= {};
    const slot = (result[cid][period] ??= { amount: 0, profit: 0 });
    slot.amount += amount;
    slot.profit += profit;
  };
  const periodSets = new Map(contracts.map((c) => [c.id, new Set(contractPeriods(c))]));
  const byId = new Map(contracts.map((c) => [c.id, c]));

  for (const s of sales) {
    const amount = Number(s.amount) || 0;
    const profit = Number(s.profit) || 0;
    if (s.contract_id && byId.has(s.contract_id)) {
      add(s.contract_id, s.period, amount, profit);
      continue;
    }
    const active = contracts.filter(
      (c) => c.customer_id === s.customer_id && c.status !== 'draft' && periodSets.get(c.id).has(s.period),
    );
    if (active.length === 0) continue; // ยอดที่ไม่มีสัญญารองรับ — ยังนับในหน้าลูกค้า แต่ไม่เข้า ledger
    const withMin = active.filter((c) => c.contract_type === 'placement' && Number(c.min_reagent) > 0);
    const pool = withMin.length ? withMin : active;
    const totalW = withMin.length ? pool.reduce((t, c) => t + Number(c.min_reagent), 0) : pool.length;
    for (const c of pool) {
      const wgt = (withMin.length ? Number(c.min_reagent) : 1) / totalW;
      add(c.id, s.period, amount * wgt, profit * wgt);
    }
  }
  return result;
}

/** หาจำนวนเดือน (ที่ปิดงวดแล้ว) ล่าสุดที่ status = shortfall ติดกัน */
export function trailingShortfallStreak(rows) {
  let streak = 0;
  for (let i = rows.length - 1; i >= 0; i--) {
    const r = rows[i];
    if (r.is_open) continue;
    if (!r.is_eval_month) continue;
    if (r.status === 'shortfall') streak++;
    else break;
  }
  return streak;
}

/** แนวโน้ม: เฉลี่ย 3 เดือนล่าสุด เทียบ 3 เดือนก่อนหน้า (% เปลี่ยนแปลง) */
export function trendPct(series) {
  if (series.length < 6) return null;
  const last = series.slice(-3).reduce((a, b) => a + b, 0) / 3;
  const prev = series.slice(-6, -3).reduce((a, b) => a + b, 0) / 3;
  if (prev <= 0) return null;
  return round2(((last - prev) / prev) * 100);
}
