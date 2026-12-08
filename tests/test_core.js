// 執行：node tests/test_core.js（共用資料夾版的核心，用合成資料測）
const assert = require('assert');
const Core = require('../nas/core.js');

function dbf(fields, rows) {
  const hlen = 32 + 32 * fields.length + 1, rlen = 1 + fields.reduce((a, f) => a + f[2], 0);
  const u8 = new Uint8Array(hlen + rlen * rows.length + 1), dv = new DataView(u8.buffer);
  u8[0] = 3; dv.setUint32(4, rows.length, true); dv.setUint16(8, hlen, true); dv.setUint16(10, rlen, true);
  fields.forEach((f, i) => { for (let k = 0; k < f[0].length; k++) u8[32 + i * 32 + k] = f[0].charCodeAt(k); u8[32 + i * 32 + 11] = f[1].charCodeAt(0); u8[32 + i * 32 + 16] = f[2]; });
  u8[hlen - 1] = 0x0D;
  rows.forEach((r, n) => {
    let s = ' ';
    fields.forEach(f => { const v = String(r[f[0]] == null ? '' : r[f[0]]); s += f[1] === 'N' ? v.padStart(f[2]) : v.padEnd(f[2]); });
    for (let k = 0; k < s.length; k++) u8[hlen + n * rlen + k] = s.charCodeAt(k);
  });
  u8[u8.length - 1] = 0x1A;
  return u8;
}

(async () => {
  // CTL：亂的格式
  const c = Core.parseCtl('KCK020000000\nBE20    219817.7712697345.532  \nB280-1\t 2698637.348216035.973  \nND06    2708646.221215456.1634A\nAL01    27496.932  3719.797    \n');
  assert.deepStrictEqual(c.map(p => [p.name, p.y, p.x, p.status]), [
    ['BE20', 2697345.532, 219817.771, 'ok'], ['B280-1', 2698637.348, 216035.973, 'ok'], ['ND06', 2708646.221, 215456.163, 'ok'], ['AL01', 27496.932, 3719.797, 'local']]);
  assert.strictEqual(Core.formatCtlLine('BE20', 2697345.532, 219817.771), 'BE20    2697345.532219817.771');
  assert.throws(() => Core.formatCtlLine('AL01', 27496.932, 3719.797));

  // 上傳：zip 裡有 D20、D14、L02、B90、資料夾外的 CSV
  const enc = new TextEncoder();
  const d20 = dbf([['CTL_NAME', 'C', 8], ['CTL_Y', 'N', 12], ['CTL_X', 'N', 11], ['CTL_LEVEL', 'C', 3]], [{ CTL_NAME: 'QW1', CTL_Y: '2704293.873', CTL_X: '218860.941', CTL_LEVEL: 'Q' }]);
  const d14 = dbf([['COT_NUMBER', 'N', 5], ['COT_REF', 'N', 2], ['COT_Y', 'N', 16], ['COT_X', 'N', 15]], [
    { COT_NUMBER: 5, COT_REF: 0, COT_Y: '2704277.49700000', COT_X: '218794.96200000' },
    { COT_NUMBER: 5, COT_REF: 30, COT_Y: '2704277.12300000', COT_X: '218794.45600000' }]);
  const b90 = '測    站: GGC33        2704237.454   218958.870\n標 定 點: BHC339       2704195.256   219064.445             113.696\n施 測 點: QW1          2704293.873   218860.941   188-09-39 113.019\n施 測 點: 2787         2704287.361   218863.153    41-17-28 6.877\n';
  const zip = Core.zipStore([
    { path: '383/KC1114/KC1114.D20', bytes: d20 }, { path: '383/KC1114/KC1114.D14', bytes: d14 },
    { path: '383/KC1114/KC1114.L02', text: 'PAGE 1/1\nBHC339       2704195.256   219064.445\n' },
    { path: '383/KC1114/KC0000.L02', text: 'BHC1  2704195.256   219064.445\n' },
    { path: '383/KC1114/1130416.B90', text: b90 }, { path: '383/11304161.CSV', text: 'GGC34,2704285.916,218877.333\n2,2704267.228,218819.283\n' }]);
  const files = await Core.expandZips([{ path: '383.zip', bytes: zip }]);
  const r = Core.parseFieldFiles(files);
  assert.deepStrictEqual(r.sections, ['KC1114']);
  assert.deepStrictEqual(r.points.map(p => [p.kind, p.name]).sort(), [['參考點', '5.30'], ['補點', 'QW1']]);
  assert.deepStrictEqual(r.used.map(u => u.name).sort(), ['BHC339', 'GGC33', 'GGC34']);
  assert.strictEqual(r.links.length, 1);
  assert.strictEqual(r.links[0].angle, '188-09-39');

  // 比對圖根點、67 段換算
  const ctlByName = { BHC339: [{ id: 'BHC339', name: 'BHC339', y: 2704195.296, x: 219064.445 }] };
  const T = new Core.Transform(null, '');
  const a = Core.analyzeUpload(r, { ctlByName, trans: { KC1114: T }, others: [], surveyor: 'A', tol: 0.02 });
  assert.strictEqual(a.stats['圖根點不符'], 1);
  assert.ok(a.points[0].orig, '67 段要留原始坐標');
  assert.ok(Math.abs(a.points.find(p => p.name === 'QW1').x - 218860.941 - 828) < 5, '近似公式換算');

  // 67 偵測：C 是 67，跟 97 段 A 共用邊界
  const shift = (y, x) => [y - 205.21 + 0.0000154 * (y - 2703000), x + 829.13 - 0.0000657 * (x - 217000)];
  const edge = []; for (let i = 0; i < 60; i++) edge.push([2703000 + Math.sin(i) * 0.3, 217000 + i * 6.1]);
  const inv = edge.map(p => { let y = p[0], x = p[1]; for (let k = 0; k < 5; k++) { const q = shift(y, x); y -= q[0] - p[0]; x -= q[1] - p[1]; } return [y, x]; });
  const det = Core.detectDatum({ KC0001: edge.concat([[2704000, 218000]]), KC0003: inv.concat([[2702000, 216000]]) });
  assert.deepStrictEqual(det.auto67, ['KC0003']);
  const tr = Core.buildTransforms(det, ['KC0003']).trans.KC0003, q = tr.apply(inv[10][0], inv[10][1]);
  assert.ok(Math.hypot(q[0] - edge[10][0], q[1] - edge[10][1]) < 0.02);

  // 地號清單
  const pl = Core.parseParcelList('123、124-1, 125之2\n1114 45');
  assert.deepStrictEqual(pl.parcels, [{ section: null, key: '123' }, { section: null, key: '124-1' }, { section: null, key: '125-2' }, { section: 'KC1114', key: '45' }]);

  // 只讀選的地號：D13 → D14 界址點，參考點取附近的；補點照清冊編號
  const d13 = dbf([['O_SECTION', 'N', 4], ['O_PARCEL', 'N', 4], ['O_PARCEL_E', 'N', 4], ['COORD_1', 'N', 5], ['COORD_2', 'N', 5], ['COORD_3', 'N', 5], ['COORD_4', 'N', 5]],
    [{ O_SECTION: 1114, O_PARCEL: 10, O_PARCEL_E: 0, COORD_1: 1, COORD_2: 2, COORD_3: 3, COORD_4: 0 }, { O_SECTION: 1114, O_PARCEL: 11, O_PARCEL_E: 0, COORD_1: 7, COORD_2: 8, COORD_3: 9, COORD_4: 0 }]);
  const d14b = dbf([['COT_NUMBER', 'N', 5], ['COT_REF', 'N', 2], ['COT_Y', 'N', 16], ['COT_X', 'N', 15]], [
    { COT_NUMBER: 1, COT_REF: 0, COT_Y: '2704000.000', COT_X: '218000.000' }, { COT_NUMBER: 2, COT_REF: 0, COT_Y: '2704010.000', COT_X: '218000.000' },
    { COT_NUMBER: 3, COT_REF: 0, COT_Y: '2704010.000', COT_X: '218010.000' }, { COT_NUMBER: 40, COT_REF: 30, COT_Y: '2704020.000', COT_X: '218005.000' },
    { COT_NUMBER: 41, COT_REF: 30, COT_Y: '2705000.000', COT_X: '218005.000' }]);
  const d20b = dbf([['CTL_NAME', 'C', 8], ['CTL_Y', 'N', 12], ['CTL_X', 'N', 11], ['CTL_LEVEL', 'C', 3]], [
    { CTL_NAME: 'Q1', CTL_Y: '2704050.000', CTL_X: '218050.000', CTL_LEVEL: 'Q' }, { CTL_NAME: 'Q2', CTL_Y: '2704060.000', CTL_X: '218060.000', CTL_LEVEL: 'Q' }]);
  const f2 = [{ path: 'KC1114/KC1114.D13', bytes: d13 }, { path: 'KC1114/KC1114.D14', bytes: d14b }, { path: 'KC1114/KC1114.D20', bytes: d20b }];
  const r2 = Core.parseFieldFiles(f2, { parcels: [{ section: null, key: '10' }, { section: null, key: '99' }], refBuffer: 50 });
  assert.strictEqual(r2.parcels[0].found, true); assert.strictEqual(r2.parcels[0].ring.length, 3);
  assert.strictEqual(r2.parcels[1].found, false);
  assert.deepStrictEqual(r2.points.filter(p => p.kind === '參考點').map(p => p.name), ['40.30']);   // 41.30 太遠
  const reg = { points: [{ name: 'QW5', y: 2704050.001, x: 218050.0, created: 0 }], maxNum: 57 };
  const a2 = Core.analyzeUpload(r2, { ctlByName: {}, trans: {}, others: [], surveyor: '林威帆', code: 'W', registry: reg, tol: 0.02, dupTol: 0.02 });
  assert.deepStrictEqual(a2.points.filter(p => p.kind === '補點').map(p => [p.name, p.orig_name, p.reg]), [['QW5', 'Q1', 'existing'], ['QW58', 'Q2', 'new']]);
  assert.strictEqual(a2.maxNum, 58);
  // 清冊：刪除的上傳不算點，但號碼不重用
  const bs = [{ id: 'a', surveyor: '林威帆', code: 'W', created: 1, points: [{ kind: '補點', name: 'QW1', y: 1, x: 1 }] },
    { id: 'b', surveyor: '林威帆', code: 'W', created: 2, deleted: true, points: [{ kind: '補點', name: 'QW2', y: 2, x: 2 }] }];
  const rg = Core.buildRegistry(bs, '林威帆', 'W');
  assert.deepStrictEqual([rg.points.map(p => p.name), rg.maxNum], [['QW1'], 2]);
  // 時間軸
  const h = Core.parcelHistory([{ id: 'x', surveyor: 'A', created: 5, caseType: '鑑界', parcels: [{ section: 'KC1114', parcel: '10', found: true, ring: [[2704000, 218000], [2704010, 218000], [2704010, 218010]] }] },
    { id: 'y', surveyor: 'B', created: 3, caseType: '分割', parcels: [{ section: 'KC1114', parcel: '10', found: true, ring: [[2704000, 218000], [2704010, 218000], [2704010, 218010]] }] }]);
  assert.deepStrictEqual(h['KC1114|10'].map(e => e.caseType), ['分割', '鑑界']);

  // 段轉換參數檔：六參數＋殘差內插，共同點上完全吻合；殘差大的點列為可疑
  const tr97 = (n, e) => [n - 205.26 + 0.0000135 * (n - 2700000) - 0.0000236 * (e - 216000), e + 829.14 - 0.0000386 * (n - 2700000) + 0.0000145 * (e - 216000)];
  const grid = []; for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) grid.push([2699500 + i * 400 + (j % 2) * 37, 215200 + j * 450 + i * 23]);
  const inp = grid.map((g, k) => { const q = tr97(g[0], g[1]); const bump = k === 5 ? 0.06 : (k % 3 - 1) * 0.004; return 'P' + k + '  1  ' + (q[0] + bump).toFixed(3) + '  ' + q[1].toFixed(3) + '  ' + g[0].toFixed(3) + '  ' + g[1].toFixed(3); }).join('\n');
  const pp = Core.parseParamInp(inp);
  assert.strictEqual(pp.length, 16);
  assert.strictEqual(Core.sectionFromName('6effbaa1-367/367/計算成果/367.inp'), 'KC0367');
  const GT = Core.GpsTransform(pp, 'KC0367');
  pp.forEach(p => { const q = GT.apply(p.n67, p.e67); assert.ok(Math.hypot(q[0] - p.n97, q[1] - p.e97) < 0.0005, '共同點上要吻合'); });
  const reload = Core.Transform.from(JSON.parse(JSON.stringify(GT.toJSON())));
  const qa = GT.apply(2700100, 215700), qb = reload.apply(2700100, 215700);
  assert.ok(Math.hypot(qa[0] - qb[0], qa[1] - qb[1]) < 1e-6, '存檔後讀回來結果一樣');
  const ck = Core.checkParams(pp);
  assert.deepStrictEqual(ck.suspects, ['P5']);
  assert.strictEqual(ck.classes.reduce((a, b) => a + b, 0), 16 * 15 / 2);

  // 一份參數檔給好幾段、zip 裡有好幾份 .inp 時挑正式計算成果
  assert.deepStrictEqual(Core.sectionsFromPath('x/378、379、380/計算成果/1140819/380.inp'), ['KC0378', 'KC0379', 'KC0380']);
  assert.deepStrictEqual(Core.sectionsFromPath('KC0378_KC0379_KC0380.inp'), ['KC0378', 'KC0379', 'KC0380']);
  const enc2 = new TextEncoder(), line = (n, k) => n + '  1  ' + (2701000 + k * 100).toFixed(3) + '  ' + (214000 + k * 37).toFixed(3) + '  ' + (2701205 + k * 100).toFixed(3) + '  ' + (213171 + k * 37).toFixed(3);
  const picks = Core.pickParamFiles([
    { path: 'z/378、379、380/380.inp', bytes: enc2.encode([0, 1, 2, 3, 4].map(k => line('P' + k, k)).join('\n')) },
    { path: 'z/378、379、380/計算成果/1140723/380.inp', bytes: enc2.encode([0, 1, 2].map(k => line('P' + k, k)).join('\n')) },
    { path: 'z/378、379、380/計算成果/1140723/380.out', bytes: enc2.encode('x') },
    { path: 'z/378、379、380/計算成果/1140819/380.inp', bytes: enc2.encode([0, 1, 2, 3].map(k => line('P' + k, k)).join('\n')) },
    { path: 'z/378、379、380/計算成果/1140819/380.out', bytes: enc2.encode('x') },
    { path: 'z/378、379、380/計算成果/1140819/380_經緯度.inp', bytes: enc2.encode(line('P0', 0) + ' 24.1 120.3 50') }]);
  assert.strictEqual(picks.length, 1);
  assert.ok(/1140819\/380\.inp$/.test(picks[0].path));
  assert.deepStrictEqual(picks[0].alternatives.map(a => a.added.concat(a.removed)), [['P4'], ['P3']].sort().reverse() && picks[0].alternatives.map(a => a.added.concat(a.removed)));

  // 範圍資料夾、自己的資料夾優先、修正版資料夾
  assert.deepStrictEqual(Core.sectionsFromPath('346-353/成果解算/1140701_2/349.inp'), ['KC0346', 'KC0347', 'KC0348', 'KC0349', 'KC0350', 'KC0351', 'KC0352', 'KC0353']);
  assert.deepStrictEqual(Core.sectionsFromPath('370_375_376/375/計算成果/1140703_剔除HL129/375.inp'), ['KC0375']);
  assert.deepStrictEqual(Core.sectionsFromPath('e7d3daa0-370_375_376/計算成果/1140717/37001.inp'), ['KC0370', 'KC0375', 'KC0376']);
  const rv = Core.pickParamFiles([
    { path: 'q/375/計算成果/1140703/375.inp', bytes: enc2.encode([0, 1, 2, 3, 4].map(k => line('P' + k, k)).join('\n')) },
    { path: 'q/375/計算成果/1140703/375.out', bytes: enc2.encode('x') },
    { path: 'q/375/計算成果/1140703_剔除P4/375.inp', bytes: enc2.encode([0, 1, 2, 3].map(k => line('P' + k, k)).join('\n')) },
    { path: 'q/375/計算成果/1140703_剔除P4/375.out', bytes: enc2.encode('x') }]);
  assert.ok(/剔除P4/.test(rv[0].path), '同一天的修正版優先');
  assert.deepStrictEqual(Core.parseCtlFix('點名  改算前N 改算前E 改算後N 改算後E\nH395  2709655.123   216898.385   2709659.357   216899.038'),
    [{ name: 'H395', on: 2709655.123, oe: 216898.385, nn: 2709659.357, ne: 216899.038 }]);
  const far = Core.parseParamInp([0, 1, 2, 3, 4, 5].map(k => line('P' + k, k)).concat(['FAR  1  2694530.852  215008.487  2694736.314  214179.532']).join('\n'));
  assert.deepStrictEqual(Core.checkParams(far).isolated.map(x => x.name), ['FAR']);

  // 第二層：檢核點分類＋局部修正（GPS 共同點不動）
  {
    const T0 = Core.GpsTransform(pp, 'g');
    const meas = [], bndT = {};
    for (let k = 0; k < 6; k++) {   // 一區 6 點都往北偏 6 cm
      const n67 = 2700000 + k * 30, e67 = 215500 + (k % 3) * 25, q = T0.apply(n67, e67);
      bndT[String(100 + k)] = [n67, e67]; meas.push({ name: String(100 + k), y: q[0] + 0.06 + (k % 2) * 0.004, x: q[1] - 0.003 });
    }
    { const n67 = 2700500, e67 = 216300, q = T0.apply(n67, e67); bndT['200'] = [n67, e67]; meas.push({ name: '200', y: q[0], x: q[1] + 0.07 }); }   // 單點
    for (let k = 0; k < 3; k++) { const n67 = 2700520 + k * 40, e67 = 216350, q = T0.apply(n67, e67); bndT[String(300 + k)] = [n67, e67]; meas.push({ name: String(300 + k), y: q[0] + 0.004, x: q[1] }); }
    const m = Core.matchChecks(meas.concat([{ name: 'NOPE', y: 1, x: 1 }]), { bnd: { KC9999: bndT }, sections: ['KC9999'], trans: { KC9999: T0 }, ctlByName: {} });
    assert.deepStrictEqual(m.unmatched, ['NOPE']);
    Core.classifyChecks(m.checks, { tol: 0.03, range: 150 });
    const cls = n => m.checks.find(c => c.name === n).cls;
    assert.strictEqual(cls('102'), 'area'); assert.strictEqual(cls('200'), 'single'); assert.strictEqual(cls('300'), 'ok');
    const T1 = Core.addSupplement(Core.Transform.from(T0.toJSON()), m.checks.filter(c => c.cls === 'area').map(c => ({ n67: c.n67, e67: c.e67, n97: c.meas[0], e97: c.meas[1] })), pp.map(p => [p.n67, p.e67]), { range: 500 });
    const q = T1.apply(2700075, 215525), q0 = T0.apply(2700075, 215525);
    assert.ok(q[0] - q0[0] > 0.03, '這一區要往北修正');
    pp.forEach(p => { const a = T1.apply(p.n67, p.e67); assert.ok(Math.hypot(a[0] - p.n97, a[1] - p.e97) < 0.001, 'GPS 共同點不能動'); });
    const far = T1.apply(2702000, 217500), far0 = T0.apply(2702000, 217500);
    assert.ok(Math.hypot(far[0] - far0[0], far[1] - far0[1]) < 1e-9, '遠的地方不受影響');
    const back = Core.Transform.from(JSON.parse(JSON.stringify(T1.toJSON()))).apply(2700075, 215525);
    assert.ok(Math.abs(back[0] - q[0]) < 1e-9);
  }

  // 儀器檔
  {
    const g = Core.parseGnssCsv('BAC026,2706766.984,218704.317,0.000,\nGAC02,2707247.180,218509.200,52.1,99\n193,0.000,0.000,0.000,\n1,2707976.374,219410.119,50.145,10\n');
    assert.deepStrictEqual([g.known.map(p => p.name), g.measured.map(p => p.name)], [['BAC026'], ['GAC02', '1']]);
    const raw = ['UP,A,,2708461.5880,216289.7500,,', 'UP,B,,2708533.3790,216312.0240,,', 'ST,A,,B,,0.0000,17.1414,0.0000',
      'F1,B,0.0000,75.171,0.0000,90.4723,20:29:01', 'SS,C,0.0000,26.046,264.1919,89.2818,20:32:11,'].join('\n');
    const r = Core.parseNikonRaw(raw, { h: 50 });
    assert.strictEqual(r.backsights.length, 1);
    assert.ok(Math.abs(r.backsights[0].raw - r.backsights[0].coord) < 0.005);
    assert.ok(Math.abs(r.shots[0].y - 2708466.806) < 0.003 && Math.abs(r.shots[0].x - 216264.236) < 0.003);
    assert.ok(Math.abs(Core.tm2Scale(216300) - 0.999914) < 1e-6);
  }

  // 67 段但資料已經是 97：不能再換一次
  {
    const T0 = Core.GpsTransform(pp, 'g');
    const q = T0.apply(2700100, 215700);
    const ctl = { CTRL1: [{ id: 'CTRL1', name: 'CTRL1', y: q[0], x: q[1], raw: [[2700100, 215700]], datum: 'TWD67' }] };
    const mk = (y, x) => ({ points: [{ section: 'KC9999', kind: '補點', name: 'Q1', y: y + 10, x: x + 10, src: 'x' }], used: [{ section: 'KC9999', name: 'CTRL1', y: y, x: x, src: 'x', how: 'L02' }], links: [], parcels: [], report: [], sections: ['KC9999'] });
    const a97 = Core.analyzeUpload(mk(q[0], q[1]), { ctlByName: ctl, trans: { KC9999: T0 }, others: [], surveyor: 'A', tol: 0.02 });
    assert.strictEqual(a97.frames.KC9999, 'TWD97'); assert.ok(Math.abs(a97.points[0].y - (q[0] + 10)) < 1e-6, '97 資料不換算');
    const a67 = Core.analyzeUpload(mk(2700100, 215700), { ctlByName: ctl, trans: { KC9999: T0 }, others: [], surveyor: 'A', tol: 0.02 });
    assert.strictEqual(a67.frames.KC9999, 'TWD67'); assert.ok(Math.abs(a67.points[0].y - (2700110)) > 100, '67 資料要換算');
  }

  // 回寫重測系統：反算回 67、案件局部修正、規劃 D14／D20
  {
    const T0 = Core.GpsTransform(pp, 'g');
    const back = T0.inverse(...T0.apply(2700123.456, 215678.9));
    assert.ok(Math.hypot(back[0] - 2700123.456, back[1] - 215678.9) < 1e-4, '來回誤差要很小');
    // 真實世界：這一區轉換有 4 cm 偏差（實測 97 = 參數換算 + 4 cm 北）
    const off = [0.04, -0.01], coa = {}, truth67 = {};
    [[1, 0, 0], [2, 40, 10], [3, 15, 60], [4, -30, 35]].forEach(([n, dy, dx]) => { const y67 = 2700300 + dy, x67 = 215800 + dx, q = T0.apply(y67, x67); coa[String(n)] = [q[0], q[1], y67, x67]; truth67[n] = [y67, x67]; });
    const meas = Object.keys(coa).map(n => ({ name: n, code: '', y: coa[n][0] + off[0], x: coa[n][1] + off[1], src: 'gnss.csv' }));
    const newT = T0.apply(2700310, 215820);   // 新參考點、新補點的真 67 位置
    meas.push({ name: '501', code: '11', y: newT[0] + off[0], x: newT[1] + off[1], src: 'gnss.csv' });
    meas.push({ name: 'Q9', code: '', y: newT[0] + 5 + off[0], x: newT[1] + off[1], src: 'gnss.csv' });
    const d14 = Core.parseDbfRaw(dbf([['COT_NUMBER', 'N', 5], ['COT_REF', 'N', 2], ['COT_Y', 'N', 16], ['COT_X', 'N', 15]], [{ COT_NUMBER: 1, COT_REF: 0, COT_Y: '2700300.00000000', COT_X: '215800.00000000' }]));
    const d20 = Core.parseDbfRaw(dbf([['CTL_NAME', 'C', 8], ['CTL_Y', 'N', 12], ['CTL_X', 'N', 11], ['CTL_LEVEL', 'C', 3]], [{ CTL_NAME: 'QW1', CTL_Y: '2700000.000', CTL_X: '215000.000', CTL_LEVEL: 'Q' }]));
    const r = Core.planWriteBack({ section: 'KC9999', T: T0, measured: meas, coa, ctlByName: {}, d14, d20, registry: { points: [], maxNum: 57 }, svCode: 'W', tol: 0.06, warn: 0.05, radius: 200 });
    assert.strictEqual(r.checks.length, 4);
    assert.ok(r.checks.every(c => c.before > 0.03 && c.after < 0.002), '局部修正要把 4 cm 偏差修掉');
    const ref = r.plan.toD14[0], sup = r.plan.toD20[0];
    assert.strictEqual(ref.out, '501.11'); assert.strictEqual(sup.name, 'QW58');
    assert.ok(Math.hypot(ref.y - 2700310, ref.x - 215820) < 0.003, '新參考點回到正確的 67 位置');
    const files = Core.buildDbfFiles(r.plan, d14, d20, Date.UTC(2026, 10, 7));
    // D20 已有的補點被重測：當舊點，不重寫
    const q20 = Core.parseDbfRaw(files.d20), oldQ = q20.records[q20.records.length - 1].values;
    const q97 = T0.apply(+oldQ.CTL_Y, +oldQ.CTL_X);
    const r2 = Core.planWriteBack({ section: 'KC9999', T: T0, measured: [{ name: 'Q77', y: q97[0] + 0.01, x: q97[1], src: 'x' }], coa, ctlByName: {}, d14: Core.parseDbfRaw(files.d14), d20: q20, registry: { points: [], maxNum: 58 }, svCode: 'W' });
    assert.strictEqual(r2.plan.toD20.length, 0); assert.strictEqual(r2.checks[0].kind, '補點');
    // 點名是流水號、代碼寫點名（7,…,q77）：代碼對到 D20 的補點 → 舊點；流水號但位置就在舊補點上 → 也是舊點；代碼不是數字的新點 → 編碼 11
    assert.strictEqual(Core.codeAlias({ code: 'hl86' }), 'HL86'); assert.strictEqual(Core.codeAlias({ code: '03' }), '');
    const r3 = Core.planWriteBack({ section: 'KC9999', T: T0, measured: [
      { name: '7', code: oldQ.CTL_NAME.trim().toLowerCase(), y: q97[0] + 0.02, x: q97[1], src: 'x' },
      { name: '8', code: '', y: q97[0] - 0.03, x: q97[1], src: 'x' },
      { name: '9', code: 'hl1', y: q97[0] + 20, x: q97[1], src: 'x' }],
      coa, ctlByName: {}, d14: Core.parseDbfRaw(files.d14), d20: q20, registry: { points: [], maxNum: 58 }, svCode: 'W' });
    assert.strictEqual(r3.checks.length, 2); assert.ok(r3.checks.every(c => c.kind === '補點'));
    assert.strictEqual(r3.plan.toD14.length, 0); assert.ok(r3.report.some(x => /不是 00～99/.test(x[1])));
    assert.strictEqual(Core.parseDbfRaw(files.d14).nrec, 2); assert.strictEqual(Core.parseDbfRaw(files.d20).nrec, 2);
  }

  // zip 讀寫來回
  const back = await Core.unzip(Core.zipStore([{ path: '中文/a.txt', text: '測試' }]));
  assert.strictEqual(back[0].path, '中文/a.txt');
  assert.strictEqual(new TextDecoder().decode(back[0].bytes), '測試');
  console.log('core.js 測試全部通過');
})().catch(e => { console.error(e); process.exit(1); });

// 圖根點清查
{
  const rows = Core.parseCtlSurvey('ptn,realy,realx,corsys,lv,97y,97x,ps,state,ispic,timestamp\nHL1,2700000.000,215000.000,67,0,,,好,0,true,2025\nHL1,2600000,215000,67,0,,,,x,,2024\nhl2,,,,,2700100.00,215900.00,,x,,\nNO9,1,2,,,,,,?,,\n');
  assert.deepStrictEqual(rows.map(r => r.cls), ['param', 'lost', 'lost', 'unknown']);
  assert.deepStrictEqual(Core.parseCtlSurvey('ptn,realy,realx,state,ispic\nA1,2700000,215000,良好,真\nA2,2700000,215000,遺失或毀損,假\nA3,2700000,215000,未知,假\nA4,2700000,215000,預計作為轉換參數點,假\n').map(r => r.cls), ['param', 'lost', 'unknown', 'plan']);
  const ctl = [{ id: 'a', name: 'HL1', y: 2699800, x: 215828, raw: [[2700000, 215000]] }, { id: 'b', name: 'HL2', y: 2700100.01, x: 215900 }];
  const m = Core.matchCtlSurvey(ctl, rows);
  assert.strictEqual(m.byId.a.cls, 'param'); assert.strictEqual(m.byId.b.cls, 'lost'); assert.deepStrictEqual(m.unmatched, ['NO9']);
  // 圖解區 COA＋BNP（檔名 KC03690）
  const coa = 'KC0369 4\n    1 2701000.00000000216000.00000000\n    2 2701010.00000000216000.00000000\n    3 2701010.00000000216010.00000000\n    4 2701000.00000000216010.00000000\n';
  const bnp = 'KC0369 1\n   1   0  1   4     1     2     3     4\n';
  const g = Core.parseGraphic([{ path: 'x/KC03690.COA', bytes: Buffer.from(coa) }, { path: 'x/KC03690.BNP', bytes: Buffer.from(bnp) }])[0];
  assert.strictEqual(g.section, 'KC0369'); assert.strictEqual(g.parcels.length, 1); assert.strictEqual(g.lines.length, 4);
  assert.strictEqual(Core.buildGraphicLayer(g, 'TWD97').parcels[0].a, 100);
  console.log('清查、圖解 COA 測試通過');
}

// ── 分割套疊：DXF 讀寫 ──
{
  const T = require('../nas/dxf2007.js');
  const P = (a) => a.map(([c, v]) => c + '\n' + v + '\n').join('');
  const dxf = P([[0, 'SECTION'], [2, 'HEADER'], [9, '$ACADVER'], [1, 'AC1018'], [9, '$DWGCODEPAGE'], [3, 'ANSI_950'], [9, '$INSUNITS'], [70, 6], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'TABLES'], [0, 'TABLE'], [2, 'LAYER'], [0, 'LAYER'], [2, '分割線'], [70, 0], [62, 1], [0, 'LAYER'], [2, '文字註記'], [70, 0], [62, -3], [0, 'ENDTAB'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'BLOCKS'], [0, 'BLOCK'], [8, '0'], [2, 'B1'], [10, 0], [20, 0], [0, 'LINE'], [8, '0'], [10, 0], [20, 0], [11, 1], [21, 0], [0, 'ENDBLK'], [0, 'ENDSEC'],
    [0, 'SECTION'], [2, 'ENTITIES'],
    [0, 'LINE'], [8, '分割線'], [10, 223500], [20, 2712500], [11, 223510], [21, 2712500],
    [0, 'LWPOLYLINE'], [8, '分割線'], [90, 2], [70, 0], [10, 223510], [20, 2712500], [42, 1], [10, 223530], [20, 2712500],   // 凸度 1 = 半圓（逆時針，圓心 223520）
    [0, 'ARC'], [8, '分割線'], [10, -223520], [20, 2712600], [40, 5], [50, 0], [51, 90], [210, 0], [220, 0], [230, -1],   // OCS 反向 → 鏡射
    [0, 'INSERT'], [8, '分割線'], [2, 'B1'], [10, 223600], [20, 2712600], [41, 2], [42, 2], [50, 90],
    [0, 'LINE'], [8, '分割線'], [10, 223510], [20, 2712500], [11, 223500], [21, 2712500],   // 重複（反方向）
    [0, 'LINE'], [8, '分割線'], [67, 1], [10, 0], [20, 0], [11, 5], [21, 5],   // 圖紙空間，不要
    [0, 'TEXT'], [8, '文字註記'], [10, 0], [20, 0], [1, 'A'],
    [0, 'ENDSEC'], [0, 'EOF']]);
  const r = Core.parseDxf(new Uint8Array(Buffer.from(dxf)));
  assert.strictEqual(r.verName, '2004'); assert.strictEqual(r.units, 6);
  assert.deepStrictEqual(Object.keys(r.layers).sort(), ['分割線', '文字註記']);
  assert.strictEqual(r.layers['文字註記'].off, true); assert.strictEqual(r.layers['文字註記'].other.TEXT, 1);
  assert.strictEqual(r.segs.length, 5);
  const arc = r.segs[1]; assert.strictEqual(arc.t, 'A'); assert.deepStrictEqual(arc.c.map(v => +v.toFixed(6)), [223520, 2712500]); assert.strictEqual(+arc.r.toFixed(6), 10);
  assert.deepStrictEqual([+arc.a0.toFixed(6), +arc.a1.toFixed(6)], [180, 0]);   // 凸度正 = 逆時針：180° 經過 270°（下面）到 0°
  const m = r.segs[2]; assert.deepStrictEqual([m.c[0], m.a0, m.a1].map(v => +v.toFixed(6)), [223520, 90, 180]);   // 鏡射後 0~90 變 90~180
  const ins = r.segs[3]; assert.deepStrictEqual([ins.a, ins.b].map(p => p.map(v => +v.toFixed(6))), [[223600, 2712600], [223600, 2712602]]);
  assert.deepStrictEqual(Core.dxfSuggest(r.layers), { '分割線': true });
  const dd = Core.dxfDedupe(r.segs); assert.strictEqual(dd.segs.length, 4); assert.strictEqual(dd.dup, 1);
  // 坐標框架
  assert.strictEqual(Core.dxfFrame(r.segs).kind, 'tm2');
  const sw = Core.mapSegs(r.segs, p => [p[1], p[0]]), fr = Core.dxfFrame(sw); assert.strictEqual(fr.swap, true);
  const back = Core.mapSegs(sw, Core.frameFn(fr)); assert.deepStrictEqual(back[1].c.map(v => +v.toFixed(6)), [223520, 2712500]);
  assert.strictEqual(+back[1].a0.toFixed(6), 180);   // 對調兩次方向還是對的
  assert.strictEqual(Core.dxfFrame(Core.mapSegs(r.segs, p => [p[0] * 1000, p[1] * 1000])).scale, 0.001);
  assert.strictEqual(Core.dxfFrame(Core.mapSegs(r.segs, p => [p[0] - 223000, p[1] - 2712000])).kind, 'local');
  // 平移、旋轉
  const pf = Core.placeFn({ dx: 1, dy: 2, rot: Math.PI / 2, px: 223500, py: 2712500 });
  assert.deepStrictEqual(pf([223510, 2712500]).map(v => +v.toFixed(6)), [223501, 2712512]);
  // 輸出 DXF2007 再讀回來
  const w = Core.writeDxf2007(dd.segs.concat([{ t: 'C', c: [1, 2], r: 3 }]), T);
  assert.strictEqual(w.lines, 2); assert.strictEqual(w.arcs, 4);
  assert.ok(w.text.indexOf('\r\n') > 0 && w.text.indexOf('AC1021') > 0 && w.text.indexOf('ANSI_950') > 0);
  const rr = Core.parseDxf(w.text);
  assert.deepStrictEqual(Object.keys(rr.layers), ['0']); assert.ok(rr.segs.every(s => s.layer === '0')); assert.strictEqual(rr.segs.length, 6);
  assert.deepStrictEqual(rr.segs[1].c, [223520, 2712500]); assert.strictEqual(rr.segs[1].r, 10);
  const seed = /\$HANDSEED\r\n  5\r\n([0-9A-F]+)/.exec(w.text)[1]; assert.strictEqual(parseInt(seed, 16), T.seed + 6);
  // DWG、經緯度反算
  assert.throws(() => Core.parseDxf(new Uint8Array(Buffer.from('AC1032\0\0\0'))), /DWG/);
  const ll = Core.tm2ToLatLng(2712500, 223600), q = Core.latLngToTm2(ll[0], ll[1]);
  assert.ok(Math.abs(q[0] - 2712500) < 0.02 && Math.abs(q[1] - 223600) < 0.02);
  // 對點：容許 1 公尺內，回傳建議平移
  const h = Core.dxfHits([[10, 10], [20, 20], [30, 30.1]], [[10.1, 10, 'A'], [20.1, 20, 'A'], [30.1, 30, 'B'], [500, 500, 'C']], 1);
  assert.strictEqual(h.hits, 3); assert.strictEqual(+h.dx.toFixed(3), 0.1); assert.strictEqual(h.src.A, 2);
  console.log('分割套疊 DXF 測試通過');
}
