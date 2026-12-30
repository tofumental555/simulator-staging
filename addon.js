/* エナジー最適化ツール v8.5 追加分：きのみゾーン／月曜3食モード
   optimizer.js (v8.2) の「後」に読み込む */
(() => {
const ZE = [1408, 2002, 2762, 3813, 5264, 7274];   // サイコブレイクのエナジー Lv1〜6
const ZP = [0.6, 0.8, 1.0, 1.2, 1.6, 2.0];         // きのみゾーン上昇％ Lv1〜6
const ZMAX = 24;
const TYPES = "ノーマル ほのお みず でんき くさ こおり かくとう どく じめん ひこう エスパー むし いわ ゴースト ドラゴン あく はがね フェアリー".split(" ");
const KEY = "pks_opt_addon_v83";
let st = { monday3: false, type: "エスパー", zone: 0 };
try { Object.assign(st, JSON.parse(localStorage.getItem(KEY) || "{}")); } catch (e) {}
const save = () => { try { localStorage.setItem(KEY, JSON.stringify(st)); } catch (e) {} };

const _settings = getSettings;
getSettings = () => Object.assign(_settings(), {
  monday3: st.monday3, zoneType: st.type, camp: campTicket,
  stage: (document.getElementById("enMode")?.selectedOptions[0]?.textContent || "").replace(/（.*）/, ""),
  carryZone: Math.min(ZMAX, Math.max(0, Number(st.zone) || 0))
});

/* ---- きのみゾーン ---- */
const _detect = detectSkillKind;
detectSkillKind = p => p.name === "ミュウツー" ? "berryZone" : _detect(p);
const _params = skillParams;
skillParams = (p, kind, L, m) => {
  const P = _params(p, kind, L, m);
  if (kind === "berryZone") { const i = Math.min(6, L) - 1; P.val = ZE[i]; P.step = ZP[i]; P.zType = p.type; }
  return P;
};
const _prep = prepCandidate;
prepCandidate = (s, set) => {
  const c = _prep(s, set);
  if (c && c.kind === "berryZone") { c.noCopy = true; c.step = c.skTab[c.slEff].step; c.zType = c.pokemon.type; }
  return c;
};
let run = null;   // シミュレーション中のゾーンの状態
const boost = type => run.C.forEach((c, i) => {
  if (c.pokemon.type === type) c.perBerry = run.base[i] * (1 + run.zone[type] / 100);
});
const _apply = applySkill;
applySkill = (P, trig, i, T, C, s, set, X) => {
  if (P.kind !== "berryZone") return _apply(P, trig, i, T, C, s, set, X);
  X.skillE += trig * P.val * (1 + set.field);
  run.zone[P.zType] = Math.min(ZMAX, (run.zone[P.zType] || 0) + trig * P.step);
  boost(P.zType);
};
const _sim = simulate;
simulate = (sched, C, set, track, opts) => {
  run = { C, base: C.map(c => c.perBerry), zone: {} };
  if (set.carryZone > 0) { run.zone[set.zoneType] = set.carryZone; boost(set.zoneType); }
  try { const r = _sim(sched, C, set, track, opts); r.zone = run.zone; return r; }
  finally { C.forEach((c, i) => c.perBerry = run.base[i]); }
};
const _core = isCoreRole;
isCoreRole = (c, set) => c.kind === "berryZone" || _core(c, set);

/* ミュウツーの編成を月曜朝から1区切りずつ伸ばして比べる */
const _refine = refineGen;
refineGen = function* (search, C, set, R) {
  yield* _refine(search, C, set, R);
  search.zoneTable = [];
  if (C.length <= set.teamSize) return;
  const zs = C.map((c, i) => c.kind === "berryZone" && !c.pinned ? i : -1).filter(i => i >= 0);
  for (const x of zs) {
    const start = search.best;
    const mates = C.map((c, i) => i).filter(i => i !== x && C[i].pokemon.type === C[x].pokemon.type)
      .sort((a, b) => C[b].soloVal - C[a].soloVal).slice(0, 3);
    let best = start, bv = strictTotal(start, C, set, R);
    const table = [];
    // K＝編成する区切りの数（0＝使わない、1＝月曜の朝〜昼まで … 21＝週末まで）
    for (let K = 0; K <= 21; K++) {
      const vars = new Map();
      for (const y of [null, ...mates]) for (let q = 0; q < set.teamSize; q++) {
        const sc = start.map((blk, b) => {
          const t = blk.slice();
          if (b < K) { if (!t.includes(x) && !C[t[q]].pinned) t[q] = x; }
          else if (t.includes(x)) {
            const sub = [y, start[b][q], ...mates, ...C.keys()].find(z => z !== null && z !== x && !t.includes(z));
            if (sub !== undefined) t[t.indexOf(x)] = sub;
          }
          return t;
        });
        if (schedOk(sc, C)) vars.set(JSON.stringify(sc), sc);
      }
      const ranked = [];
      for (const sc of vars.values()) {
        ranked.push({ sc, v: evaluatePlan(sc, C, set, R).total });
        if (ranked.length % 4 === 0) yield 1;
      }
      ranked.sort((a, b) => b.v - a.v);
      let top = -Infinity;
      for (const r of ranked.slice(0, 2)) {
        const v = strictTotal(r.sc, C, set, R);
        if (v > top) top = v;
        if (v > bv) { bv = v; best = r.sc; }
        yield 1;
      }
      if (top > -Infinity) table.push({ K, v: top });
    }
    search.zoneTable.push({ name: C[x].label, table });
    if (best !== start) { search.best = best; search.bestEv = evaluatePlan(best, C, set, R); }
  }
};

/* ---- 月曜3食：備蓄＋月曜に集まる食材（期待値）で作れる最大の3品。月曜の朝〜昼・昼〜夜の5体も一緒に選ぶ ---- */
function fixMon(sched, C, team) {
  const t = team.map(c => C.indexOf(c));
  return sched.map((blk, b) => b < 2 ? t.slice() : blk);
}
// この編成で作れる、合計エナジー最大の3品（near＝1つ上の候補に足りない食材数）
function bestTriple(sim, set, R, E, order) {
  const caps = mealCapacities(sim.accPot, set);
  const have = [new Float64Array(KN), new Float64Array(KN), new Float64Array(KN)];
  for (let m = 0; m < 3; m++) for (let k = 0; k < KN; k++)
    have[m][k] = (m ? have[m - 1][k] : (set.stockVec ? set.stockVec[k] : 0)) + sim.supBy[m * KN + k];
  const stock = set.stockVec ? 0 : set.stockN;
  const short = (t) => {   // t品目まで作るのに必要な備蓄の超過分
    const cum = new Float64Array(KN), def = new Float64Array(KN);
    t.forEach((j, m) => { for (let k = 0; k < KN; k++) { cum[k] += R[j].need[k]; def[k] = Math.max(def[k], cum[k] - have[m][k]); } });
    return def.reduce((a, b) => a + b, 0) - stock;
  };
  const list = [0, 1, 2].map(m => order.filter(j => R[j].count <= caps[m]));
  if (list.some(l => !l.length)) return null;
  const mx = list.map(l => E[l[0]]);
  let best = null, v = 0, near = Infinity;
  for (const a of list[0]) {
    if (E[a] + mx[1] + mx[2] <= v) break;
    if (short([a]) > 1e-7) continue;
    for (const b of list[1]) {
      if (E[a] + E[b] + mx[2] <= v) break;
      if (short([a, b]) > 1e-7) continue;
      for (const c of list[2]) {
        const x = E[a] + E[b] + E[c];
        if (x <= v) break;
        const sh = short([a, b, c]);
        if (sh <= 1e-7) { v = x; best = [a, b, c]; break; }
        near = Math.min(near, sh);
      }
    }
  }
  return best && { v, near, names: best.map(j => R[j].jp) };
}
function monPlan(C, set, R) {
  const { Edish } = recipeEnergy(R, set);
  const order = R.map((r, j) => j).sort((a, b) => Edish[b] - Edish[a]);
  const size = Math.min(set.teamSize, C.length), seen = new Map();
  const score = team => {
    const key = team.slice().sort((a, b) => a - b).join();
    if (seen.has(key)) return seen.get(key);
    let r = null;
    if (teamOk(team, C) && pinOk(team, C)) {
      const sim = _simZ(Array.from({ length: 21 }, () => team), C, set, false);
      const t = bestTriple(sim, set, R, Edish, order);
      if (t) r = Object.assign(t, { team, e: sim.berryE + sim.skillE });
    }
    seen.set(key, r);
    return r;
  };
  const better = (a, b) => a && (!b || a.v > b.v || (a.v === b.v && (a.near < b.near - 0.5 || (Math.abs(a.near - b.near) <= 0.5 && a.e > b.e))));
  const ings = c => c.fr * c.ingList.reduce((s, x) => s + x[1], 0) / c.base0;
  const all = C.map((c, i) => i);
  const seeds = [
    all.slice().sort((a, b) => ings(C[b]) - ings(C[a])),
    all.slice().sort((a, b) => (C[b].isPot - C[a].isPot) || ings(C[b]) - ings(C[a])),
    all.slice().sort((a, b) => C[b].soloVal - C[a].soloVal)
  ];
  let best = null;
  for (const seed of seeds) {
    let cur = score(makeValidTeam(seed, C, size));
    let team = cur ? cur.team : makeValidTeam(seed, C, size);
    for (let pass = 0; pass < 8; pass++) {
      let next = cur;
      for (let q = 0; q < size; q++) for (const y of all) {
        if (team.includes(y)) continue;
        const t = team.slice(); t[q] = y;
        const r = score(t);
        if (better(r, next)) next = r;
      }
      if (next === cur) break;
      cur = next; team = next.team;
    }
    if (better(cur, best)) best = cur;
  }
  return best && { team: best.team.map(i => C[i]), names: best.names };
}
const _full = fullGen;
fullGen = function* (C, set, R, ...rest) { if (set.monday3) set.mon = monPlan(C, set, R); yield* _full(C, set, R, ...rest); };
const _both = bothGen;
bothGen = function* (C, set, R, ...rest) { if (set.monday3) set.mon = monPlan(C, set, R); yield* _both(C, set, R, ...rest); };
const _simZ = simulate;
simulate = (sched, C, set, track, opts) => {
  const h = set.monday3 && set.mon ? set.mon.team : null;
  if (!h) return _simZ(sched, C, set, track, opts);
  const C2 = C.concat(h.filter(x => !C.includes(x)));   // 絞り込み中の探索にも月曜の5体を含める
  return _simZ(fixMon(sched, C2, h), C2, set, track, opts);
};
// 月曜は食材を集めるため、鍋拡張役の途中交代はしない
const _targets = potTargets;
potTargets = (P, R, set) => { const t = _targets(P, R, set); if (set.monday3 && set.mon) t[1] = t[2] = Infinity; return t; };
const _build = buildTimeline;
buildTimeline = (sim, gs, caps, set, R) => {
  const T = _build(sim, gs, caps, set, R);
  const f = set.monday3 && set.mon ? set.mon.names.map(n => R.findIndex(r => r.jp === n)) : null;
  if (f && f.every(j => j >= 0)) {
    const P = new Array(21).fill(-1); f.forEach((j, m) => P[m] = j);
    if (tlEval(P, T).S <= T.stockN + 1e-7) {   // 材料がそろう場合だけ固定する
      T.fixed3 = f; T.allow0 = [f[0]];
      for (let m = 0; m < 3; m++) T.cand[m] = [f[m]];
    }
  }
  return T;
};
const _eval = tlEval;
tlEval = (P, T, detail) => {
  if (T.fixed3) for (let m = 0; m < 3; m++) P[m] = T.fixed3[m];
  return _eval(P, T, detail);
};
const _stock = stockGen;   // 備蓄計算は専用の「月曜朝の大型料理」を使うため対象外
stockGen = function* (C, set, ...rest) { set.monday3 = false; yield* _stock(C, set, ...rest); };

const _render = renderOptResult;
renderOptResult = (search, C, set, R, warnings, compact) => {
  if (set.monday3 && !set.mon) warnings.push("月曜3食モード：備蓄と月曜の食材で3食分を作れないため、適用していません。備蓄か持ち越しを増やしてください");
  if (set.monday3 && set.mon) {
    search.best = fixMon(search.best, C, set.mon.team);
    const caps = mealCapacities(simulate(search.best, C, set, false).accPot, set);
    warnings.push("月曜3食：" + set.mon.names.map((n, m) => {
      const r = R.find(x => x.jp === n);
      return `${"朝昼夜"[m]}：${r.label}（${r.count}個／鍋${Math.round(caps[m])}個）`;
    }).join("、"));
    warnings.push("月曜の朝〜昼・昼〜夜の編成：" + set.mon.team.map(c => c.label).join("、") + "。食材と鍋拡張は期待値のため、引きが悪いと作れない場合があります");
  }
  const z = simulate(search.best, C, set, false).zone;
  const txt = Object.entries(z).map(([t, v]) => `${t} +${v.toFixed(1)}%`).join("、");
  if (txt) warnings.push("週末時点のきのみゾーン（期待値）：" + txt);
  if (set.priority !== "cook") for (const z of search.zoneTable || []) {
    if (!z.table.length) continue;
    const top = Math.max(...z.table.map(r => r.v));
    const label = K => K === 0 ? "使わない" : `${DAY_NAMES[Math.floor((K - 1) / 3)]}の${BLOCK_LABELS[(K - 1) % 3]}まで`;
    warnings.push(`${z.name}の編成期間の比較（最良との差）：` + z.table.map(r => `${label(r.K)} ${r.v === top ? "★最良" : "−" + fmtE(top - r.v)}`).join("／"));
  }
  const out = _render(search, C, set, R, warnings, compact);
  if (!compact && lastOptPlan) {   // まとめ画像に使う情報を、結果と一緒に保存する
    const hours = simulate(search.best, C, set, false).onHours;
    const top = C.map((c, i) => ({ c, h: hours[i] })).filter(x => x.h > 0).sort((a, b) => b.h - a.h).slice(0, 5).map(x => x.c);
    const nick = c => !c.label || c.label.startsWith(c.name) ? c.name : `${c.name}(${c.label})`;
    const c = top[0], sv = c && savedPokemon.find(v => v.label === c.label);
    const nat = (list, v) => (list.find(x => x[0] === v) || [])[1] || "なし";
    const spec = c && sv ? [nick(c), `Lv${sv.lv}／スキルLv${sv.sl}／${sv.pat}`, `スキル：${c.skillType || "なし"}`,
      `性格↑：${nat(NATURES_UP, sv.nu)}`, `性格↓：${nat(NATURES_DOWN, sv.nd)}`,
      `食材：${[...new Set(c.ingList.map(x => `${ING_NAMES[x[0]]}×${x[1]}`))].join("・")}`, "サブスキル：",
      ...sv.subs.reduce((a, v, i) => { const t = `${SUB_LABELS[i]} ${v}`; if (i % 2) a[a.length - 1] += `／${t}`; else a.push(t); return a; }, [])] : [];
    lastOptPlan.info = { stage: set.stage, camp: set.camp, members: top.map(nick), spec };
    saveResult(lastOptHtml, RESULT_KEY, lastOptPlan);
  }
  const el = document.getElementById("optResult");
  if (!compact && el) el.innerHTML = el.innerHTML.replace("・きのみゾーンを含む", "を含む");
  return out;
};

/* ---- 画面 ---- */
const panel = document.querySelector("#tab_cond .pks-panel");
panel.insertAdjacentHTML("beforeend", `<div style="display:flex;align-items:center;justify-content:space-between;margin-top:14px;">
  <div><div style="font-size:13px;font-weight:700;">月曜3食は最強料理を確定で作る</div>
  <div style="font-size:11px;color:var(--pks-text-dim);">週末備蓄＋月曜に集まる食材で作れる最大の3食を選び、月曜の編成も合わせて決めます</div></div>
  <div class="pks-toggle-wrap${st.monday3 ? " on" : ""}" id="m3Toggle"><div class="pks-toggle"></div></div></div>`);
const m3 = document.getElementById("m3Toggle");
m3.onclick = () => { st.monday3 = !st.monday3; m3.classList.toggle("on", st.monday3); save(); };
document.getElementById("enCarryCC").closest(".field").insertAdjacentHTML("afterend",
  `<div class="pks-row2"><div class="field"><label for="zType">きのみゾーン：タイプ</label><div class="pks-sw"><select id="zType">${TYPES.map(t => `<option>${t}</option>`).join("")}</select></div></div>
   <div class="field"><label for="zVal">持ち越す倍率（％・最大24）</label><input type="number" id="zVal" min="0" max="24" step="0.1" inputmode="decimal"></div></div>`);
const zt = document.getElementById("zType"), zv = document.getElementById("zVal");
zt.value = st.type; zv.value = st.zone;
zt.onchange = () => { st.type = zt.value; save(); };
zv.oninput = () => { st.zone = zv.value; save(); };
document.getElementById("verStamp").textContent = "ver. 2026-12-29 エナジー最適化ツール v8.5";
if (ENERGY && pokemonDB.length) renderUnsupportedSkills();
// 説明タブ：古い注意書きを直し、追加内容を記載する
const oldNote = [...document.querySelectorAll("#tab_info div")].find(d => !d.children.length && d.textContent.trim().startsWith("※ ゆびをふる"));
if (oldNote) {
  oldNote.textContent = oldNote.textContent.replace("・きのみゾーン（サイコブレイク・ミュウツー）", "");
  oldNote.insertAdjacentHTML("afterend", `<div style="margin:10px 0;"><div style="font-weight:800;color:var(--pks-star-soft);">🆕 v8.5の追加内容</div>
  ・ きのみゾーン（ミュウツー）に対応しました。スキル発動ごとに、エスパータイプのきのみエナジーが上がります（Lv1〜6で0.6／0.8／1.0／1.2／1.6／2.0％、上限24％）。固定エナジーも加算します<br>
  ・ 日曜からの持ち越しに、きのみゾーンのタイプと倍率を追加しました<br>
  ・ ミュウツーの編成期間を、月曜の朝〜昼から1区切りずつ伸ばして比較し、結果に表示します（料理優先モードでは非表示）<br>
  ・ 「月曜3食は最強料理を確定で作る」モードを追加しました。週末備蓄＋月曜に集まる食材で作れる最大の3食と、月曜の編成を選びます。食材と鍋拡張は期待値のため、発動しないと作れない場合があります（備蓄計算には適用しません）</div>`);
}
// 候補ポケモン一覧：タイプ色＋とくいの絵文字アイコンを付け、名前と詳細を2段にする
const TCOL = "#9a9a8a #e8663c #4c8fe0 #e5b800 #55a84a #5cc3cf #c9503f #9d55b5 #b98d4a #7f9fe0 #e8608e #8ea52a #a99a5c #6c5a9e #5a64d6 #6a554c #6f97a8 #e88bc0".split(" ");
const SPEC = { "きのみ": "🍒", "食材": "🍳", "スキル": "⚡" };
function decorate() {
  document.querySelectorAll("#candList .pks-cand").forEach((row, n) => {
    const sv = savedPokemon[n], p = sv && pokemonDB.find(x => x.name === sv.p), label = row.querySelector("label");
    if (!p || !label || label.querySelector(".pks-ico")) return;
    const text = document.createElement("div");
    text.style.cssText = "flex:1;min-width:0;";
    [...label.children].slice(1).forEach(el => text.appendChild(el));
    const small = text.querySelector("small");
    if (small) { small.style.cssText = "display:block;margin:2px 0 0;"; small.textContent = `${p.type}｜${small.textContent}`; }
    const ico = document.createElement("span");
    ico.className = "pks-ico";
    ico.textContent = SPEC[p.category] || "⭐";
    ico.style.cssText = `width:42px;height:42px;flex-shrink:0;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:20px;background:${TCOL[TYPES.indexOf(p.type)] || "#777"};border:2px solid rgba(255,255,255,0.35);`;
    label.append(ico, text);
  });
}
const _cands = renderCandidateList;
renderCandidateList = () => { _cands(); decorate(); };
decorate();
let specSel = "";   // とくいの絞り込み
// 検索欄：ひらがな・カタカナどちらでも絞り込める
const kana = t => String(t).trim().replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96));
const searchBox = (id, hint) => `<input type="text" id="${id}" placeholder="${hint}" autocomplete="off" style="margin-bottom:8px;">`;
document.getElementById("candList").insertAdjacentHTML("beforebegin", searchBox("candSearch", "🔍 候補を検索（例：ミュウ）"));
const candQ = document.getElementById("candSearch");
function filterCands() {
  const q = kana(candQ.value);
  document.querySelectorAll("#candList .pks-cand").forEach((row, n) => {
    const sv = savedPokemon[n];
    if (!sv) return;
    const cat = pokemonDB.find(x => x.name === sv.p)?.category;
    row.style.display = kana(sv.p + " " + sv.label).includes(q) && (!specSel || cat === specSel) ? "" : "none";
  });
}
candQ.oninput = filterCands;
const _decorated = renderCandidateList;
renderCandidateList = () => { _decorated(); filterCands(); };
// 追加フォームのポケモン選択欄の絞り込み
function fillSpecies(q) {
  const sel = document.getElementById("newcard_p");
  const list = pokemonDB.filter(p => kana(p.name).includes(kana(q)));
  if (!sel || !list.length) return;
  const cur = sel.value;
  sel.innerHTML = [...new Set(list.map(p => p.type))].sort().map(t =>
    `<optgroup label="${esc(t)}">${list.filter(p => p.type === t).map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join("")}</optgroup>`).join("");
  // 名前が完全一致するものを優先して選ぶ
  sel.value = list.some(p => p.name === cur) && !q ? cur : (list.find(p => kana(p.name) === kana(q)) || list[0]).name;
  if (sel.value !== cur) _change("newcard");
}
function addSpeciesSearch() {
  const sel = document.getElementById("newcard_p");
  if (!sel || document.getElementById("speciesSearch")) return;
  sel.closest(".pks-sw").insertAdjacentHTML("beforebegin", searchBox("speciesSearch", "🔍 ポケモン名で絞り込み"));
  document.getElementById("speciesSearch").oninput = e => fillSpecies(e.target.value);
}
const _change = onPokemonChange;
onPokemonChange = pre => { _change(pre); addSpeciesSearch(); };
const _applyData = applyPokemonData;
applyPokemonData = (pre, data) => {
  const box = document.getElementById("speciesSearch");
  if (pre === "newcard" && box && box.value) { box.value = ""; fillSpecies(""); }
  return _applyData(pre, data);
};
addSpeciesSearch();
filterCands();
// とくい別の表示フィルター
candQ.insertAdjacentHTML("afterend", `<div id="specBar" style="display:flex;gap:4px;margin-bottom:8px;">${[["", "すべて"], ["きのみ", "🍒きのみ"], ["食材", "🍳食材"], ["スキル", "⚡スキル"], ["オール", "⭐オール"]]
  .map(([v, l]) => `<button type="button" class="pks-tabbtn${v ? "" : " spec-on"}" data-spec="${v}">${l}</button>`).join("")}</div>`);
const specBtns = [...document.querySelectorAll("#specBar button")];
const paint = () => specBtns.forEach(b => {
  const on = b.dataset.spec === specSel;
  b.style.background = on ? "var(--pks-star)" : "";
  b.style.color = on ? "#2a1f4d" : "";
});
specBtns.forEach(b => b.onclick = () => { specSel = b.dataset.spec; paint(); filterCands(); });
paint();
filterCands();

// ④実績：累計エナジーの計画と実績のグラフ
function drawChart() {
  const w = activeWeek(), tbl = document.getElementById("dailyTbl");
  if (!w || !tbl) return;
  let box = document.getElementById("weekChart");
  if (!box) { tbl.parentElement.insertAdjacentHTML("beforebegin", `<div id="weekChart" style="margin-bottom:8px;"></div>`); box = document.getElementById("weekChart"); }
  let sum = 0;
  const plan = w.plan.dayTot.map(v => sum += v);
  const act = DAY_NAMES.map((_, d) => { const v = w.actual.act[d]; return v === "" || v == null || !Number.isFinite(Number(v)) ? null : Number(v); });
  const max = Math.max(1, ...plan, ...act.filter(v => v !== null));
  const X = d => 44 + d * 46, Y = v => 160 - v / max * 140;
  const line = (vals, color, dash) => {
    const pts = vals.map((v, d) => v === null ? null : [X(d), Y(v)]).filter(Boolean);
    return `<polyline points="${pts.join(" ")}" fill="none" stroke="${color}" stroke-width="2.5" ${dash}/>` + pts.map(p => `<circle cx="${p[0]}" cy="${p[1]}" r="3.5" fill="${color}"/>`).join("");
  };
  const txt = (x, y, t, a) => `<text x="${x}" y="${y}" font-size="10" fill="#9b8fc2" text-anchor="${a}">${t}</text>`;
  const short = v => v >= 10000 ? Math.round(v / 10000).toLocaleString("ja-JP") + "万" : fmtE(v);
  const last = act.reduce((r, v, d) => v === null ? r : d, -1);
  box.innerHTML = `<div style="font-size:11px;"><span style="color:#ffd166;">- - 計画（累計）</span>　<span style="color:#7fd9a8;">━ 実績（累計）</span></div>
    <svg viewBox="0 0 340 180" style="width:100%;max-width:520px;display:block;">
    ${[0, 0.5, 1].map(r => `<line x1="40" x2="326" y1="${Y(max * r)}" y2="${Y(max * r)}" stroke="rgba(169,142,232,0.2)"/>` + txt(37, Y(max * r) + 3, short(max * r), "end")).join("")}
    ${DAY_NAMES.map((n, d) => txt(X(d), 175, n, "middle")).join("")}
    ${line(plan, "#ffd166", 'stroke-dasharray="5 4"')}${line(act, "#7fd9a8", "")}</svg>
    ${last >= 0 && plan[last] > 0 ? `<div style="font-size:12px;">${DAY_NAMES[last]}曜時点：計画の${(act[last] / plan[last] * 100).toFixed(1)}%（差 ${act[last] >= plan[last] ? "+" : ""}${fmtE(act[last] - plan[last])}）</div>` : ""}`;
}
const _syncAct = syncActuals;
syncActuals = () => { _syncAct(); drawChart(); };
drawChart();
// 結果：折りたたみ・曜日タブ・X投稿（まとめ画像つき）
const res = document.getElementById("optResult");
const btn = (t, f, cls = "pks-tabbtn") => { const b = document.createElement("button"); b.type = "button"; b.className = cls; b.textContent = t; b.onclick = f; return b; };
function dayTabs(grid) {
  const cards = [...grid.children], bar = document.createElement("div");
  bar.style.cssText = "display:flex;gap:3px;margin-bottom:4px;";
  const show = d => {
    cards.forEach((c, i) => c.style.display = d < 0 || i === d ? "" : "none");
    [...bar.children].forEach((b, i) => { const on = i === (d < 0 ? 7 : d); b.style.background = on ? "var(--pks-star)" : ""; b.style.color = on ? "#2a1f4d" : ""; });
  };
  [...DAY_NAMES, "全部"].forEach((n, i) => bar.appendChild(btn(n, () => show(i < 7 ? i : -1))));
  grid.before(bar); show(0);
}
function drawCard(panel) {
  const cv = document.createElement("canvas"); cv.width = 1200; cv.height = 675;
  const g = cv.getContext("2d"), info = lastOptPlan.info || { members: [], spec: [] };
  const text = (t, x, y, size, color, align = "left", max) => { g.font = `900 ${size}px 'Zen Maru Gothic', sans-serif`; g.fillStyle = color; g.textAlign = align; g.fillText(t, x, y, max); };
  g.fillStyle = "#1d1638"; g.fillRect(0, 0, 1200, 675);
  text("⚡ ポケスリ エナジー最適化の結果", 40, 60, 36, "#ffe9b0");
  text(info.stage === undefined ? "再計算すると詳細が表示されます" : `挑戦ステージ：${info.stage}　｜　キャンチケ：${info.camp ? "あり" : "なし"}`, 40, 108, 26, "#ece6fa", "left", 1120);
  text("週間エナジー（予測）", 40, 165, 24, "#9b8fc2");
  text(fmtE(lastOptPlan.total), 40, 248, 82, "#7fd9a8", "left", 580);
  [...panel.querySelectorAll(".pks-pb-row")].slice(0, 4).forEach((r, i) => {
    text(r.children[0].textContent, 680, 162 + i * 34, 22, "#9b8fc2");
    text(r.children[1].textContent, 1160, 162 + i * 34, 24, "#ece6fa", "right");
  });
  const max = Math.max(1, ...lastOptPlan.dayTot);
  lastOptPlan.dayTot.forEach((v, d) => {   // 細めの棒グラフ
    const h = v / max * 180, x = 45 + d * 52;
    g.fillStyle = "#a98ee8"; g.fillRect(x, 550 - h, 24, h);
    text(DAY_NAMES[d], x + 12, 578, 20, "#ece6fa", "center");
    text((v / 10000).toFixed(0) + "万", x + 12, 542 - h, 16, "#ffd166", "center", 50);
  });
  text("主なメンバー", 430, 335, 24, "#ffd166");
  info.members.forEach((n, i) => text(n, 430, 378 + i * 42, 23, "#ece6fa", "left", 340));
  text("一番長く編成", 800, 335, 24, "#ffd166");
  info.spec.forEach((t, i) => text(t, 800, 366 + i * 26, i ? 18 : 22, i ? "#ece6fa" : "#7fd9a8", "left", 370));
  const cnt = new Map();
  lastOptPlan.meals.forEach(m => { if (m) cnt.set(m.label, (cnt.get(m.label) || 0) + 1); });
  const made = [...cnt.values()].reduce((a, b) => a + b, 0);
  text(`料理作成数：${made}/21食`, 40, 620, 26, "#ffd166");
  text([...cnt].sort((a, b) => b[1] - a[1]).map(([n, c]) => `${n}×${c}`).join("・"), 340, 620, 20, "#ece6fa", "left", 820);
  text("simulator.tofumentalpapa.com", 1160, 660, 20, "#9b8fc2", "right");
  return cv.toDataURL("image/png");
}
function share(panel, box) {
  const url = drawCard(panel);
  const msg = `ポケスリの編成を最適化⚡\n週間エナジー予測 ${fmtE(lastOptPlan.total)}\nhttps://simulator.tofumentalpapa.com/optimizer.html\n#ポケスリ #ポケモンスリープ`;
  box.innerHTML = `<img src="${url}" alt="まとめ画像" style="width:100%;border-radius:10px;margin-top:8px;"><p class="pks-note">画像は長押しで保存できます。</p>`;
  const bytes = Uint8Array.from(atob(url.split(",")[1]), c => c.charCodeAt(0));
  const file = new File([bytes], "pokesleep_result.png", { type: "image/png" });
  if (navigator.canShare?.({ files: [file] })) navigator.share({ files: [file], text: msg }).catch(() => {});
  else window.open("https://twitter.com/intent/tweet?text=" + encodeURIComponent(msg), "_blank");
}
function fold() {
  const panel = res.querySelector(":scope > .pks-panel");
  if (!panel || panel.dataset.folded) return;
  panel.dataset.folded = "1";
  if (lastOptPlan) {
    const box = document.createElement("div"), b = btn("𝕏 まとめ画像をつけて投稿", () => share(panel, box), "pks-btn-secondary");
    panel.querySelector(".pks-surplus")?.after(b, box);
  }
  const notes = panel.lastElementChild;
  if (notes?.classList.contains("pks-extra-item")) notes.insertAdjacentHTML("beforebegin", `<div class="pks-result-section-title">注意書き</div>`);
  [...panel.querySelectorAll(":scope > .pks-result-section-title")].forEach(title => {
    const d = document.createElement("details"), sum = document.createElement("summary");
    d.className = "pks-details"; sum.textContent = title.textContent; d.appendChild(sum);
    d.open = title.textContent.includes("編成と献立");
    while (title.nextElementSibling && !title.nextElementSibling.classList.contains("pks-result-section-title")) d.appendChild(title.nextElementSibling);
    title.replaceWith(d);
  });
  const grid = panel.querySelector(".pks-sched-grid");
  if (grid) dayTabs(grid);
}
new MutationObserver(fold).observe(res, { childList: true });
fold();
})();
