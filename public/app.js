// MT Contract Tracker — SPA แบบ vanilla JS (ไม่มี build step)

// ---------- utils ----------
const $ = (sel, root = document) => root.querySelector(sel);
const app = $('#app');
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf0 = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 0 });
const nf1 = new Intl.NumberFormat('th-TH', { maximumFractionDigits: 1 });
const baht = (n) => nf0.format(Math.round(Number(n) || 0));
const compact = (n) => {
  const v = Number(n) || 0, a = Math.abs(v);
  if (a >= 1e6) return nf1.format(v / 1e6) + ' ล้าน';
  if (a >= 1e3) return nf1.format(v / 1e3) + 'K';
  return nf0.format(v);
};
const pct = (n) => (n === null || n === undefined ? '–' : `${n > 0 ? '+' : ''}${nf1.format(n)}%`);
const TH_MONTH = ['ม.ค.', 'ก.พ.', 'มี.ค.', 'เม.ย.', 'พ.ค.', 'มิ.ย.', 'ก.ค.', 'ส.ค.', 'ก.ย.', 'ต.ค.', 'พ.ย.', 'ธ.ค.'];
const periodLabel = (p, withYear = true) => {
  if (!p) return '–';
  const [y, m] = p.split('-').map(Number);
  return TH_MONTH[m - 1] + (withYear ? ' ' + String(y + 543).slice(-2) : '');
};
const dateLabel = (d) => {
  if (!d) return '–';
  const [y, m, dd] = d.split('-').map(Number);
  return `${dd} ${TH_MONTH[m - 1]} ${String(y + 543).slice(-2)}`;
};
const TYPE = { purchase: 'ซื้อขาด', rental: 'เช่า', placement: 'วางเครื่อง' };
const C_STATUS = { draft: ['ร่าง', 'neutral'], active: ['ใช้งาน', 'good'], ended: ['สิ้นสุด', 'neutral'], terminated: ['ยกเลิก', 'serious'] };
const I_STATUS = { stock: ['ในคลัง', 'neutral'], installed: ['ติดตั้งแล้ว', 'good'], returned: ['ส่งคืนแล้ว', 'warning'], repair: ['ซ่อม', 'serious'], retired: ['ปลดระวาง', 'neutral'] };
const EVENT = { receive: 'รับเข้าคลัง', install: 'ติดตั้ง', move: 'ย้ายเครื่อง', return: 'ส่งคืน', repair: 'ส่งซ่อม', retire: 'ปลดระวาง', note: 'บันทึก' };
const PERIOD_T = { monthly: 'รายเดือน', quarterly: 'รายไตรมาส', yearly: 'รายปี' };
const POLICY_T = { bill: 'เรียกเก็บส่วนที่ขาด', carry_forward: 'ยกยอดไปงวดถัดไป' };
const MODELS = ['iCARE-1300', 'iCARE-2100', 'FL-100'];
const status = (map, key) => { const [t, c] = map[key] || [key, 'neutral']; return `<span class="status ${c}">${esc(t)}</span>`; };
const thisPeriod = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' }).slice(0, 7);
const today = () => new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Bangkok' });

async function api(path, opts = {}) {
  const res = await fetch('/api' + path, {
    method: opts.method || 'GET',
    headers: opts.body ? { 'content-type': 'application/json' } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
  return data;
}

function toast(msg) {
  const t = $('#toast');
  t.textContent = msg; t.hidden = false;
  clearTimeout(toast._t); toast._t = setTimeout(() => (t.hidden = true), 2600);
}

// ---------- modal form ----------
/**
 * fields: [{name,label,type,options,required,full,hint,value,step}]
 * onSubmit(values) → Promise; โยน error เพื่อแสดงข้อความในฟอร์ม
 */
function openForm({ title, fields, submitLabel = 'บันทึก', onSubmit, extra = '' }) {
  const dlg = $('#modal');
  const form = $('#modal-form');
  const input = (f) => {
    const v = f.value ?? '';
    const req = f.required ? 'required' : '';
    if (f.type === 'select') {
      return `<select name="${f.name}" ${req}>${f.options.map(([val, txt]) =>
        `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(txt)}</option>`).join('')}</select>`;
    }
    if (f.type === 'textarea') return `<textarea name="${f.name}" ${req} placeholder="${esc(f.placeholder || '')}">${esc(v)}</textarea>`;
    const listAttr = f.list ? `list="dl-${f.name}"` : '';
    const dl = f.list ? `<datalist id="dl-${f.name}">${f.list.map((x) => `<option value="${esc(x)}">`).join('')}</datalist>` : '';
    return `<input name="${f.name}" type="${f.type || 'text'}" value="${esc(v)}" ${req} ${f.step ? `step="${f.step}"` : ''} ${f.min !== undefined ? `min="${f.min}"` : ''} ${listAttr}>${dl}`;
  };
  form.innerHTML = `
    <h2>${esc(title)}</h2>
    <div class="form-grid">
      ${fields.map((f) => `<label class="${f.full ? 'full' : ''}" data-field="${f.name}">${esc(f.label)}${f.required ? ' *' : ''}${input(f)}${f.hint ? `<div class="hint">${esc(f.hint)}</div>` : ''}</label>`).join('')}
    </div>
    ${extra}
    <div class="error" hidden></div>
    <div class="modal-actions">
      <button type="button" value="cancel" data-cancel>ยกเลิก</button>
      <button type="submit" class="primary">${esc(submitLabel)}</button>
    </div>`;
  form.querySelector('[data-cancel]').onclick = () => dlg.close();
  form.onsubmit = async (e) => {
    e.preventDefault();
    const values = Object.fromEntries(new FormData(form).entries());
    const err = form.querySelector('.error');
    err.hidden = true;
    const btn = form.querySelector('button[type=submit]');
    btn.disabled = true;
    try {
      await onSubmit(values);
      dlg.close();
    } catch (ex) {
      err.textContent = ex.message; err.hidden = false;
    } finally { btn.disabled = false; }
  };
  dlg.showModal();
  return form;
}

async function confirmAction(message, fn) {
  if (!window.confirm(message)) return;
  try { await fn(); } catch (e) { alert(e.message); }
}

// ---------- tooltip ----------
const tip = $('#tooltip');
function showTip(evt, html) {
  tip.innerHTML = html; tip.hidden = false;
  const pad = 14, r = tip.getBoundingClientRect();
  let x = evt.clientX + pad, y = evt.clientY + pad;
  if (x + r.width > innerWidth - 8) x = evt.clientX - r.width - pad;
  if (y + r.height > innerHeight - 8) y = evt.clientY - r.height - pad;
  tip.style.left = x + 'px'; tip.style.top = y + 'px';
}
const hideTip = () => (tip.hidden = true);

// ---------- chart: แท่งยอดน้ำยารายเดือน + เส้นขั้นต่ำ (reference) ----------
function barChart(container, data, { valueKey, refKey, valueLabel, refLabel, openPeriod }) {
  const W = Math.max(360, Math.round(container.clientWidth || 640)), H = 260, m = { t: 12, r: 8, b: 26, l: 48 };
  const iw = W - m.l - m.r, ih = H - m.t - m.b;
  const hasRef = refKey && data.some((d) => d[refKey] > 0);
  const max = Math.max(1, ...data.map((d) => d[valueKey]), ...(hasRef ? data.map((d) => d[refKey]) : [0]));
  const niceStep = (() => { const raw = max / 4; const p = 10 ** Math.floor(Math.log10(raw)); return [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw); })();
  const top = niceStep * Math.ceil(max / niceStep);
  const y = (v) => m.t + ih - (v / top) * ih;
  const band = iw / data.length, gap = 2, bw = Math.min(36, band - gap * 2 - 6);
  const ticks = []; for (let v = 0; v <= top + 1e-9; v += niceStep) ticks.push(v);

  let refPath = '';
  if (hasRef) {
    refPath = data.map((d, i) => {
      const x0 = m.l + i * band, x1 = x0 + band, yy = y(d[refKey]);
      return `${i === 0 ? 'M' : 'L'}${x0},${yy} L${x1},${yy}`;
    }).join(' ');
  }
  const bars = data.map((d, i) => {
    const v = d[valueKey];
    const x = m.l + i * band + (band - bw) / 2;
    const h = Math.max(0, y(0) - y(v));
    const r = Math.min(4, h / 2, bw / 2);
    const yy = y(v), y0 = y(0);
    // ปลายบนโค้ง 4px, ฐานตรงชิดแกน
    const path = h > 0 ? `M${x},${y0} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + bw - r} Q${x + bw},${yy} ${x + bw},${yy + r} V${y0} Z` : '';
    const dim = d.period === openPeriod ? ' dim' : '';
    return `<rect class="hit" data-i="${i}" x="${m.l + i * band}" y="${m.t}" width="${band}" height="${ih}"></rect>
      ${path ? `<path class="bar${dim}" d="${path}"></path>` : ''}
      <text x="${m.l + i * band + band / 2}" y="${H - 8}" text-anchor="middle">${esc(periodLabel(d.period, i === 0 || d.period.endsWith('-01')))}</text>`;
  }).join('');

  container.innerHTML = `
    <div class="legend">
      <span><i style="background:var(--series-1)"></i>${esc(valueLabel)}</span>
      ${hasRef ? `<span><i class="line"></i>${esc(refLabel)}</span>` : ''}
      ${openPeriod && data.some((d) => d.period === openPeriod) ? '<span class="muted">แท่งจาง = เดือนปัจจุบัน (ยังไม่ปิดงวด)</span>' : ''}
    </div>
    <div class="chart">
      <svg viewBox="0 0 ${W} ${H}" role="img" aria-label="${esc(valueLabel)} รายเดือน">
        <g class="axis">
          ${ticks.map((t) => `<line class="gridline" x1="${m.l}" x2="${W - m.r}" y1="${y(t)}" y2="${y(t)}"></line>
            <text x="${m.l - 6}" y="${y(t) + 4}" text-anchor="end">${compact(t)}</text>`).join('')}
          ${bars}
        </g>
        ${hasRef ? `<path class="ref" d="${refPath}"></path>` : ''}
      </svg>
    </div>
    <details class="data-table"><summary>ดูเป็นตาราง</summary>
      <table><thead><tr><th>เดือน</th><th class="num">${esc(valueLabel)}</th>${hasRef ? `<th class="num">${esc(refLabel)}</th>` : ''}</tr></thead>
      <tbody>${data.map((d) => `<tr><td>${periodLabel(d.period)}</td><td class="num">${baht(d[valueKey])}</td>${hasRef ? `<td class="num">${baht(d[refKey])}</td>` : ''}</tr>`).join('')}</tbody></table>
    </details>`;
  container.querySelectorAll('.hit').forEach((el) => {
    const d = data[+el.dataset.i];
    el.addEventListener('mousemove', (e) => {
      const gapV = hasRef ? d[valueKey] - d[refKey] : null;
      showTip(e, `<b>${periodLabel(d.period)}${d.period === openPeriod ? ' (ยังไม่ปิดงวด)' : ''}</b>
        <div class="t-row"><span>${esc(valueLabel)}</span><b>${baht(d[valueKey])}</b></div>
        ${hasRef ? `<div class="t-row"><span>${esc(refLabel)}</span><span>${baht(d[refKey])}</span></div>
        <div class="t-row"><span>${gapV >= 0 ? 'เกินขั้นต่ำ' : 'ขาด'}</span><span>${baht(Math.abs(gapV))}</span></div>` : ''}`);
    });
    el.addEventListener('mouseleave', hideTip);
  });
}

// ---------- pages ----------
const pages = {};

pages.dashboard = async () => {
  const d = await api('/dashboard');
  const t = d.totals;
  const ac = d.alert_counts;
  const alertTotal = (ac.shortfall || 0) + (ac.rent_overdue || 0) + (ac.expiring || 0) + (ac.inactive || 0) + (ac.declining || 0);
  const models = [...new Set(d.fleet.map((f) => f.model))];
  const buckets = [['placement', 'วางเครื่อง'], ['rental', 'เช่า'], ['purchase', 'ซื้อขาด'], ['stock', 'ในคลัง'], ['returned', 'ส่งคืน'], ['repair', 'ซ่อม'], ['installed', 'ติดตั้ง (ไม่มีสัญญา)']];
  const usedBuckets = buckets.filter(([k]) => d.fleet.some((f) => f.bucket === k));
  const cell = (model, b) => d.fleet.find((f) => f.model === model && f.bucket === b)?.n || 0;

  app.innerHTML = `
    <div class="page-head">
      <div><h1>ภาพรวมสัญญา</h1><div class="muted">ข้อมูล ณ ${periodLabel(d.period)} · Committed = มูลค่าที่ลูกค้าผูกพันตามสัญญา, Actual = รายได้ที่เกิดขึ้นจริง</div></div>
      <div class="actions"><button data-recompute>คำนวณใหม่</button></div>
    </div>
    <div class="grid kpi">
      <div class="card kpi"><div class="label">มูลค่าสัญญารวม (TCV)</div><div class="value">${baht(t.tcv)}</div><div class="sub">${t.contracts} สัญญา · ใช้งาน ${t.active}</div></div>
      <div class="card kpi"><div class="label">Committed ถึงสิ้นเดือนที่แล้ว</div><div class="value">${baht(t.committed_to_date)}</div><div class="sub">ส่วนของ TCV ที่ถึงกำหนดแล้ว</div></div>
      <div class="card kpi"><div class="label">Actual สะสม</div><div class="value">${baht(t.actual_to_date)}</div><div class="sub">${t.committed_to_date > 0 ? nf1.format((t.actual_to_date / t.committed_to_date) * 100) + '% ของ Committed' : '–'}</div></div>
      <div class="card kpi"><div class="label">ส่วนที่ขาด (เรียกเก็บได้)</div><div class="value">${baht(t.shortfall_billable)}</div><div class="sub"><a href="#/alerts">${alertTotal} รายการแจ้งเตือน</a></div></div>
    </div>
    <div class="grid two">
      <div class="card">
        <h2>Committed vs Actual แยกตามเงื่อนไข</h2>
        <div class="table-wrap"><table>
          <thead><tr><th>เงื่อนไข</th><th class="num">สัญญา</th><th class="num">TCV</th><th class="num">Committed<br>ถึงเดือนที่แล้ว</th><th class="num">Actual</th><th class="num">%</th></tr></thead>
          <tbody>${d.by_type.map((r) => `<tr>
            <td>${esc(r.label)}<div class="hint">${{ purchase: 'ราคาเครื่อง (ครั้งเดียว)', rental: 'ค่าเช่าที่รับจริง', placement: 'ยอดน้ำยาจริง vs ขั้นต่ำ' }[r.type]}</div></td>
            <td class="num">${r.active}/${r.contracts}</td><td class="num">${baht(r.tcv)}</td>
            <td class="num">${baht(r.committed_to_date)}</td><td class="num">${baht(r.actual_to_date)}</td>
            <td class="num">${r.committed_to_date > 0 ? nf0.format((r.actual_to_date / r.committed_to_date) * 100) + '%' : '–'}</td></tr>`).join('')}</tbody>
        </table></div>
        <div class="hint" style="margin-top:8px">ยอดน้ำยาจากลูกค้าเช่า/ซื้อขาด: ${baht(d.by_type.filter((r) => r.type !== 'placement').reduce((a, r) => a + r.reagent_revenue, 0))} บาท (รายได้เพิ่มเติมนอกภาระผูกพัน)</div>
      </div>
      <div class="card">
        <h2>จำนวนเครื่องแยกรุ่นและเงื่อนไข</h2>
        ${models.length ? `<div class="table-wrap"><table>
          <thead><tr><th>รุ่น</th>${usedBuckets.map(([, l]) => `<th class="num">${l}</th>`).join('')}<th class="num">รวม</th></tr></thead>
          <tbody>${models.map((mo) => `<tr><td>${esc(mo)}</td>${usedBuckets.map(([k]) => `<td class="num">${cell(mo, k) || '–'}</td>`).join('')}
            <td class="num"><b>${usedBuckets.reduce((a, [k]) => a + cell(mo, k), 0)}</b></td></tr>`).join('')}</tbody>
          <tfoot><tr><td>รวม</td>${usedBuckets.map(([k]) => `<td class="num">${models.reduce((a, mo) => a + cell(mo, k), 0)}</td>`).join('')}
            <td class="num">${d.fleet.reduce((a, f) => a + f.n, 0)}</td></tr></tfoot>
        </table></div>` : '<div class="empty">ยังไม่มีเครื่องในระบบ</div>'}
      </div>
    </div>
    <div class="card">
      <h2>ยอดน้ำยาของสัญญาวางเครื่อง เทียบยอดขั้นต่ำรวม — 12 เดือน</h2>
      <div id="trend"></div>
      <div class="hint">ยอดน้ำยารวมทุกลูกค้าใน 12 เดือน: ${baht(d.trend.reduce((a, r) => a + r.reagent_total, 0))} บาท</div>
    </div>`;
  barChart($('#trend'), d.trend, { valueKey: 'placement_actual', refKey: 'placement_min', valueLabel: 'ยอดน้ำยาจริง (วางเครื่อง)', refLabel: 'ขั้นต่ำรวม', openPeriod: d.period });
  app.querySelector('[data-recompute]').onclick = async () => { await api('/recompute', { method: 'POST' }); toast('คำนวณ ledger ใหม่แล้ว'); render(); };
  setBadge(alertTotal);
};

function setBadge(n) {
  const b = $('#alert-badge');
  b.hidden = !n; b.textContent = n;
}

pages.alerts = async () => {
  const a = await api('/alerts');
  const s = a.settings;
  const sev = (x) => `<span class="status ${x}">${x === 'critical' ? 'วิกฤต' : 'เฝ้าระวัง'}</span>`;
  const cLink = (r) => `<a href="#/contracts/${r.contract_id}">${esc(r.contract_no)}</a>`;
  const cuLink = (r) => `<a href="#/customers/${r.customer_id}">${esc(r.customer_name)}</a>`;
  const section = (icon, title, rows, head, row) => `
    <div class="card alert-section">
      <h2><span class="alert-icon" aria-hidden="true">${icon}</span>${esc(title)} <span class="pill">${rows.length}</span></h2>
      ${rows.length ? `<div class="table-wrap"><table><thead><tr>${head.map((h) => `<th class="${h.startsWith('#') ? 'num' : ''}">${esc(h.replace(/^#/, ''))}</th>`).join('')}</tr></thead>
        <tbody>${rows.map((r) => `<tr>${row(r)}</tr>`).join('')}</tbody></table></div>` : '<div class="empty">ไม่มีรายการ</div>'}
    </div>`;
  const total = a.shortfall.length + a.rent_overdue.length + a.expiring.length + a.inactive.length + a.declining.length;
  setBadge(total);
  app.innerHTML = `
    <div class="page-head"><div><h1>แจ้งเตือน</h1><div class="muted">ประเมินจากเดือนที่ปิดงวดแล้ว (ก่อน ${periodLabel(a.period)}) · ปรับเกณฑ์ได้ที่หน้า <a href="#/settings">ตั้งค่า</a></div></div></div>
    ${section('⚠', `วางเครื่อง: ยอดต่ำกว่าขั้นต่ำติดกัน ≥ ${s.streakN} งวด`, a.shortfall,
      ['ระดับ', 'สัญญา', 'ลูกค้า', 'เครื่อง', '#ติดกัน (งวด)', '#ขั้นต่ำ/เดือน', '#ยอดงวดล่าสุด', '#ส่วนที่ขาดสะสม'],
      (r) => `<td>${sev(r.severity)}</td><td>${cLink(r)}</td><td>${cuLink(r)}</td><td>${esc(r.model || '–')} ${esc(r.serial_no || '')}</td>
        <td class="num">${r.streak}</td><td class="num">${baht(r.min_reagent)}</td><td class="num">${baht(r.last_actual)}</td><td class="num">${baht(r.total_shortfall)}</td>`)}
    ${section('฿', 'ค่าเช่าค้างชำระ', a.rent_overdue,
      ['ระดับ', 'สัญญา', 'ลูกค้า', 'เดือนที่ค้าง', '#จำนวนเดือน', '#ยอดค้าง'],
      (r) => `<td>${sev(r.severity)}</td><td>${cLink(r)}</td><td>${cuLink(r)}</td><td>${r.periods.map((p) => periodLabel(p)).join(', ')}</td>
        <td class="num">${r.months}</td><td class="num">${baht(r.outstanding)}</td>`)}
    ${section('⏱', `สัญญาจะหมดอายุภายใน ${s.expiryDays} วัน`, a.expiring,
      ['ระดับ', 'สัญญา', 'ลูกค้า', 'เงื่อนไข', 'วันสิ้นสุด', '#เหลือ (วัน)', '#TCV'],
      (r) => `<td>${sev(r.severity)}</td><td>${cLink(r)}</td><td>${cuLink(r)}</td><td>${TYPE[r.contract_type]}</td>
        <td>${dateLabel(r.end_date)}</td><td class="num">${r.days_left}</td><td class="num">${baht(r.tcv)}</td>`)}
    ${section('◌', `ลูกค้าซื้อขาดที่ไม่ซื้อน้ำยา ${s.inactiveN} เดือนล่าสุด`, a.inactive,
      ['ระดับ', 'สัญญา', 'ลูกค้า', 'เครื่อง', 'ซื้อล่าสุด'],
      (r) => `<td>${sev(r.severity)}</td><td>${cLink(r)}</td><td>${cuLink(r)}</td><td>${esc(r.model || '–')} ${esc(r.serial_no || '')}</td><td>${periodLabel(r.last_purchase_period)}</td>`)}
    ${section('↘', `ลูกค้าที่ยอดน้ำยาลดลง > ${s.declinePct}% (3 เดือนล่าสุด vs 3 เดือนก่อนหน้า)`, a.declining,
      ['ระดับ', 'ลูกค้า', '#เฉลี่ย 3 เดือนก่อน', '#เฉลี่ย 3 เดือนล่าสุด', '#เปลี่ยนแปลง'],
      (r) => `<td>${sev(r.severity)}</td><td>${cuLink(r)}</td><td class="num">${baht(r.prev3_avg)}</td><td class="num">${baht(r.last3_avg)}</td><td class="num">${pct(r.change_pct)}</td>`)}`;
};

// ----- contracts -----
async function contractForm(existing = null) {
  const [customers, instruments] = await Promise.all([api('/customers'), api('/instruments')]);
  if (!customers.length) { alert('กรุณาเพิ่มลูกค้าก่อน'); location.hash = '#/customers'; return; }
  const c = existing || { contract_type: 'placement', months: 36, min_reagent: 12000, monthly_rent: 5000, min_period: 'monthly', shortfall_policy: 'bill', start_date: today(), status: 'active' };
  const freeIns = instruments.filter((i) => ['stock', 'returned'].includes(i.status));
  const fields = [
    { name: 'contract_no', label: 'เลขที่สัญญา', required: true, value: c.contract_no },
    { name: 'contract_type', label: 'เงื่อนไข', type: 'select', options: Object.entries(TYPE), value: c.contract_type },
    { name: 'customer_id', label: 'ลูกค้า', type: 'select', required: true, options: customers.map((x) => [x.id, `${x.code} · ${x.name}`]), value: c.customer_id },
    existing ? null : { name: 'instrument_id', label: 'เครื่อง (เฉพาะที่อยู่ในคลัง)', type: 'select', options: [['', '— ไม่ระบุ —'], ...freeIns.map((i) => [i.id, `${i.model} · ${i.serial_no}`])] },
    { name: 'start_date', label: 'วันเริ่มสัญญา', type: 'date', required: true, value: c.start_date },
    { name: 'months', label: 'จำนวนเดือน', type: 'number', min: 1, required: true, value: c.months, hint: 'ซื้อขาด: ใส่ระยะรับประกัน/บริการ (ใช้ติดตามการซื้อน้ำยาและแจ้งเตือนหมดอายุ)' },
    { name: 'sale_price', label: 'ราคาขายเครื่อง (ซื้อขาด)', type: 'number', step: '0.01', value: c.sale_price || '' },
    { name: 'monthly_rent', label: 'ค่าเช่า/เดือน (เช่า)', type: 'number', step: '0.01', value: c.contract_type === 'rental' || !existing ? c.monthly_rent : '' },
    { name: 'min_reagent', label: 'ยอดน้ำยาขั้นต่ำ/เดือน (วางเครื่อง)', type: 'number', step: '0.01', value: c.contract_type === 'placement' || !existing ? c.min_reagent : '' },
    { name: 'min_period', label: 'ประเมินขั้นต่ำ', type: 'select', options: Object.entries(PERIOD_T), value: c.min_period, hint: 'รายไตรมาส = ขั้นต่ำ × 3 ประเมินทุกสิ้นไตรมาสของสัญญา' },
    { name: 'shortfall_policy', label: 'ถ้ายอดไม่ถึงขั้นต่ำ', type: 'select', options: Object.entries(POLICY_T), value: c.shortfall_policy, hint: 'ยกยอด: ส่วนที่ขาดบวกเพิ่มในงวดถัดไป และเรียกเก็บงวดสุดท้าย' },
    { name: 'salesperson', label: 'ผู้ขาย (ค่าคอม LSE)', value: c.salesperson },
    { name: 'status', label: 'สถานะ', type: 'select', options: Object.entries(C_STATUS).map(([k, v]) => [k, v[0]]), value: c.status },
    { name: 'note', label: 'หมายเหตุ', full: true, value: c.note },
  ].filter(Boolean);
  const form = openForm({
    title: existing ? `แก้ไขสัญญา ${c.contract_no}` : 'เพิ่มสัญญาใหม่', fields,
    onSubmit: async (v) => {
      const t = v.contract_type;
      if (t !== 'purchase') v.sale_price = 0;
      if (t !== 'rental') v.monthly_rent = 0;
      if (t !== 'placement') v.min_reagent = 0;
      if (existing) { await api(`/contracts/${existing.id}`, { method: 'PUT', body: v }); toast('บันทึกแล้ว'); }
      else { const r = await api('/contracts', { method: 'POST', body: v }); toast('เพิ่มสัญญาแล้ว'); location.hash = `#/contracts/${r.id}`; }
      render();
    },
  });
  const sync = () => {
    const t = form.contract_type.value;
    const show = { sale_price: t === 'purchase', monthly_rent: t === 'rental', min_reagent: t === 'placement', min_period: t === 'placement', shortfall_policy: t === 'placement' };
    for (const [k, on] of Object.entries(show)) form.querySelector(`[data-field="${k}"]`).hidden = !on;
  };
  form.contract_type.onchange = sync; sync();
}

pages.contracts = async () => {
  const rows = await api('/contracts');
  app.innerHTML = `
    <div class="page-head"><div><h1>สัญญา</h1><div class="muted">${rows.length} สัญญา</div></div>
      <div class="actions"><button class="primary" data-add>+ เพิ่มสัญญา</button></div></div>
    <div class="card"><div class="toolbar">
      <label>เงื่อนไข<select data-f="type"><option value="">ทั้งหมด</option>${Object.entries(TYPE).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></label>
      <label>สถานะ<select data-f="status"><option value="">ทั้งหมด</option>${Object.entries(C_STATUS).map(([k, v]) => `<option value="${k}" ${k === 'active' ? 'selected' : ''}>${v[0]}</option>`).join('')}</select></label>
      <label>ค้นหา<input data-f="q" placeholder="เลขที่สัญญา / ลูกค้า / Serial"></label>
    </div>
    <div class="table-wrap"><table>
      <thead><tr><th>เลขที่</th><th>ลูกค้า</th><th>เงื่อนไข</th><th>เครื่อง</th><th>ระยะเวลา</th><th class="num">TCV</th><th class="num">น้ำยาสะสม</th><th class="num">ค้าง/ขาด</th><th>ผู้ขาย</th><th>สถานะ</th></tr></thead>
      <tbody id="rows"></tbody>
    </table></div></div>`;
  const draw = () => {
    const f = Object.fromEntries([...app.querySelectorAll('[data-f]')].map((el) => [el.dataset.f, el.value.trim().toLowerCase()]));
    const list = rows.filter((r) => (!f.type || r.contract_type === f.type) && (!f.status || r.status === f.status)
      && (!f.q || [r.contract_no, r.customer_name, r.customer_code, r.serial_no].join(' ').toLowerCase().includes(f.q)));
    $('#rows').innerHTML = list.length ? list.map((r) => {
      const owe = r.contract_type === 'rental' ? r.rent_outstanding : r.contract_type === 'placement' ? r.shortfall_billable : 0;
      return `<tr>
        <td><a href="#/contracts/${r.id}">${esc(r.contract_no)}</a></td>
        <td><a href="#/customers/${r.customer_id}">${esc(r.customer_name)}</a></td>
        <td>${TYPE[r.contract_type]}</td>
        <td>${r.instrument_id ? `<a href="#/instruments/${r.instrument_id}">${esc(r.model)} · ${esc(r.serial_no)}</a>` : '–'}</td>
        <td>${dateLabel(r.start_date)} – ${dateLabel(r.end_date)}<div class="hint">${r.months} เดือน</div></td>
        <td class="num">${baht(r.tcv)}</td><td class="num">${baht(r.actual_reagent)}</td>
        <td class="num">${owe > 0 ? `<span class="status critical">${baht(owe)}</span>` : '–'}</td>
        <td>${esc(r.salesperson || '–')}</td><td>${status(C_STATUS, r.status)}</td></tr>`;
    }).join('') : '<tr><td colspan="10" class="empty">ไม่พบสัญญา</td></tr>';
  };
  app.querySelectorAll('[data-f]').forEach((el) => el.addEventListener('input', draw));
  draw();
  app.querySelector('[data-add]').onclick = () => contractForm();
};

pages.contract = async (id) => {
  const { contract: c, ledger } = await api(`/contracts/${id}`);
  const isP = c.contract_type === 'placement', isR = c.contract_type === 'rental';
  const sum = (k) => ledger.reduce((a, r) => a + (r[k] || 0), 0);
  const ROWSTATUS = { ok: ['ถึงขั้นต่ำ', 'good'], shortfall: ['ต่ำกว่าขั้นต่ำ', 'critical'], pending: ['ระหว่างงวด', 'neutral'], open: ['ยังไม่ปิดงวด', 'neutral'], no_usage: ['ไม่มีการซื้อ', 'warning'] };
  const rentStatus = (r) => r.rent_paid >= r.expected_rent - 0.009 ? ['ชำระแล้ว', 'good'] : r.is_open ? ['รอชำระ', 'neutral'] : r.rent_paid > 0 ? ['ชำระบางส่วน', 'warning'] : ['ค้างชำระ', 'critical'];

  app.innerHTML = `
    <div class="page-head">
      <div><div class="muted"><a href="#/contracts">สัญญา</a> /</div><h1>${esc(c.contract_no)} · ${TYPE[c.contract_type]}</h1>
        <div class="muted"><a href="#/customers/${c.customer_id}">${esc(c.customer_name)}</a> ${c.instrument_id ? `· <a href="#/instruments/${c.instrument_id}">${esc(c.model)} ${esc(c.serial_no)}</a>` : ''} · ${status(C_STATUS, c.status)}</div></div>
      <div class="actions">
        <button data-edit>แก้ไข</button>
        ${c.status === 'active' ? '<button data-end>สิ้นสุด/ยกเลิกสัญญา</button>' : ''}
        <button class="danger" data-del>ลบ</button>
      </div>
    </div>
    <div class="grid kpi">
      <div class="card kpi"><div class="label">มูลค่าผูกพัน (TCV)</div><div class="value">${baht(c.tcv)}</div>
        <div class="sub">${isP ? `${baht(c.min_reagent)} × ${c.months} เดือน` : isR ? `${baht(c.monthly_rent)} × ${c.months} เดือน` : 'ราคาเครื่อง (ครั้งเดียว)'}</div></div>
      <div class="card kpi"><div class="label">ระยะสัญญา</div><div class="value" style="font-size:18px">${dateLabel(c.start_date)} – ${dateLabel(c.end_date)}</div>
        <div class="sub">ผ่านไป ${ledger.length}/${c.months} เดือน${c.end_date_actual ? ` · สิ้นสุดจริง ${dateLabel(c.end_date_actual)}` : ''}</div></div>
      <div class="card kpi"><div class="label">ยอดน้ำยาสะสม</div><div class="value">${baht(sum('actual_reagent'))}</div><div class="sub">กำไรขั้นต้น ~${baht(sum('reagent_profit'))}</div></div>
      ${isP ? `<div class="card kpi"><div class="label">ส่วนที่ขาด (เรียกเก็บ)</div><div class="value">${baht(ledger.filter((r) => !r.is_open).reduce((a, r) => a + r.billable_shortfall, 0))}</div>
        <div class="sub">${PERIOD_T[c.min_period]} · ${POLICY_T[c.shortfall_policy]}${ledger.at(-1)?.carry_out ? ` · ยกยอดค้าง ${baht(ledger.at(-1).carry_out)}` : ''}</div></div>` : ''}
      ${isR ? `<div class="card kpi"><div class="label">ค่าเช่าค้างชำระ</div><div class="value">${baht(ledger.filter((r) => !r.is_open).reduce((a, r) => a + r.expected_rent - r.rent_paid, 0))}</div>
        <div class="sub">รับแล้ว ${baht(sum('rent_paid'))}</div></div>` : ''}
    </div>
    <div class="card" style="margin-bottom:16px"><h2>ยอดน้ำยารายเดือน${isP ? ' เทียบขั้นต่ำ' : ''}</h2><div id="chart"></div></div>
    <div class="card"><h2>Monthly ledger</h2>
      ${ledger.length ? `<div class="table-wrap"><table>
        <thead><tr><th>เดือน</th><th class="num">#</th>
          ${isR ? '<th class="num">ค่าเช่า</th><th class="num">รับชำระ</th><th>วันที่รับ</th><th>สถานะค่าเช่า</th>' : ''}
          ${c.contract_type === 'purchase' ? '<th class="num">ราคาเครื่อง</th>' : ''}
          <th class="num">ยอดน้ำยาจริง</th>
          ${isP ? '<th class="num">ยกมา</th><th class="num">ต้องถึง</th><th class="num">ส่วนที่ขาด</th><th class="num">เรียกเก็บ</th>' : ''}
          <th>สถานะ</th><th>หมายเหตุ</th>${isR ? '<th></th>' : ''}</tr></thead>
        <tbody>${ledger.map((r) => `<tr>
          <td>${periodLabel(r.period)}</td><td class="num">${r.month_index}</td>
          ${isR ? `<td class="num">${baht(r.expected_rent)}</td><td class="num">${baht(r.rent_paid)}</td><td>${dateLabel(r.rent_paid_date)}</td><td>${status({ x: rentStatus(r) }, 'x')}</td>` : ''}
          ${c.contract_type === 'purchase' ? `<td class="num">${r.expected_sale ? baht(r.expected_sale) : ''}</td>` : ''}
          <td class="num">${baht(r.actual_reagent)}</td>
          ${isP ? `<td class="num">${r.carry_in ? baht(r.carry_in) : ''}</td><td class="num">${r.min_required ? baht(r.min_required) : ''}</td>
            <td class="num">${!r.is_open && r.is_eval_month && r.shortfall ? baht(r.shortfall) : ''}</td><td class="num">${!r.is_open && r.billable_shortfall ? baht(r.billable_shortfall) : ''}</td>` : ''}
          <td>${isR ? '' : status(ROWSTATUS, r.status)}</td><td>${esc(r.note || '')}</td>
          ${isR ? `<td><button class="small" data-pay="${r.id}">บันทึกรับเงิน</button></td>` : ''}</tr>`).join('')}</tbody>
      </table></div>` : '<div class="empty">ยังไม่มีงวดที่ถึงกำหนด</div>'}
    </div>`;

  barChart($('#chart'), ledger.slice(-12).map((r) => ({ period: r.period, amount: r.actual_reagent, min: isP ? c.min_reagent : 0 })),
    { valueKey: 'amount', refKey: isP ? 'min' : null, valueLabel: 'ยอดน้ำยาจริง', refLabel: 'ขั้นต่ำต่อเดือน', openPeriod: thisPeriod() });

  app.querySelector('[data-edit]').onclick = () => contractForm(c);
  app.querySelector('[data-del]').onclick = () => confirmAction(`ลบสัญญา ${c.contract_no}? (ประวัติ ledger ของสัญญานี้จะถูกลบ)`, async () => {
    await api(`/contracts/${id}`, { method: 'DELETE' }); toast('ลบแล้ว'); location.hash = '#/contracts';
  });
  const endBtn = app.querySelector('[data-end]');
  if (endBtn) endBtn.onclick = () => openForm({
    title: `สิ้นสุด/ยกเลิกสัญญา ${c.contract_no}`, submitLabel: 'ยืนยัน',
    fields: [
      { name: 'status', label: 'ประเภท', type: 'select', options: [['ended', 'สิ้นสุดตามกำหนด'], ['terminated', 'ยกเลิกก่อนกำหนด (ตัดงวดหลังวันที่นี้)']] },
      { name: 'date', label: 'วันที่', type: 'date', value: today(), required: true },
      ...(c.instrument_id && c.contract_type !== 'purchase' ? [{ name: 'return_instrument', label: 'รับเครื่องคืน', type: 'select', options: [['yes', 'ใช่ — เครื่องกลับคลัง'], ['no', 'ไม่ (ยังอยู่ที่ลูกค้า)']] }] : []),
      { name: 'note', label: 'หมายเหตุ', full: true },
    ],
    onSubmit: async (v) => {
      await api(`/contracts/${id}/end`, { method: 'POST', body: { ...v, return_instrument: v.return_instrument !== 'no' } });
      toast('อัปเดตสัญญาแล้ว'); render();
    },
  });
  app.querySelectorAll('[data-pay]').forEach((b) => b.onclick = () => {
    const r = ledger.find((x) => x.id === +b.dataset.pay);
    openForm({
      title: `รับค่าเช่า ${periodLabel(r.period)}`,
      fields: [
        { name: 'rent_paid', label: 'ยอดรับชำระ', type: 'number', step: '0.01', value: r.rent_paid || r.expected_rent, required: true },
        { name: 'rent_paid_date', label: 'วันที่รับ', type: 'date', value: r.rent_paid_date || today() },
        { name: 'note', label: 'หมายเหตุ (เช่น เลขที่ใบเสร็จ)', full: true, value: r.note },
      ],
      onSubmit: async (v) => { await api(`/ledger/${r.id}`, { method: 'PUT', body: v }); toast('บันทึกแล้ว'); render(); },
    });
  });
};

// ----- instruments -----
function instrumentForm(existing = null) {
  const i = existing || { model: MODELS[0], received_date: today() };
  openForm({
    title: existing ? `แก้ไขเครื่อง ${i.serial_no}` : 'เพิ่มเครื่องเข้าคลัง',
    fields: [
      { name: 'model', label: 'รุ่น', required: true, value: i.model, list: MODELS },
      { name: 'serial_no', label: 'Serial No.', required: true, value: i.serial_no },
      { name: 'cost', label: 'ต้นทุนเครื่อง (บาท)', type: 'number', step: '0.01', value: i.cost },
      { name: 'received_date', label: 'วันที่รับเข้า', type: 'date', value: i.received_date },
      { name: 'note', label: 'หมายเหตุ', full: true, value: i.note },
    ],
    onSubmit: async (v) => {
      if (existing) await api(`/instruments/${existing.id}`, { method: 'PUT', body: v });
      else await api('/instruments', { method: 'POST', body: v });
      toast('บันทึกแล้ว'); render();
    },
  });
}

pages.instruments = async () => {
  const rows = await api('/instruments');
  app.innerHTML = `
    <div class="page-head"><div><h1>ทะเบียนเครื่อง</h1><div class="muted">${rows.length} เครื่อง · ROI = (ราคาขาย + ค่าเช่ารับจริง + กำไรน้ำยาสะสม − ต้นทุนเครื่อง) ÷ ต้นทุนเครื่อง</div></div>
      <div class="actions"><button class="primary" data-add>+ เพิ่มเครื่อง</button></div></div>
    <div class="card"><div class="table-wrap"><table>
      <thead><tr><th>รุ่น</th><th>Serial No.</th><th>สถานะ</th><th>ลูกค้าปัจจุบัน</th><th>สัญญา</th><th class="num">ต้นทุน</th><th class="num">ผลตอบแทนสะสม</th><th class="num">ROI</th></tr></thead>
      <tbody>${rows.length ? rows.map((r) => `<tr>
        <td>${esc(r.model)}</td><td><a href="#/instruments/${r.id}">${esc(r.serial_no)}</a></td><td>${status(I_STATUS, r.status)}</td>
        <td>${r.current_customer_id ? `<a href="#/customers/${r.current_customer_id}">${esc(r.current_customer_name)}</a>` : '–'}</td>
        <td>${r.active_contract_no ? `${esc(r.active_contract_no)} <span class="hint">(${TYPE[r.active_contract_type]})</span>` : '–'}</td>
        <td class="num">${baht(r.cost)}</td><td class="num">${baht(r.total_return)}</td>
        <td class="num">${r.roi_pct === null ? '–' : `<span class="status ${r.roi_pct >= 0 ? 'good' : 'neutral'}">${pct(r.roi_pct)}</span>`}</td></tr>`).join('')
        : '<tr><td colspan="8" class="empty">ยังไม่มีเครื่อง</td></tr>'}</tbody>
    </table></div></div>`;
  app.querySelector('[data-add]').onclick = () => instrumentForm();
};

pages.instrument = async (id) => {
  const { instrument: i, events, contracts, roi } = await api(`/instruments/${id}`);
  app.innerHTML = `
    <div class="page-head">
      <div><div class="muted"><a href="#/instruments">เครื่อง</a> /</div><h1>${esc(i.model)} · ${esc(i.serial_no)}</h1>
        <div class="muted">${status(I_STATUS, i.status)} ${i.current_customer_id ? `· อยู่ที่ <a href="#/customers/${i.current_customer_id}">${esc(i.current_customer_name)}</a>` : ''}</div></div>
      <div class="actions"><button data-edit>แก้ไข</button><button class="primary" data-event>+ บันทึกเหตุการณ์</button></div>
    </div>
    <div class="grid kpi">
      <div class="card kpi"><div class="label">ต้นทุนเครื่อง</div><div class="value">${baht(roi.cost)}</div><div class="sub">รับเข้า ${dateLabel(i.received_date)}</div></div>
      <div class="card kpi"><div class="label">ผลตอบแทนสะสม</div><div class="value">${baht(roi.total_return)}</div>
        <div class="sub">ขาย ${baht(roi.sale_revenue)} · เช่า ${baht(roi.rent_received)} · กำไรน้ำยา ${baht(roi.reagent_profit)}</div></div>
      <div class="card kpi"><div class="label">ROI</div><div class="value">${roi.roi_pct === null ? '–' : pct(roi.roi_pct)}</div>
        <div class="sub">กำไร/ขาดทุนสุทธิ ${baht(roi.net)}</div></div>
      <div class="card kpi"><div class="label">คืนทุน</div><div class="value" style="font-size:20px">${roi.net >= 0 ? 'คืนทุนแล้ว' : roi.payback_months_remaining ? `อีก ~${roi.payback_months_remaining} เดือน` : 'ยังประเมินไม่ได้'}</div>
        <div class="sub">ใช้งานรวม ${roi.months_in_service} เดือน (ตามอัตราเฉลี่ยที่ผ่านมา)</div></div>
    </div>
    <div class="grid two">
      <div class="card"><h2>สัญญาที่ผูกกับเครื่องนี้</h2>
        ${contracts.length ? `<table><thead><tr><th>สัญญา</th><th>ลูกค้า</th><th>เงื่อนไข</th><th class="num">น้ำยาสะสม</th><th>สถานะ</th></tr></thead>
        <tbody>${contracts.map((c) => `<tr><td><a href="#/contracts/${c.id}">${esc(c.contract_no)}</a><div class="hint">${dateLabel(c.start_date)}</div></td>
          <td>${esc(c.customer_name)}</td><td>${TYPE[c.contract_type]}</td><td class="num">${baht(c.reagent_rev)}</td><td>${status(C_STATUS, c.status)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">ยังไม่มีสัญญา</div>'}
      </div>
      <div class="card"><h2>ประวัติการติดตั้ง/ย้ายเครื่อง</h2>
        ${events.length ? `<table><thead><tr><th>วันที่</th><th>เหตุการณ์</th><th>ลูกค้า</th><th>หมายเหตุ</th></tr></thead>
        <tbody>${events.map((e) => `<tr><td>${dateLabel(e.event_date)}</td><td>${EVENT[e.event_type] || e.event_type}</td>
          <td>${e.customer_id ? `<a href="#/customers/${e.customer_id}">${esc(e.customer_name)}</a>` : '–'}</td>
          <td>${esc(e.note || '')}${e.contract_no ? ` <span class="hint">(${esc(e.contract_no)})</span>` : ''}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">ยังไม่มีประวัติ</div>'}
      </div>
    </div>`;
  app.querySelector('[data-edit]').onclick = () => instrumentForm(i);
  app.querySelector('[data-event]').onclick = async () => {
    const customers = await api('/customers');
    openForm({
      title: 'บันทึกเหตุการณ์เครื่อง',
      fields: [
        { name: 'event_type', label: 'เหตุการณ์', type: 'select', options: Object.entries(EVENT) },
        { name: 'event_date', label: 'วันที่', type: 'date', value: today(), required: true },
        { name: 'customer_id', label: 'ลูกค้า (กรณีติดตั้ง/ย้าย)', type: 'select', options: [['', '—'], ...customers.map((c) => [c.id, `${c.code} · ${c.name}`])] },
        { name: 'note', label: 'หมายเหตุ', full: true },
      ],
      onSubmit: async (v) => { await api(`/instruments/${id}/events`, { method: 'POST', body: v }); toast('บันทึกแล้ว'); render(); },
    });
  };
};

// ----- customers -----
function customerForm(existing = null) {
  const c = existing || {};
  openForm({
    title: existing ? `แก้ไขลูกค้า ${c.name}` : 'เพิ่มลูกค้า',
    fields: [
      { name: 'code', label: 'รหัสลูกค้า (ตรงกับ FlowAccount)', required: true, value: c.code },
      { name: 'name', label: 'ชื่อลูกค้า/คลินิก', required: true, value: c.name },
      { name: 'tax_id', label: 'เลขผู้เสียภาษี', value: c.tax_id },
      { name: 'province', label: 'จังหวัด', value: c.province },
      { name: 'contact_name', label: 'ผู้ติดต่อ', value: c.contact_name },
      { name: 'phone', label: 'โทรศัพท์', value: c.phone },
      { name: 'note', label: 'หมายเหตุ', full: true, value: c.note },
    ],
    onSubmit: async (v) => {
      if (existing) await api(`/customers/${existing.id}`, { method: 'PUT', body: v });
      else await api('/customers', { method: 'POST', body: v });
      toast('บันทึกแล้ว'); render();
    },
  });
}

pages.customers = async () => {
  const rows = await api('/customers');
  app.innerHTML = `
    <div class="page-head"><div><h1>ลูกค้า</h1><div class="muted">${rows.length} ราย</div></div>
      <div class="actions"><button class="primary" data-add>+ เพิ่มลูกค้า</button></div></div>
    <div class="card"><div class="toolbar"><label>ค้นหา<input data-q placeholder="รหัส / ชื่อ / จังหวัด"></label></div>
    <div class="table-wrap"><table>
      <thead><tr><th>รหัส</th><th>ชื่อ</th><th>จังหวัด</th><th class="num">สัญญาที่ใช้งาน</th><th class="num">ยอดน้ำยา 12 เดือน</th><th>ซื้อล่าสุด</th></tr></thead>
      <tbody id="rows"></tbody></table></div></div>`;
  const draw = () => {
    const q = app.querySelector('[data-q]').value.trim().toLowerCase();
    const list = rows.filter((r) => !q || [r.code, r.name, r.province].join(' ').toLowerCase().includes(q));
    $('#rows').innerHTML = list.length ? list.map((r) => `<tr><td>${esc(r.code)}</td><td><a href="#/customers/${r.id}">${esc(r.name)}</a></td>
      <td>${esc(r.province || '–')}</td><td class="num">${r.active_contracts}</td><td class="num">${baht(r.reagent_12m)}</td><td>${periodLabel(r.last_period)}</td></tr>`).join('')
      : '<tr><td colspan="6" class="empty">ไม่พบลูกค้า</td></tr>';
  };
  app.querySelector('[data-q]').addEventListener('input', draw);
  draw();
  app.querySelector('[data-add]').onclick = () => customerForm();
};

pages.customer = async (id) => {
  const d = await api(`/customers/${id}`);
  const c = d.customer;
  const total12 = d.series.reduce((a, r) => a + r.amount, 0);
  const trendCls = d.trend_pct === null ? 'neutral' : d.trend_pct <= -20 ? 'critical' : d.trend_pct < 0 ? 'warning' : 'good';
  app.innerHTML = `
    <div class="page-head">
      <div><div class="muted"><a href="#/customers">ลูกค้า</a> /</div><h1>${esc(c.name)}</h1>
        <div class="muted">${esc(c.code)} ${c.province ? '· ' + esc(c.province) : ''} ${c.contact_name ? '· ' + esc(c.contact_name) : ''} ${c.phone ? '· ' + esc(c.phone) : ''}</div></div>
      <div class="actions"><button data-edit>แก้ไข</button><button class="danger" data-del>ลบ</button></div>
    </div>
    <div class="grid kpi">
      <div class="card kpi"><div class="label">ยอดน้ำยา 12 เดือน</div><div class="value">${baht(total12)}</div><div class="sub">เฉลี่ย ${baht(total12 / 12)}/เดือน</div></div>
      <div class="card kpi"><div class="label">แนวโน้ม (3 ด. ล่าสุด vs 3 ด. ก่อน)</div><div class="value"><span class="status ${trendCls}" style="font-size:22px">${pct(d.trend_pct)}</span></div>
        <div class="sub">${d.trend_pct !== null && d.trend_pct <= -20 ? 'ใช้น้อยลงอย่างมีนัย — ควรติดตาม' : 'นับเฉพาะเดือนที่ปิดงวดแล้ว'}</div></div>
      <div class="card kpi"><div class="label">สัญญาที่ใช้งาน</div><div class="value">${d.contracts.filter((x) => x.status === 'active').length}</div>
        <div class="sub">TCV รวม ${baht(d.contracts.filter((x) => x.status === 'active').reduce((a, x) => a + x.tcv, 0))}</div></div>
    </div>
    <div class="card" style="margin-bottom:16px"><h2>ยอดน้ำยา 12 เดือน</h2><div id="chart"></div></div>
    <div class="grid two">
      <div class="card"><h2>สัญญา</h2>
        ${d.contracts.length ? `<table><thead><tr><th>สัญญา</th><th>เงื่อนไข</th><th>เครื่อง</th><th class="num">TCV</th><th>สิ้นสุด</th><th>สถานะ</th></tr></thead>
        <tbody>${d.contracts.map((x) => `<tr><td><a href="#/contracts/${x.id}">${esc(x.contract_no)}</a></td><td>${TYPE[x.contract_type]}</td>
          <td>${x.instrument_id ? `<a href="#/instruments/${x.instrument_id}">${esc(x.model)} ${esc(x.serial_no)}</a>` : '–'}</td>
          <td class="num">${baht(x.tcv)}</td><td>${dateLabel(x.end_date)}</td><td>${status(C_STATUS, x.status)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">ยังไม่มีสัญญา</div>'}
      </div>
      <div class="card"><h2>น้ำยาที่ซื้อ (12 เดือน) แยก SKU</h2>
        ${d.skus.length ? `<table><thead><tr><th>SKU</th><th>ชื่อ</th><th class="num">จำนวน</th><th class="num">มูลค่า</th></tr></thead>
        <tbody>${d.skus.map((s) => `<tr><td>${esc(s.sku)}</td><td>${esc(s.sku_name)}</td><td class="num">${nf0.format(s.qty)}</td><td class="num">${baht(s.amount)}</td></tr>`).join('')}</tbody></table>`
        : '<div class="empty">ยังไม่มียอดซื้อ</div>'}
      </div>
    </div>`;
  barChart($('#chart'), d.series, { valueKey: 'amount', refKey: 'min_reagent', valueLabel: 'ยอดน้ำยา', refLabel: 'ขั้นต่ำตามสัญญาวางเครื่อง', openPeriod: thisPeriod() });
  app.querySelector('[data-edit]').onclick = () => customerForm(c);
  app.querySelector('[data-del]').onclick = () => confirmAction(`ลบลูกค้า ${c.name}?`, async () => {
    await api(`/customers/${id}`, { method: 'DELETE' }); toast('ลบแล้ว'); location.hash = '#/customers';
  });
};

// ----- reagent sales -----
function parseCSV(text) {
  const lines = text.trim().split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) throw new Error('ต้องมีหัวตารางและข้อมูลอย่างน้อย 1 แถว');
  const split = (l) => {
    const out = []; let cur = '', q = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l[i];
      if (q) { if (ch === '"' && l[i + 1] === '"') { cur += '"'; i++; } else if (ch === '"') q = false; else cur += ch; }
      else if (ch === '"') q = true; else if (ch === ',' || ch === '\t') { out.push(cur); cur = ''; } else cur += ch;
    }
    out.push(cur); return out.map((s) => s.trim());
  };
  const head = split(lines[0]).map((h) => h.toLowerCase());
  return lines.slice(1).map((l) => {
    const cells = split(l);
    const o = Object.fromEntries(head.map((h, i) => [h, cells[i] ?? '']));
    for (const k of ['qty', 'amount', 'cost']) if (o[k] !== undefined && o[k] !== '') o[k] = o[k].replace(/,/g, '');
    o.source = 'import';
    return o;
  });
}

pages.reagents = async () => {
  const period = sessionStorage.getItem('reagent_period') || thisPeriod();
  const [rows, customers, contracts] = await Promise.all([api(`/reagent-sales?period=${period}`), api('/customers'), api('/contracts')]);
  const total = rows.reduce((a, r) => a + r.amount, 0);
  app.innerHTML = `
    <div class="page-head"><div><h1>ยอดขายน้ำยา</h1><div class="muted">MVP: คีย์เอง/นำเข้า CSV · เฟส 2 จะ sync จากใบกำกับภาษี FlowAccount อัตโนมัติ</div></div>
      <div class="actions"><button data-import>นำเข้า CSV</button><button class="primary" data-add>+ เพิ่มรายการ</button></div></div>
    <div class="card">
      <div class="toolbar"><label>งวด<input type="month" data-period value="${period}"></label>
        <div class="muted" style="margin-left:auto">${rows.length} รายการ · รวม <b>${baht(total)}</b> บาท</div></div>
      <div class="table-wrap"><table>
        <thead><tr><th>งวด</th><th>ลูกค้า</th><th>สัญญา</th><th>เลขที่เอกสาร</th><th>SKU</th><th class="num">จำนวน</th><th class="num">มูลค่า (ก่อน VAT)</th><th class="num">ต้นทุน</th><th>ที่มา</th><th></th></tr></thead>
        <tbody>${rows.length ? rows.map((r) => `<tr><td>${periodLabel(r.period)}</td><td><a href="#/customers/${r.customer_id}">${esc(r.customer_name)}</a></td>
          <td>${r.contract_no ? esc(r.contract_no) : '<span class="hint">กระจายอัตโนมัติ</span>'}</td><td>${esc(r.doc_no || '–')}</td>
          <td>${esc(r.sku || '')} <span class="hint">${esc(r.sku_name || '')}</span></td><td class="num">${nf0.format(r.qty)}</td>
          <td class="num">${baht(r.amount)}</td><td class="num">${r.cost === null ? '–' : baht(r.cost)}</td><td>${esc(r.source)}</td>
          <td><button class="small danger" data-del="${r.id}">ลบ</button></td></tr>`).join('') : '<tr><td colspan="10" class="empty">ไม่มีรายการในงวดนี้</td></tr>'}</tbody>
      </table></div>
    </div>`;
  app.querySelector('[data-period]').onchange = (e) => { sessionStorage.setItem('reagent_period', e.target.value); render(); };
  app.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => confirmAction('ลบรายการนี้?', async () => {
    await api(`/reagent-sales/${b.dataset.del}`, { method: 'DELETE' }); toast('ลบแล้ว'); render();
  }));
  app.querySelector('[data-add]').onclick = () => {
    if (!customers.length) { alert('กรุณาเพิ่มลูกค้าก่อน'); return; }
    const form = openForm({
      title: 'เพิ่มยอดขายน้ำยา',
      fields: [
        { name: 'customer_id', label: 'ลูกค้า', type: 'select', required: true, options: customers.map((c) => [c.id, `${c.code} · ${c.name}`]) },
        { name: 'contract_id', label: 'สัญญา', type: 'select', options: [['', 'กระจายอัตโนมัติตามสัญญาที่ active']] , hint: 'ปล่อยว่างได้ ถ้าลูกค้ามีสัญญาเดียว' },
        { name: 'period', label: 'งวด', type: 'month', required: true, value: period },
        { name: 'doc_date', label: 'วันที่เอกสาร', type: 'date' },
        { name: 'doc_no', label: 'เลขที่ใบกำกับภาษี' },
        { name: 'sku', label: 'SKU' },
        { name: 'sku_name', label: 'ชื่อสินค้า' },
        { name: 'qty', label: 'จำนวน', type: 'number', step: '0.01' },
        { name: 'amount', label: 'มูลค่าก่อน VAT', type: 'number', step: '0.01', required: true },
        { name: 'cost', label: 'ต้นทุน (ถ้าทราบ)', type: 'number', step: '0.01', hint: 'ว่าง = ใช้ % กำไรขั้นต้นจากหน้าตั้งค่า' },
      ],
      onSubmit: async (v) => { await api('/reagent-sales', { method: 'POST', body: v }); toast('บันทึกแล้ว'); render(); },
    });
    const fill = () => {
      const cid = +form.customer_id.value;
      form.contract_id.innerHTML = `<option value="">กระจายอัตโนมัติตามสัญญาที่ active</option>` +
        contracts.filter((c) => c.customer_id === cid && c.status === 'active').map((c) => `<option value="${c.id}">${esc(c.contract_no)} (${TYPE[c.contract_type]})</option>`).join('');
    };
    form.customer_id.onchange = fill; fill();
  };
  app.querySelector('[data-import]').onclick = () => openForm({
    title: 'นำเข้ายอดน้ำยาจาก CSV', submitLabel: 'นำเข้า',
    fields: [{ name: 'csv', label: 'วางข้อมูล CSV (คั่นด้วย , หรือ Tab — คัดลอกจาก Excel ได้)', type: 'textarea', full: true, required: true,
      placeholder: 'customer_code,period,doc_no,sku,sku_name,qty,amount,cost\nC0001,2026-11,IV2026110001,R-CBC-01,CBC Reagent 1L,4,12800,' }],
    extra: '<div class="hint" style="margin-top:8px">คอลัมน์ที่รองรับ: customer_code (หรือ customer_id), period (YYYY-MM) หรือ doc_date, doc_no, sku, sku_name, qty, amount, cost, contract_id</div>',
    onSubmit: async (v) => {
      const items = parseCSV(v.csv);
      const r = await api('/reagent-sales', { method: 'POST', body: { items } });
      toast(`นำเข้า ${r.inserted} รายการ`); render();
    },
  });
};

// ----- settings -----
pages.settings = async () => {
  const s = await api('/settings');
  app.innerHTML = `
    <div class="page-head"><div><h1>ตั้งค่า</h1><div class="muted">เกณฑ์การคำนวณและการแจ้งเตือน</div></div></div>
    <div class="card" style="max-width:720px"><form id="sf" class="form-grid">
      <label>% กำไรขั้นต้นน้ำยา (ค่าเริ่มต้น)<input name="default_reagent_margin_pct" type="number" step="0.1" value="${esc(s.default_reagent_margin_pct)}"><div class="hint">ใช้คำนวณ ROI เมื่อรายการขายไม่มีต้นทุน</div></label>
      <label>เตือนยอดต่ำกว่าขั้นต่ำติดกัน (งวด)<input name="alert_shortfall_consecutive" type="number" min="1" value="${esc(s.alert_shortfall_consecutive)}"></label>
      <label>เตือนสัญญาหมดอายุภายใน (วัน)<input name="alert_expiry_days" type="number" min="1" value="${esc(s.alert_expiry_days)}"></label>
      <label>เตือนลูกค้าซื้อขาดไม่ซื้อน้ำยา (เดือน)<input name="alert_inactive_months" type="number" min="1" value="${esc(s.alert_inactive_months)}"></label>
      <label>เตือนยอดน้ำยาลดลงเกิน (%)<input name="alert_decline_pct" type="number" min="1" value="${esc(s.alert_decline_pct)}"></label>
      <div class="full"><button class="primary" type="submit">บันทึก</button></div>
    </form></div>`;
  $('#sf').onsubmit = async (e) => {
    e.preventDefault();
    try { await api('/settings', { method: 'PUT', body: Object.fromEntries(new FormData(e.target)) }); toast('บันทึกแล้ว'); }
    catch (ex) { alert(ex.message); }
  };
};

// ---------- router ----------
async function render() {
  const [, name = 'dashboard', id] = (location.hash || '#/dashboard').split('/');
  const detail = { contracts: 'contract', instruments: 'instrument', customers: 'customer' };
  const page = id && detail[name] ? detail[name] : name;
  document.querySelectorAll('#nav a').forEach((a) => a.classList.toggle('active', a.dataset.nav === name));
  hideTip();
  const fn = pages[page];
  if (!fn) { app.innerHTML = '<div class="empty">ไม่พบหน้านี้</div>'; return; }
  try { await fn(id ? Number(id) : undefined); }
  catch (e) { app.innerHTML = `<div class="card"><h2>เกิดข้อผิดพลาด</h2><p>${esc(e.message)}</p></div>`; }
}
window.addEventListener('hashchange', render);
render();
api('/alerts').then((a) => setBadge(a.shortfall.length + a.rent_overdue.length + a.expiring.length + a.inactive.length + a.declining.length)).catch(() => {});
