import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addMonths, contractPeriods, contractTCV, contractEndDate, computeContractLedger,
  allocateSales, trailingShortfallStreak, trendPct,
} from '../src/ledger.js';

const placement = (over = {}) => ({
  id: 1, customer_id: 10, contract_type: 'placement', start_date: '2026-01-15', months: 12,
  monthly_rent: 0, min_reagent: 12000, min_period: 'monthly', shortfall_policy: 'bill', sale_price: 0, status: 'active', ...over,
});
const A = (obj) => Object.fromEntries(Object.entries(obj).map(([p, amount]) => [p, { amount, profit: amount * 0.4 }]));

test('addMonths ข้ามปี', () => {
  assert.equal(addMonths('2026-11', 3), '2027-02');
  assert.equal(addMonths('2026-01', -1), '2025-12');
  assert.equal(addMonths('2026-12', 0), '2026-12');
});

test('TCV ตามประเภทสัญญา', () => {
  assert.equal(contractTCV({ contract_type: 'purchase', sale_price: 350000, months: 12 }), 350000);
  assert.equal(contractTCV({ contract_type: 'rental', monthly_rent: 5000, months: 36 }), 180000);
  assert.equal(contractTCV(placement({ months: 36 })), 432000);
});

test('วันสิ้นสุดสัญญาและงวดเมื่อยกเลิกก่อนกำหนด', () => {
  assert.equal(contractEndDate(placement()), '2026-12-31');
  assert.equal(contractEndDate(placement({ start_date: '2026-03-01', months: 12 })), '2027-02-28');
  assert.deepEqual(contractPeriods(placement({ end_date_actual: '2026-03-10' })), ['2026-01', '2026-02', '2026-03']);
});

test('วางเครื่อง รายเดือน + เรียกเก็บส่วนที่ขาด', () => {
  const rows = computeContractLedger(placement(), A({ '2026-01': 15000, '2026-02': 9000, '2026-03': 0 }), '2026-03', '2026-04');
  assert.equal(rows.length, 3);
  assert.deepEqual(rows.map((r) => r.shortfall), [0, 3000, 12000]);
  assert.deepEqual(rows.map((r) => r.billable_shortfall), [0, 3000, 12000]);
  assert.deepEqual(rows.map((r) => r.status), ['ok', 'shortfall', 'shortfall']);
  assert.equal(trailingShortfallStreak(rows), 2);
});

test('วางเครื่อง รายเดือน + ยกยอดไปเดือนถัดไป และเก็บเดือนสุดท้าย', () => {
  const c = placement({ months: 3, shortfall_policy: 'carry_forward' });
  const rows = computeContractLedger(c, A({ '2026-01': 10000, '2026-02': 13000, '2026-03': 12000 }), '2026-12', '2027-01');
  // ม.ค. ขาด 2000 → ยก; ก.พ. ต้อง 14000 ได้ 13000 ขาด 1000 → ยก; มี.ค. ต้อง 13000 ได้ 12000 ขาด 1000 → เรียกเก็บ
  assert.deepEqual(rows.map((r) => r.min_required), [12000, 14000, 13000]);
  assert.deepEqual(rows.map((r) => r.carry_out), [2000, 1000, 0]);
  assert.deepEqual(rows.map((r) => r.billable_shortfall), [0, 0, 1000]);
});

test('วางเครื่อง รายไตรมาส ประเมินเมื่อครบ 3 เดือน', () => {
  const c = placement({ months: 6, min_period: 'quarterly' });
  const rows = computeContractLedger(c, A({ '2026-01': 5000, '2026-02': 20000, '2026-03': 5000, '2026-04': 40000 }), '2026-06', '2026-07');
  assert.deepEqual(rows.map((r) => r.is_eval_month), [0, 0, 1, 0, 0, 1]);
  assert.equal(rows[2].shortfall, 6000); // 36000 − 30000
  assert.equal(rows[5].shortfall, 0);    // 40000 ≥ 36000
  assert.equal(rows[0].status, 'pending');
});

test('เดือนปัจจุบัน (ยังไม่ปิดงวด) ไม่นับเป็น shortfall ใน streak', () => {
  const rows = computeContractLedger(placement(), A({ '2026-01': 0, '2026-02': 0 }), '2026-02', '2026-02');
  assert.equal(rows[1].status, 'open');
  assert.equal(trailingShortfallStreak(rows), 1);
});

test('เช่า และ ซื้อขาด', () => {
  const r = computeContractLedger({ ...placement(), contract_type: 'rental', monthly_rent: 5000, min_reagent: 0 }, {}, '2026-02', '2026-03');
  assert.deepEqual(r.map((x) => x.expected_rent), [5000, 5000]);
  const p = computeContractLedger({ ...placement(), contract_type: 'purchase', sale_price: 300000, min_reagent: 0 }, A({ '2026-02': 8000 }), '2026-03', '2026-04');
  assert.deepEqual(p.map((x) => x.expected_sale), [300000, 0, 0]);
  assert.deepEqual(p.map((x) => x.status), ['no_usage', 'ok', 'no_usage']);
});

test('กระจายยอดน้ำยาตามน้ำหนักขั้นต่ำ', () => {
  const contracts = [
    placement({ id: 1, min_reagent: 12000 }),
    placement({ id: 2, min_reagent: 6000 }),
    { ...placement({ id: 3 }), contract_type: 'rental', min_reagent: 0, monthly_rent: 5000 },
    placement({ id: 4, customer_id: 99 }),
  ];
  const out = allocateSales(contracts, [
    { customer_id: 10, contract_id: null, period: '2026-02', amount: 18000, profit: 9000 },
    { customer_id: 10, contract_id: 3, period: '2026-02', amount: 1000, profit: 400 },
    { customer_id: 10, contract_id: null, period: '2027-05', amount: 500, profit: 100 }, // นอกช่วงสัญญา
  ]);
  assert.equal(out[1]['2026-02'].amount, 12000);
  assert.equal(out[2]['2026-02'].amount, 6000);
  assert.equal(out[3]['2026-02'].amount, 1000);
  assert.equal(out[4], undefined);
  assert.equal(out[1]['2027-05'], undefined);
});

test('แนวโน้ม 3 เดือน', () => {
  assert.equal(trendPct([10, 10, 10, 5, 5, 5]), -50);
  assert.equal(trendPct([0, 0, 0, 5, 5, 5]), null);
  assert.equal(trendPct([1, 2]), null);
});
