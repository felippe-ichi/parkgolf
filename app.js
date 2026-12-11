const STANDALONE = true;
"use strict";
/* Ambiente: produção ("") ou outro nome (ex.: "teste"). Separa os dados guardados no navegador e a pasta do Drive. */
const AMB = String(((typeof window !== "undefined" && window.PG_CONFIG) || {}).ambiente || "").replace(/[^a-z0-9-]/gi, "");
const SUF = AMB ? "-" + AMB : "";
const PGM = "pgmeta" + SUF + ":";
/* ============ Utilitários ============ */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => Array.from(el.querySelectorAll(s));
const esc = v => String(v ?? "").replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const norm = s => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/\s+/g, " ").trim();
const normCode = s => String(s ?? "").toUpperCase().replace(/\s+/g, "").trim();
const keyFromCode = s => normCode(s).replace(/[^A-Z0-9_-]/g, "");
const rnd = n => { const a = new Uint32Array(1); crypto.getRandomValues(a); return a[0] % n; };
const shuffle = arr => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = rnd(i + 1); [a[i], a[j]] = [a[j], a[i]]; } return a; };
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmtDate = iso => { if (!iso) return ""; const [y, m, d] = iso.split("-"); return `${d}/${m}/${y}`; };
const fmtDateLong = iso => { if (!iso) return ""; const d = new Date(iso + "T12:00:00"); return d.toLocaleDateString("pt-BR", { day: "numeric", month: "long", year: "numeric" }); };
const plural = (n, s, p) => `${n} ${n === 1 ? s : (p || s + "s")}`;
const byName = (a, b) => (norm(a.nome) + " " + norm(a.sobrenome)).localeCompare(norm(b.nome) + " " + norm(b.sobrenome), "pt-BR");
let toastT;
function toast(msg) { let t = $(".toast"); if (!t) { t = document.createElement("div"); t.className = "toast"; t.setAttribute("role", "status"); document.body.appendChild(t); } t.textContent = msg; t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, 3200); }

/* ============ Armazenamento (db do artefato ou navegador) ============ */
const Store = {
  mode: "carregando", db: null, q: {}, local: {}, listeners: {},
  async init() {
    let db = null;
    try { if (window.hostApp && typeof window.hostApp.use === "function") db = await window.hostApp.use("db"); } catch (e) { db = null; }
    if (typeof STANDALONE !== "undefined" && STANDALONE) db = null;
    if (db) { this.db = db; this.mode = "db"; }
    else { this.mode = "local"; await this._carregarLocal(); }
  },
  /* Modo local: dados em memória, gravados no banco do navegador (IndexedDB, centenas de MB).
     Na primeira abertura, traz o que estava no armazenamento antigo (localStorage, ~5 MB). */
  mem: {}, idb: null, idbOk: false, pendentes: 0,
  _idbAbrir() { return new Promise((res, rej) => { const r = indexedDB.open("pg-dados" + SUF, 1); r.onupgradeneeded = () => r.result.createObjectStore("docs"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); },
  async _carregarLocal() {
    try {
      this.idb = await this._idbAbrir();
      const tudo = await new Promise((res, rej) => { const out = {}; const rq = this.idb.transaction("docs").objectStore("docs").openCursor(); rq.onsuccess = () => { const cur = rq.result; if (cur) { out[cur.key] = cur.value; cur.continue(); } else res(out); }; rq.onerror = () => rej(rq.error); });
      this.mem = tudo; this.idbOk = true;
      /* Migração do armazenamento antigo */
      const antigos = []; if (!AMB) try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("pg:")) antigos.push(k); } } catch (e) { }
      if (antigos.length) {
        if (!Object.keys(this.mem).length) antigos.forEach(k => { try { this.mem[k.slice(3)] = JSON.parse(localStorage.getItem(k)); } catch (e) { } });
        await this._gravarVarios(Object.entries(this.mem).filter(([p]) => antigos.includes("pg:" + p)));
        antigos.forEach(k => { try { localStorage.removeItem(k); } catch (e) { } });
      }
    } catch (e) {
      console.error(e); this.idbOk = false;
      try { for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); if (k.startsWith("pg:")) this.mem[k.slice(3)] = JSON.parse(localStorage.getItem(k)); } } catch (e2) { }
    }
  },
  _gravarVarios(pares, limpar) {
    if (!this.idbOk) { pares.forEach(([p, v]) => { try { if (v === null) localStorage.removeItem("pg:" + p); else localStorage.setItem("pg:" + p, JSON.stringify(v)); } catch (e) { } }); return Promise.resolve(); }
    this.pendentes++;
    return new Promise(res => {
      const tx = this.idb.transaction("docs", "readwrite"); const os = tx.objectStore("docs");
      if (limpar) os.clear();
      pares.forEach(([p, v]) => { if (v === null || v === undefined) os.delete(p); else os.put(v, p); });
      tx.oncomplete = () => { this.pendentes--; res(); };
      tx.onerror = tx.onabort = () => { this.pendentes--; console.error(tx.error); if (typeof toast === "function") toast("Não foi possível gravar no navegador. Salve uma cópia dos dados."); res(); };
    });
  },
  /* Troca todos os dados (usado ao abrir um arquivo de dados) */
  async substituirTudo(docs) { this.mem = JSON.parse(JSON.stringify(docs)); await this._gravarVarios(Object.entries(this.mem), true); },
  _lsGet(path) { return this.mem[path] ?? null; },
  _lsSet(path, v) {
    if (v === null) delete this.mem[path]; else this.mem[path] = v;
    if (path !== "config/app") { try { localStorage.setItem(PGM + "alterado", String(Math.max(Date.now(), (+localStorage.getItem(PGM + "salvo") || 0) + 1))); } catch (e) { } if (typeof aoAlterarLocal === "function") aoAlterarLocal(); }
    this._gravarVarios([[path, v]]);
  },
  _emit(path) {
    (this.listeners[path] || []).forEach(cb => cb(this._lsGet(path)));
    const col = path.split("/").slice(0, -1).join("/");
    (this.listeners["col:" + col] || []).forEach(cb => cb(this._colLocal(col)));
  },
  _colLocal(col) {
    return Object.keys(this.mem).filter(p => p.startsWith(col + "/") && !p.slice(col.length + 1).includes("/") && this.mem[p]).map(p => ({ id: p.slice(col.length + 1), ...this.mem[p] }));
  },
  watchDoc(path, cb, onErr) {
    if (this.mode === "db") {
      return this.db.doc(path).onSnapshot(s => cb(s.exists ? s.data() : null, s.metadata), e => onErr && onErr(e));
    }
    (this.listeners[path] = this.listeners[path] || []).push(cb);
    setTimeout(() => cb(this._lsGet(path), { fromCache: false }), 0);
    return () => { this.listeners[path] = (this.listeners[path] || []).filter(f => f !== cb); };
  },
  watchCol(col, cb, onErr) {
    if (this.mode === "db") {
      return this.db.collection(col).onSnapshot(qs => cb(qs.docs.map(d => ({ id: d.id, ...d.data() })), qs.metadata), e => onErr && onErr(e));
    }
    (this.listeners["col:" + col] = this.listeners["col:" + col] || []).push(cb);
    setTimeout(() => cb(this._colLocal(col), { fromCache: false }), 0);
    return () => { };
  },
  _enqueue(path, op) {
    const run = async () => {
      try { return await op(); }
      catch (e) {
        if (e && e.code === "unavailable") { await new Promise(r => setTimeout(r, 400 + Math.random() * 600)); return op(); }
        throw e;
      }
    };
    const p = (this.q[path] || Promise.resolve()).then(run, run);
    this.q[path] = p.catch(() => { });
    return p.catch(e => { reportStoreError(e); throw e; });
  },
  set(path, data) {
    if (this.mode === "db") return this._enqueue(path, () => this.db.doc(path).set(data));
    this._lsSet(path, JSON.parse(JSON.stringify(data))); this._emit(path); return Promise.resolve();
  },
  update(path, patch) {
    if (this.mode === "db") return this._enqueue(path, () => this.db.doc(path).update(patch));
    const cur = this._lsGet(path) || {}; this._lsSet(path, deepMerge(cur, JSON.parse(JSON.stringify(patch)))); this._emit(path); return Promise.resolve();
  },
  del(path) {
    if (this.mode === "db") return this._enqueue(path, () => this.db.doc(path).delete());
    this._lsSet(path, null); this._emit(path); return Promise.resolve();
  }
};
function deepMerge(a, b) {
  const out = Array.isArray(a) ? a.slice() : { ...a };
  for (const k of Object.keys(b)) {
    const v = b[k];
    if (v && typeof v === "object" && !Array.isArray(v) && out[k] && typeof out[k] === "object" && !Array.isArray(out[k])) out[k] = deepMerge(out[k], v);
    else out[k] = v;
  }
  return out;
}
function reportStoreError(e) {
  const code = e && e.code;
  if (code === "quota_exceeded") toast("O espaço de dados deste app está cheio. Exclua torneios antigos para liberar espaço.");
  else if (code === "invalid_argument") toast("Você não tem permissão para alterar estes dados, ou os dados ficaram grandes demais.");
  else if (code === "resource_exhausted") toast("Muitas alterações em pouco tempo. Aguarde alguns segundos e tente de novo.");
  else toast("Não foi possível salvar agora. Verifique a conexão e tente de novo.");
}

/* ============ Regras do torneio ============ */
const CAMPOS_TODOS = ["A", "B", "C", "D", "E", "F"];
function novoTorneio(base) {
  const hoje = new Date().toISOString().slice(0, 10);
  return Object.assign({
    nome: "Novo torneio", dias: 1, datas: [hoje, ""], porGrupo: 4, campos: ["A", "B", "C", "D"], buracos: 9,
    categorias: { M: [{ nome: "M1", min: 0 }, { nome: "M2", min: 70 }, { nome: "M3", min: 80 }], F: [{ nome: "F1", min: 0 }, { nome: "F2", min: 70 }, { nome: "F3", min: 80 }] },
    formato: "soma", premiados: 5, regraIdade: "ano", evitarCidade: false, exigirFederado: true,
    inscritos: [], grupos: [], sorteadoEm: null, criadoEm: new Date().toISOString()
  }, base || {});
}
/* Idade para a categoria. Regra do torneio (t.regraIdade):
   "ano"  = idade que o jogador completa no ano do torneio (ano do torneio − ano de nascimento);
   "data" = idade completa na data do torneio (1º dia), contando se já fez aniversário. */
function idadeNoTorneio(p, t) {
  if (!p || !p.nascimento) return null;
  const [y, m, d] = String(p.nascimento).split("-").map(Number);
  const ref = t && t.datas && t.datas[0] ? t.datas[0] : new Date().toISOString().slice(0, 10);
  const [ty, tm, td] = ref.split("-").map(Number);
  let a = ty - y;
  if (t && t.regraIdade === "data" && m && d && (tm < m || (tm === m && td < d))) a--;
  return (isNaN(a) || a < 0 || a > 110) ? null : a;
}
function categoriaDe(p, t) {
  const idade = idadeNoTorneio(p, t);
  if (idade === null || !t || !t.categorias) return "";
  const lista = (t.categorias[p.genero] || []).slice().sort((a, b) => b.min - a.min);
  for (const c of lista) if (idade >= (+c.min || 0)) return c.nome;
  return "";
}
function todasCategorias(t) {
  if (!t || !t.categorias) return [];
  const out = [];
  ["M", "F"].forEach(g => (t.categorias[g] || []).slice().sort((a, b) => b.min - a.min).forEach(c => out.push({ ...c, genero: g })));
  return out;
}
const MIN_GRUPO = 3;
/* Quantidade de grupos: o mais próximo do tamanho escolhido, sem nunca ter grupo com menos de 3 */
function nGrupos(N, porGrupo) {
  if (N <= 0) return 0;
  const alvo = +porGrupo === 3 ? Math.floor(N / 3) : Math.ceil(N / (+porGrupo || 4));
  return Math.max(1, Math.min(alvo, Math.floor(N / MIN_GRUPO)));
}
/* Escolhe m posições espalhadas entre n, com um deslocamento (fase) para variar entre campos */
function espalhar(n, m, fase) {
  const out = []; const usado = new Set();
  for (let i = 0; i < m; i++) {
    let v = Math.floor((i + 0.5 + (fase || 0)) * n / m) % n;
    while (usado.has(v)) v = (v + 1) % n;
    usado.add(v); out.push(v);
  }
  return out.sort((a, b) => a - b);
}
/* Ordem de ocupação dos buracos, como na planilha original: sempre começa no A1,
   alterna buracos dentro do campo (A1, A3, A5…; B2, B4, B6…) e reveza entre os campos
   (A1, B2, C1, D2, A3, B4…), para distribuir de forma igual entre todos eles. */
function ordemBuracos(campos, H) {
  const porCampo = campos.map((_, ci) => { const imp = [], par = []; for (let h = 1; h <= H; h++) (h % 2 ? imp : par).push(h); return ci % 2 === 0 ? imp.concat(par) : par.concat(imp); });
  const out = []; for (let i = 0; i < H; i++) campos.forEach((c, ci) => out.push({ campo: c, buraco: porCampo[ci][i] }));
  return out;
}
/* Distribui G grupos: 1 por buraco seguindo a ordem acima; se houver mais grupos que buracos,
   os que sobram vão para os buracos na mesma ordem (A1, B2, C1, D2…), repartidos entre os campos. */
function distribuirBuracos(G, campos, H) {
  const C = campos.length, P = C * H;
  const base = Math.floor(G / P), resto = G % P;
  const cont = {}; campos.forEach(c => { for (let h = 1; h <= H; h++) cont[c + "|" + h] = base; });
  ordemBuracos(campos, H).slice(0, resto).forEach(o => { cont[o.campo + "|" + o.buraco] += 1; });
  const slots = [];
  campos.forEach(cp => { for (let h = 1; h <= H; h++) for (let k = 1; k <= cont[cp + "|" + h]; k++) slots.push({ campo: cp, buraco: h, ordem: k, id: `${cp}${h}-${k}` }); });
  return slots;
}
/* Hole in one: aceita vários no mesmo campo ("A2, B5", "A2 B5", "A2/C7") e devolve a lista */
/* Hole in one no formato do buraco: campo e número, como "A-1". Vários: "A-1, B-5".
   Aceita também "A1" e "a 1", e devolve tudo no formato "A-1". */
function analisarHIO(v, t) {
  const s = String(v ?? "").trim(); if (!s) return { validos: [], invalidos: [] };
  const campos = t && t.campos ? t.campos : CAMPOS_TODOS; const H = t ? (+t.buracos || 9) : 18;
  const tokens = s.toUpperCase().replace(/\s+E\s+/g, ",").replace(/([A-Z])\s*-?\s*(\d)/g, "$1-$2").split(/[\s,;\/+]+/).filter(Boolean);
  const validos = [], invalidos = [];
  tokens.forEach(tk => { const m = tk.match(/^([A-Z])-(\d{1,2})$/); if (m && campos.includes(m[1]) && +m[2] >= 1 && +m[2] <= H) validos.push(`${m[1]}-${+m[2]}`); else invalidos.push(tk); });
  return { validos, invalidos };
}
function listaHIO(v, t) { return analisarHIO(v, t).validos; }
function snap(p) { return { codigo: p.codigo, nome: p.nome, sobrenome: p.sobrenome, genero: p.genero, cidade: p.cidade, nascimento: p.nascimento }; }
/* ===== Duas sedes (cidades) =====
   Os grupos são divididos em duas turmas. A turma 1 joga o 1º dia na sede 1 e o 2º dia na sede 2;
   a turma 2 faz o inverso. Cada grupo sai do mesmo buraco nos dois dias. */
function multiSede(t) { return !!(t && t.multiSede && Array.isArray(t.sedes) && t.sedes.length === 2); }
function nomeSede(t, i) { return (t && t.sedes && t.sedes[i] && String(t.sedes[i].nome || "").trim()) || `Sede ${i + 1}`; }
function sedeIdx(t, g, d) { return ((((g && g.turma) || 1) - 1) + (d - 1)) % 2; }
function sedeDe(t, g, d) { return multiSede(t) ? nomeSede(t, sedeIdx(t, g, d)) : ""; }
function rotulo(id) { return String(id ?? "").replace(/^\d+:/, ""); }
function idGrupo(turma, campo, buraco, ordem) { return `${turma ? turma + ":" : ""}${campo}${buraco}-${ordem}`; }
function sortearGrupos(t, players) {
  const lista = (t.inscritos || []).map(k => players[k] ? { ...players[k], key: k } : null).filter(Boolean);
  const N = lista.length; const G = nGrupos(N, t.porGrupo);
  if (!G) return { grupos: [], semLider: 0 };
  const base = Math.floor(N / G), extra = N % G;
  const caps = shuffle(Array.from({ length: G }, (_, i) => base + (i < extra ? 1 : 0)));
  const grupos = caps.map(cap => ({ cap, jog: [] }));
  const lideres = shuffle(lista.filter(p => p.lider));
  let outros = lista.filter(p => !p.lider);
  lideres.forEach((p, i) => { if (i < G) grupos[i].jog.push({ key: p.key, lider: true, snap: snap(p) }); else outros.push(p); });
  outros = shuffle(outros);
  for (const p of outros) {
    let cand = grupos.filter(g => g.jog.length < g.cap);
    if (!cand.length) cand = grupos;
    if (t.evitarCidade) {
      const cidadeN = norm(p.cidade);
      const score = g => g.jog.filter(j => norm((players[j.key] || j.snap).cidade) === cidadeN).length;
      const min = Math.min(...cand.map(score));
      cand = cand.filter(g => score(g) === min);
    }
    const ratio = g => g.jog.length / g.cap; const minR = Math.min(...cand.map(ratio));
    cand = cand.filter(g => ratio(g) === minR);
    cand[rnd(cand.length)].jog.push({ key: p.key, lider: false, snap: snap(p) });
  }
  const ordem = shuffle(grupos); let out;
  if (multiSede(t)) {
    const n1 = Math.ceil(G / 2); out = [];
    [[1, ordem.slice(0, n1)], [2, ordem.slice(n1)]].forEach(([tm, lst]) => {
      distribuirBuracos(lst.length, t.campos, +t.buracos || 9).forEach((s, i) => out.push({ ...s, turma: tm, id: idGrupo(tm, s.campo, s.buraco, s.ordem), jogadores: ordenarGrupo(lst[i].jog) }));
    });
  } else {
    const slots = distribuirBuracos(G, t.campos, +t.buracos || 9);
    out = slots.map((s, i) => ({ ...s, jogadores: ordenarGrupo(ordem[i].jog) }));
  }
  return { grupos: out, semLider: out.filter(g => !g.jogadores.some(j => j.lider)).length };
}
function ordenarGrupo(jog) { return jog.slice().sort((a, b) => (b.lider ? 1 : 0) - (a.lider ? 1 : 0)); }
function ordenarGruposLista(gs) { return gs.slice().sort((a, b) => ((a.turma || 0) - (b.turma || 0)) || a.campo.localeCompare(b.campo) || a.buraco - b.buraco || a.ordem - b.ordem); }
/* Próximo buraco para um grupo novo: o menos ocupado, seguindo a mesma ordem (A1, B2, C1, D2…) */
function proximoSlot(gs, campos, H, turma) {
  if (turma) gs = gs.filter(g => (g.turma || 1) === turma);
  const cont = {};
  gs.forEach(g => { const k = g.campo + "|" + g.buraco; cont[k] = Math.max(cont[k] || 0, g.ordem); });
  const ord = ordemBuracos(campos, H).map(o => ({ ...o, n: cont[o.campo + "|" + o.buraco] || 0 }));
  const minN = Math.min(...ord.map(o => o.n)); const s = ord.find(o => o.n === minN);
  return { campo: s.campo, buraco: s.buraco, ordem: s.n + 1, id: idGrupo(turma, s.campo, s.buraco, s.n + 1), ...(turma ? { turma } : {}) };
}
/* Coloca um jogador no grupo mais vazio (evitando a mesma cidade, se pedido) */
function encaixar(gs, k, p, players, evitarCidade, viraLiderSePossivel) {
  let cand = gs.slice(); const min = Math.min(...cand.map(g => g.jogadores.length));
  cand = cand.filter(g => g.jogadores.length === min);
  if (evitarCidade) { const sc = g => g.jogadores.filter(j => norm((players[j.key] || j.snap).cidade) === norm(p.cidade)).length; const m2 = Math.min(...cand.map(sc)); cand = cand.filter(g => sc(g) === m2); }
  const g = cand[rnd(cand.length)];
  const lider = viraLiderSePossivel && !!p.lider && !g.jogadores.some(j => j.lider);
  g.jogadores = ordenarGrupo([...g.jogadores, { key: k, lider, snap: snap(p) }]);
}
function garantirLider(g, players) {
  if (g.jogadores.some(j => j.lider)) return;
  const c = g.jogadores.find(j => players[j.key] && players[j.key].lider);
  if (c) g.jogadores = ordenarGrupo(g.jogadores.map(j => ({ ...j, lider: j === c })));
}
/* Ajusta grupos já formados às mudanças de inscrição, sem refazer o sorteio,
   respeitando o mínimo de 3 por grupo: desfaz grupos pequenos e cria grupos novos quando sobra gente */
function ajustarGrupos(t, players) {
  const insc = new Set((t.inscritos || []).filter(k => players[k]));
  let gs = (t.grupos || []).map(g => ({ ...g, jogadores: g.jogadores.filter(j => insc.has(j.key)) }));
  gs.forEach(g => garantirLider(g, players));
  gs = gs.filter(g => g.jogadores.length);
  const N = insc.size; const G = nGrupos(N, t.porGrupo);
  if (!gs.length) return N >= MIN_GRUPO ? sortearGrupos(t, players).grupos : [];
  const ja = new Set(gs.flatMap(g => g.jogadores.map(j => j.key)));
  shuffle([...insc].filter(k => !ja.has(k))).forEach(k => encaixar(gs, k, players[k], players, t.evitarCidade, true));
  // Grupos demais ou abaixo do mínimo: desfaz o menor e redistribui
  while (gs.length > 1 && (gs.length > G || gs.some(g => g.jogadores.length < MIN_GRUPO))) {
    const min = Math.min(...gs.map(g => g.jogadores.length));
    const menores = gs.filter(g => g.jogadores.length === min); const alvo = menores[rnd(menores.length)];
    gs = gs.filter(g => g !== alvo);
    shuffle(alvo.jogadores).forEach(j => { const p = players[j.key] || j.snap; encaixar(gs, j.key, p, players, t.evitarCidade, true); });
  }
  // Gente demais para os grupos: cria grupos novos tirando jogadores dos grupos maiores
  const H = +t.buracos || 9;
  while (gs.length < G) {
    const tm = multiSede(t) ? (gs.filter(g => (g.turma || 1) === 1).length <= gs.filter(g => g.turma === 2).length ? 1 : 2) : 0;
    const slot = proximoSlot(gs, t.campos, H, tm); const novo = { ...slot, jogadores: [] };
    const alvoTam = Math.floor(N / (gs.length + 1));
    while (novo.jogadores.length < Math.max(MIN_GRUPO, alvoTam)) {
      const max = Math.max(...gs.map(g => g.jogadores.length));
      if (max <= MIN_GRUPO || max <= novo.jogadores.length) break;
      const doadores = gs.filter(g => g.jogadores.length === max); const d = doadores[rnd(doadores.length)];
      const precisaLider = !novo.jogadores.some(j => j.lider);
      let op = d.jogadores.filter(j => !j.lider);
      const comPerfil = op.filter(j => players[j.key] && players[j.key].lider);
      const j = (precisaLider && comPerfil.length ? comPerfil : op)[rnd((precisaLider && comPerfil.length ? comPerfil : op).length)];
      d.jogadores = d.jogadores.filter(x => x !== j);
      novo.jogadores.push({ ...j, lider: precisaLider && !!(players[j.key] && players[j.key].lider) });
    }
    if (novo.jogadores.length < MIN_GRUPO) { novo.jogadores.forEach(j => encaixar(gs, j.key, players[j.key] || j.snap, players, t.evitarCidade, true)); break; }
    novo.jogadores = ordenarGrupo(novo.jogadores); gs.push(novo);
  }
  gs.forEach(g => garantirLider(g, players));
  return ordenarGruposLista(gs);
}
function diffInscricoes(t) {
  const insc = new Set(t.inscritos || []);
  const nos = new Set((t.grupos || []).flatMap(g => g.jogadores.map(j => j.key)));
  return { novos: [...insc].filter(k => !nos.has(k)).length, saiu: [...nos].filter(k => !insc.has(k)).length };
}

/* ============ Pontuação ============ */
function somaDia(arr) { if (!arr) return null; const v = arr.filter(x => x !== null && x !== undefined && x !== ""); return v.length ? v.reduce((a, b) => a + (+b), 0) : null; }
/* Handicap usado no total. Em torneios do ranking anual ele vem do ranking (congelado ao finalizar, em t.hcp);
   nos demais, do que foi digitado na coluna HCP. */
function hcpEfetivo(t, key, n) {
  if (t && t.rankingAnual && key) {
    if (t.hcp && t.hcp[key] !== undefined && t.hcp[key] !== null) return +t.hcp[key];
    if (typeof HCP_ANUAL === "function") { const v = HCP_ANUAL(t, key); if (v !== null && v !== undefined && !isNaN(v)) return +v; }
  }
  return (!n || n.h === null || n.h === undefined || n.h === "") ? null : +n.h;
}
function totalDe(n, t, key, semHcp) {
  if (!n) return { s1: null, s2: null, total: null, h: semHcp ? null : hcpEfetivo(t, key, n) };
  const s1 = somaDia(n.d1), s2 = t.dias > 1 ? somaDia(n.d2) : null;
  const hv = semHcp ? null : hcpEfetivo(t, key, n); const h = hv === null ? 0 : hv;
  let base = null;
  if (t.formato === "melhor" && t.dias > 1) { if (s1 !== null && s2 !== null) base = Math.min(s1, s2); else base = s1 !== null ? s1 : s2; }
  else { if (s1 !== null || s2 !== null) base = (s1 || 0) + (s2 || 0); }
  return { s1, s2, total: base === null ? null : base + h, h: hv };
}
/* opts.semHcp: classificação sem handicap (pontos brutos) */
function classificar(t, players, notas, opts) {
  const semHcp = !!(opts && opts.semHcp);
  const linhas = [];
  (t.grupos || []).forEach(g => g.jogadores.forEach(j => {
    const p = players[j.key] || j.snap; const n = notas[j.key];
    const tt = totalDe(n, t, j.key, semHcp);
    const hl = listaHIO(n && n.hio, t); linhas.push({ key: j.key, p, grupo: rotulo(g.id), turma: g.turma || 0, cat: categoriaDe(p, t), ...tt, hio: hl.join(", "), hioLista: hl, hioN: hl.length });
  }));
  const porCat = {};
  todasCategorias(t).forEach(c => { porCat[c.nome] = []; });
  linhas.forEach(l => { if (!porCat[l.cat || "Sem categoria"]) porCat[l.cat || "Sem categoria"] = []; porCat[l.cat || "Sem categoria"].push(l); });
  Object.values(porCat).forEach(arr => {
    const com = arr.filter(l => l.total !== null);
    com.forEach(l => { l.pos = 1 + com.filter(o => o.total < l.total).length; });
    arr.sort((a, b) => (a.total === null) - (b.total === null) || (a.total - b.total) || byName(a.p, b.p));
  });
  return { porCat, linhas };
}

/* Classificação por agremiação (cidade ou clube do cadastro).
   "melhores": soma dos N melhores totais da agremiação; desempate pelo próximo melhor total e depois pela média.
   "media": média dos totais de todos os jogadores da agremiação com pontos. Menor vence. */
function classificarAgremiacoes(t, linhas) {
  const modo = t.agremModo === "media" ? "media" : "melhores"; const N = Math.max(1, +t.agremN || 4);
  const ag = {};
  linhas.forEach(l => { const nome = String(l.p.cidade || "").trim() || "Sem agremiação"; const a = ag[nome] = ag[nome] || { nome, jogadores: 0, tot: [], hio: 0 }; a.jogadores++; if (l.total !== null) a.tot.push({ total: l.total, l }); a.hio += l.hioN || 0; });
  const lista = Object.values(ag).map(a => {
    a.tot.sort((x, y) => x.total - y.total); a.comPontos = a.tot.length;
    a.media = a.comPontos ? Math.round(a.tot.reduce((s, x) => s + x.total, 0) / a.comPontos * 10) / 10 : null;
    a.melhor = a.tot[0] ? a.tot[0].l : null;
    if (modo === "melhores") { a.completa = a.comPontos >= N; a.contam = a.tot.slice(0, N); a.valor = a.completa ? a.contam.reduce((s, x) => s + x.total, 0) : null; a.desempate = a.tot[N] ? a.tot[N].total : Infinity; }
    else { a.completa = a.comPontos > 0; a.contam = a.tot; a.valor = a.media; a.desempate = 0; }
    return a;
  });
  lista.sort((x, y) => (y.completa - x.completa) || (x.completa ? (x.valor - y.valor) || (x.desempate - y.desempate) || ((x.media ?? 1e9) - (y.media ?? 1e9)) : (y.comPontos - x.comPontos) || ((x.media ?? 1e9) - (y.media ?? 1e9))) || x.nome.localeCompare(y.nome, "pt-BR"));
  let pos = 0, ant = null;
  lista.forEach((a, i) => { if (!a.completa) { a.pos = null; return; } const chave = a.valor + "|" + a.desempate; if (chave !== ant) pos = i + 1; a.pos = pos; ant = chave; });
  return { modo, N, lista };
}
/* ============ Ranking anual (torneios internos) ============
   Torneios marcados com "rankingAnual" no mesmo ano formam a temporada.
   Handicap: cada jogador começa o ano com hcpInicial (ou o valor próprio em hcpJog) e, a cada torneio finalizado,
   soma o ajuste da sua colocação (hcpAjuste[0] para o 1º, [1] para o 2º...), dentro dos limites hcpMin e hcpMax.
   Ex.: começa com -13, vence (+3) e passa a -10 no torneio seguinte. */
const RANKING_PADRAO = { criterio: "pontos", pontos: [10, 8, 6, 5, 4, 3, 2, 1], minTorneios: 3, nMelhores: 6, hcpInicial: -13, hcpAjuste: [3, 2, 1], hcpMin: -30, hcpMax: null, hcpEscopo: "categoria", hcpBase: "com", hcpJog: {} };
/* Regras do ano; um ano ainda sem regras próprias herda as do ano anterior mais recente (menos os handicaps iniciais por jogador) */
function cfgRankingDe(todos, ano) {
  todos = todos || {}; let c = todos[ano];
  if (!c) { const ant = Object.keys(todos).filter(a => a < String(ano)).sort().pop(); c = ant ? { ...todos[ant], hcpJog: {} } : {}; }
  return { ...RANKING_PADRAO, ...c, hcpJog: { ...(c.hcpJog || {}) } };
}
function anoTorneio(t) { return String((t && t.datas && t.datas[0]) || (t && t.criadoEm) || "").slice(0, 4); }
function torneiosRanking(torneios, ano) {
  return Object.entries(torneios || {}).filter(([, t]) => t.rankingAnual && anoTorneio(t) === String(ano))
    .sort(([, a], [, b]) => String((a.datas && a.datas[0]) || "").localeCompare(String((b.datas && b.datas[0]) || "")) || String(a.criadoEm || "").localeCompare(String(b.criadoEm || "")));
}
function posicoesGeral(linhas) { const com = linhas.filter(l => l.total !== null); const m = {}; com.forEach(l => { m[l.key] = 1 + com.filter(o => o.total < l.total).length; }); return m; }
function limitarHcp(cfg, v) { let x = +v; if (cfg.hcpMin !== null && cfg.hcpMin !== "" && !isNaN(+cfg.hcpMin)) x = Math.max(+cfg.hcpMin, x); if (cfg.hcpMax !== null && cfg.hcpMax !== "" && !isNaN(+cfg.hcpMax)) x = Math.min(+cfg.hcpMax, x); return x; }
/* Handicap antes e depois de um torneio do ranking, pela colocação (usado ao finalizar) */
function ajusteHcp(cfg, t, players, notas) {
  const { linhas } = classificar(t, players, notas, { semHcp: cfg.hcpBase === "sem" });
  const posG = posicoesGeral(linhas); const antes = {}, depois = {}, pos = {};
  linhas.forEach(l => {
    const a = hcpEfetivo(t, l.key, notas[l.key]); const h0 = a === null ? +cfg.hcpInicial : a;
    const p = l.total === null ? null : (cfg.hcpEscopo === "geral" ? posG[l.key] : l.pos);
    antes[l.key] = h0; pos[l.key] = p;
    depois[l.key] = p ? limitarHcp(cfg, h0 + (+(cfg.hcpAjuste || [])[p - 1] || 0)) : h0;
  });
  return { antes, depois, pos };
}
/* Ranking do ano. lista = [[id, torneio, notas], ...] (só os finalizados contam); modo "com" ou "sem" handicap */
function rankingAnual(cfg, lista, players, modo, ano) {
  const fin = lista.filter(([, t]) => t.finalizado);
  const ult = (fin.length ? fin : lista).slice(-1)[0];
  const tRef = { datas: [ano + "-12-31"], categorias: ult ? ult[1].categorias : novoTorneio().categorias, regraIdade: "ano" };
  const jog = {};
  fin.forEach(([tid, t, notas]) => {
    const { linhas } = classificar(t, players, notas, { semHcp: modo === "sem" }); const posG = posicoesGeral(linhas);
    linhas.forEach(l => { if (l.total === null) return; const r = jog[l.key] = jog[l.key] || { key: l.key, p: l.p, porT: {} }; r.porT[tid] = { total: l.total, h: l.h, posCat: l.pos, posGeral: posG[l.key], hio: l.hioN || 0, hioLista: l.hioLista || [] }; });
  });
  const base = Object.values(jog).map(r => { const p = players[r.key] || r.p; return { ...r, p, cat: categoriaDe(p, tRef) || "Sem categoria", n: Object.keys(r.porT).length, hio: Object.values(r.porT).reduce((s, x) => s + (x.hio || 0), 0) }; });
  const crit = ["pontos", "media", "melhores"].includes(cfg.criterio) ? cfg.criterio : "pontos";
  const pontuar = (arr, escopo) => {
    const rows = arr.map(r => {
      const porT = {}; Object.entries(r.porT).forEach(([tid, x]) => { const pos = escopo === "geral" ? x.posGeral : x.posCat; porT[tid] = { ...x, pos, pts: crit === "pontos" ? (+(cfg.pontos || [])[pos - 1] || 0) : null }; });
      const tot = Object.values(porT).map(x => x.total).sort((a, b) => a - b);
      let valor = null, elegivel = true;
      if (crit === "pontos") valor = Object.values(porT).reduce((s, x) => s + x.pts, 0);
      else if (crit === "media") { valor = Math.round(tot.reduce((s, x) => s + x, 0) / tot.length * 10) / 10; elegivel = tot.length >= Math.max(1, +cfg.minTorneios || 1); }
      else { const N = Math.max(1, +cfg.nMelhores || 1); elegivel = tot.length >= N; valor = tot.slice(0, N).reduce((s, x) => s + x, 0); }
      const vitorias = Object.values(porT).filter(x => x.pos === 1).length;
      return { ...r, porT, valor, elegivel, vitorias };
    });
    const melhor = (a, b) => crit === "pontos" ? (b.valor - a.valor) || (b.vitorias - a.vitorias) : (a.valor - b.valor);
    rows.sort((a, b) => (b.elegivel - a.elegivel) || (a.elegivel ? melhor(a, b) : (b.n - a.n)) || byName(a.p, b.p));
    const el = rows.filter(r => r.elegivel);
    el.forEach(r => { r.pos = 1 + el.filter(o => melhor(o, r) < 0).length; });
    rows.filter(r => !r.elegivel).forEach(r => { r.pos = null; });
    return rows;
  };
  const geral = pontuar(base, "geral");
  const porCat = {}; todasCategorias(tRef).forEach(c => { porCat[c.nome] = []; });
  base.forEach(r => { (porCat[r.cat] = porCat[r.cat] || []).push(r); });
  Object.keys(porCat).forEach(c => { porCat[c] = pontuar(porCat[c], "categoria"); });
  return { crit, geral, porCat, torneios: fin.map(([tid, t]) => ({ tid, t })) };
}
/* Local onde o grupo jogou no dia: a sede (torneio em duas sedes) ou o local do torneio. */
function localDe(t, g, d) { return multiSede(t) ? sedeDe(t, g, d) : String((t && t.local) || "").trim(); }
/* Indicadores por campo dos torneios finalizados de uma lista [[id, torneio, notas]].
   Cada campo é identificado por local + letra ("Ponta Grossa · A"); sem local, só pela letra.
   Cada valor lançado num campo, num dia, é uma "rodada" daquele campo. Menor média = campo mais fácil. */
function indicadoresCampos(lista, players) {
  const campos = {}; const jog = {};
  const chave = (loc, l) => loc ? `${loc} · ${l}` : l;
  const C = (loc, l) => { const k = chave(loc, l); return campos[k] = campos[k] || { chave: k, local: loc, campo: l, rodadas: 0, soma: 0, melhor: null, hio: 0, jogadores: new Set() }; };
  lista.filter(([, t]) => t.finalizado).forEach(([tid, t, notas]) => {
    const dias = t.dias > 1 ? [1, 2] : [1];
    (t.grupos || []).forEach(g => g.jogadores.forEach(j => {
      const n = notas[j.key]; if (!n) return; const p = players[j.key] || j.snap;
      dias.forEach(d => {
        const loc = localDe(t, g, d);
        (n["d" + d] || []).forEach((v, i) => {
          if (v === null || v === undefined || v === "" || isNaN(+v)) return; const l = t.campos[i]; if (!l) return; const x = +v;
          const c = C(loc, l); c.rodadas++; c.soma += x; c.jogadores.add(j.key);
          if (!c.melhor || x < c.melhor.v) c.melhor = { v: x, p, t, key: j.key };
          const r = jog[j.key] = jog[j.key] || { key: j.key, p, cat: categoriaDe(p, t), campos: {}, rodadas: 0, soma: 0, torneios: new Set() };
          const rc = r.campos[c.chave] = r.campos[c.chave] || { rodadas: 0, soma: 0, melhor: null };
          rc.rodadas++; rc.soma += x; if (rc.melhor === null || x < rc.melhor) rc.melhor = x;
          r.rodadas++; r.soma += x; r.torneios.add(tid);
        });
      });
      /* hole in one: em duas sedes com 2 dias não se sabe o dia, então conta na sede do 1º dia */
      listaHIO(n.hio, t).forEach(b => { const l = String(b).split("-")[0]; if (t.campos.includes(l)) C(localDe(t, g, 1), l).hio++; });
    }));
  });
  const r1 = x => Math.round(x * 10) / 10;
  const cs = Object.values(campos).map(c => ({ ...c, jogadores: c.jogadores.size, media: c.rodadas ? r1(c.soma / c.rodadas) : null }))
    .sort((a, b) => (a.local || "￿").localeCompare(b.local || "￿") || a.campo.localeCompare(b.campo));
  const mediaDe = Object.fromEntries(cs.map(c => [c.chave, c.media]));
  const js = Object.values(jog).map(r => {
    const med = {}; Object.entries(r.campos).forEach(([k, x]) => { med[k] = { media: r1(x.soma / x.rodadas), soma: x.soma, rodadas: x.rodadas, melhor: x.melhor }; });
    const ok = Object.entries(med); const melhorCampo = ok.length ? ok.reduce((a, b) => (b[1].media - mediaDe[b[0]]) < (a[1].media - mediaDe[a[0]]) ? b : a)[0] : null;
    return { key: r.key, p: players[r.key] || r.p, cat: r.cat, rodadas: r.rodadas, torneios: r.torneios.size, media: r1(r.soma / r.rodadas), campos: med, melhorCampo };
  }).sort((a, b) => a.media - b.media || byName(a.p, b.p));
  const locais = [...new Set(cs.map(c => c.local))];
  return { campos: cs, jogadores: js, locais };
}
/* Hole in one: uma linha por buraco */
function listaHoleInOne(linhas) {
  return linhas.flatMap(l => (l.hioLista || []).map(b => ({ l, b }))).sort((x, y) => x.b.localeCompare(y.b, "pt-BR", { numeric: true }) || byName(x.l.p, y.l.p));
}
/* ============ Importação de planilhas ============ */
const CAMPOS_IMPORT = [
  { k: "codigo", label: "ID", alias: ["ID", "ID1", "CODIGO", "COD", "NUMERO", "N", "NO", "N PART", "MATRICULA", "REGISTRO"] },
  { k: "nome", label: "Nome", alias: ["NOME", "PRIMEIRO NOME", "NOME JOGADOR", "JOGADOR", "ATLETA"] },
  { k: "sobrenome", label: "Sobrenome", alias: ["SOBRENOME", "ULTIMO NOME", "SOBRE NOME"] },
  { k: "nomeCompleto", label: "Nome completo", alias: ["NOME COMPLETO", "NOME E SOBRENOME"] },
  { k: "genero", label: "Gênero", alias: ["GENERO", "GEN", "SEXO"] },
  { k: "cidade", label: "Cidade/clube", alias: ["CIDADE", "CLUBE", "ASSOCIACAO", "EQUIPE", "ENTIDADE"] },
  { k: "nascimento", label: "Nascimento", alias: ["DATA NASCIMENTO", "DT NASCIMENTO", "NASCIMENTO", "DATA DE NASCIMENTO", "DN", "DT NASC", "DATA NASC"] },
  { k: "lider", label: "Líder", alias: ["PERFIL LIDER", "LIDER", "E LIDER"] },
  { k: "federado", label: "Federado", alias: ["FEDERADO", "FEDERACAO", "E FEDERADO"] },
  { k: "inscrito", label: "Inscrito", alias: ["INSCRITOS", "INSCRITO", "INSCRICAO", "INSCRITO NO TORNEIO"] }
];
function detectarCabecalho(rows) {
  let best = { idx: 0, score: -1, map: {} };
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const r = rows[i] || []; const map = {}; let score = 0;
    r.forEach((cell, ci) => {
      const h = norm(cell).replace(/[^A-Z0-9 ]/g, " ").replace(/\s+/g, " ").trim(); if (!h) return;
      for (const f of CAMPOS_IMPORT) { if (map[f.k] === undefined && f.alias.includes(h)) { map[f.k] = ci; score++; break; } }
    });
    if (score > best.score) best = { idx: i, score, map };
  }
  return best;
}
function lerBool(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v;
  const s = norm(v); if (!s) return null;
  if (["SIM", "S", "X", "YES", "Y", "TRUE", "VERDADEIRO", "1", "OK"].includes(s)) return true;
  if (["NAO", "N", "NO", "FALSE", "FALSO", "0", "-"].includes(s)) return false;
  return null;
}
function lerGenero(v) { const s = norm(v); if (!s) return ""; if (s[0] === "M" || s[0] === "H") return "M"; if (s[0] === "F" || s[0] === "W") return "F"; return ""; }
function lerData(v) {
  if (v === null || v === undefined || v === "") return { iso: "", ok: true };
  let d = null;
  if (v instanceof Date && !isNaN(v)) d = v;
  else if (typeof v === "number") { d = new Date(Math.round((v - 25569) * 864e5)); d = new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()); }
  else {
    const s = String(v).trim(); let m;
    if ((m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{2,4})$/))) { let y = +m[3]; if (y < 100) y += y > 30 ? 1900 : 2000; d = new Date(y, +m[2] - 1, +m[1]); if (d.getDate() !== +m[1] || d.getMonth() !== +m[2] - 1) d = null; }
    else if ((m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/))) { d = new Date(+m[1], +m[2] - 1, +m[3]); if (d.getDate() !== +m[3]) d = null; }
  }
  if (!d || isNaN(d)) return { iso: "", ok: false };
  const y = d.getFullYear(); if (y < 1900 || y > new Date().getFullYear()) return { iso: "", ok: false };
  const iso = `${y}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
  return { iso, ok: true };
}
function proximoCodigo(cidade, players, extras) {
  const todos = [...Object.values(players), ...(extras || [])];
  const cont = {}; todos.filter(p => p.cidade && norm(p.cidade) === norm(cidade)).forEach(p => { const m = normCode(p.codigo).match(/^([A-Z]+)\d+$/); if (m) cont[m[1]] = (cont[m[1]] || 0) + 1; });
  const usual = Object.entries(cont).sort((a, b) => b[1] - a[1])[0];
  const pre = usual ? usual[0] : (norm(cidade).replace(/[^A-Z]/g, "") + "XXX").slice(0, 3);
  let max = 0;
  todos.forEach(p => { const c = normCode(p.codigo); if (c.startsWith(pre) && /^\d+$/.test(c.slice(pre.length))) { const n = parseInt(c.slice(pre.length), 10); if (!isNaN(n) && n > max) max = n; } });
  return pre + String(max + 1).padStart(4, "0");
}
/* Compara as linhas da planilha com a base e devolve o que vai mudar */
function analisarImportacao(rows, hdrIdx, map, players, opts) {
  const res = { novos: [], atualizados: [], iguais: [], problemas: [] };
  const porCodigo = {}; Object.entries(players).forEach(([k, p]) => { const c = normCode(p.codigo); (porCodigo[c] = porCodigo[c] || []).push(k); });
  const porNome = {}; Object.entries(players).forEach(([k, p]) => { const n = norm(p.nome) + "|" + norm(p.sobrenome); (porNome[n] = porNome[n] || []).push(k); });
  const vistosCod = {}; const novosCods = [];
  const get = (r, k) => map[k] === undefined || map[k] === "" ? undefined : r[map[k]];
  for (let i = hdrIdx + 1; i < rows.length; i++) {
    const r = rows[i] || []; if (!r.some(v => v !== null && v !== undefined && String(v).trim() !== "")) continue;
    const linha = i + 1;
    let nome = String(get(r, "nome") ?? "").trim(), sobrenome = String(get(r, "sobrenome") ?? "").trim();
    const comp = String(get(r, "nomeCompleto") ?? "").trim();
    if (!nome && comp) { const parts = comp.split(/\s+/); sobrenome = parts.length > 1 ? parts.pop() : ""; nome = parts.join(" "); }
    const codigo = String(get(r, "codigo") ?? "").trim();
    const dt = lerData(get(r, "nascimento"));
    const rec = {
      codigo, nome, sobrenome, genero: lerGenero(get(r, "genero")), cidade: String(get(r, "cidade") ?? "").trim(),
      nascimento: dt.iso, lider: lerBool(get(r, "lider")), federado: lerBool(get(r, "federado")), inscrito: lerBool(get(r, "inscrito"))
    };
    const motivos = [];
    if (!nome) motivos.push("sem nome");
    if (!dt.ok) motivos.push(`data de nascimento inválida (${esc(get(r, "nascimento"))})`);
    const cc = normCode(codigo);
    if (cc) { if (vistosCod[cc] && vistosCod[cc] !== norm(nome + sobrenome)) motivos.push(`ID ${esc(codigo)} repetido na planilha com outra pessoa`); vistosCod[cc] = norm(nome + sobrenome); }
    let alvo = null;
    if (cc && porCodigo[cc]) {
      const ks = porCodigo[cc];
      if (ks.length === 1) {
        const p = players[ks[0]];
        if (nome && norm(p.nome).split(" ")[0] !== norm(nome).split(" ")[0] && norm(p.sobrenome) !== norm(sobrenome)) motivos.push(`o ID ${esc(codigo)} já é de ${esc(p.nome + " " + p.sobrenome)}`);
        else alvo = ks[0];
      } else {
        alvo = ks.find(k => norm(players[k].nome) === norm(nome) && norm(players[k].sobrenome) === norm(sobrenome)) || null;
        if (!alvo) motivos.push(`o ID ${esc(codigo)} aparece mais de uma vez na base`);
      }
    } else if (!cc && nome) {
      const ks = porNome[norm(nome) + "|" + norm(sobrenome)] || [];
      const k2 = ks.filter(k => !rec.nascimento || !players[k].nascimento || players[k].nascimento === rec.nascimento);
      if (k2.length === 1) alvo = k2[0];
      else if (k2.length > 1) motivos.push("há mais de um jogador com esse nome na base");
    }
    if (motivos.length) { res.problemas.push({ linha, rec, motivos }); continue; }
    if (alvo) {
      const p = players[alvo]; const mud = {};
      ["nome", "sobrenome", "genero", "cidade", "nascimento"].forEach(f => { if (rec[f] && rec[f] !== p[f]) mud[f] = [p[f], rec[f]]; else if (!rec[f] && !opts.manterVazios && map[f] !== undefined && p[f]) mud[f] = [p[f], ""]; });
      if (cc && normCode(p.codigo) !== cc) mud.codigo = [p.codigo, codigo];
      ["lider", "federado"].forEach(f => { if (rec[f] !== null && rec[f] !== !!p[f]) mud[f] = [!!p[f], rec[f]]; });
      const item = { linha, key: alvo, rec, mud };
      (Object.keys(mud).length ? res.atualizados : res.iguais).push(item);
    } else {
      if (!rec.codigo) { rec.codigo = proximoCodigo(rec.cidade, players, novosCods); rec.codigoGerado = true; }
      novosCods.push({ codigo: rec.codigo, cidade: rec.cidade });
      res.novos.push({ linha, rec });
    }
  }
  return res;
}
function aplicarImportacao(analise, players) {
  const novo = { ...players };
  const chaves = [];
  analise.atualizados.forEach(it => {
    const p = { ...novo[it.key] };
    Object.entries(it.mud).forEach(([f, [, v]]) => { p[f] = v; });
    p.atualizadoEm = new Date().toISOString();
    novo[it.key] = p; chaves.push({ key: it.key, inscrito: it.rec.inscrito });
  });
  analise.iguais.forEach(it => chaves.push({ key: it.key, inscrito: it.rec.inscrito }));
  analise.novos.forEach(it => {
    let k = keyFromCode(it.rec.codigo) || ("J" + uid()); while (novo[k]) k = k + "-2";
    const r = it.rec;
    novo[k] = { codigo: r.codigo, nome: r.nome, sobrenome: r.sobrenome, genero: r.genero, cidade: r.cidade, nascimento: r.nascimento, lider: !!r.lider, federado: r.federado === null ? false : r.federado, atualizadoEm: new Date().toISOString() };
    chaves.push({ key: k, inscrito: r.inscrito });
  });
  return { players: novo, chaves };
}
/* Pendências da base: IDs repetidos, dados faltando */
function pendenciasBase(players) {
  const porCod = {}; const out = { repetidos: [], semData: [], semGenero: [], semCidade: [] };
  Object.entries(players).forEach(([k, p]) => { const c = normCode(p.codigo); if (c) (porCod[c] = porCod[c] || []).push(k); if (!p.nascimento) out.semData.push(k); if (!p.genero) out.semGenero.push(k); if (!p.cidade) out.semCidade.push(k); });
  out.repetidos = Object.values(porCod).filter(a => a.length > 1).flat();
  out.total = new Set([...out.repetidos, ...out.semData, ...out.semGenero, ...out.semCidade]).size;
  return out;
}
if (typeof module !== "undefined") module.exports = { multiSede, sedeDe, rotulo, classificarAgremiacoes, listaHoleInOne, analisarHIO, ordemBuracos, listaHIO, distribuirBuracos, espalhar, sortearGrupos, nGrupos, categoriaDe, idadeNoTorneio, totalDe, classificar, analisarImportacao, aplicarImportacao, detectarCabecalho, lerData, novoTorneio, ajustarGrupos, pendenciasBase, proximoCodigo };

/* ============ Google Drive pela internet (versão hospedada) ============
   Imita a parte usada da API de pastas do navegador (getFileHandle, entries, removeEntry...),
   para que o restante do app grave no Drive do mesmo jeito que grava numa pasta do computador.
   Permissão restrita (drive.file): o app só enxerga os arquivos que ele mesmo criou. */
const GDRIVE = (() => {
  const SCOPE = "https://www.googleapis.com/auth/drive.file openid email";
  const API = "https://www.googleapis.com/drive/v3", UP = "https://www.googleapis.com/upload/drive/v3";
  const PASTA_MIME = "application/vnd.google-apps.folder";
  const cfg = () => window.PG_CONFIG || {};
  let tok = null; try { tok = JSON.parse(localStorage.getItem("pg-gtoken" + SUF) || "null"); } catch (e) { }
  const valido = (folga) => !!(tok && tok.exp > Date.now() + (folga || 60000));
  const erro = (name, msg) => Object.assign(new Error(msg || name), { name });

  function carregarGis() {
    if (window.google && google.accounts && google.accounts.oauth2) return Promise.resolve();
    return new Promise((res, rej) => {
      const s = document.createElement("script"); s.src = "https://accounts.google.com/gsi/client"; s.async = true;
      s.onload = () => res(); s.onerror = () => { s.remove(); rej(erro("NetworkError", "Sem conexão com o Google")); };
      document.head.appendChild(s);
    });
  }
  let pedindo = null;
  async function pedirToken() {
    if (!cfg().googleClientId) throw erro("ConfigError", "googleClientId vazio em config.js");
    if (pedindo) return pedindo;
    await carregarGis();
    pedindo = new Promise((res, rej) => {
      const client = google.accounts.oauth2.initTokenClient({
        client_id: cfg().googleClientId, scope: SCOPE, prompt: "",
        hint: localStorage.getItem("pg-gemail" + SUF) || undefined,
        callback: r => {
          pedindo = null;
          if (!r || r.error) return rej(erro("NotAllowedError", r && r.error));
          if (google.accounts.oauth2.hasGrantedAllScopes && !google.accounts.oauth2.hasGrantedAllScopes(r, "https://www.googleapis.com/auth/drive.file")) return rej(erro("NotAllowedError", "Acesso ao Drive não concedido"));
          tok = { t: r.access_token, exp: Date.now() + (+r.expires_in || 3600) * 1000 };
          try { localStorage.setItem("pg-gtoken" + SUF, JSON.stringify(tok)); } catch (e) { }
          res(tok);
        },
        error_callback: e => { pedindo = null; rej(erro("NotAllowedError", e && e.type)); }
      });
      client.requestAccessToken();
    });
    return pedindo;
  }
  /* Renova a autorização perto de vencer (1 hora), aproveitando um clique da pessoa */
  document.addEventListener("click", () => {
    if (tok && !valido(10 * 60000) && navigator.onLine && typeof Vinc !== "undefined" && Vinc.handle && Vinc.handle.gdrive) {
      pedirToken().then(() => { if (Vinc.estado === "precisa-permissao") { Vinc.estado = "conectado"; sincronizarAoConectar(); } }).catch(() => { });
    }
  }, true);

  async function req(url, opt) {
    opt = opt || {};
    if (!valido()) throw erro("NotAllowedError", "Autorização vencida");
    let r;
    try { r = await fetch(url, { ...opt, headers: { ...(opt.headers || {}), Authorization: "Bearer " + tok.t } }); }
    catch (e) { throw erro("NetworkError", "Sem conexão"); }
    if (r.status === 401) { tok = null; try { localStorage.removeItem("pg-gtoken" + SUF); } catch (e) { } throw erro("NotAllowedError", "Autorização vencida"); }
    if (r.status === 404) throw erro("NotFoundError", url);
    if (!r.ok) throw erro("DriveError", `Drive ${r.status}: ${(await r.text()).slice(0, 200)}`);
    return r;
  }
  const json = async (url, opt) => (await req(url, opt)).json();
  const esc = s => String(s).replace(/\\/g, "\\\\").replace(/'/g, "\\'");
  const CAMPOS = "id,name,mimeType,version,modifiedTime";
  async function listar(pai) {
    const out = []; let pt = "";
    do {
      const q = encodeURIComponent(`'${esc(pai)}' in parents and trashed=false`);
      const r = await json(`${API}/files?q=${q}&fields=nextPageToken,files(${CAMPOS})&pageSize=1000&spaces=drive${pt ? "&pageToken=" + pt : ""}`);
      out.push(...(r.files || [])); pt = r.nextPageToken || "";
    } while (pt);
    return out;
  }
  async function criarPasta(nome, pai, props) {
    return json(`${API}/files?fields=${CAMPOS}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ name: nome, mimeType: PASTA_MIME, parents: [pai], appProperties: props || {} }) });
  }
  function mimeDe(nome) {
    if (/\.json$/i.test(nome)) return "application/json";
    if (/\.xlsx$/i.test(nome)) return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
    if (/\.html?$/i.test(nome)) return "text/html";
    return "application/octet-stream";
  }
  function arquivo(nome, dir) {
    return {
      kind: "file", name: nome,
      async getFile() {
        const f = (await dir._mapa())[nome]; if (!f) throw erro("NotFoundError", nome);
        const meta = await json(`${API}/files/${f.id}?fields=${CAMPOS}`);
        const blob = await (await req(`${API}/files/${f.id}?alt=media`)).blob();
        dir._versoes[nome] = String(meta.version);
        return { size: blob.size, lastModified: Date.parse(meta.modifiedTime) || 0, text: () => blob.text() };
      },
      async createWritable() {
        let dados = null;
        return {
          write: async c => { dados = c; },
          close: async () => {
            const mime = mimeDe(nome); const blob = dados instanceof Blob ? dados : new Blob([dados], { type: mime });
            let m = await dir._mapa(); let f = m[nome];
            if (!f) { dir._filhos = null; m = await dir._mapa(); f = m[nome]; }
            let novo;
            if (f) novo = await json(`${UP}/files/${f.id}?uploadType=media&fields=${CAMPOS}`, { method: "PATCH", headers: { "Content-Type": mime }, body: blob });
            else {
              const bd = "pg" + Math.random().toString(36).slice(2);
              const corpo = new Blob([`--${bd}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify({ name: nome, parents: [dir.id], mimeType: mime })}\r\n--${bd}\r\nContent-Type: ${mime}\r\n\r\n`, blob, `\r\n--${bd}--`]);
              novo = await json(`${UP}/files?uploadType=multipart&fields=${CAMPOS}`, { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${bd}` }, body: corpo });
            }
            m[nome] = novo; dir._versoes[nome] = String(novo.version);
          }
        };
      }
    };
  }
  function pasta(desc) {
    const dir = {
      kind: "directory", name: desc.name, id: desc.id, email: desc.email || "", gdrive: true,
      _filhos: null, _versoes: {},
      async _mapa() { if (!this._filhos) { const m = {}; (await listar(this.id)).forEach(f => { if (!m[f.name] || f.mimeType !== PASTA_MIME) m[f.name] = f; }); this._filhos = m; } return this._filhos; },
      descritor() { return { id: desc.id, name: desc.name, email: desc.email || "" }; },
      async queryPermission() { return valido() ? "granted" : "prompt"; },
      async requestPermission() { try { await pedirToken(); return "granted"; } catch (e) { if (e.name === "NetworkError") throw e; return "denied"; } },
      async getFileHandle(nome, o) {
        const m = await this._mapa();
        if (!m[nome] && !(o && o.create)) throw erro("NotFoundError", nome);
        return arquivo(nome, this);
      },
      async getDirectoryHandle(nome, o) {
        const m = await this._mapa(); let f = m[nome];
        if (!f || f.mimeType !== PASTA_MIME) { if (!(o && o.create)) throw erro("NotFoundError", nome); f = await criarPasta(nome, this.id); m[nome] = f; }
        return pasta({ id: f.id, name: nome, email: desc.email });
      },
      async *entries() { const m = await this._mapa(); for (const [n, f] of Object.entries(m)) yield [n, f.mimeType === PASTA_MIME ? { kind: "directory", name: n } : arquivo(n, this)]; },
      async removeEntry(nome) {
        const m = await this._mapa(); const f = m[nome]; if (!f) return;
        await req(`${API}/files/${f.id}`, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ trashed: true }) });
        delete m[nome];
      },
      /* true quando outro aparelho gravou o arquivo depois da nossa última leitura ou gravação */
      async verificarRemoto(nome) {
        if (!navigator.onLine || !valido()) return false;
        this._filhos = null; const m = await this._mapa(); const f = m[nome];
        if (!f) return false;
        return this._versoes[nome] !== undefined && String(f.version) !== this._versoes[nome];
      }
    };
    return dir;
  }
  async function escolherPasta() {
    await pedirToken();
    let email = "";
    try { email = (await json("https://www.googleapis.com/oauth2/v3/userinfo")).email || ""; localStorage.setItem("pg-gemail" + SUF, email); } catch (e) { }
    if (!ACESSO.permitido(email)) { sair(); ACESSO.bloquear(email); throw erro("AbortError", "Conta sem acesso"); }
    const nome = cfg().nomePasta || (AMB ? `Park Golf (${AMB})` : "Park Golf");
    const q = encodeURIComponent(`mimeType='${PASTA_MIME}' and trashed=false and appProperties has { key='pgapp' and value='${AMB ? "pasta-" + AMB : "pasta"}' }`);
    const r = await json(`${API}/files?q=${q}&fields=files(${CAMPOS})&spaces=drive&orderBy=createdTime`);
    let f = (r.files || [])[0];
    if (!f) f = await criarPasta(nome, "root", { pgapp: AMB ? "pasta-" + AMB : "pasta" });
    return pasta({ id: f.id, name: f.name, email });
  }
  function sair() {
    try { if (tok && window.google && google.accounts) google.accounts.oauth2.revoke(tok.t, () => { }); } catch (e) { }
    tok = null; try { localStorage.removeItem("pg-gtoken" + SUF); } catch (e) { }
  }
  /* Entra com a conta Google só para saber quem é (controle de acesso) */
  async function entrar() {
    await pedirToken();
    const email = ((await json("https://www.googleapis.com/oauth2/v3/userinfo")).email || "").toLowerCase();
    try { localStorage.setItem("pg-gemail" + SUF, email); } catch (e) { }
    return email;
  }
  return { pasta, escolherPasta, sair, pedirToken, entrar };
})();

/* ============ Controle de acesso (versão hospedada) ============
   Com "acessoPermitido" preenchido em config.js, o app só abre para essas contas Google.
   Cada item é um e-mail ("nome@exemplo.com") ou um domínio inteiro ("@exemplo.com.br").
   A conta fica lembrada no aparelho, para abrir sem internet; a lista é conferida a cada abertura. */
const ACESSO = (() => {
  const lista = () => ((window.PG_CONFIG || {}).acessoPermitido || []).map(s => String(s).trim().toLowerCase()).filter(Boolean);
  const CH = "pg-acesso" + SUF;
  const permitido = email => { const l = lista(); if (!l.length) return true; email = String(email || "").trim().toLowerCase(); return !!email && l.some(x => x.startsWith("@") ? email.endsWith(x) : email === x); };
  const lembrada = () => { try { return localStorage.getItem(CH) || ""; } catch (e) { return ""; } };
  const liberado = () => !lista().length || permitido(lembrada());
  let tela = null;
  function mostrar(msg) {
    if (!tela) {
      tela = document.createElement("div"); tela.id = "acesso"; tela.setAttribute("role", "dialog"); tela.setAttribute("aria-modal", "true"); tela.setAttribute("aria-labelledby", "acesso-t");
      tela.style.cssText = "position:fixed;inset:0;z-index:9999;display:grid;place-items:center;padding:16px;background:var(--bg,#F2F4F1);color:var(--ink,#17221B);font-family:inherit";
      document.body.appendChild(tela);
    }
    const mk = (window.PG_CONFIG || {}).marca || {}; const contato = (window.PG_CONFIG || {}).contato;
    tela.innerHTML = `<div style="max-width:400px;width:100%;background:var(--surface,#fff);border:1px solid var(--line,#DDE3DC);border-radius:14px;padding:28px 24px;text-align:center;box-shadow:0 8px 30px rgba(0,0,0,.08)">${mk.logo ? `<img src="${esc(mk.logo)}" alt="" style="width:64px;height:64px;object-fit:contain;border-radius:12px;margin-bottom:12px">` : ""}<h1 id="acesso-t" style="font-size:20px;margin:0 0 6px">${esc(mk.nome || "Torneios de Park Golf")}</h1><p style="margin:0 0 20px;color:var(--muted,#5C6A61);font-size:14.5px">Entre com a conta Google autorizada para usar o sistema.</p>${msg ? `<p role="alert" style="margin:0 0 16px;padding:10px 12px;border-radius:8px;background:#FDECEA;color:#8A1C12;font-size:14px;text-align:left">${esc(msg)}</p>` : ""}<button type="button" id="acesso-entrar" class="btn pri" style="width:100%;justify-content:center">Entrar com Google</button>${contato ? `<p style="margin:16px 0 0;font-size:13px;color:var(--muted,#5C6A61)">Precisa de acesso? Fale com ${esc(contato)}.</p>` : ""}<p style="margin:14px 0 0;font-size:12.5px"><a href="privacidade.html" style="color:var(--muted,#5C6A61)">Privacidade</a> · <a href="termos.html" style="color:var(--muted,#5C6A61)">Termos de uso</a></p></div>`;
    tela.querySelector("#acesso-entrar").onclick = entrar;
  }
  async function entrar() {
    const b = tela && tela.querySelector("#acesso-entrar"); if (b) { b.disabled = true; b.textContent = "Entrando…"; }
    if (!navigator.onLine) { mostrar("Sem internet. Para entrar pela primeira vez neste aparelho, é preciso estar conectado."); return; }
    let email = "";
    try { email = await GDRIVE.entrar(); }
    catch (e) { mostrar(e && e.name === "ConfigError" ? "O sistema ainda não foi configurado (googleClientId vazio)." : "Não foi possível entrar. Tente de novo."); return; }
    if (!permitido(email)) { GDRIVE.sair(); bloquear(email); return; }
    try { localStorage.setItem(CH, email); } catch (e) { }
    if (tela) { tela.remove(); tela = null; }
  }
  function bloquear(email) {
    try { localStorage.removeItem(CH); } catch (e) { }
    mostrar(`A conta ${email || "usada"} não tem acesso a este sistema. Entre com outra conta Google.`);
  }
  function esquecer() { try { localStorage.removeItem(CH); } catch (e) { } }
  return { permitido, liberado, mostrar, bloquear, esquecer, lista };
})();
function conferirAcesso() { if (!ACESSO.liberado()) ACESSO.mostrar(); }
if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", conferirAcesso); else conferirAcesso();

/* ============ Aplicativo instalável ============ */
let pedidoInstalar = null;
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); pedidoInstalar = e; const b = document.getElementById("instalar"); if (b) b.hidden = false; });
window.addEventListener("appinstalled", () => { const b = document.getElementById("instalar"); if (b) b.hidden = true; });
document.addEventListener("click", async e => {
  if (!e.target.closest("#instalar") || !pedidoInstalar) return;
  pedidoInstalar.prompt(); await pedidoInstalar.userChoice.catch(() => { }); pedidoInstalar = null; e.target.closest("#instalar").hidden = true;
});
if ("serviceWorker" in navigator && /^https:|^http:\/\/localhost/.test(location.href)) {
  window.addEventListener("load", () => { navigator.serviceWorker.register("sw.js").catch(e => console.error(e)); });
}


/* ============ Estado ============ */
const S = {
  players: {}, torneios: {}, notas: {}, atual: null, cfgLoaded: false, baseLoaded: false,
  view: "inicio", fJog: { q: "", cidade: "", genero: "", lider: "", federado: "", pend: false },
  fIns: { q: "", mostrar: "todos", cidade: "" }, fRes: { q: "", grupo: "" }, resTab: "lancar",
  docs: { cartoes: true, crachas: true, sumulas: false, marcadores: false, tabela: false, alfabetica: false },
  printDia: "todos", marcadorPorJogador: true, prevDoc: "cartoes", carregando: true, demora: false,
  ranking: {}, rkAno: null, rkTab: "com", rkEsc: "geral", resHcp: "com",
  arquivos: {}, arq: { torneios: {}, notas: {}, anos: [] }
};
const T = () => S.atual && S.torneios[S.atual] ? S.torneios[S.atual] : null;
const P = (key, snapFallback) => S.players[key] || snapFallback || null;
const VIEWS = [["jogadores", "Jogadores"], ["torneio", "Torneio"], ["inscricoes", "Inscrições"], ["grupos", "Grupos"], ["impressos", "Impressos"], ["resultados", "Resultados"]];

/* ============ Persistência ============ */
const BASE_DOC = "base/jogadores";
function salvarBase(players) { S.players = players; render(); return Store.set(BASE_DOC, { jogadores: players, atualizadoEm: new Date().toISOString() }); }
function salvarJogador(key, p) { S.players = { ...S.players, [key]: p }; render(); return Store.update(BASE_DOC, { jogadores: { [key]: p } }).catch(() => Store.set(BASE_DOC, { jogadores: S.players })); }
function salvarTorneio(tid, t) { S.torneios = { ...S.torneios, [tid]: t }; render(); return Store.set("torneios/" + tid, t); }
const pendTorneio = {}; const timersT = {};
function patchTorneio(tid, patch, atraso) {
  S.torneios = { ...S.torneios, [tid]: { ...S.torneios[tid], ...patch } };
  pendTorneio[tid] = { ...(pendTorneio[tid] || {}), ...patch };
  clearTimeout(timersT[tid]);
  timersT[tid] = setTimeout(() => { const p = pendTorneio[tid]; delete pendTorneio[tid]; Store.update("torneios/" + tid, p); }, atraso ?? 0);
}
let pendNotas = {}; let timerNotas;
function patchNota(key, nota) {
  nota = { ...nota, em: Date.now() };
  S.notas = { ...S.notas, [key]: nota };
  pendNotas[key] = nota;
  if (Store.mode === "local") setTimeout(renderTop, 800);
  clearTimeout(timerNotas);
  const tid = S.atual;
  timerNotas = setTimeout(async () => {
    const p = pendNotas; pendNotas = {};
    try { await Store.update("placares/" + tid, { notas: p }); }
    catch (e) { await Store.set("placares/" + tid, { notas: S.notas }); }
  }, 700);
}
function definirAtual(tid) { S.atual = tid; Store.set("config/app", { atual: tid }); assinarPlacar(); render(); }

let unPlacar = null;
function assinarPlacar() {
  if (unPlacar) { unPlacar(); unPlacar = null; }
  S.notas = {};
  if (!S.atual) return;
  const tid = S.atual;
  unPlacar = Store.watchDoc("placares/" + tid, d => {
    if (tid !== S.atual) return;
    const remoto = (d && d.notas) || {};
    S.notas = { ...remoto, ...pendNotas };
    if (S.view === "resultados") renderResultadosParcial(); else render();
  }, onDbErr);
}
function onDbErr(e) { if (e && e.code === "revoked") toast("O acesso a estes dados foi encerrado."); else if (e && e.code !== "unavailable") reportStoreError(e); }


/* ============ Arquivo de dados (cópia de segurança e troca entre computadores) ============ */
function metaNum(k) { try { return +localStorage.getItem(PGM + k) || 0; } catch (e) { return 0; } }
function alteradoSemSalvar() { return Store.mode === "local" && metaNum("alterado") > metaNum("salvo"); }
async function coletarDados() {
  const docs = {};
  docs["base/jogadores"] = { jogadores: S.players };
  Object.entries(S.torneios).forEach(([id, t]) => { docs["torneios/" + id] = t; });
  if (Store.mode === "db") { const qs = await Store.db.collection("placares").get(); qs.docs.forEach(d => { docs["placares/" + d.id] = d.data(); }); }
  else Object.keys(S.torneios).forEach(id => { const v = Store._lsGet("placares/" + id); if (v) docs["placares/" + id] = v; });
  if (S.atual) docs["placares/" + S.atual] = { notas: { ...((docs["placares/" + S.atual] || {}).notas || {}), ...S.notas } };
  docs["config/app"] = { atual: S.atual };
  if (Object.keys(S.marca || {}).length) docs["config/marca"] = S.marca;
  if (Object.keys(S.ranking || {}).length) docs["config/ranking"] = S.ranking;
  if (Object.keys(S.arquivos || {}).length) docs["config/arquivos"] = S.arquivos;
  return { app: "torneios-park-golf", versao: VERSAO_DADOS, salvoEm: new Date().toISOString(), docs };
}
/* Versão do formato do arquivo de dados. Arquivos antigos são ajustados ao abrir. */
const VERSAO_DADOS = 2;
function migrarDados(d) {
  const out = { ...d, docs: { ...(d.docs || {}) } };
  if (!out.docs["base/jogadores"]) out.docs["base/jogadores"] = { jogadores: {} };
  Object.keys(out.docs).filter(k => k.startsWith("torneios/")).forEach(k => {
    const id = k.slice(9); const t = { ...out.docs[k] };
    if (!t.agremModo) t.agremModo = "melhores"; if (!t.agremN) t.agremN = 4;
    out.docs[k] = t; if (!out.docs["placares/" + id]) out.docs["placares/" + id] = { notas: {} };
  });
  if ((+d.versao || 1) > VERSAO_DADOS) toast("Este arquivo foi salvo por uma versão mais nova do app. Atualize o arquivo do app para não perder informações.");
  out.versao = VERSAO_DADOS; return out;
}
async function salvarArquivoDados() {
  try {
    const d = await coletarDados(); const n = new Date();
    const carimbo = `${n.getFullYear()}-${String(n.getMonth() + 1).padStart(2, "0")}-${String(n.getDate()).padStart(2, "0")} ${String(n.getHours()).padStart(2, "0")}h${String(n.getMinutes()).padStart(2, "0")}`;
    await baixar(`Park Golf - dados - ${carimbo}.json`, JSON.stringify(d));
    try { localStorage.setItem(PGM + "salvo", String(Date.now())); } catch (e) { }
    renderTop();
  } catch (e) { console.error(e); toast("Não foi possível gerar o arquivo de dados."); }
}
async function abrirArquivoDados(file) {
  try {
    const d = JSON.parse(await file.text());
    if (!d || d.app !== "torneios-park-golf" || !d.docs) { toast("Este arquivo não é um arquivo de dados dos Torneios de Park Golf."); return; }
    const nJog = Object.keys((d.docs["base/jogadores"] || {}).jogadores || {}).length;
    const nTor = Object.keys(d.docs).filter(k => k.startsWith("torneios/")).length;
    const quando = d.salvoEm ? new Date(d.salvoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "data desconhecida";
    if (!(await confirmar(`Abrir o arquivo salvo em ${quando}, com ${nJog} jogadores e ${plural(nTor, "torneio")}?\n\nOs dados atuais deste computador serão substituídos pelos do arquivo.${alteradoSemSalvar() ? "\n\nAtenção: há alterações aqui que ainda não foram salvas em arquivo." : ""}`, { titulo: "Abrir arquivo de dados", ok: "Abrir e substituir" }))) return;
    carregarDados(d, !!Vinc.handle);
  } catch (e) { console.error(e); toast("Não foi possível ler o arquivo de dados."); }
}
/* Grava os dados do arquivo no navegador e recarrega. paraVinculado: depois de recarregar, os dados
   vão para o arquivo vinculado (quando o arquivo aberto à mão não é o vinculado) */
async function carregarDados(d, paraVinculado) {
  const docs = migrarDados(d).docs;
  const marca = Date.parse(d.salvoEm || "") || Date.now();
  localStorage.setItem(PGM + "salvo", String(marca)); localStorage.setItem(PGM + "alterado", String(paraVinculado ? marca + 1 : marca));
  try { sessionStorage.setItem("pg:carregado" + SUF, String(d.salvoEm || "")); } catch (e) { }
  await Store.substituirTudo(docs);
  Vinc.recarregando = true; location.reload();
}
window.addEventListener("beforeunload", e => { if (!Vinc.recarregando && alteradoSemSalvar()) { e.preventDefault(); e.returnValue = ""; } });

/* ============ Pasta do Google Drive: grava sozinho os dados e a planilha consolidada ============ */
const NOME_DADOS = "Park Golf - dados.json";
const NOME_XLSX = "Park Golf - Resultados consolidados.xlsx";
const EMBUTIDO = (() => { try { return window.self !== window.top; } catch (e) { return true; } })();
const FS_API = typeof window.showDirectoryPicker === "function";
const GD = typeof GDRIVE !== "undefined";
const FS_OK = GD || (FS_API && !EMBUTIDO);
const MSG_EMBUTIDO = `O app está aberto dentro de outra janela (por exemplo, uma prévia dentro de outro site), e o navegador não deixa escolher pastas nem guardar dados daí.\n\nBaixe o arquivo “Torneios Park Golf.html” para o computador e abra com dois cliques no Google Chrome ou no Microsoft Edge.`;
/* Aviso com um botão só */
function avisar(msg, titulo) {
  return new Promise(res => {
    const d = document.createElement("dialog"); d.className = "confirm"; d.setAttribute("aria-modal", "true");
    d.innerHTML = `<div class="dlg-h"><h3>${esc(titulo || "Aviso")}</h3></div><div class="dlg-b"><p style="margin:0;white-space:pre-line">${esc(msg)}</p></div><div class="dlg-f"><button class="btn pri" data-r="1">Entendi</button></div>`;
    document.body.appendChild(d);
    const fim = () => { try { d.close(); } catch (e) { } d.remove(); res(); };
    d.addEventListener("click", e => { if (e.target.closest("[data-r]")) fim(); });
    d.addEventListener("cancel", e => { e.preventDefault(); fim(); });
    d.showModal(); d.querySelector("[data-r]").focus();
  });
}
const Vinc = { handle: null, nome: "", estado: "nenhum", ultimo: 0, timer: null, gravando: false, denovo: false, recarregando: false, xlsxAviso: false };
function idbAbrir() { return new Promise((res, rej) => { const r = indexedDB.open("pg-vinculo" + SUF, 1); r.onupgradeneeded = () => r.result.createObjectStore("kv"); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); }); }
async function idbGet(k) { try { const db = await idbAbrir(); return await new Promise(res => { const q = db.transaction("kv").objectStore("kv").get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); }); } catch (e) { return null; } }
async function idbSet(k, v) { try { const db = await idbAbrir(); await new Promise(res => { const tx = db.transaction("kv", "readwrite"); if (v === null) tx.objectStore("kv").delete(k); else tx.objectStore("kv").put(v, k); tx.oncomplete = res; tx.onerror = res; }); } catch (e) { } }
const hora = ms => new Date(ms).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" });
function aoAlterarLocal() { if (Vinc.estado === "conectado") { clearTimeout(Vinc.timer); Vinc.timer = setTimeout(gravarVinculado, 2000); } }
async function iniciarVinculo() {
  if (!FS_OK || Store.mode !== "local") return;
  Vinc.base = await idbGet("base");
  let h;
  if (GD) { const desc = await idbGet("gdrive"); if (!desc) return; h = GDRIVE.pasta(desc); }
  else { h = await idbGet("pasta"); if (!h || h.kind !== "directory") return; }
  Vinc.handle = h; Vinc.nome = h.name;
  let p = "prompt"; try { p = await h.queryPermission({ mode: "readwrite" }); } catch (e) { }
  Vinc.estado = p === "granted" ? "conectado" : "precisa-permissao";
  renderTop();
  if (Vinc.estado === "conectado") await sincronizarAoConectar();
}
async function reconectar() {
  let p = "denied"; try { p = await Vinc.handle.requestPermission({ mode: "readwrite" }); } catch (e) { }
  if (p !== "granted") { toast("Sem permissão para usar a pasta. Clique de novo e escolha Permitir."); return; }
  Vinc.estado = "conectado"; renderTop(); await sincronizarAoConectar();
}
async function lerDadosPasta(dir, aceitarCopias) {
  const pasta = dir || Vinc.handle;
  let fh; try { fh = await pasta.getFileHandle(NOME_DADOS); } catch (e) { if (!(e && e.name === "NotFoundError")) throw e; }
  if (!fh && aceitarCopias) {
    /* Sem o arquivo principal: procura cópias salvas antes ("Park Golf - dados - 2026-11-28.json" etc.) e usa a mais recente */
    let melhor = null;
    try { for await (const [nome, h] of pasta.entries()) { if (h.kind !== "file" || !/^park golf - dados.*\.json$/i.test(nome)) continue; const f = await h.getFile(); if (!melhor || f.lastModified > melhor.f.lastModified) melhor = { h, f }; } } catch (e) { }
    if (melhor) fh = melhor.h;
  }
  if (!fh) return null;
  const f = await fh.getFile(); if (!f.size) return null;
  try { const d = JSON.parse(await f.text()); if (d && d.app === "torneios-park-golf" && d.docs) { d._origem = fh.name; return d; } return "invalido"; } catch (e) { return "invalido"; }
}
async function sincronizarAoConectar(forcar) {
  let d = null;
  try { d = await lerDadosPasta(); } catch (e) { if (e && e.name === "NetworkError") { Vinc.offline = true; renderTop(); return; } if (e && e.name === "NotAllowedError") { Vinc.estado = "precisa-permissao"; renderTop(); return; } Vinc.estado = "erro"; renderTop(); toast("Não foi possível ler a pasta do Drive. Verifique se ela ainda existe."); return; }
  if (d === "invalido") { Vinc.estado = "erro"; renderTop(); toast(`O arquivo “${NOME_DADOS}” da pasta não é um arquivo de dados válido.`); return; }
  const arqT = d && d.salvoEm ? Date.parse(d.salvoEm) : 0; const localT = metaNum("salvo");
  const temLocal = Object.keys(S.players).length + Object.keys(S.torneios).length > 0;
  let jaCarregado = ""; try { jaCarregado = sessionStorage.getItem("pg:carregado" + SUF) || ""; } catch (e) { }
  /* forcar: o Drive avisou que o arquivo mudou (versão diferente), mesmo que o horário seja quase igual */
  if (d && (forcar ? arqT !== localT : arqT > localT + 1000) && jaCarregado !== String(d.salvoEm || "")) {
    if (!temLocal) { toast("Carregando os dados mais novos da pasta…"); await idbSet("base", d.docs); carregarDados(d, false); return; }
    /* Outro aparelho gravou no Drive: junta com o que está aqui (ex.: duas sedes lançando pontos) e atualiza a tela sem recarregar.
       Se este aparelho tinha algo que o Drive ainda não tem, grava de volta. */
    const loc = (await coletarDados()).docs;
    const junto = mesclarDocs(Vinc.base || {}, loc, d.docs);
    const faltaNoDrive = !igual(Object.keys(junto).sort().map(k => [k, junto[k]]), Object.keys(d.docs).sort().map(k => [k, d.docs[k]]));
    await aplicarDocs(junto); Vinc.base = d.docs; idbSet("base", d.docs);
    localStorage.setItem(PGM + "salvo", String(arqT)); localStorage.setItem(PGM + "alterado", String(faltaNoDrive ? Date.now() : arqT));
    if (faltaNoDrive) { if (alteradoSemSalvar()) toast("Alterações de outro aparelho foram juntadas às deste."); await gravarVinculado(); }
    renderTop(); return;
  }
  if (!d || alteradoSemSalvar()) await gravarVinculado();
  renderTop();
}
async function escreverArquivo(dir, nome, conteudo) {
  const fh = await dir.getFileHandle(nome, { create: true }); const w = await fh.createWritable();
  await w.write(conteudo); await w.close();
}
/* Uma cópia datada por dia na subpasta "Cópias de segurança"; guarda as 30 mais recentes */
async function copiaDiaria(d) {
  const hoje = new Date().toISOString().slice(0, 10); if (Vinc.copiaDia === hoje) return;
  try {
    const sub = await Vinc.handle.getDirectoryHandle("Cópias de segurança", { create: true });
    await escreverArquivo(sub, `Park Golf - dados - ${hoje}.json`, JSON.stringify(d));
    const nomes = []; for await (const [n, h] of sub.entries()) if (h.kind === "file" && /^Park Golf - dados - \d{4}-\d{2}-\d{2}\.json$/.test(n)) nomes.push(n);
    nomes.sort().reverse().slice(30).forEach(n => sub.removeEntry(n).catch(() => { }));
    Vinc.copiaDia = hoje;
  } catch (e) { console.error(e); }
}
/* Os dados (arquivo pequeno) vão para o Drive a cada alteração. As planilhas Excel, que são maiores,
   são refeitas no máximo a cada 2 minutos, e na hora ao finalizar o torneio ou ao sair do app. */
const INTERVALO_PLANILHAS = 120000;
function agendarPlanilhas() {
  if (Vinc.timerXlsx) return;
  const falta = Math.max(5000, INTERVALO_PLANILHAS - (Date.now() - (Vinc.xlsxEm || 0)));
  Vinc.timerXlsx = setTimeout(() => { Vinc.timerXlsx = null; if (Vinc.xlsxPend) gravarVinculado(true); }, falta);
}
async function gravarPlanilhas(d) {
  await escreverArquivo(Vinc.handle, NOME_XLSX, await gerarConsolidado(d));
  /* Uma planilha por torneio, com o nome do torneio; na primeira gravação, todos; depois, os que mudaram */
  const ids = Object.keys(S.torneios).filter(id => (S.torneios[id].grupos || []).length && (!Vinc.jaGravouTodos || id === S.atual || (Vinc.xlsxIds && Vinc.xlsxIds.has(id))));
  for (const id of ids) {
    const nome = nomeArquivoTorneio(S.torneios[id]); const chave = PGM + "arq:" + id; const antigo = localStorage.getItem(chave);
    await escreverArquivo(Vinc.handle, nome, await gerarConsolidado(d, id));
    if (antigo && antigo !== nome) { try { await Vinc.handle.removeEntry(antigo); } catch (e) { } }
    localStorage.setItem(chave, nome);
  }
  Vinc.jaGravouTodos = true; Vinc.xlsxAviso = false; Vinc.xlsxPend = false; Vinc.xlsxEm = Date.now(); Vinc.xlsxIds = new Set();
  clearTimeout(Vinc.timerXlsx); Vinc.timerXlsx = null;
}
async function gravarVinculado(planilhasAgora) {
  if (Vinc.estado !== "conectado") return;
  if (Vinc.gravando) { Vinc.denovo = true; if (planilhasAgora === true) Vinc.denovoForca = true; return; }
  Vinc.gravando = true; renderTop();
  try {
    /* Google Drive pela internet: se outro aparelho gravou depois da nossa última leitura, sincroniza antes */
    if (Vinc.handle.verificarRemoto && await Vinc.handle.verificarRemoto(NOME_DADOS)) { Vinc.gravando = false; await sincronizarAoConectar(true); return; }
    const d = await coletarDados();
    await escreverArquivo(Vinc.handle, NOME_DADOS, JSON.stringify(d));
    Vinc.offline = false;
    localStorage.setItem(PGM + "salvo", String(Date.parse(d.salvoEm))); Vinc.ultimo = Date.now();
    Vinc.base = d.docs; idbSet("base", d.docs);
    try {
      Vinc.xlsxPend = true; if (S.atual) (Vinc.xlsxIds = Vinc.xlsxIds || new Set()).add(S.atual);
      if (planilhasAgora === true || !Vinc.jaGravouTodos || Date.now() - (Vinc.xlsxEm || 0) >= INTERVALO_PLANILHAS) await gravarPlanilhas(d);
      else agendarPlanilhas();
      await copiaDiaria(d);
    }
    catch (e) { console.error(e); if (!Vinc.xlsxAviso) { Vinc.xlsxAviso = true; toast("A planilha consolidada não pôde ser atualizada. Se ela estiver aberta no Excel, feche para o app atualizar."); } }
  } catch (e) {
    console.error(e);
    if (e && e.name === "NotAllowedError") Vinc.estado = "precisa-permissao";
    else if (e && e.name === "NetworkError") Vinc.offline = true;
    else { Vinc.estado = "erro"; toast("Não foi possível gravar na pasta do Drive. Verifique se ela não foi movida ou apagada."); }
  }
  Vinc.gravando = false; renderTop();
  if (Vinc.denovo) { Vinc.denovo = false; if (Vinc.denovoForca) { Vinc.denovoForca = false; gravarVinculado(true); } else aoAlterarLocal(); }
}
function abrirVincular() {
  const d = $("#dlg");
  if (GD) {
    d.innerHTML = `<div class="dlg-h"><h3>Sincronizar com o Google Drive</h3><button class="x" data-act="fechar" aria-label="Fechar">×</button></div>
    <div class="dlg-b"><p style="margin-top:0">Entre com a conta Google da associação. O app cria no Drive a pasta <b>${esc((window.PG_CONFIG || {}).nomePasta || "Park Golf")}</b> e mantém nela, sempre atualizados:</p>
    <ul class="flist"><li><b>${NOME_XLSX}</b>: resultados de todos os torneios, premiação, agremiações, holes in one, ranking e cadastro.</li><li><b>Uma planilha por torneio</b>, com o nome do torneio; ao finalizar, a planilha final e a premiação.</li><li><b>${NOME_DADOS}</b>: todos os dados do app, para abrir em outros aparelhos.</li><li><b>Cópias de segurança</b>: uma por dia, guardando as 30 mais recentes.</li></ul>
    <p class="muted small">O app só enxerga os arquivos que ele mesmo criou no seu Drive. Sem internet, ele continua funcionando e envia as alterações quando a conexão voltar. Nos outros aparelhos, entre com a mesma conta.</p></div>
    <div class="dlg-f"><button class="btn" data-act="fechar">Cancelar</button><button class="btn pri" data-act="vinc-pasta">Entrar com Google</button></div>`;
    d.showModal(); return;
  }
  d.innerHTML = `<div class="dlg-h"><h3>Sincronizar com o Google Drive</h3><button class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b">${EMBUTIDO ? `<p class="note warn" style="white-space:pre-line;margin-top:0">${esc(MSG_EMBUTIDO)}</p>` : FS_OK ? `
    <p style="margin-top:0">Escolha uma pasta dentro do <b>Google Drive para computador</b>. O app passa a manter dois arquivos atualizados nessa pasta, e o Drive leva os dois para a nuvem:</p>
    <ul class="flist"><li><b>${NOME_XLSX}</b>: planilha Excel com os resultados de todos os torneios, a premiação, os holes in one, o ranking por jogador e o cadastro.</li><li><b>Uma planilha por torneio</b>, com o nome do torneio, por exemplo “I Campeonato Brasileiro… (30-01-2027) - Resultados.xlsx”: resultados, premiação, holes in one e grupos daquele torneio.</li><li><b>${NOME_DADOS}</b>: todos os dados do app, usado para abrir em outro computador.</li><li><b>Cópias de segurança</b>: uma cópia datada por dia, guardando as 30 mais recentes.</li></ul>
    <ol class="flist"><li>Instale o Google Drive para computador (gratuito) e entre com a conta Google de vocês.</li><li>Crie uma pasta no Drive, por exemplo “Park Golf”, e escolha essa pasta no próximo passo.</li><li>Nos outros computadores, escolha a mesma pasta: o app carrega os dados que já estão lá.</li></ol>
    <p class="muted small">Sem internet, o app continua gravando na pasta e o Drive sincroniza quando a conexão voltar. Uma pessoa por vez deve alterar os dados; se dois computadores mudarem ao mesmo tempo, o app pergunta quais manter.</p>`
    : `<p class="note warn">Este navegador não permite gravar direto numa pasta. Abra o arquivo do app no <b>Google Chrome</b> ou no <b>Microsoft Edge</b>, no computador.</p><p>Enquanto isso, use <b>Baixar planilha consolidada</b> e <b>Salvar cópia dos dados</b> e coloque os arquivos na pasta do Google Drive.</p>`}
  </div><div class="dlg-f"><button class="btn" data-act="fechar">Cancelar</button>${FS_OK ? `<button class="btn pri" data-act="vinc-pasta">Escolher pasta do Drive</button>` : ""}</div>`;
  d.showModal();
}
async function vincularPasta() {
  if (GD) return vincularGoogle();
  if (EMBUTIDO) { await avisar(MSG_EMBUTIDO, "Abra o app direto no navegador"); return; }
  let dir;
  try { dir = await window.showDirectoryPicker({ id: "parkgolf", mode: "readwrite", startIn: "documents" }); }
  catch (e) {
    if (e && e.name === "AbortError") return;
    console.error(e);
    if (e && e.name === "SecurityError") { await avisar(MSG_EMBUTIDO, "O navegador bloqueou a escolha de pasta"); return; }
    await avisar(`O navegador não conseguiu abrir a escolha de pasta (${e && e.name ? e.name : "erro desconhecido"}).\n\nConfira se o app está aberto no Google Chrome ou no Microsoft Edge e tente de novo. Se a janela abrir mas recusar a pasta, escolha uma pasta dentro do Drive, como “Meu Drive / Park Golf”, e não a unidade inteira do Drive.`, "Não foi possível escolher a pasta");
    return;
  }
  let p = "granted"; try { p = await dir.queryPermission({ mode: "readwrite" }); if (p !== "granted") p = await dir.requestPermission({ mode: "readwrite" }); } catch (e) { }
  if (p !== "granted") { toast("É preciso permitir que o app grave nessa pasta."); return; }
  let d; try { d = await lerDadosPasta(dir, true); } catch (e) { toast("Não foi possível ler essa pasta."); return; }
  if (d === "invalido") { toast(`A pasta tem um “${NOME_DADOS}” que não é válido. Escolha outra pasta.`); return; }
  const temLocal = Object.keys(S.players).length + Object.keys(S.torneios).length > 0;
  let usarPasta = !!d;
  if (!d && !temLocal && !(await confirmar(`A pasta “${dir.name}” ainda não tem dados do Park Golf, e este computador também está sem dados.\n\nSe você já tem um arquivo de dados (por exemplo “Park Golf - dados - 2026-11-28.json”), cancele, coloque esse arquivo dentro da pasta “${dir.name}” e escolha a pasta de novo. Ou use Abrir dados antes de sincronizar.`, { titulo: "Pasta sem dados", ok: "Sincronizar mesmo assim" }))) return;
  if (d && temLocal) {
    const nJog = Object.keys((d.docs["base/jogadores"] || {}).jogadores || {}).length; const nTor = Object.keys(d.docs).filter(k => k.startsWith("torneios/")).length;
    usarPasta = await confirmar(`A pasta “${dir.name}” já tem dados, salvos em ${d.salvoEm ? hora(Date.parse(d.salvoEm)) : "data desconhecida"}, com ${nJog} jogadores e ${plural(nTor, "torneio")}.\n\nUsar os dados da pasta substitui os deste computador.`, { titulo: "A pasta já tem dados", ok: "Usar os da pasta" });
    if (!usarPasta && !(await confirmar(`Gravar os dados deste computador na pasta “${dir.name}”, substituindo os que estão lá?`, { titulo: "Substituir os dados da pasta", ok: "Substituir os da pasta", perigo: true }))) return;
  }
  Vinc.handle = dir; Vinc.nome = dir.name; Vinc.estado = "conectado"; await idbSet("pasta", dir); await idbSet("arquivo", null);
  $("#dlg").close();
  if (usarPasta) await idbSet("base", d.docs);
  if (usarPasta) { if (d._origem && d._origem !== NOME_DADOS) try { sessionStorage.setItem("pg:origem" + SUF, d._origem); } catch (e) { } carregarDados(d, d._origem && d._origem !== NOME_DADOS); }
  else { await gravarVinculado(); if (Vinc.estado === "conectado") toast(`Pronto: dados e planilha consolidada agora são gravados na pasta “${dir.name}”.`); }
}
/* Versão hospedada: entra com a conta Google e usa a pasta "Park Golf" criada pelo app no Drive */
async function vincularGoogle() {
  let dir;
  try { dir = await GDRIVE.escolherPasta(); }
  catch (e) {
    console.error(e);
    if (e && e.name === "ConfigError") { await avisar("O login com Google ainda não foi configurado neste endereço. Quem instalou o app precisa preencher o arquivo config.js (veja o guia de instalação).", "Login Google não configurado"); return; }
    if (e && e.name === "NetworkError") { await avisar("Sem internet agora. Conecte-se para entrar com a conta Google; enquanto isso, o app continua funcionando e guardando os dados neste aparelho.", "Sem conexão"); return; }
    toast("O login com Google não foi concluído."); return;
  }
  let d; try { d = await lerDadosPasta(dir, true); } catch (e) { toast("Não foi possível ler a pasta no Google Drive."); return; }
  if (d === "invalido") { toast(`O arquivo “${NOME_DADOS}” no Drive não é válido.`); return; }
  const temLocal = Object.keys(S.players).length + Object.keys(S.torneios).length > 0;
  let usarPasta = !!d;
  if (d && temLocal) {
    const nJog = Object.keys((d.docs["base/jogadores"] || {}).jogadores || {}).length; const nTor = Object.keys(d.docs).filter(k => k.startsWith("torneios/")).length;
    usarPasta = await confirmar(`O Google Drive (${dir.email || dir.name}) já tem dados, salvos em ${d.salvoEm ? hora(Date.parse(d.salvoEm)) : "data desconhecida"}, com ${nJog} jogadores e ${plural(nTor, "torneio")}.\n\nUsar os dados do Drive substitui os deste aparelho.`, { titulo: "O Drive já tem dados", ok: "Usar os do Drive" });
    if (!usarPasta && !(await confirmar("Gravar os dados deste aparelho no Google Drive, substituindo os que estão lá?", { titulo: "Substituir os dados do Drive", ok: "Substituir os do Drive", perigo: true }))) return;
  }
  Vinc.handle = dir; Vinc.nome = dir.name; Vinc.estado = "conectado"; await idbSet("gdrive", dir.descritor());
  if ($("#dlg").open) $("#dlg").close();
  if (usarPasta) { await idbSet("base", d.docs); carregarDados(d, false); }
  else { await gravarVinculado(); if (Vinc.estado === "conectado") toast(`Pronto: os dados agora ficam no Google Drive, na pasta “${dir.name}”.`); }
}
async function desvincular() {
  if (!(await confirmar(GD ? `Sair da conta Google${Vinc.handle && Vinc.handle.email ? " " + Vinc.handle.email : ""}? Os arquivos continuam no Drive e os dados continuam neste aparelho, mas deixam de sincronizar.` : `Parar de sincronizar com a pasta “${Vinc.nome}”? Os arquivos continuam no Drive e os dados continuam neste computador.`, { titulo: GD ? "Sair da conta Google" : "Desconectar pasta", ok: GD ? "Sair" : "Desconectar" }))) return;
  clearTimeout(Vinc.timer); await idbSet("pasta", null); await idbSet("gdrive", null); if (GD) { GDRIVE.sair(); if (typeof ACESSO !== "undefined" && ACESSO.lista().length) { ACESSO.esquecer(); conferirAcesso(); } }
  Object.assign(Vinc, { handle: null, nome: "", estado: "nenhum" }); renderTop(); toast(GD ? "Você saiu da conta Google." : "Pasta desconectada.");
}

/* ===== Junção de alterações feitas em dois aparelhos =====
   base: o que estava no Drive na última sincronização; loc: este aparelho; rem: o Drive agora.
   Pontos: por jogador, vale o lançamento mais recente. Jogadores: por jogador. Demais dados: por campo. */
const igual = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
function mesclar3(b, l, r) {
  if (igual(l, r)) return l;
  if (igual(l, b)) return r;
  if (igual(r, b)) return l;
  if (l && r && typeof l === "object" && typeof r === "object" && !Array.isArray(l) && !Array.isArray(r)) {
    const v = { ...r }; b = b || {};
    Object.keys(l).forEach(k => { if (!igual(l[k], b[k])) v[k] = l[k]; });
    Object.keys(b).forEach(k => { if (!(k in l) && igual(r[k], b[k])) delete v[k]; });
    return v;
  }
  return l;
}
function mesclarDocs(base, loc, rem) {
  const out = {};
  new Set([...Object.keys(loc), ...Object.keys(rem)]).forEach(p => {
    const b = base[p], l = loc[p], r = rem[p]; let v;
    if (igual(l, r)) v = l;
    else if (p.startsWith("placares/")) {
      const nl = (l && l.notas) || {}, nr = (r && r.notas) || {}, notas = {};
      new Set([...Object.keys(nl), ...Object.keys(nr)]).forEach(k => { const a = nl[k], c = nr[k]; notas[k] = a === undefined ? c : c === undefined ? a : igual(a, c) ? a : ((+c.em || 0) > (+a.em || 0) ? c : a); });
      v = { ...(r || {}), ...(l || {}), notas };
    } else if (p === "base/jogadores" && l && r) {
      const jb = (b && b.jogadores) || {}, jl = l.jogadores || {}, jr = r.jogadores || {}, jog = {};
      new Set([...Object.keys(jl), ...Object.keys(jr)]).forEach(k => { const x = mesclar3(jb[k], jl[k], jr[k]); if (x) jog[k] = x; });
      v = { ...r, ...l, jogadores: jog };
    } else v = mesclar3(b, l, r);
    if (v !== undefined && v !== null) out[p] = v;
  });
  return out;
}
/* Troca os dados deste aparelho e atualiza a tela, sem recarregar a página */
async function aplicarDocs(docs) {
  const antes = Object.keys(Store.mem);
  await Store.substituirTudo(docs);
  new Set([...antes, ...Object.keys(docs)]).forEach(p => Store._emit(p));
}
/* Com o Google Drive, confere a cada 30 segundos se outro aparelho gravou algo */
setInterval(async () => {
  if (document.visibilityState !== "visible" || Vinc.estado !== "conectado" || !Vinc.handle || !Vinc.handle.verificarRemoto || Vinc.gravando || !navigator.onLine) return;
  try { if (await Vinc.handle.verificarRemoto(NOME_DADOS)) await sincronizarAoConectar(true); } catch (e) { }
}, 30000);
/* Ao sair do app (fechar, trocar de aba, bloquear o celular), grava o que estiver pendente, inclusive as planilhas */
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState !== "hidden" || Vinc.estado !== "conectado") return;
  if (Vinc.timer && alteradoSemSalvar()) { clearTimeout(Vinc.timer); Vinc.timer = null; gravarVinculado(true); }
  else if (Vinc.xlsxPend && !Vinc.gravando) gravarVinculado(true);
});
window.addEventListener("online", () => { if (Vinc.estado === "conectado") { Vinc.offline = false; gravarVinculado(); } renderTop(); });
window.addEventListener("offline", () => renderTop());
document.addEventListener("visibilitychange", async () => {
  if (document.visibilityState !== "visible" || Vinc.estado !== "conectado" || !Vinc.handle || !Vinc.handle.verificarRemoto || Vinc.gravando) return;
  try { if (await Vinc.handle.verificarRemoto(NOME_DADOS)) await sincronizarAoConectar(true); } catch (e) { }
});
/* ============ Planilha consolidada (todos os torneios) ============ */
function nomeArquivoTorneio(t) {
  const dt = t.datas && t.datas[0] ? " (" + t.datas[0].split("-").reverse().join("-") + ")" : "";
  return `${String(t.nome || "Torneio").trim()}${dt} - ${t.finalizado ? "Resultados finais" : "Resultados"}.xlsx`.replace(/[\\/:*?"<>|]/g, "-").replace(/\s+/g, " ");
}
async function gerarConsolidado(dados, soTorneio, so) {
  if (typeof XLSX === "undefined") throw new Error("XLSX indisponível");
  const docs = dados ? dados.docs : (await coletarDados()).docs;
  const players = (docs["base/jogadores"] || {}).jogadores || {};
  const tors = Object.entries(docs).filter(([k]) => k.startsWith("torneios/") && (!soTorneio || k.slice(9) === soTorneio)).map(([k, t]) => ({ id: k.slice(9), t, notas: ((docs["placares/" + k.slice(9)] || {}).notas) || {} }))
    .sort((a, b) => String(a.t.datas?.[0] || "").localeCompare(String(b.t.datas?.[0] || "")));
  const camposTodos = [...new Set(tors.flatMap(x => x.t.campos || []))].sort();
  const dt = iso => iso ? new Date(iso + "T12:00:00") : "";
  const resumo = [["TORNEIO", "DATA 1º DIA", "DATA 2º DIA", "DIAS", "INSCRITOS", "GRUPOS", "JOGADORES COM PONTOS", "HOLES IN ONE", "RESULTADO FINAL", "SITUAÇÃO", "FINALIZADO EM"]];
  const agr = [["TORNEIO", "DATA", "COLOCAÇÃO", "AGREMIAÇÃO", "REGRA", "PONTUAÇÃO", "JOGADORES", "COM PONTOS", "MÉDIA GERAL", "TOTAIS QUE CONTARAM", "MELHOR JOGADOR", "HOLES IN ONE"]];
  const headRes = ["TORNEIO", "DATA", "CATEGORIA", "COLOCAÇÃO", "PREMIADO", "ID", "NOME", "SOBRENOME", "GÊNERO", "CIDADE", "IDADE", "GRUPO", "LÍDER", "HANDICAP"];
  [1, 2].forEach(d => { camposTodos.forEach(c => headRes.push(`${c} ${d}º DIA`)); headRes.push(`SOMA ${d}º DIA`); });
  headRes.push("TOTAL", "HOLES IN ONE", "QTD HOLE IN ONE");
  const res = [headRes]; const prem = [["TORNEIO", "DATA", "CATEGORIA", "COLOCAÇÃO", "TOTAL", "NOME COMPLETO", "CIDADE", "ID"]];
  const hio = [["TORNEIO", "DATA", "ID", "NOME COMPLETO", "CIDADE", "CATEGORIA", "BURACO"]]; const rk = {};
  tors.forEach(({ t, notas }) => {
    const { porCat, linhas } = classificar(t, players, notas);
    const ra = classificarAgremiacoes(t, linhas); const regra = ra.modo === "melhores" ? `Soma dos ${ra.N} melhores` : "Média de todos";
    ra.lista.forEach(a => agr.push([t.nome, dt(t.datas?.[0]), a.pos || "", a.nome, regra, a.valor ?? "", a.jogadores, a.comPontos, a.media ?? "", a.contam.map(x => `${x.l.p.nome} ${x.l.p.sobrenome} (${x.total})`.trim()).join("; "), a.melhor ? `${a.melhor.p.nome} ${a.melhor.p.sobrenome}`.trim() : "", a.hio || ""]));
    const lider = {}; (t.grupos || []).forEach(g => g.jogadores.forEach(j => { lider[j.key] = j.lider; }));
    resumo.push([t.nome, dt(t.datas?.[0]), t.dias == 2 ? dt(t.datas?.[1]) : "", +t.dias || 1, (t.inscritos || []).length, (t.grupos || []).length, linhas.filter(l => l.total !== null).length, linhas.reduce((a, l) => a + l.hioN, 0), t.dias == 2 ? (t.formato === "melhor" ? "Melhor dia" : "Soma dos 2 dias") : "1 dia", t.finalizado ? "Finalizado" : "Em andamento", t.finalizado ? new Date(t.finalizado.em) : ""]);
    Object.entries(porCat).forEach(([cat, arr]) => arr.forEach(l => {
      const n = notas[l.key] || {}; const p = l.p; const premiado = l.pos && l.pos <= t.premiados;
      const row = [t.nome, dt(t.datas?.[0]), cat, l.pos || "", premiado ? "SIM" : "", p.codigo, p.nome, p.sobrenome, p.genero, p.cidade, idadeNoTorneio(p, t) ?? "", l.grupo, lider[l.key] ? "SIM" : "", l.h ?? ""];
      [1, 2].forEach(d => { camposTodos.forEach(c => { const i = (t.campos || []).indexOf(c); row.push(i >= 0 && t.dias >= d ? ((n["d" + d] || [])[i] ?? "") : ""); }); row.push(t.dias >= d ? (l["s" + d] ?? "") : ""); });
      row.push(l.total ?? "", l.hio || "", l.hioN || ""); res.push(row);
      if (premiado) prem.push([t.nome, dt(t.datas?.[0]), cat, l.pos, l.total, `${p.nome} ${p.sobrenome}`.trim(), p.cidade, p.codigo]);
      (l.hioLista || []).forEach(b => hio.push([t.nome, dt(t.datas?.[0]), p.codigo, `${p.nome} ${p.sobrenome}`.trim(), p.cidade, cat, b]));
      const r = rk[l.key] = rk[l.key] || { p, jog: 0, vit: 0, pod: 0, prem: 0, melhorPos: null, melhorTot: null, soma: 0, nTot: 0, hio: 0 };
      r.p = players[l.key] || p; r.jog++; if (l.pos === 1) r.vit++; if (l.pos && l.pos <= 3) r.pod++; if (premiado) r.prem++;
      if (l.pos && (r.melhorPos === null || l.pos < r.melhorPos)) r.melhorPos = l.pos;
      if (l.total !== null) { r.soma += l.total; r.nTot++; if (r.melhorTot === null || l.total < r.melhorTot) r.melhorTot = l.total; }
      r.hio += l.hioN;
    }));
  });
  const rank = [["ID", "NOME COMPLETO", "CIDADE", "GÊNERO", "TORNEIOS JOGADOS", "VITÓRIAS", "PÓDIOS (ATÉ 3º)", "PREMIAÇÕES", "MELHOR COLOCAÇÃO", "MELHOR TOTAL", "MÉDIA DOS TOTAIS", "HOLES IN ONE"]];
  Object.values(rk).sort((a, b) => b.vit - a.vit || b.pod - a.pod || b.prem - a.prem || b.hio - a.hio || byName(a.p, b.p))
    .forEach(r => rank.push([r.p.codigo, `${r.p.nome} ${r.p.sobrenome}`.trim(), r.p.cidade, r.p.genero, r.jog, r.vit, r.pod, r.prem, r.melhorPos ? r.melhorPos + "º" : "", r.melhorTot ?? "", r.nTot ? Math.round(r.soma / r.nTot * 10) / 10 : "", r.hio]));
  const cad = [["ID", "NOME", "SOBRENOME", "GENERO", "CIDADE", "DATA NASCIMENTO", "PERFIL LIDER", "FEDERADO"]];
  Object.values(players).sort(byName).forEach(p => cad.push([p.codigo, p.nome, p.sobrenome, p.genero, p.cidade, p.nascimento ? dt(p.nascimento) : "", p.lider ? "SIM" : "NÃO", p.federado ? "SIM" : "NÃO"]));
  const wb = XLSX.utils.book_new();
  const aba = (nome, rows, larg) => {
    const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: "dd/mm/yyyy" });
    ws["!cols"] = rows[0].map((h, i) => ({ wch: (larg && larg[i]) || Math.max(8, Math.min(34, Math.max(...rows.slice(0, 200).map(r => String(r[i] instanceof Date ? "00/00/0000" : (r[i] ?? "")).length), String(h).length) + 2)) }));
    if (rows.length > 1) ws["!autofilter"] = { ref: XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: rows.length - 1, c: rows[0].length - 1 } }) };
    XLSX.utils.book_append_sheet(wb, ws, nome);
  };
  if (soTorneio) {
    const t = (tors[0] || {}).t || {};
    const gr = [["GRUPO", "TURMA", "SEDE 1º DIA", "SEDE 2º DIA", "CAMPO", "BURACO", "ORDEM NO GRUPO", "LÍDER", "ID", "NOME COMPLETO", "CIDADE", "GÊNERO", "IDADE", "CATEGORIA"]];
    ordenarGruposLista(t.grupos || []).forEach(g => g.jogadores.forEach((j, i) => { const p = players[j.key] || j.snap; gr.push([rotulo(g.id), multiSede(t) ? (g.turma || "") : "", multiSede(t) ? sedeDe(t, g, 1) : "", multiSede(t) && t.dias == 2 ? sedeDe(t, g, 2) : "", g.campo, g.buraco, i + 1, j.lider ? "SIM" : "", p.codigo, `${p.nome} ${p.sobrenome}`.trim(), p.cidade, p.genero, idadeNoTorneio(p, t) ?? "", categoriaDe(p, t)]); }));
    if (so === "agrem") { aba("Agremiações", agr); }
    else { aba("Resumo", resumo); aba("Resultados", res); aba("Premiação", prem); aba("Agremiações", agr); aba("Holes in one", hio); aba("Grupos", gr); }
    wb.Props = { Title: `${t.nome || "Torneio"} - Resultados`, CreatedDate: new Date() };
  } else {
    aba("Resultados", res); aba("Premiação", prem); aba("Agremiações", agr); aba("Holes in one", hio); aba("Ranking por jogador", rank); aba("Torneios", resumo); aba("Jogadores", cad);
    wb.Props = { Title: "Torneios de Park Golf - Resultados consolidados", CreatedDate: new Date() };
  }
  return new Uint8Array(XLSX.write(wb, { bookType: "xlsx", type: "array" }));
}
async function baixarConsolidado() {
  try { await baixar(NOME_XLSX, new Blob([await gerarConsolidado()], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" })); }
  catch (e) { console.error(e); toast("Não foi possível gerar a planilha consolidada."); }
}

/* ============ Histórico do jogador ============ */
const cacheNotas = {};
async function notasDoTorneio(tid) {
  if (S.arq.notas[tid]) return S.arq.notas[tid];
  if (tid === S.atual) return S.notas;
  if (Store.mode === "db") {
    if (!cacheNotas._carregado) { try { const qs = await Store.db.collection("placares").get(); qs.docs.forEach(d => { cacheNotas[d.id] = (d.data() || {}).notas || {}; }); } catch (e) { } cacheNotas._carregado = true; }
    return cacheNotas[tid] || {};
  }
  return (Store._lsGet("placares/" + tid) || {}).notas || {};
}
async function historicoJogador(key) {
  const out = [];
  for (const [tid, t] of Object.entries(todosTorneios())) {
    const g = (t.grupos || []).find(g => g.jogadores.some(j => j.key === key));
    if (!g && !(t.inscritos || []).includes(key)) continue;
    let l = null;
    if (g) { const { linhas, porCat } = classificar(t, S.players, await notasDoTorneio(tid)); l = linhas.find(x => x.key === key); if (l) { const arr = porCat[l.cat || "Sem categoria"] || []; const m = arr.find(x => x.key === key); if (m) l = m; } }
    out.push({ tid, t, grupo: g ? rotulo(g.id) : "", cat: l ? l.cat : categoriaDe(S.players[key], t), total: l ? l.total : null, pos: l ? l.pos : null, hio: l ? l.hio : "", hioN: l ? l.hioN : 0, lider: g ? g.jogadores.find(j => j.key === key).lider : false });
  }
  return out.sort((a, b) => String(b.t.datas?.[0] || "").localeCompare(String(a.t.datas?.[0] || "")));
}
async function mostrarHistorico(key) {
  const box = $("#hist"); if (!box) return;
  const h = await historicoJogador(key);
  if (!$("#hist")) return;
  const vit = h.filter(x => x.pos === 1).length, pod = h.filter(x => x.pos && x.pos <= 3).length, hio = h.reduce((a, x) => a + (x.hioN || 0), 0);
  box.innerHTML = h.length ? `<p class="small muted" style="margin:0 0 8px">${plural(h.length, "torneio")}${pod ? `, ${plural(pod, "pódio")} (${plural(vit, "vitória")})` : ""}${hio ? `, ${plural(hio, "hole in one", "holes in one")}` : ""}.</p>
    <div class="tw"><table class="t"><thead><tr><th>Torneio</th><th>Data</th><th class="c">Cat.</th><th class="c">Grupo</th><th class="r">Total</th><th class="c">Colocação</th></tr></thead><tbody>
    ${h.map(x => `<tr${x.pos && x.pos <= x.t.premiados ? ' class="prem" style="background:var(--ok-bg)"' : ""}><td>${esc(x.t.nome)}${x.lider ? ` <span class="tag lider">líder</span>` : ""}${x.hio ? ` <span class="tag lider">${x.hioN > 1 ? x.hioN + " HIO" : "HIO"}: ${esc(x.hio)}</span>` : ""}</td><td class="num">${fmtDate(x.t.datas?.[0])}</td><td class="c">${esc(x.cat)}</td><td class="c">${esc(x.grupo) || `<span class="muted small">inscrito</span>`}</td><td class="r num">${x.total ?? ""}</td><td class="c num"><b>${x.pos ? x.pos + "º" : ""}</b></td></tr>`).join("")}
    </tbody></table></div>` : `<p class="muted small" style="margin:0">Ainda não jogou nenhum torneio registrado aqui.</p>`;
}

/* Confirmação dentro da página (as janelas nativas do navegador são bloqueadas em alguns ambientes) */
function confirmar(msg, opts) {
  opts = opts || {};
  return new Promise(res => {
    const d = document.createElement("dialog"); d.className = "confirm"; d.setAttribute("aria-modal", "true");
    d.innerHTML = `<div class="dlg-h"><h3>${esc(opts.titulo || "Confirmar")}</h3></div><div class="dlg-b"><p style="margin:0;white-space:pre-line">${esc(msg)}</p></div><div class="dlg-f"><button class="btn" data-r="0">Cancelar</button><button class="btn ${opts.perigo ? "danger" : "pri"}" data-r="1">${esc(opts.ok || "Confirmar")}</button></div>`;
    document.body.appendChild(d);
    const fim = v => { try { d.close(); } catch (e) { } d.remove(); res(v); };
    d.addEventListener("click", e => { const b = e.target.closest("[data-r]"); if (b) { e.stopPropagation(); fim(b.dataset.r === "1"); } });
    d.addEventListener("cancel", e => { e.preventDefault(); fim(false); });
    d.showModal(); const ok = d.querySelector('[data-r="0"]'); if (ok) ok.focus();
  });
}
async function excluirTorneio() {
  const t = T(); if (!t) return;
  if (!(await confirmar(`Excluir o torneio “${t.nome}” com inscrições, grupos e resultados?\n\nEsta ação não pode ser desfeita. Se quiser guardar uma cópia antes, use Salvar dados ou Baixar resultados em Excel.`, { titulo: "Excluir torneio", ok: "Excluir torneio", perigo: true }))) return;
  const id = S.atual; clearTimeout(timersT[id]); delete pendTorneio[id];
  if (S.atual === id) { clearTimeout(timerNotas); pendNotas = {}; }
  const rest = Object.keys(S.torneios).filter(x => x !== id);
  const n = { ...S.torneios }; delete n[id]; S.torneios = n;
  await Promise.all([Store.del("torneios/" + id), Store.del("placares/" + id)]).catch(() => { });
  definirAtual(rest[0] || null); toast("Torneio excluído.");
}
/* ============ Roteamento e moldura ============ */
function irPara(v) { if (v !== "inicio" && v !== "ranking" && !VIEWS.some(x => x[0] === v)) v = "inicio"; S.view = v; if (location.hash.slice(1) !== v) atualizarEndereco(v); render(); window.scrollTo(0, 0); }
/* Atualiza o #endereço da tela; em janelas embutidas (prévia do chat) o navegador bloqueia, e a navegação segue sem ele */
function atualizarEndereco(v) {
  try { history.replaceState(null, "", "#" + v); return; } catch (e) { }
  try { if (location.protocol !== "about:") location.hash = v; } catch (e) { }
}
window.addEventListener("hashchange", () => { const v = location.hash.slice(1); if (v && v !== S.view) irPara(v); });

function navMeta(v) {
  const t = T();
  if (v === "jogadores") return String(Object.keys(S.players).length);
  if (!t) return "";
  if (v === "torneio") return t.datas?.[0] ? fmtDate(t.datas[0]) : "";
  if (v === "inscricoes") return String((t.inscritos || []).length);
  if (v === "grupos") return (t.grupos || []).length ? String(t.grupos.length) : "";
  if (v === "resultados") { const tot = (t.grupos || []).reduce((a, g) => a + g.jogadores.length, 0); if (!tot) return ""; const com = (t.grupos || []).reduce((a, g) => a + g.jogadores.filter(j => { const n = S.notas[j.key]; return n && (somaDia(n.d1) !== null || somaDia(n.d2) !== null); }).length, 0); return `${com} de ${tot}`; }
  return "";
}
function renderTop() {
  $("#steps").innerHTML = `<button class="nav-i nav-home" data-go="inicio" ${S.view === "inicio" ? 'aria-current="page"' : ""}><span class="n">${ic("home")}</span><span class="l">Início</span></button><button class="nav-i nav-home" data-go="ranking" ${S.view === "ranking" ? 'aria-current="page"' : ""}><span class="n">${ic("trophy")}</span><span class="l">Ranking do ano</span></button><div class="nav-sep" aria-hidden="true"></div>` + (T() && T().finalizado ? `<div class="nav-cons">${ic("check")}<span>Torneio finalizado<small>Só consulta. Os dados estão bloqueados.</small></span></div>` : "") + VIEWS.map(([v, l], i) => { const fin = (!T() || T().finalizado) && v !== "jogadores"; const m = fin && v !== "resultados" ? "" : navMeta(v); const ok = !fin && etapaFeita(v); return `<button class="nav-i${ok ? " feita" : ""}${fin && (v !== "resultados" || !T()) ? " cons" : ""}" data-go="${v}" ${S.view === v ? 'aria-current="page"' : ""} title="Etapa ${i + 1}${ok ? " (concluída)" : ""}"><span class="n">${ic(ICONE_ETAPA[v])}${ok ? `<span class="ok">${ic("check")}</span>` : ""}</span><span class="l">${l}</span>${m ? `<span class="m num">${esc(m)}</span>` : ""}</button>`; }).join("");
  const mk = marcaAtual(); const br = $("#brand");
  if (br) br.innerHTML = `${mk.logo ? `<img class="blogo" src="${esc(mk.logo)}" alt="">` : `<svg class="blogo" viewBox="0 0 34 34" aria-hidden="true"><rect width="34" height="34" rx="9" fill="#1D6A43"/><ellipse cx="17" cy="27" rx="10" ry="2.6" fill="rgba(255,255,255,.18)"/><path d="M13 27V7" stroke="#fff" stroke-width="2.2" stroke-linecap="round"/><path d="M14 7.4l10 3.9-10 3.9z" fill="#F2C200"/><circle cx="21" cy="25.6" r="2.3" fill="#fff"/></svg>`}<span class="bt">${esc(mk.nome || "Torneios de Park Golf")}<small>${mk.nome ? "Torneios de Park Golf" : "Gestão de torneios"}</small></span>`;
  const tt = T(); const si = situacao(tt); const ti = $("#tinfo");
  if (ti) ti.innerHTML = tt ? `<span class="chip ${si[1]}">${si[0]}</span>${tt.datas?.[0] ? `<span>${fmtDate(tt.datas[0])}${tt.dias == 2 && tt.datas?.[1] ? " e " + fmtDate(tt.datas[1]) : ""}</span>` : ""}${tt.finalizado ? `<button class="linkish fechar-t" data-act="fechar-t" title="Fechar este torneio e voltar ao Início">Fechar</button>` : ""}` : `<button class="linkish" data-act="novo-torneio">${ic("plus")}Criar torneio</button>`;
  const ts = Object.entries(S.torneios).sort((a, b) => String(b[1].datas?.[0] || "").localeCompare(String(a[1].datas?.[0] || "")));
  const sel = $("#tsel");
  const opT = ([id, t]) => `<option value="${esc(id)}" ${id === S.atual ? "selected" : ""}>${esc(t.nome)}${t.datas?.[0] ? " (" + fmtDate(t.datas[0]) + ")" : ""}</option>`;
  const tsA = ts.filter(([, t]) => !t.finalizado), tsF = ts.filter(([, t]) => t.finalizado);
  sel.innerHTML = (ts.length && !S.atual ? `<option value="" selected>Nenhum torneio aberto</option>` : "") + (ts.length ? (tsA.length ? `<optgroup label="Em andamento">${tsA.map(opT).join("")}</optgroup>` : "") + (tsF.length ? `<optgroup label="Finalizados (consulta)">${tsF.map(opT).join("")}</optgroup>` : "") : `<option value="">Nenhum torneio criado</option>`);
  sel.disabled = !ts.length;
  const salvo = metaNum("salvo"); const pend = alteradoSemSalvar();
  let st = "", cls = "", acoes = "";
  const abrir = `<label class="mi">${ic("folder")}Abrir arquivo de dados<input type="file" id="abrir-dados" accept=".json,application/json" hidden></label>`;
  const planilha = `<button class="mi" data-act="baixar-consolidado" title="Excel com resultados de todos os torneios, premiação, holes in one, ranking e cadastro">${ic("sheet")}Baixar planilha consolidada</button>`;
  const copia = `<button class="mi" data-act="salvar-dados" title="Baixa uma cópia datada de todos os dados">${ic("save")}Salvar cópia dos dados</button>`;
  const marcaBtn = `<button class="mi" data-act="marca">${ic("image")}Identidade da organização</button>`;
  const sair = `<button class="mi" data-act="desvincular">${ic("logout")}${GD ? "Sair da conta Google" : "Desconectar pasta"}</button>`;
  const menu = itens => `<details class="menu"><summary>${ic("more")}Dados e arquivos</summary><div class="menu-p" role="menu">${itens}</div></details>`;
  if (Store.mode === "local") {
    if (Vinc.estado !== "nenhum" && GD && (Vinc.offline || !navigator.onLine)) {
      cls = "warn"; st = "Sem internet: tudo fica salvo neste aparelho e vai para o Google Drive quando a conexão voltar";
      acoes = menu(`${planilha}${copia}${abrir}${marcaBtn}`);
    } else if (Vinc.estado === "conectado") {
      cls = "ok"; st = GD ? (Vinc.gravando || pend ? `Enviando ao Google Drive…` : `Sincronizado com o Google Drive${Vinc.handle && Vinc.handle.email ? `<small>${esc(Vinc.handle.email)}</small>` : ""}${salvo ? ` às ${new Date(salvo).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}`) : Vinc.gravando || pend ? `Sincronizando com a pasta “${esc(Vinc.nome)}”…` : `Sincronizado com a pasta “${esc(Vinc.nome)}”${salvo ? ` às ${new Date(salvo).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}` : ""}`;
      acoes = menu(`${planilha}${copia}${abrir}${marcaBtn}<hr>${sair}`);
    } else if (Vinc.estado === "precisa-permissao") {
      cls = "warn"; st = GD ? "Entre de novo com a conta Google para sincronizar" : `A pasta “${esc(Vinc.nome)}” precisa ser reconectada`;
      acoes = `<button class="sbtn main" data-act="reconectar" title="O navegador pede permissão a cada vez que o app é aberto">${ic("cloud")}${GD ? "Entrar com Google" : "Reconectar ao Google Drive"}</button>` + menu(`${planilha}${copia}${abrir}${marcaBtn}<hr>${sair}`);
    } else if (Vinc.estado === "erro") {
      cls = "bad"; st = `Erro ao sincronizar com “${esc(Vinc.nome)}”`;
      acoes = `<button class="sbtn main" data-act="reconectar">Tentar de novo</button>` + menu(`<button class="mi" data-act="vincular">${ic("folder")}${GD ? "Entrar com outra conta" : "Escolher outra pasta"}</button>${planilha}${copia}${abrir}${marcaBtn}`);
    } else {
      cls = EMBUTIDO ? "bad" : (pend ? "warn" : ""); st = EMBUTIDO ? "Prévia: abra o arquivo direto no navegador para guardar os dados" : pend ? "Há alterações fora do Google Drive" : (salvo ? `Cópia salva em ${hora(salvo)}` : "Dados só neste computador");
      acoes = `<button class="sbtn main" data-act="vincular">${ic("cloud")}Conectar Google Drive</button>` + menu(`${planilha}${copia}${abrir}${marcaBtn}`);
    }
  } else if (Store.mode === "db") {
    cls = S.demora ? "bad" : "ok"; st = S.demora ? "Sem conexão com os dados" : "Dados salvos na nuvem";
    acoes = menu(`${planilha}<button class="mi" data-act="salvar-dados" title="Baixa todos os dados num arquivo que abre na versão independente">${ic("save")}Baixar dados</button>${marcaBtn}`);
  }
  $("#status").innerHTML = st ? `<span class="dot ${cls}"></span><span>${st}</span>` : "";
  const vs = $("#versao"); if (vs) vs.innerHTML = `<button class="linkish" data-act="sobre">Versão ${APP_VERSAO}${AMB ? ` · <span class="amb">${esc(AMB)}</span>` : ""}</button>${typeof GDRIVE !== "undefined" ? ` · <a class="linkish" href="manual.html" target="_blank" rel="noopener">Manual de uso</a>` : ""}<div class="autor">Feito por Felippe Ichi</div>`;
  const dd = $("#dados"); if (dd) { const aberto = !!dd.querySelector("details[open]"); dd.innerHTML = acoes; if (aberto) { const m = dd.querySelector("details"); if (m) m.open = true; } }
}
/* Arquivo grande demais trava a página ao ser lido: barra antes de abrir (planilhas e backups reais ficam bem abaixo disso) */
const LIMITE_ARQ = 30 * 1024 * 1024;
function arquivoGrande(f) { if (f && f.size > LIMITE_ARQ) { toast(`O arquivo “${f.name}” tem ${(f.size / 1048576).toFixed(0)} MB, acima do limite de 30 MB. Confira se é o arquivo certo.`); return true; } return false; }
document.addEventListener("change", e => { const el = e.target; if (el && el.type === "file" && [...(el.files || [])].some(arquivoGrande)) { e.stopImmediatePropagation(); el.value = ""; } }, true);
function render() {
  if (S.view === "resultados" && S.resTab === "lancar" && document.activeElement && document.activeElement.dataset && document.activeElement.dataset.sc && $("#res-body")) { renderTop(); renderResultadosParcial(); return; }
  renderTop();
  const m = $("#main");
  if (S.carregando && Store.mode !== "local") { m.innerHTML = `<div class="empty">${S.demora ? "Os dados ainda não carregaram. Verifique a conexão; a página tenta de novo sozinha." : "Carregando dados…"}</div>`; return; }
  const fn = { inicio: vInicio, ranking: vRanking, jogadores: vJogadores, torneio: vTorneio, inscricoes: vInscricoes, grupos: vGrupos, impressos: vImpressos, resultados: vResultados }[S.view];
  const foco = document.activeElement && document.activeElement.id; const selStart = document.activeElement && document.activeElement.selectionStart;
  m.innerHTML = fn();
  if (foco) { const el = document.getElementById(foco); if (el) { el.focus(); try { if (selStart != null) el.setSelectionRange(selStart, selStart); } catch (e) { } } }
  if (S.view === "impressos") montarPreview();
}
function semTorneio(msg) { return `<div class="panel empty"><p>${msg || (Object.keys(S.torneios).length ? "Nenhum torneio aberto. Crie um novo ou abra um torneio no Início." : "Crie um torneio para continuar.")}</p><div class="bar" style="justify-content:center"><button class="btn pri" data-act="novo-torneio">${ic("plus")}Criar torneio</button>${Object.keys(S.torneios).length ? `<button class="btn" data-go="inicio">Ir para o Início</button>` : ""}</div></div>`; }

function exIdade(t, regra) { return idadeNoTorneio({ nascimento: "1947-12-10" }, { ...t, regraIdade: regra }); }
function rotIdade(t) { return t && t.regraIdade === "data" && t.datas?.[0] ? `Idade em ${fmtDate(t.datas[0])}` : `Idade em ${anoRef(t)}`; }
function dicaIdade(t) { return t && t.regraIdade === "data" ? "Idade completa na data do torneio" : `Idade que completa em ${anoRef(t)} (ano do torneio menos o ano de nascimento)`; }
function anoRef(t) { return t && t.datas && t.datas[0] ? +t.datas[0].slice(0, 4) : new Date().getFullYear(); }

/* ============ Versão ============ */
const APP_VERSAO = "1.8.2";
const NOVIDADES = [
  ["1.8.2", "11/12/2026", ["Handicap inicial travado na aba Handicaps: o valor geral e os valores próprios de cada jogador só mudam na aba Regras.", "Segurança: o código do aplicativo saiu da página para um arquivo próprio, e o site passa a bloquear qualquer script embutido. Arquivos acima de 30 MB são recusados na importação."]],
  ["1.8.1", "11/12/2026", ["Torneio ganhou o campo Local (cidade ou parque). Os indicadores por campo separam os campos de cada local; em torneios de duas sedes, usa a sede de cada dia."]],
  ["1.8.0", "11/12/2026", ["Ranking do ano ganhou a aba Campos: média, rodadas, melhor rodada e holes in one de cada campo, e a média de cada jogador por campo (também no Excel)."]],
  ["1.7.3", "11/12/2026", ["Ranking do ano mostra os holes in one de cada jogador no ano, com uma tabela de quem fez, quantos e em qual buraco (também no Excel)."]],
  ["1.7.2", "11/12/2026", ["Cartão do jogador sem a indicação de líder: o nome ocupa a linha inteira."]],
  ["1.7.1", "11/12/2026", ["Ranking do ano: um ano novo herda as regras do ano anterior (os handicaps recomeçam do valor inicial).", "Criar o próximo torneio mantém a marcação de torneio interno."]],
  ["1.7.0", "11/12/2026", ["Arquivar um ano: os torneios de um ano inteiro vão para um arquivo próprio no Google Drive, deixando o app leve. O ano arquivado pode ser consultado (Início, histórico dos jogadores, Ranking do ano) ou restaurado."]],
  ["1.6.1", "11/12/2026", ["Handicap do ranking anual pode ficar positivo: sem limite máximo por padrão."]],
  ["1.6.0", "11/12/2026", ["Ranking do ano: torneios internos marcados formam o ranking anual, com e sem handicap, no geral e por categoria.", "Handicap do ano automático: começa num valor inicial e muda conforme a colocação em cada torneio (regras configuráveis).", "Classificação do torneio com e sem handicap nos torneios do ranking."]],
  ["1.5.1", "05/12/2026", ["Manual de uso e página Sobre o sistema dentro do site, com link no rodapé do menu.", "Crédito do autor no rodapé."]],
  ["1.5.0", "04/12/2026", ["Montar grupos manualmente: para torneios internos com sorteio feito no local, escolha o grupo (buraco de saída) de cada jogador. Também serve para editar grupos já sorteados."]],
  ["1.4.2", "03/12/2026", ["Compatível com Cloudflare Access: quando o login expira, o app leva à tela de login em vez de abrir a cópia guardada."]],
  ["1.4.1", "03/12/2026", ["Controle de acesso: o app só abre para as contas Google autorizadas em config.js.", "O site não aparece em buscadores."]],
  ["1.4.0", "03/12/2026", ["Lançamento de pontos mais leve: os dados vão para o Drive a cada alteração e as planilhas Excel são atualizadas a cada 2 minutos, ao finalizar ou ao sair do app (bem menos internet no celular).", "Biblioteca de planilhas atualizada para a versão 0.20.3, com correções de segurança.", "Cabeçalhos de segurança para Cloudflare e Netlify."]],
  ["1.3.2", "03/12/2026", ["Torneio finalizado não fica mais aberto como torneio atual: o app abre no Início ou no torneio em andamento.", "Ao consultar um torneio finalizado, o menu mostra que é só consulta, sem os números das etapas, e tem o botão Fechar.", "Lista de torneios separada entre em andamento e finalizados."]],
  ["1.3.1", "03/12/2026", ["Compatível com hospedagem no Cloudflare Pages, inclusive para abrir sem internet."]],
  ["1.3.0", "03/12/2026", ["Importar torneio finalizado: um torneio feito em outra conta (como um torneio de duas sedes na conta do evento) entra no histórico da agremiação, ligando os jogadores ao cadastro.", "Botão Baixar arquivo do torneio nos torneios finalizados.", "O app abre a cópia guardada no aparelho mesmo quando o site está fora do ar."]],
  ["1.2.0", "03/12/2026", ["Nova tela Início com indicadores, torneios em andamento, participação e campeões.", "Ao finalizar um torneio, o app mostra a conclusão com os campeões e libera a tela para o próximo torneio.", "Regra da idade configurável: idade que completa no ano do torneio ou idade na data do torneio."]],
  ["1.1.0", "03/12/2026", ["Torneio em duas sedes (cidades): grupos divididos em duas turmas que trocam de sede no 2º dia, saindo do mesmo buraco.", "Lançamento de pontos filtrado por sede e dia, para cada cidade lançar os seus.", "Impressos por sede: marcadores e súmulas de cada cidade; cartões e crachás mostram onde o jogador joga em cada dia.", "Dois aparelhos lançando pontos ao mesmo tempo: as alterações são juntadas no Google Drive, sem uma apagar a outra."]],
  ["1.0.1", "02/12/2026", ["Marcador de pontuação com mais de 9 buracos por campo sai em folha inteira, sem cortar buracos."]],
  ["1.0.0", "02/12/2026", ["Primeira versão para uso oficial.", "Nomes em maiúsculas e minúsculas na tela, ícones e novo cabeçalho das páginas.", "Líder e federado mais discretos, com marcação em lote.", "Identidade da organização (nome e logo) na tela e nos impressos.", "Classificação por agremiação, tabela de hole in one e finalização do torneio com resultados no Google Drive.", "Login com Google, uso sem internet e aplicativo instalável."]]
];
function abrirSobre() {
  const d = $("#dlg"); const cfg = window.PG_CONFIG || {};
  const links = GD ? `<p class="small" style="margin:12px 0 0"><a href="sobre.html" target="_blank" rel="noopener">Sobre o app</a> · <a href="privacidade.html" target="_blank" rel="noopener">Política de privacidade</a> · <a href="termos.html" target="_blank" rel="noopener">Termos de uso</a></p>` : "";
  d.innerHTML = `<div class="dlg-h"><h3>Torneios de Park Golf <span class="muted small">versão ${APP_VERSAO}${AMB ? ` · ambiente ${esc(AMB)}` : ""}</span></h3><button type="button" class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b"><h3 style="margin-top:0">Novidades</h3>${NOVIDADES.map(([v, dt, it]) => `<div class="nov"><b>Versão ${v}</b> <span class="muted small">${dt}</span><ul>${it.map(x => `<li>${esc(x)}</li>`).join("")}</ul></div>`).join("")}
  ${cfg.contato ? `<p class="small">Suporte: <a href="mailto:${esc(cfg.contato)}">${esc(cfg.contato)}</a></p>` : ""}${links}</div>
  <div class="dlg-f"><button type="button" class="btn pri" data-act="fechar">Fechar</button></div>`;
  d.showModal();
}
/* ============ Apresentação ============ */
/* Nomes em maiúsculas e minúsculas na tela (o cadastro e os impressos ficam como estão) */
const CONECT = new Set(["DE", "DA", "DO", "DAS", "DOS", "E", "DI", "DU", "DEL", "VAN", "VON", "Y"]);
function tc(s, cidade) {
  s = String(s ?? "").trim(); if (!s) return "";
  if (/[a-zà-ÿ]/.test(s)) return s;
  return s.split(/(\s+|-)/).map((w, i) => {
    if (/^\s+$|^-$/.test(w)) return w;
    if (w.includes(".")) return w.length <= 3 || /\.\w/.test(w) ? w : w.charAt(0) + w.slice(1).toLowerCase();
    if (i > 0 && CONECT.has(w)) return w.toLowerCase();
    if (cidade && w.length <= 4 && /^[A-Z]+$/.test(w) && !CONECT.has(w)) return w;
    return w.charAt(0) + w.slice(1).toLowerCase();
  }).join("");
}
function nomeExib(p) { return `${tc(p && p.nome)} ${tc(p && p.sobrenome)}`.trim(); }
/* Ícones (traço simples, cor do texto) */
function ic(n, cls) { return `<svg class="i${cls ? " " + cls : ""}" aria-hidden="true" focusable="false"><use href="#i-${n}"/></svg>`; }
/* Cabeçalho de página: título e ações na mesma linha */
function cab(titulo, lead, acoes) { return `<header class="ph"><div class="ph-t"><h1>${titulo}</h1>${lead ? `<p class="lead">${lead}</p>` : ""}</div>${acoes ? `<div class="ph-a">${acoes}</div>` : ""}</header>`; }
function situacao(t) {
  if (!t) return null;
  if (t.finalizado) return ["Finalizado", "ok"];
  if ((t.grupos || []).length) return estaTravado(t) ? ["Grupos travados", "info"] : ["Grupos sorteados", "info"];
  if ((t.inscritos || []).length) return ["Inscrições abertas", "warn"];
  return ["Em preparação", ""];
}
function etapaFeita(v) {
  const t = T();
  if (v === "jogadores") return Object.keys(S.players).length > 0;
  if (!t) return false;
  if (v === "torneio") return true;
  if (v === "inscricoes") return (t.inscritos || []).length >= 3;
  if (v === "grupos") return (t.grupos || []).length > 0;
  if (v === "impressos") return !!t.impressoEm;
  if (v === "resultados") return !!t.finalizado;
  return false;
}
const ICONE_ETAPA = { jogadores: "users", torneio: "calendar", inscricoes: "checklist", grupos: "grid", impressos: "printer", resultados: "trophy" };
/* Identidade da organização: nome e logo, na tela e nos impressos */
S.marca = {}; S.marcaCfgLogo = "";
function marcaAtual() {
  const c = (window.PG_CONFIG || {}).marca || {};
  return { nome: S.marca.nome ?? c.nome ?? "", logo: S.marca.logo || (S.marca.semLogo ? "" : S.marcaCfgLogo) || "", impressos: S.marca.impressos !== false };
}
(async () => {
  const c = (window.PG_CONFIG || {}).marca || {}; if (!c.logo) return;
  try { const b = await (await fetch(c.logo)).blob(); S.marcaCfgLogo = await new Promise(r => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(b); }); renderTop(); migrarMarca(); } catch (e) { }
})();
/* A identidade padrão do config.js passa a ficar guardada nos dados (e no Drive),
   para que o config.js possa ficar genérico e servir a várias organizações */
function migrarMarca() {
  const c = (window.PG_CONFIG || {}).marca || {};
  if (S.carregando || !(c.nome || S.marcaCfgLogo) || S.marca.nome !== undefined || S.marca.logo || S.marca.semLogo) return;
  S.marca = { nome: c.nome || "", logo: S.marcaCfgLogo || "", semLogo: false, impressos: true };
  Store.set("config/marca", S.marca).catch(() => { });
}
function logoImpresso() { const m = marcaAtual(); return m.logo && m.impressos ? `<img class="plogo" src="${esc(m.logo)}" alt="">` : ""; }
function abrirMarca() {
  const m = marcaAtual(); let logo = m.logo; const d = $("#dlg");
  const desenhar = () => { $("#mk-prev").innerHTML = logo ? `<img src="${esc(logo)}" alt="Logo atual">` : `<span class="muted small">Sem logo</span>`; $("#mk-rem").hidden = !logo; };
  d.innerHTML = `<div class="dlg-h"><h3>Identidade da organização</h3><button type="button" class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b">
    <div class="field"><label class="f" for="mk-nome">Nome da organização</label><input type="text" id="mk-nome" value="${esc(m.nome)}" placeholder="ex.: Associação de Park Golf de Ponta Grossa"></div>
    <div class="field"><span class="f">Logo</span><div class="mk-row"><div class="mk-prev" id="mk-prev"></div><div><label class="btn">${ic("upload")}Escolher imagem<input type="file" id="mk-file" accept="image/*" hidden></label> <button type="button" class="btn ghost" id="mk-rem">Remover</button><p class="muted small" style="margin:6px 0 0">PNG, JPG ou GIF. Imagens quadradas ficam melhores.</p></div></div></div>
    <label class="chk"><input type="checkbox" id="mk-imp" ${m.impressos ? "checked" : ""}> Mostrar o logo na premiação, na tabela de grupos e na lista alfabética</label>
  </div>
  <div class="dlg-f"><button type="button" class="btn" data-act="fechar">Cancelar</button><button type="button" class="btn pri" id="mk-ok">Salvar</button></div>`;
  d.showModal(); desenhar();
  $("#mk-rem").onclick = () => { logo = ""; desenhar(); };
  $("#mk-file").onchange = e => {
    const f = e.target.files[0]; if (!f) return;
    const img = new Image(); img.onload = () => {
      const max = 256, s = Math.min(1, max / Math.max(img.width, img.height)); const c = document.createElement("canvas");
      c.width = Math.round(img.width * s); c.height = Math.round(img.height * s); c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
      logo = c.toDataURL("image/png"); URL.revokeObjectURL(img.src); desenhar();
    };
    img.onerror = () => toast("Não foi possível ler esta imagem."); img.src = URL.createObjectURL(f);
  };
  $("#mk-ok").onclick = async () => {
    S.marca = { nome: $("#mk-nome").value.trim(), logo: logo || "", semLogo: !logo, impressos: $("#mk-imp").checked };
    d.close(); renderTop(); if (S.view === "impressos") render();
    await Store.set("config/marca", S.marca).catch(() => { }); toast("Identidade salva.");
  };
}
/* ============ Início ============ */
function notasDe(tid) {
  if (S.arq.notas[tid]) return S.arq.notas[tid];
  if (tid === S.atual) return S.notas;
  if (Store.mode === "local") return (Store._lsGet("placares/" + tid) || {}).notas || {};
  if (!cacheNotas._carregado && !cacheNotas._pedindo) { cacheNotas._pedindo = true; notasDoTorneio("_").then(() => { if (S.view === "inicio" || S.view === "ranking") render(); }); }
  return cacheNotas[tid] || {};
}
function resumoTorneio(tid, t) {
  const { porCat, linhas } = classificar(t, S.players, notasDe(tid));
  const campeoes = Object.entries(porCat).filter(([c]) => c !== "Sem categoria").map(([c, arr]) => ({ cat: c, l: arr.filter(l => l.pos === 1) })).filter(x => x.l.length);
  const ag = classificarAgremiacoes(t, linhas).lista.find(a => a.pos === 1);
  return { linhas, campeoes, comPontos: linhas.filter(l => l.total !== null).length, hio: linhas.reduce((a, l) => a + l.hioN, 0), agremiacao: ag ? ag.nome : "" };
}
/* ============ Arquivar ano ============
   Tira do arquivo de dados do dia a dia os torneios de um ano inteiro e os guarda num arquivo próprio
   ("Park Golf - arquivo 2026.json") na pasta do Drive. Para consultar, o arquivo é lido e os torneios
   aparecem no Início, no histórico dos jogadores e no Ranking do ano, só em memória, sem voltar aos dados. */
function todosTorneios() { return Object.keys(S.arq.torneios).length ? { ...S.torneios, ...S.arq.torneios } : S.torneios; }
const nomeArquivoAno = ano => `Park Golf - arquivo ${ano}.json`;
const pastaOk = () => Store.mode === "local" && Vinc.estado === "conectado" && !!Vinc.handle;
function anosArquivaveis() {
  const por = {}; Object.entries(S.torneios).forEach(([id, t]) => { const a = anoTorneio(t); if (a) (por[a] = por[a] || []).push(t); });
  return Object.entries(por).map(([ano, l]) => ({ ano, n: l.length, abertos: l.filter(t => !t.finalizado).length })).sort((a, b) => a.ano.localeCompare(b.ano));
}
function escolherAno(anos) {
  return new Promise(res => {
    const d = document.createElement("dialog"); d.className = "confirm"; d.setAttribute("aria-modal", "true");
    const atual = String(new Date().getFullYear());
    d.innerHTML = `<div class="dlg-h"><h3>Arquivar um ano</h3></div><div class="dlg-b"><p style="margin:0 0 12px">Os torneios do ano escolhido saem do arquivo de dados do dia a dia e vão para um arquivo próprio${pastaOk() ? " na pasta do Google Drive" : ", que será baixado"}. Continuam disponíveis para consulta no Início, no histórico dos jogadores e no Ranking do ano.</p>
    <div style="display:grid;gap:6px">${anos.map(a => `<label class="chk" style="min-height:34px"><input type="radio" name="arq-ano-r" value="${esc(a.ano)}" ${a.abertos ? "disabled" : ""}> <b>${esc(a.ano)}</b> <span class="muted small">${plural(a.n, "torneio")}${a.abertos ? ` · ${plural(a.abertos, "não finalizado", "não finalizados")}: finalize antes` : ""}${a.ano === atual && !a.abertos ? " · ano em curso" : ""}</span></label>`).join("")}</div></div>
    <div class="dlg-f"><button class="btn" data-r="0">Cancelar</button><button class="btn pri" data-r="1">Arquivar</button></div>`;
    document.body.appendChild(d);
    const fim = v => { try { d.close(); } catch (e) { } d.remove(); res(v); };
    d.addEventListener("click", e => { const b = e.target.closest("[data-r]"); if (!b) return; e.stopPropagation(); if (b.dataset.r === "0") return fim(null); const s = d.querySelector("input[name=arq-ano-r]:checked"); if (!s) { toast("Escolha um ano."); return; } fim(s.value); });
    d.addEventListener("cancel", e => { e.preventDefault(); fim(null); });
    d.showModal();
  });
}
async function arquivarAno() {
  const anos = anosArquivaveis();
  if (!anos.length) { toast("Não há torneios para arquivar."); return; }
  const ano = await escolherAno(anos); if (!ano) return;
  const lista = Object.entries(S.torneios).filter(([, t]) => anoTorneio(t) === ano);
  if (lista.some(([, t]) => !t.finalizado)) { toast("Finalize todos os torneios do ano antes de arquivar."); return; }
  const docs = {}; const jog = new Set();
  for (const [id, t] of lista) { docs["torneios/" + id] = t; docs["placares/" + id] = { notas: await notasDoTorneio(id) }; (t.grupos || []).forEach(g => g.jogadores.forEach(j => jog.add(j.key))); }
  if (S.ranking && S.ranking[ano]) docs["config/ranking"] = { [ano]: S.ranking[ano] };
  const arq = { app: "torneios-park-golf-arquivo", versao: 1, ano, salvoEm: new Date().toISOString(), torneios: lista.length, docs };
  const json = JSON.stringify(arq); const nome = nomeArquivoAno(ano); let onde;
  if (pastaOk()) {
    try {
      await escreverArquivo(Vinc.handle, nome, json);
      const f = await (await Vinc.handle.getFileHandle(nome)).getFile(); const volta = JSON.parse(await f.text());
      if (!volta || volta.torneios !== lista.length || Object.keys(volta.docs || {}).length !== Object.keys(docs).length) throw new Error("conferência");
    } catch (e) { console.error(e); await avisar("Não foi possível gravar e conferir o arquivo do ano na pasta do Google Drive. Nada foi tirado do app. Tente de novo com internet.", "Arquivo não gravado"); return; }
    onde = "pasta";
  } else {
    await baixar(nome, json);
    if (!(await confirmar(`O arquivo “${nome}” foi baixado.\n\nGuarde-o num lugar seguro (Google Drive, pendrive, e-mail): depois de arquivar, ele é o único lugar onde ficam os ${plural(lista.length, "torneio")} de ${ano}.\n\nJá guardou o arquivo? Tirar os torneios do app agora?`, { titulo: "Guardar o arquivo do ano", ok: "Tirar do app" }))) return;
    onde = "baixado";
  }
  const ids = lista.map(([id]) => id);
  if (ids.includes(S.atual)) definirAtual(null);
  const n = { ...S.torneios }; ids.forEach(id => { clearTimeout(timersT[id]); delete pendTorneio[id]; delete n[id]; }); S.torneios = n;
  await Promise.all(ids.flatMap(id => [Store.del("torneios/" + id), Store.del("placares/" + id)])).catch(() => { });
  S.arquivos = { ...S.arquivos, [ano]: { arquivo: nome, onde, em: new Date().toISOString(), jogadores: jog.size, torneios: lista.map(([id, t]) => ({ id, nome: t.nome, data: (t.datas && t.datas[0]) || "" })) } };
  await Store.set("config/arquivos", S.arquivos).catch(() => { });
  render(); toast(`${plural(lista.length, "torneio")} de ${ano} ${lista.length === 1 ? "arquivado" : "arquivados"}${onde === "pasta" ? ` em “${nome}”` : ""}.`);
}
function validarArquivoAno(d, ano) { return d && d.app === "torneios-park-golf-arquivo" && d.docs && String(d.ano) === String(ano); }
function carregarArquivo(d) {
  const ano = String(d.ano);
  Object.entries(d.docs).forEach(([p, v]) => { const [col, id] = p.split("/"); if (col === "torneios") S.arq.torneios[id] = { ...v, _arquivado: ano }; else if (col === "placares") S.arq.notas[id] = (v && v.notas) || {}; });
  if (!S.arq.anos.includes(ano)) S.arq.anos.push(ano);
}
function fecharConsulta(ano) {
  Object.keys(S.arq.torneios).forEach(id => { if (S.arq.torneios[id]._arquivado === String(ano)) { delete S.arq.torneios[id]; delete S.arq.notas[id]; } });
  S.arq.anos = S.arq.anos.filter(a => a !== String(ano));
}
async function lerArquivoAnoPasta(ano) {
  const info = S.arquivos[ano] || {}; const nome = info.arquivo || nomeArquivoAno(ano);
  const f = await (await Vinc.handle.getFileHandle(nome)).getFile(); return JSON.parse(await f.text());
}
async function consultarArquivo(ano) {
  if (!pastaOk()) { toast("Conecte o Google Drive para abrir o arquivo do ano."); return; }
  let d = null;
  try { d = await lerArquivoAnoPasta(ano); } catch (e) { await avisar(`Não foi possível ler “${(S.arquivos[ano] || {}).arquivo || nomeArquivoAno(ano)}” na pasta do Google Drive. Se o arquivo foi movido, use “Abrir arquivo” e escolha-o no computador.`, "Arquivo não encontrado"); return; }
  if (!validarArquivoAno(d, ano)) { toast("Este não é o arquivo do ano escolhido."); return; }
  carregarArquivo(d); render(); toast(`Torneios de ${ano} abertos para consulta.`);
}
async function abrirArquivoAno(ano, file, modo) {
  let d = null; try { d = JSON.parse(await file.text()); } catch (e) { }
  if (!validarArquivoAno(d, ano)) { toast(`Este não é o arquivo de ${ano}.`); return; }
  if (modo === "restaurar") return restaurarAno(ano, d);
  carregarArquivo(d); render(); toast(`Torneios de ${ano} abertos para consulta.`);
}
async function restaurarAno(ano, d) {
  if (!d) { if (!pastaOk()) { toast("Conecte o Google Drive para restaurar o ano."); return; } try { d = await lerArquivoAnoPasta(ano); } catch (e) { d = null; } }
  if (!validarArquivoAno(d, ano)) { toast("Abra o arquivo do ano para restaurar."); return; }
  const n = Object.keys(d.docs).filter(p => p.startsWith("torneios/")).length;
  if (!(await confirmar(`Trazer de volta os ${plural(n, "torneio")} de ${ano} para os dados do dia a dia?\n\nO arquivo do ano continua na pasta; você pode apagá-lo depois.`, { titulo: "Restaurar ano", ok: "Restaurar" }))) return;
  fecharConsulta(ano);
  const novos = { ...S.torneios };
  for (const [p, v] of Object.entries(d.docs)) { const [col, id] = p.split("/"); if (col === "torneios") { novos[id] = v; await Store.set(p, v).catch(() => { }); } else if (col === "placares") { await Store.set(p, v).catch(() => { }); cacheNotas[id] = (v && v.notas) || {}; } }
  S.torneios = novos;
  const a = { ...S.arquivos }; delete a[ano]; S.arquivos = a; await Store.set("config/arquivos", a).catch(() => { });
  render(); toast(`Torneios de ${ano} restaurados.`);
}
function vArquivo() {
  const anos = Object.keys(S.arquivos || {}).sort().reverse(); const podeArq = anosArquivaveis().length > 0;
  if (!anos.length && !podeArq) return "";
  return `<h2>Anos arquivados</h2>
  <div class="panel"><p class="muted small" style="margin:0 0 10px">Para manter o app leve depois de alguns anos, os torneios de um ano inteiro podem ir para um arquivo próprio${GD ? " na pasta do Google Drive" : ""}. Um ano arquivado pode ser aberto para consulta (Início, histórico dos jogadores e Ranking do ano) ou restaurado.</p>
  ${anos.length ? `<div class="tw" style="margin-bottom:12px"><table class="t"><thead><tr><th>Ano</th><th class="r">Torneios</th><th class="r hide-sm">Jogadores</th><th class="hide-sm">Arquivo</th><th></th></tr></thead><tbody>
  ${anos.map(a => { const i = S.arquivos[a]; const aberto = S.arq.anos.includes(a); const viaPasta = i.onde === "pasta" && Store.mode === "local";
    const abrir = aberto ? `<button class="btn sm" data-act="arq-fechar" data-ano="${esc(a)}">Fechar consulta</button>` : viaPasta ? `<button class="btn sm" data-act="arq-ver" data-ano="${esc(a)}">Consultar</button>` : `<label class="btn sm">Abrir arquivo<input type="file" accept=".json,application/json" data-arq-ano="${esc(a)}" hidden></label>`;
    const rest = viaPasta ? `<button class="btn sm ghost" data-act="arq-restaurar" data-ano="${esc(a)}">Restaurar</button>` : `<label class="btn sm ghost">Restaurar<input type="file" accept=".json,application/json" data-arq-ano="${esc(a)}" data-modo="restaurar" hidden></label>`;
    return `<tr><td class="nm">${esc(a)}${aberto ? ` <span class="chip2 info">em consulta</span>` : ""}</td><td class="r num">${(i.torneios || []).length}</td><td class="r num hide-sm">${i.jogadores ?? ""}</td><td class="hide-sm muted small">${esc(i.arquivo || "")}${i.onde === "baixado" ? " (baixado)" : ""}</td><td class="r" style="white-space:nowrap">${abrir} ${rest}</td></tr>`; }).join("")}
  </tbody></table></div>` : ""}
  ${podeArq ? `<button class="btn" data-act="arq-ano">${ic("folder")}Arquivar um ano</button>` : ""}</div>`;
}
/* ============ Ranking do ano ============ */
/* Handicap de um jogador num torneio do ranking ainda não finalizado: o "depois" do último torneio finalizado
   do mesmo ano (anterior a este) em que ele jogou; sem nenhum, o handicap inicial do ano. */
function HCP_ANUAL(t, key) {
  const ano = anoTorneio(t); const cfg = cfgRankingDe(S.ranking, ano);
  const ref = (t.datas && t.datas[0]) || ""; const cr = String(t.criadoEm || "");
  let best = null, bd = "", bc = "";
  Object.values(todosTorneios()).forEach(x => {
    if (!x.rankingAnual || !x.finalizado || !x.hcpDepois || x.hcpDepois[key] === undefined || x.hcpDepois[key] === null || anoTorneio(x) !== ano) return;
    const d = (x.datas && x.datas[0]) || ""; const c = String(x.criadoEm || "");
    if (d > ref || (d === ref && c >= cr)) return;
    if (!best || d > bd || (d === bd && c > bc)) { best = x; bd = d; bc = c; }
  });
  if (best) return +best.hcpDepois[key];
  return cfg.hcpJog[key] !== undefined && cfg.hcpJog[key] !== null && cfg.hcpJog[key] !== "" ? +cfg.hcpJog[key] : +cfg.hcpInicial;
}
function anosRanking() {
  const s = new Set(Object.values(todosTorneios()).filter(t => t.rankingAnual).map(anoTorneio).filter(Boolean));
  Object.keys(S.ranking || {}).forEach(a => s.add(a)); s.add(String(new Date().getFullYear()));
  return [...s].sort().reverse();
}
function anoRankingAtual() {
  if (S.rkAno) return S.rkAno;
  const comT = [...new Set(Object.values(todosTorneios()).filter(t => t.rankingAnual).map(anoTorneio))].sort().reverse();
  return comT[0] || String(new Date().getFullYear());
}
function dadosRanking(ano) {
  const cfg = cfgRankingDe(S.ranking, ano);
  const lista = torneiosRanking(todosTorneios(), ano).map(([tid, t]) => [tid, t, notasDe(tid)]);
  return { cfg, lista };
}
function salvarCfgRanking(ano, patch) {
  const atual = (S.ranking || {})[ano] || {};
  S.ranking = { ...(S.ranking || {}), [ano]: { ...atual, ...patch } };
  Store.set("config/ranking", S.ranking).catch(() => { });
}
const lerLista = s => String(s || "").split(/[^0-9-]+/).filter(x => x !== "" && x !== "-").map(Number).filter(n => !isNaN(n));
function salvarRegraRanking(el) {
  const ano = anoRankingAtual(); const k = el.dataset.rk; let v = el.value;
  if (k === "pontos" || k === "hcpAjuste") v = lerLista(v);
  else if (["minTorneios", "nMelhores", "hcpInicial", "hcpMin", "hcpMax"].includes(k)) v = v === "" ? (k === "hcpMin" || k === "hcpMax" ? null : RANKING_PADRAO[k]) : +v;
  salvarCfgRanking(ano, { [k]: v });
  const muda = ["hcpInicial", "hcpAjuste", "hcpMin", "hcpMax", "hcpEscopo", "hcpBase"].includes(k);
  render(); toast(muda && torneiosRanking(S.torneios, ano).some(([, t]) => t.finalizado) ? "Regra salva. Para aplicar aos torneios já finalizados, use Recalcular handicaps." : "Regra salva.");
}
function salvarHcpInicial(el) {
  const ano = anoRankingAtual(); const cfg = cfgRankingDe(S.ranking, ano); const j = { ...cfg.hcpJog };
  const raw = el.value.replace(/[^0-9-]/g, ""); if (raw === "" || raw === "-") delete j[el.dataset.hi]; else j[el.dataset.hi] = parseInt(raw, 10);
  salvarCfgRanking(ano, { hcpJog: j }); render();
}
/* Refaz, em ordem de data, o handicap congelado de cada torneio finalizado do ano */
async function recalcularHcp() {
  const ano = anoRankingAtual(); if (S.arquivos[ano]) { toast(`O ano ${ano} está arquivado: restaure-o no Início para recalcular.`); return; } const fin = torneiosRanking(S.torneios, ano).filter(([, t]) => t.finalizado);
  if (!fin.length) { toast("Nenhum torneio finalizado no ranking deste ano."); return; }
  if (!(await confirmar(`Recalcular o handicap dos ${plural(fin.length, "torneio finalizado", "torneios finalizados")} do ranking de ${ano}, na ordem das datas, com as regras atuais?\n\nOs totais com handicap e as classificações desses torneios podem mudar.`, { titulo: "Recalcular handicaps", ok: "Recalcular" }))) return;
  const cfg = cfgRankingDe(S.ranking, ano);
  for (const [tid] of fin) {
    patchTorneio(tid, { hcp: null, hcpDepois: null });
    const t = S.torneios[tid]; const notas = await notasDoTorneio(tid);
    const a = ajusteHcp(cfg, t, S.players, notas); patchTorneio(tid, { hcp: a.antes, hcpDepois: a.depois });
  }
  render(); toast("Handicaps recalculados.");
}
function mesCurto(t) { const d = t.datas && t.datas[0]; if (!d) return esc(t.nome).slice(0, 8); const [y, m, dd] = d.split("-"); return `${dd}/${m}`; }
function vRanking() {
  const anos = anosRanking(); const ano = anoRankingAtual(); const { cfg, lista } = dadosRanking(ano);
  const fin = lista.filter(([, t]) => t.finalizado); const abertos = lista.length - fin.length;
  const abas = [["com", "Com handicap"], ["sem", "Sem handicap"], ["campos", "Campos"], ["hcp", "Handicaps"], ["regras", "Regras"]];
  if (!abas.some(a => a[0] === S.rkTab)) S.rkTab = "com";
  const nomeCrit = { pontos: "pontos por colocação", media: `média dos totais (mínimo de ${cfg.minTorneios} torneios)`, melhores: `soma dos ${cfg.nMelhores} melhores totais` }[cfg.criterio] || "pontos por colocação";
  let corpo = "";
  if (!lista.length) corpo = `<div class="panel empty"><p><b>Nenhum torneio no ranking de ${esc(ano)}.</b></p><p class="muted">Para um torneio interno contar no ranking, abra-o e marque, na tela Torneio, a opção <b>Torneio interno: conta para o ranking anual</b>. Ajuste antes as regras na aba Regras.</p><div class="bar" style="justify-content:center"><button class="btn" data-rk-tab="regras">Ver regras do ranking</button></div></div>`;
  if (S.rkTab === "regras") corpo = vRankingRegras(cfg, ano, lista);
  else if (lista.length && S.rkTab === "hcp") corpo = vRankingHcp(cfg, ano, lista);
  else if (lista.length && S.rkTab === "campos") corpo = vRankingCampos(ano, lista);
  else if (lista.length) corpo = vRankingTabela(cfg, ano, lista, S.rkTab);
  return `<div class="ph"><div><h1>Ranking do ano</h1><p class="lead">Consolidado dos torneios internos marcados para o ranking: melhores do ano com e sem handicap, no geral e por categoria.</p></div><div class="ph-a"><select id="rk-ano" aria-label="Ano" style="width:auto">${anos.map(a => `<option ${a === ano ? "selected" : ""}>${esc(a)}</option>`).join("")}</select>${fin.length ? `<button class="btn" data-act="rk-xlsx">${ic("download")}Baixar ranking em Excel</button>` : ""}</div></div>
  ${lista.length ? `<div class="facts"><div class="fact"><strong class="num">${fin.length}</strong><span>${fin.length === 1 ? "torneio finalizado" : "torneios finalizados"}</span></div><div class="fact"><strong class="num">${abertos}</strong><span>em andamento</span></div><div class="fact"><strong class="num">${new Set(fin.flatMap(([, t]) => (t.grupos || []).flatMap(g => g.jogadores.map(j => j.key)))).size}</strong><span>jogadores no ano</span></div><div class="fact"><strong class="num">${fin.reduce((s, [tid, t]) => s + classificar(t, S.players, notasDe(tid)).linhas.reduce((a, l) => a + (l.hioN || 0), 0), 0)}</strong><span>holes in one no ano</span></div><div class="fact"><strong style="font-size:15px;line-height:1.35">${esc(nomeCrit)}</strong><span>critério</span></div></div>` : ""}
  <div class="tabs" role="tablist">${abas.map(([k, n]) => `<button class="tab" role="tab" data-rk-tab="${k}" aria-selected="${S.rkTab === k}">${n}</button>`).join("")}</div>
  ${corpo}`;
}
function vRankingTabela(cfg, ano, lista, modo) {
  const r = rankingAnual(cfg, lista, S.players, modo, ano);
  if (!r.torneios.length) return `<div class="panel empty"><p>Nenhum torneio do ranking foi finalizado ainda. O ranking aparece aqui a partir do primeiro torneio finalizado.</p></div>`;
  const crit = r.crit; const vCab = crit === "pontos" ? "Pontos" : crit === "media" ? "Média" : `Soma ${cfg.nMelhores} melhores`;
  const esc_ = S.rkEsc === "cat" ? "cat" : "geral";
  const tabela = (rows, titulo) => `${titulo ? `<h2>${esc(titulo)} <span class="muted small">${plural(rows.length, "jogador", "jogadores")}</span></h2>` : ""}
  <div class="tw"><table class="t podium"><thead><tr><th class="c">Pos.</th><th>Jogador</th><th class="hide-sm">Cidade</th>${esc_ === "geral" ? `<th class="c">Cat.</th>` : ""}<th class="c">Torneios</th><th class="c" title="Holes in one no ano">HIO</th>${r.torneios.map(({ t }) => `<th class="r hide-sm" title="${esc(t.nome)}">${mesCurto(t)}</th>`).join("")}<th class="r">${vCab}</th></tr></thead><tbody>
  ${rows.length ? rows.map(x => `<tr class="${x.pos && x.pos <= 3 ? "prem" : ""} ${x.p.genero === "F" ? "f" : ""}"><td class="c pos num">${x.pos ? x.pos + "º" : "–"}</td><td class="nm">${esc(nomeExib(x.p))}${x.vitorias ? ` <span class="tag lider" title="Vitórias">${x.vitorias}× 1º</span>` : ""}</td><td class="hide-sm">${esc(tc(x.p.cidade, 1))}</td>${esc_ === "geral" ? `<td class="c">${esc(x.cat)}</td>` : ""}<td class="c num">${x.n}</td><td class="c num">${x.hio ? `<b>${x.hio}</b>` : `<span class="muted">–</span>`}</td>${r.torneios.map(({ tid }) => { const c = x.porT[tid]; return `<td class="r num hide-sm">${c ? (crit === "pontos" ? `${c.pts}<span class="muted small"> (${c.pos ? c.pos + "º" : "–"})</span>` : `${c.total}`) : `<span class="muted">–</span>`}</td>`; }).join("")}<td class="r num"><b>${x.valor ?? ""}</b>${x.elegivel ? "" : `<div class="muted small">faltam torneios</div>`}</td></tr>`).join("") : `<tr><td colspan="20" class="empty">Ninguém nesta categoria.</td></tr>`}
  </tbody></table></div>`;
  const expl = crit === "pontos" ? `Pontos por colocação em cada torneio (${esc((cfg.pontos || []).map((p, i) => `${i + 1}º ${p}`).join(", "))}); mais pontos vence; empate desfeito pelo número de vitórias. Entre parênteses, a colocação no torneio${esc_ === "cat" ? " dentro da categoria" : " no geral"}.` : crit === "media" ? `Média dos totais ${modo === "com" ? "com" : "sem"} handicap; menor média vence. Só é classificado quem jogou ao menos ${cfg.minTorneios} torneios.` : `Soma dos ${cfg.nMelhores} menores totais ${modo === "com" ? "com" : "sem"} handicap; menor soma vence. Só é classificado quem jogou ao menos ${cfg.nMelhores} torneios.`;
  return `<div class="bar"><div class="seg" role="radiogroup" aria-label="Agrupamento"><label><input type="radio" name="rk-esc" value="geral" ${esc_ === "geral" ? "checked" : ""}>Geral</label><label><input type="radio" name="rk-esc" value="cat" ${esc_ === "cat" ? "checked" : ""}>Por categoria</label></div></div>
  <p class="muted small">${expl} Contam só os torneios finalizados. Categoria pela idade que o jogador completa em ${esc(ano)}.</p>
  ${esc_ === "geral" ? tabela(r.geral) : Object.entries(r.porCat).map(([c, rows]) => tabela(rows, c)).join("")}
  ${vHioAno(r)}`;
}
/* Holes in one do ano: quem fez, quantos e onde */
function vHioAno(r) {
  const tn = Object.fromEntries(r.torneios.map(({ tid, t }) => [tid, t]));
  const rows = r.geral.filter(x => x.hio).sort((a, b) => b.hio - a.hio || byName(a.p, b.p));
  const tot = rows.reduce((s, x) => s + x.hio, 0);
  return `<h2>Holes in one do ano <span class="muted small">${tot ? `${plural(tot, "hole in one", "holes in one")} · ${plural(rows.length, "jogador", "jogadores")}` : "nenhum ainda"}</span></h2>
  ${rows.length ? `<div class="tw"><table class="t"><thead><tr><th>Jogador</th><th class="hide-sm">Cidade</th><th class="c">Cat.</th><th class="c">Quantidade</th><th>Onde</th></tr></thead><tbody>
  ${rows.map(x => `<tr class="${x.p.genero === "F" ? "f" : ""}"><td class="nm">${esc(nomeExib(x.p))}</td><td class="hide-sm">${esc(tc(x.p.cidade, 1))}</td><td class="c">${esc(x.cat)}</td><td class="c num"><b>${x.hio}</b></td><td class="small">${Object.entries(x.porT).filter(([, c]) => c.hio).map(([tid, c]) => `${esc(mesCurto(tn[tid]))}: ${esc(c.hioLista.join(", "))}`).join(" · ")}</td></tr>`).join("")}
  </tbody></table></div>` : `<p class="muted small">Nenhum hole in one nos torneios finalizados do ano.</p>`}`;
}
function vRankingCampos(ano, lista) {
  const ic_ = indicadoresCampos(lista, S.players);
  if (!ic_.campos.length) return `<div class="panel empty"><p>Os indicadores por campo aparecem a partir do primeiro torneio do ranking finalizado.</p></div>`;
  const min = Math.max(1, +S.rkMinRod || 1); const locais = ic_.locais; const varios = locais.length > 1;
  const nomeLoc = l => l || "Local não informado";
  const sel = varios ? (locais.includes(S.rkLocal) ? S.rkLocal : (S.rkLocal === "*" ? "*" : locais[0])) : locais[0];
  const cartoes = loc => {
    const cs = ic_.campos.filter(c => c.local === loc); const medios = cs.filter(c => c.media !== null);
    const dificil = medios.slice().sort((a, b) => b.media - a.media)[0], facil = medios.slice().sort((a, b) => a.media - b.media)[0];
    return `<div class="cards-t" style="margin-bottom:8px">${cs.map(c => `<div class="tcard"><div class="tc-h"><b style="font-size:22px">Campo ${esc(c.campo)}</b>${c === dificil && medios.length > 1 ? `<span class="chip2 warn">mais difícil</span>` : c === facil && medios.length > 1 ? `<span class="chip2 ok">mais fácil</span>` : ""}</div>
    <div class="cmp-n"><div><strong class="num">${c.media ?? "–"}</strong><span>média</span></div><div><strong class="num">${c.rodadas}</strong><span>rodadas</span></div><div><strong class="num">${c.hio}</strong><span>HIO</span></div></div>
    ${c.melhor ? `<p class="small" style="margin:10px 0 0"><b>Melhor rodada: ${c.melhor.v}</b> · ${esc(nomeExib(c.melhor.p))} <span class="muted">(${esc(mesCurto(c.melhor.t))})</span></p>` : ""}</div>`).join("")}</div>`;
  };
  /* colunas da tabela: campos do local escolhido (ou todos) */
  const cols = ic_.campos.filter(c => sel === "*" || c.local === sel);
  const js = ic_.jogadores.map(j => {
    const cc = cols.map(c => j.campos[c.chave]).filter(Boolean); const rod = cc.reduce((s, x) => s + x.rodadas, 0); if (!rod) return null;
    const media = Math.round(cc.reduce((s, x) => s + x.soma, 0) / rod * 10) / 10;
    const mc = cols.filter(c => j.campos[c.chave]).reduce((a, c) => !a || (j.campos[c.chave].media - c.media) < (j.campos[a.chave].media - a.media) ? c : a, null);
    return { ...j, rodL: rod, mediaL: media, mc };
  }).filter(j => j && j.rodL >= min).sort((a, b) => a.mediaL - b.mediaL || byName(a.p, b.p));
  const cab = c => sel === "*" && varios ? `${esc(nomeLoc(c.local))}<br>${esc(c.campo)}` : esc(c.campo);
  return `<p class="muted small">Cada campo jogado num dia conta como uma rodada. Pontos sem handicap, dos torneios do ranking de ${esc(ano)} já finalizados. Menor média é melhor.${locais.includes("") ? " Para separar os campos por cidade, preencha o <b>Local</b> na tela Torneio." : ""}</p>
  ${locais.map(l => `${varios || l ? `<h3 style="margin:14px 0 8px">${esc(nomeLoc(l))}</h3>` : ""}${cartoes(l)}`).join("")}
  <h2>Média dos jogadores por campo</h2>
  <div class="bar">${varios ? `<label class="small" for="rk-local">Local</label><select id="rk-local" style="max-width:220px">${locais.map(l => `<option value="${esc(l)}" ${l === sel ? "selected" : ""}>${esc(nomeLoc(l))}</option>`).join("")}<option value="*" ${sel === "*" ? "selected" : ""}>Todos os locais</option></select>` : ""}
    <label class="small" for="rk-minrod">Mínimo de rodadas</label><input type="number" id="rk-minrod" min="1" value="${min}" style="max-width:90px"><span class="muted small">${plural(js.length, "jogador", "jogadores")}</span></div>
  <div class="tw scroll"><table class="t"><thead><tr><th class="c">#</th><th>Jogador</th><th class="c">Cat.</th><th class="c">Rodadas</th>${cols.map(c => `<th class="r">${cab(c)}</th>`).join("")}<th class="r">Média${varios && sel !== "*" ? " no local" : " geral"}</th><th class="c hide-sm">Melhor campo</th></tr></thead><tbody>
  ${js.length ? js.map((j, i) => `<tr class="${j.p.genero === "F" ? "f" : ""}"><td class="c num">${i + 1}</td><td class="nm">${esc(nomeExib(j.p))}</td><td class="c">${esc(j.cat || "")}</td><td class="c num">${j.rodL}</td>${cols.map(c => { const x = j.campos[c.chave]; return `<td class="r num">${x ? `${x.media}<span class="muted small"> (${x.melhor})</span>` : `<span class="muted">–</span>`}</td>`; }).join("")}<td class="r num"><b>${j.mediaL}</b></td><td class="c hide-sm">${j.mc ? esc(sel === "*" ? j.mc.chave : j.mc.campo) : ""}</td></tr>`).join("") : `<tr><td colspan="40" class="empty">Ninguém com esse mínimo de rodadas.</td></tr>`}
  </tbody></table></div>
  <p class="muted small">Entre parênteses, a melhor rodada do jogador naquele campo. “Melhor campo” é onde o jogador fica mais abaixo da média do campo.</p>`;
}
function hcpLinhasAno(cfg, ano, lista) {
  const fin = lista.filter(([, t]) => t.finalizado); const keys = new Set();
  lista.forEach(([, t]) => (t.grupos || []).forEach(g => g.jogadores.forEach(j => keys.add(j.key))));
  Object.keys(cfg.hcpJog).forEach(k => keys.add(k));
  const snaps = {}; lista.forEach(([, t]) => (t.grupos || []).forEach(g => g.jogadores.forEach(j => { snaps[j.key] = j.snap; })));
  const prox = { rankingAnual: true, datas: [ano + "-12-31"], criadoEm: "9999" };
  return [...keys].map(k => ({ key: k, p: P(k, snaps[k]) || { nome: k, sobrenome: "" }, ini: cfg.hcpJog[k] !== undefined ? +cfg.hcpJog[k] : null, porT: fin.map(([tid, t]) => ({ tid, antes: t.hcp ? t.hcp[k] : undefined, depois: t.hcpDepois ? t.hcpDepois[k] : undefined })), atual: HCP_ANUAL(prox, k) })).sort((a, b) => byName(a.p, b.p));
}
function vRankingHcp(cfg, ano, lista) {
  const fin = lista.filter(([, t]) => t.finalizado); const rows = hcpLinhasAno(cfg, ano, lista);
  return `<p class="muted small">Todos começam ${esc(ano)} com handicap <b>${cfg.hcpInicial}</b>, a não ser quem tem um valor próprio (marcado como “próprio” na coluna Inicial). O handicap inicial, geral ou de um jogador, só é alterado na aba <a href="#ranking" data-rk-tab="regras">Regras</a>. Depois de cada torneio finalizado, o handicap muda conforme a colocação (${esc((cfg.hcpAjuste || []).map((v, i) => `${i + 1}º ${v > 0 ? "+" : ""}${v}`).join(", ") || "sem ajuste")})${cfg.hcpMax !== null && cfg.hcpMax !== undefined ? `, até no máximo ${cfg.hcpMax}` : ""}. A coluna “Próximo” é o handicap que o jogador leva para o próximo torneio.</p>
  <div class="bar"><button class="btn" data-act="rk-recalc">Recalcular handicaps</button><span class="muted small">Use depois de mudar as regras ou um handicap inicial, ou de corrigir um torneio antigo. Os valores desta tela não são editáveis.</span></div>
  <div class="tw scroll"><table class="t"><thead><tr><th>Jogador</th><th class="c" style="min-width:90px">Inicial</th>${fin.map(([, t]) => `<th class="r" title="${esc(t.nome)}">${mesCurto(t)}</th>`).join("")}<th class="r">Próximo</th></tr></thead><tbody>
  ${rows.map(x => `<tr class="${x.p.genero === "F" ? "f" : ""}"><td class="nm">${esc(nomeExib(x.p))}</td><td class="c num">${x.ini !== null ? `<b>${x.ini}</b> <span class="chip2" title="Valor próprio, definido na aba Regras">próprio</span>` : `<span class="muted">${cfg.hcpInicial}</span>`}</td>${x.porT.map(c => c.antes === undefined ? `<td class="r muted">–</td>` : `<td class="r num">${c.antes}${c.depois !== undefined && c.depois !== c.antes ? ` <span class="small" style="color:var(--pri)">→ ${c.depois}</span>` : ""}</td>`).join("")}<td class="r num"><b>${x.atual}</b></td></tr>`).join("")}
  </tbody></table></div>`;
}
function vRankingRegras(cfg, ano, lista) {
  const crit = cfg.criterio;
  return `<div class="panel"><h3 style="margin-top:0">Como apurar o melhor do ano</h3>
  <div class="field"><span class="f">Critério</span><div class="seg"><label><input type="radio" name="rk-criterio" data-rk="criterio" value="pontos" ${crit === "pontos" ? "checked" : ""}>Pontos por colocação</label><label><input type="radio" name="rk-criterio" data-rk="criterio" value="media" ${crit === "media" ? "checked" : ""}>Média dos totais</label><label><input type="radio" name="rk-criterio" data-rk="criterio" value="melhores" ${crit === "melhores" ? "checked" : ""}>Soma dos N melhores</label></div></div>
  ${crit === "pontos" ? `<div class="field"><label class="f" for="rk-pontos">Pontos por colocação (1º, 2º, 3º...)</label><input type="text" id="rk-pontos" data-rk="pontos" value="${esc((cfg.pontos || []).join(", "))}"><span class="muted small">Colocações além da lista não pontuam. No ranking geral vale a colocação geral no torneio; por categoria, a colocação na categoria.</span></div>` : ""}
  ${crit === "media" ? `<div class="field"><label class="f" for="rk-min">Mínimo de torneios para classificar</label><input type="number" id="rk-min" data-rk="minTorneios" min="1" value="${cfg.minTorneios}" style="max-width:120px"></div>` : ""}
  ${crit === "melhores" ? `<div class="field"><label class="f" for="rk-n">Quantos melhores resultados contam (N)</label><input type="number" id="rk-n" data-rk="nMelhores" min="1" value="${cfg.nMelhores}" style="max-width:120px"></div>` : ""}
  </div>
  <div class="panel"><h3 style="margin-top:0">Handicap do ano</h3>
  <div class="row2"><div class="field"><label class="f" for="rk-hi">Handicap inicial</label><input type="number" id="rk-hi" data-rk="hcpInicial" value="${cfg.hcpInicial}"></div>
  <div class="field"><label class="f" for="rk-ha">Ajuste por colocação (1º, 2º, 3º...)</label><input type="text" id="rk-ha" data-rk="hcpAjuste" value="${esc((cfg.hcpAjuste || []).join(", "))}"><span class="muted small">Ex.: 3, 2, 1 = o 1º soma 3 (−13 vira −10), o 2º soma 2, o 3º soma 1. Use números negativos para quem deve ganhar handicap.</span></div></div>
  <div class="row2"><div class="field"><label class="f" for="rk-hmax">Limite máximo</label><input type="number" id="rk-hmax" data-rk="hcpMax" value="${cfg.hcpMax ?? ""}" placeholder="sem limite"></div>
  <div class="field"><label class="f" for="rk-hmin">Limite mínimo</label><input type="number" id="rk-hmin" data-rk="hcpMin" value="${cfg.hcpMin ?? ""}" placeholder="sem limite"></div></div>
  <div class="field"><span class="f">Colocação usada no ajuste</span><div class="seg"><label><input type="radio" name="rk-esc-h" data-rk="hcpEscopo" value="categoria" ${cfg.hcpEscopo !== "geral" ? "checked" : ""}>Na categoria</label><label><input type="radio" name="rk-esc-h" data-rk="hcpEscopo" value="geral" ${cfg.hcpEscopo === "geral" ? "checked" : ""}>No geral</label></div></div>
  <div class="field"><span class="f">Classificação usada no ajuste</span><div class="seg"><label><input type="radio" name="rk-base" data-rk="hcpBase" value="com" ${cfg.hcpBase !== "sem" ? "checked" : ""}>Com handicap</label><label><input type="radio" name="rk-base" data-rk="hcpBase" value="sem" ${cfg.hcpBase === "sem" ? "checked" : ""}>Sem handicap</label></div></div>
  <p class="muted small">O total com handicap é a soma dos pontos mais o handicap (−13 tira 13 tacadas). O handicap de cada torneio fica registrado quando ele é finalizado. Estas regras valem para ${esc(ano)}.</p></div>
  ${vHcpExcecoes(cfg, ano, lista || [])}`;
}
/* Handicap inicial próprio de alguns jogadores: só é alterado aqui, na aba Regras */
function vHcpExcecoes(cfg, ano, lista) {
  const ex = Object.entries(cfg.hcpJog || {}).map(([k, v]) => ({ k, v: +v, p: P(k) || { nome: k, sobrenome: "" } })).sort((a, b) => byName(a.p, b.p));
  const noAno = new Set(); lista.forEach(([, t]) => (t.grupos || []).forEach(g => g.jogadores.forEach(j => noAno.add(j.key))));
  const opc = Object.entries(S.players).filter(([k]) => !(k in (cfg.hcpJog || {}))).sort((a, b) => (noAno.has(b[0]) - noAno.has(a[0])) || byName(a[1], b[1]));
  return `<div class="panel"><h3 style="margin-top:0">Handicap inicial por jogador</h3>
  <p class="muted small" style="margin-top:0">Para quem começa ${esc(ano)} com um handicap diferente de ${cfg.hcpInicial} (ex.: jogador novo ou vindo de outra agremiação). Depois de mudar um valor com torneios já finalizados, use <b>Recalcular handicaps</b> na aba Handicaps.</p>
  ${ex.length ? `<div class="tw"><table class="t"><thead><tr><th>Jogador</th><th class="c">Handicap inicial</th><th></th></tr></thead><tbody>
  ${ex.map(x => `<tr><td class="nm">${esc(nomeExib(x.p))}</td><td class="c"><input type="text" inputmode="numeric" data-hi="${esc(x.k)}" value="${x.v}" aria-label="Handicap inicial de ${esc(nomeExib(x.p))}" style="width:80px;min-height:34px;text-align:center;padding:4px"></td><td class="r"><button class="btn sm ghost" data-act="hi-del" data-k="${esc(x.k)}">Remover</button></td></tr>`).join("")}
  </tbody></table></div>` : `<p class="muted small">Nenhum jogador com handicap inicial próprio: todos começam com ${cfg.hcpInicial}.</p>`}
  <div class="bar" style="margin-top:10px"><select id="hi-novo-j" aria-label="Jogador" style="max-width:320px"><option value="">Escolha o jogador…</option>${opc.map(([k, p]) => `<option value="${esc(k)}">${esc(nomeExib(p))}${p.codigo ? ` · ${esc(p.codigo)}` : ""}</option>`).join("")}</select>
  <input type="text" inputmode="numeric" id="hi-novo-v" placeholder="${cfg.hcpInicial}" aria-label="Handicap inicial" style="width:90px">
  <button class="btn" data-act="hi-add">Adicionar</button></div></div>`;
}
async function baixarRanking() {
  const ano = anoRankingAtual(); const { cfg, lista } = dadosRanking(ano);
  for (const [tid] of lista) await notasDoTorneio(tid);
  const lista2 = lista.map(([tid, t]) => [tid, t, notasDe(tid)]);
  const wb = XLSX.utils.book_new();
  ["com", "sem"].forEach(modo => {
    const r = rankingAnual(cfg, lista2, S.players, modo, ano); const tcols = r.torneios.map(({ t }) => `${t.nome} (${fmtDate(t.datas && t.datas[0])})`);
    const vCab = r.crit === "pontos" ? "Pontos" : r.crit === "media" ? "Média" : `Soma ${cfg.nMelhores} melhores`;
    const linha = (x, escopo) => [x.pos || "", x.p.codigo || "", nomeExib(x.p), x.p.cidade || "", x.cat, x.n, x.hio || "", ...r.torneios.map(({ tid }) => { const c = x.porT[tid]; return c ? (r.crit === "pontos" ? c.pts : c.total) : ""; }), x.valor ?? "", x.elegivel ? "" : "faltam torneios"];
    const cab = ["Posição", "ID", "Jogador", "Cidade", "Categoria", "Torneios", "Holes in one", ...tcols, vCab, "Obs."];
    const geral = [cab, ...r.geral.map(x => linha(x))];
    const cats = [["Categoria", ...cab]]; Object.entries(r.porCat).forEach(([c, rows]) => rows.forEach(x => cats.push([c, ...linha(x)])));
    const nome = modo === "com" ? "Com HCP" : "Sem HCP";
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(geral), `${nome} - geral`);
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cats), `${nome} - categorias`);
  });
  const fin = lista2.filter(([, t]) => t.finalizado); const hl = hcpLinhasAno(cfg, ano, lista2);
  const hrows = [["ID", "Jogador", "Inicial", ...fin.flatMap(([, t]) => [`${t.nome} - usado`, `${t.nome} - depois`]), "Próximo"]];
  hl.forEach(x => hrows.push([x.p.codigo || "", nomeExib(x.p), x.ini ?? cfg.hcpInicial, ...x.porT.flatMap(c => [c.antes ?? "", c.depois ?? ""]), x.atual]));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hrows), "Handicaps");
  { const r = rankingAnual(cfg, lista2, S.players, "com", ano); const tn = Object.fromEntries(r.torneios.map(({ tid, t }) => [tid, t]));
    const hr = [["Jogador", "ID", "Cidade", "Categoria", "Holes in one", "Onde"]];
    r.geral.filter(x => x.hio).sort((a, b) => b.hio - a.hio || byName(a.p, b.p)).forEach(x => hr.push([nomeExib(x.p), x.p.codigo || "", x.p.cidade || "", x.cat, x.hio, Object.entries(x.porT).filter(([, c]) => c.hio).map(([tid, c]) => `${tn[tid].nome}: ${c.hioLista.join(", ")}`).join(" | ")]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(hr), "Holes in one"); }
  { const ic_ = indicadoresCampos(lista2, S.players); const L = ic_.campos.map(c => c.chave);
    const cr = [["Local", "Campo", "Rodadas", "Média", "Melhor rodada", "Jogador da melhor rodada", "Torneio", "Holes in one", "Jogadores"]];
    ic_.campos.forEach(c => cr.push([c.local || "", c.campo, c.rodadas, c.media ?? "", c.melhor ? c.melhor.v : "", c.melhor ? nomeExib(c.melhor.p) : "", c.melhor ? c.melhor.t.nome : "", c.hio, c.jogadores]));
    cr.push([]); cr.push(["Jogador", "ID", "Categoria", "Rodadas", ...L.map(l => `Média ${l}`), ...L.map(l => `Melhor ${l}`), "Média geral", "Melhor campo"]);
    ic_.jogadores.forEach(j => cr.push([nomeExib(j.p), j.p.codigo || "", j.cat || "", j.rodadas, ...L.map(l => j.campos[l] ? j.campos[l].media : ""), ...L.map(l => j.campos[l] ? j.campos[l].melhor : ""), j.media, j.melhorCampo || ""]));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(cr), "Campos"); }
  const out = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  await baixar(`Ranking ${ano}.xlsx`, new Blob([out], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }));
}
function vInicio() {
  const mk = marcaAtual(); const ts = Object.entries(todosTorneios()).sort((a, b) => String(b[1].datas?.[0] || "").localeCompare(String(a[1].datas?.[0] || "")));
  const fin = ts.filter(([, t]) => t.finalizado); const abertos = ts.filter(([, t]) => !t.finalizado);
  const jog = Object.values(S.players); const pend = pendenciasBase(S.players);
  const res = {}; fin.forEach(([id, t]) => { res[id] = resumoTorneio(id, t); });
  const vit = {}; fin.forEach(([id]) => res[id].campeoes.forEach(c => c.l.forEach(l => { const r = vit[l.key] = vit[l.key] || { p: S.players[l.key] || l.p, n: 0 }; r.n++; })));
  const topVit = Object.values(vit).sort((a, b) => b.n - a.n || byName(a.p, b.p)).slice(0, 6);
  const jogaram = new Set(fin.flatMap(([, t]) => (t.grupos || []).flatMap(g => g.jogadores.map(j => j.key))));
  const hioTot = fin.reduce((a, [id]) => a + res[id].hio, 0);
  const part = fin.slice(0, 8).reverse().map(([id, t]) => ({ id, t, n: res[id].linhas.length })); const maxP = Math.max(1, ...part.map(x => x.n));
  const rf = S.recemFinalizado && S.torneios[S.recemFinalizado] ? [S.recemFinalizado, S.torneios[S.recemFinalizado]] : null;
  const chipT = t => { const s = situacao(t); return `<span class="chip2 ${s[1]}">${s[0]}</span>`; };
  const proxEtapa = t => !(t.inscritos || []).length ? ["inscricoes", "Fazer inscrições"] : !(t.grupos || []).length ? ["grupos", "Sortear grupos"] : !t.impressoEm ? ["impressos", "Gerar impressos"] : ["resultados", "Lançar pontos"];
  if (!jog.length && !ts.length) return `${cab("Bem-vindo", "Comece trazendo os dados da sua organização.")}
  <div class="cards-t">
    ${Store.mode === "local" ? `<div class="tcard"><b>${ic("cloud")} Já usa o app em outro aparelho?</b><p class="muted small">Conecte a conta Google da organização para trazer os dados do Drive.</p><button class="btn pri" data-act="vincular">Conectar Google Drive</button></div>
    <div class="tcard"><b>${ic("folder")} Tem um arquivo de dados?</b><p class="muted small">Abra o arquivo “Park Golf - dados” salvo antes.</p><label class="btn">Abrir arquivo de dados<input type="file" id="abrir-dados2" accept=".json,application/json" hidden></label></div>` : ""}
    <div class="tcard"><b>${ic("trophy")} Tem um torneio finalizado em outra conta?</b><p class="muted small">Traga o “arquivo do torneio” (por exemplo, de um torneio de duas sedes) para o histórico.</p><label class="btn">Importar torneio finalizado<input type="file" id="imp-torneio" accept=".json,application/json" hidden></label></div>
    <div class="tcard"><b>${ic("upload")} Começar do zero</b><p class="muted small">Importe a planilha de cadastro dos jogadores (Excel ou CSV) e depois crie o torneio.</p><button class="btn" data-act="importar">Importar planilha</button></div>
  </div>`;
  return `${cab("Início", mk.nome ? `Visão geral dos torneios de ${esc(mk.nome)}.` : "Visão geral dos torneios.", `<label class="btn" title="Torneio finalizado em outra conta, como um torneio de duas sedes">${ic("upload")}Importar torneio finalizado<input type="file" id="imp-torneio" accept=".json,application/json" hidden></label><button class="btn pri" data-act="novo-torneio">${ic("plus")}Novo torneio</button>`)}
  ${rf ? (() => { const r = res[rf[0]] || resumoTorneio(rf[0], rf[1]); return `<section class="fim" aria-live="polite"><div class="fim-ic">${ic("check")}</div><div class="fim-c">
    <p class="fim-k">Torneio finalizado</p><h2>${esc(rf[1].nome)}</h2>
    <p class="muted">${fmtDate(rf[1].datas?.[0])}${rf[1].dias == 2 && rf[1].datas?.[1] ? " e " + fmtDate(rf[1].datas[1]) : ""} · ${plural(r.comPontos, "jogador classificado", "jogadores classificados")}${r.hio ? ` · ${plural(r.hio, "hole in one", "holes in one")}` : ""}${Store.mode === "local" && Vinc.estado === "conectado" ? " · resultados gravados no Google Drive" : ""}</p>
    ${r.campeoes.length ? `<div class="camp">${r.campeoes.map(c => `<div><span class="cat-b">${esc(c.cat)}</span>${c.l.map(l => esc(nomeExib(l.p))).join(", ")}</div>`).join("")}${r.agremiacao ? `<div><span class="cat-b">Agremiação</span>${esc(tc(r.agremiacao, 1))}</div>` : ""}</div>` : ""}
    <div class="bar" style="margin:14px 0 0"><button class="btn pri" data-act="proximo-t" data-id="${esc(rf[0])}">${ic("plus")}Criar o próximo torneio</button><button class="btn" data-act="abrir-t" data-id="${esc(rf[0])}" data-v="resultados">Ver resultados</button><button class="btn ghost" data-act="fechar-fim">Fechar</button></div></div></section>`; })() : ""}
  <div class="facts"><div class="fact"><strong class="num">${jog.length}</strong><span>jogadores cadastrados</span></div><div class="fact"><strong class="num">${jog.filter(p => p.federado).length}</strong><span>federados</span></div><div class="fact"><strong class="num">${fin.length}</strong><span>${fin.length === 1 ? "torneio realizado" : "torneios realizados"}</span></div><div class="fact"><strong class="num">${jogaram.size}</strong><span>jogadores já participaram</span></div><div class="fact"><strong class="num">${hioTot}</strong><span>holes in one</span></div></div>
  ${pend.total ? `<div class="note warn row">${ic("alert")}<span class="nt"><b>${plural(pend.total, "cadastro precisa", "cadastros precisam")} de revisão</b> antes do próximo torneio.</span><span class="na"><button class="btn sm" data-go="jogadores">Revisar</button></span></div>` : ""}
  <h2>${abertos.length ? "Em andamento" : "Nenhum torneio em andamento"}</h2>
  ${abertos.length ? `<div class="cards-t">${abertos.map(([id, t]) => { const pe = proxEtapa(t); const nG = (t.grupos || []).reduce((a, g) => a + g.jogadores.length, 0); const nP = (t.grupos || []).reduce((a, g) => a + g.jogadores.filter(j => { const n = notasDe(id)[j.key]; return n && (somaDia(n.d1) !== null || somaDia(n.d2) !== null); }).length, 0); return `<div class="tcard${id === S.atual ? " atual" : ""}"><div class="tc-h"><b>${esc(t.nome)}</b>${chipT(t)}</div>
    <div class="muted small">${t.datas?.[0] ? fmtDate(t.datas[0]) : "sem data"}${t.multiSede ? ` · ${esc(nomeSede(t, 0))} e ${esc(nomeSede(t, 1))}` : ""}</div>
    <ul class="prog"><li class="${(t.inscritos || []).length ? "ok" : ""}">${plural((t.inscritos || []).length, "inscrito")}</li><li class="${(t.grupos || []).length ? "ok" : ""}">${(t.grupos || []).length ? plural(t.grupos.length, "grupo") + " sorteados" : "grupos não sorteados"}</li><li class="${t.impressoEm ? "ok" : ""}">${t.impressoEm ? "impressos gerados" : "impressos pendentes"}</li><li class="${nG && nP === nG ? "ok" : ""}">${nG ? `pontos de ${nP} de ${nG}` : "sem pontos"}</li></ul>
    <div class="bar" style="margin:10px 0 0"><button class="btn sm pri" data-act="abrir-t" data-id="${esc(id)}" data-v="${pe[0]}">${pe[1]}</button><button class="btn sm ghost" data-act="abrir-t" data-id="${esc(id)}" data-v="torneio">Configurações</button></div></div>`; }).join("")}</div>`
    : `<div class="panel empty" style="padding:24px"><p style="margin:0 0 12px">Crie um torneio para começar as inscrições.</p><button class="btn pri" data-act="novo-torneio">${ic("plus")}Novo torneio</button></div>`}
  ${fin.length ? `<div class="home2"><section><h2>Participação por torneio</h2><div class="panel bars">${part.map(x => `<button class="bar-r" data-act="abrir-t" data-id="${esc(x.id)}" data-v="resultados"><span class="bl">${esc(x.t.nome)}<small>${fmtDate(x.t.datas?.[0])}</small></span><span class="bt"><span style="width:${Math.max(4, Math.round(x.n / maxP * 100))}%"></span></span><span class="bn num">${x.n}</span></button>`).join("")}</div></section>
    <section><h2>Mais vitórias por categoria</h2><div class="panel">${topVit.length ? `<ol class="rank">${topVit.map(r => `<li><span class="${r.p.genero === "F" ? "fem" : ""}">${esc(nomeExib(r.p))}</span><span class="muted small">${esc(tc(r.p.cidade, 1))}</span><b class="num">${plural(r.n, "título")}</b></li>`).join("")}</ol>` : `<p class="muted small" style="margin:0">Ainda sem campeões registrados.</p>`}</div></section></div>
  <h2>Torneios realizados</h2>
  <div class="tw"><table class="t"><thead><tr><th>Torneio</th><th>Data</th><th class="r">Jogadores</th><th class="hide-sm">Agremiação campeã</th><th class="r hide-sm">HIO</th><th></th></tr></thead><tbody>
  ${fin.map(([id, t]) => `<tr><td class="nm">${esc(t.nome)}${t.importado ? ` <span class="muted small" style="font-weight:400">· importado</span>` : ""}</td><td class="num">${fmtDate(t.datas?.[0])}</td><td class="r num">${res[id].linhas.length}</td><td class="hide-sm">${esc(tc(res[id].agremiacao, 1))}</td><td class="r num hide-sm">${res[id].hio || ""}</td><td class="r">${t._arquivado ? `<span class="chip2">arquivado ${esc(t._arquivado)}</span>` : `<button class="btn sm" data-act="abrir-t" data-id="${esc(id)}" data-v="resultados">Resultados</button>`}</td></tr>`).join("")}
  </tbody></table></div>` : ""}
  ${vArquivo()}`;
}
/* ============ 1. Jogadores ============ */
function filtrarJogadores() {
  const f = S.fJog; const q = norm(f.q); const pend = f.pend ? pendenciasBase(S.players) : null;
  const pendSet = pend ? new Set([...pend.repetidos, ...pend.semData, ...pend.semGenero, ...pend.semCidade]) : null;
  return Object.entries(S.players).filter(([k, p]) => {
    if (q && !norm(`${p.codigo} ${p.nome} ${p.sobrenome} ${p.cidade}`).includes(q)) return false;
    if (f.cidade && p.cidade !== f.cidade) return false;
    if (f.genero && p.genero !== f.genero) return false;
    if (f.lider && String(!!p.lider) !== f.lider) return false;
    if (f.federado && String(!!p.federado) !== f.federado) return false;
    if (pendSet && !pendSet.has(k)) return false;
    return true;
  }).sort((a, b) => byName(a[1], b[1]));
}
function cidades() { return [...new Set(Object.values(S.players).map(p => p.cidade).filter(Boolean))].sort((a, b) => a.localeCompare(b, "pt-BR")); }
function vJogadores() {
  const all = Object.values(S.players); const lista = filtrarJogadores(); const pend = pendenciasBase(S.players);
  const t = T(); const f = S.fJog;
  const nLid = all.filter(p => p.lider).length, nFed = all.filter(p => p.federado).length;
  const sel = S.selJog || (S.selJog = new Set()); const visiveis = lista.map(([k]) => k); const todosSel = visiveis.length > 0 && visiveis.every(k => sel.has(k));
  return `${cab("Jogadores", "Cadastro usado em todos os torneios.", `<button class="btn ghost" data-act="exp-base" title="Baixar cadastro em Excel">${ic("download")}<span class="hide-sm">Excel</span></button><button class="btn" data-act="importar">${ic("upload")}Importar planilha</button><button class="btn pri" data-act="novo-jog">${ic("plus")}Adicionar jogador</button>`)}
  <div class="facts"><div class="fact"><strong class="num">${all.length}</strong><span>jogadores</span></div><div class="fact"><strong class="num">${nLid}</strong><span>com perfil de líder</span></div><div class="fact"><strong class="num">${nFed}</strong><span>federados</span></div><div class="fact"><strong class="num">${cidades().length}</strong><span>cidades e clubes</span></div></div>
  ${pend.total ? `<div class="note warn row">${ic("alert")}<span class="nt"><b>${plural(pend.total, "cadastro precisa", "cadastros precisam")} de revisão.</b> ${pend.repetidos.length ? `${pend.repetidos.length} com ID repetido (o mesmo ID usado para pessoas diferentes). ` : ""}${pend.semData.length ? `${pend.semData.length} sem data de nascimento válida, o que impede calcular a categoria. ` : ""}${pend.semGenero.length ? `${pend.semGenero.length} sem gênero. ` : ""}${pend.semCidade.length ? `${pend.semCidade.length} sem cidade. ` : ""}</span><span class="na"><button class="btn sm" data-act="ver-pend">${f.pend ? "Mostrar todos" : "Mostrar só estes"}</button>${pend.repetidos.length ? ` <button class="btn sm" data-act="corrigir-ids">Corrigir IDs repetidos</button>` : ""}</span></div>` : ""}
  <div class="bar filtros">
    <div class="grow"><input type="search" id="q-jog" placeholder="Buscar por nome, ID ou cidade" value="${esc(f.q)}" aria-label="Buscar jogador"></div>
    <select id="f-cidade" aria-label="Cidade" style="width:auto"><option value="">Todas as cidades</option>${cidades().map(c => `<option value="${esc(c)}" ${f.cidade === c ? "selected" : ""}>${esc(tc(c, 1))}</option>`).join("")}</select>
    <select id="f-genero" aria-label="Gênero" style="width:auto"><option value="">Todos os gêneros</option><option value="M" ${f.genero === "M" ? "selected" : ""}>Masculino</option><option value="F" ${f.genero === "F" ? "selected" : ""}>Feminino</option></select>
    <select id="f-lider" aria-label="Líder" style="width:auto"><option value="">Líder: todos</option><option value="true" ${f.lider === "true" ? "selected" : ""}>Só líderes</option><option value="false" ${f.lider === "false" ? "selected" : ""}>Não líderes</option></select>
    <select id="f-fed" aria-label="Federado" style="width:auto"><option value="">Federado: todos</option><option value="true" ${f.federado === "true" ? "selected" : ""}>Só federados</option><option value="false" ${f.federado === "false" ? "selected" : ""}>Não federados</option></select>
  </div>
  ${lista.length !== all.length ? `<p class="muted small cont">Mostrando ${lista.length} de ${all.length} jogadores</p>` : ""}
  ${all.length === 0 ? `<div class="panel empty"><p>Nenhum jogador cadastrado ainda.</p><p>Abra um arquivo de dados salvo antes, importe a planilha de cadastro (Excel ou CSV) ou adicione jogadores um a um.</p><div class="bar" style="justify-content:center">${Store.mode === "local" ? `<label class="btn pri">Abrir arquivo de dados<input type="file" id="abrir-dados2" accept=".json,application/json" hidden></label>` : ""}<button class="btn ${Store.mode === "local" ? "" : "pri"}" data-act="importar">Importar planilha</button></div></div>` : `
  <div class="tw"><table class="t jog"><thead><tr><th class="cb"><input type="checkbox" id="sel-all" ${todosSel ? "checked" : ""} aria-label="Selecionar todos da lista"></th><th>ID</th><th>Nome</th><th>Cidade</th><th class="c">Gên.</th><th class="hide-sm">Nascimento</th><th class="r hide-sm" title="${esc(dicaIdade(t))}">Idade</th>${t ? `<th class="c hide-sm">Cat.</th>` : ""}<th class="c">Líder</th><th class="c">Federado</th></tr></thead><tbody>
  ${lista.map(([k, p]) => { const rep = pend.repetidos.includes(k); const idade = idadeNoTorneio(p, t); return `<tr class="${p.genero === "F" ? "f" : ""}${sel.has(k) ? " selecionada" : ""}">
    <td class="cb"><input type="checkbox" class="sel" data-k="${esc(k)}" ${sel.has(k) ? "checked" : ""} aria-label="Selecionar ${esc(nomeExib(p))}"></td>
    <td class="id">${esc(p.codigo)}${rep ? ` <span class="tag bad" title="ID repetido">repetido</span>` : ""}</td>
    <td><button class="linkish nm" data-act="edit-jog" data-k="${esc(k)}">${esc(nomeExib(p))}</button></td>
    <td>${esc(tc(p.cidade, 1)) || `<span class="tag warn">falta</span>`}</td><td class="c">${esc(p.genero) || `<span class="tag warn">?</span>`}</td>
    <td class="hide-sm num">${p.nascimento ? fmtDate(p.nascimento) : `<span class="tag warn">falta</span>`}</td><td class="r hide-sm num">${idade ?? ""}</td>
    ${t ? `<td class="c hide-sm">${esc(categoriaDe(p, t))}</td>` : ""}
    <td class="c">${togLider(k, p)}</td>
    <td class="c"><button class="fed ${p.federado ? "on" : "off"}" data-act="tog" data-f="federado" data-k="${esc(k)}" aria-pressed="${!!p.federado}" title="${p.federado ? "Federado. Clique para marcar como não federado" : "Não federado. Clique para marcar como federado"}">${p.federado ? ic("check") + `<span class="sr">Federado</span>` : "Não federado"}</button></td></tr>`; }).join("")}
  </tbody></table></div>
  ${sel.size ? `<div class="bulk" role="region" aria-label="Ações em lote"><b>${plural(sel.size, "selecionado", "selecionados")}</b><button class="btn sm" data-act="bulk" data-f="lider" data-v="1">${ic("flag")}Marcar como líder</button><button class="btn sm" data-act="bulk" data-f="lider" data-v="0">Tirar líder</button><button class="btn sm" data-act="bulk" data-f="federado" data-v="1">${ic("check")}Federado</button><button class="btn sm" data-act="bulk" data-f="federado" data-v="0">Não federado</button><button class="btn sm ghost" data-act="bulk-limpar">Limpar seleção</button></div>` : ""}`}`;
}
function abrirJogador(key) {
  const p = key ? S.players[key] : { codigo: "", nome: "", sobrenome: "", genero: "", cidade: "", nascimento: "", lider: false, federado: true };
  const d = $("#dlg");
  d.innerHTML = `<div id="fjog">
  <div class="dlg-h"><h3>${key ? "Editar jogador" : "Novo jogador"}</h3><button type="button" class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b">
    <div class="row2"><div class="field"><label class="f" for="j-nome">Nome</label><input type="text" id="j-nome" required value="${esc(p.nome)}"></div>
    <div class="field"><label class="f" for="j-sob">Sobrenome</label><input type="text" id="j-sob" value="${esc(p.sobrenome)}"></div></div>
    <div class="row2"><div class="field"><label class="f" for="j-cid">Cidade ou clube</label><input type="text" id="j-cid" list="dl-cid" value="${esc(p.cidade)}"><datalist id="dl-cid">${cidades().map(c => `<option value="${esc(c)}">`).join("")}</datalist></div>
    <div class="field"><label class="f" for="j-nasc">Data de nascimento</label><input type="date" id="j-nasc" value="${esc(p.nascimento)}"></div></div>
    <div class="row2"><div class="field"><span class="f">Gênero</span><div class="seg"><label><input type="radio" name="j-gen" value="M" ${p.genero === "M" ? "checked" : ""}>Masculino</label><label><input type="radio" name="j-gen" value="F" ${p.genero === "F" ? "checked" : ""}>Feminino</label></div></div>
    <div class="field"><label class="f" for="j-cod">ID</label><input type="text" id="j-cod" value="${esc(p.codigo)}" placeholder="Gerado pela cidade se ficar vazio"></div></div>
    <label class="chk"><input type="checkbox" id="j-lid" ${p.lider ? "checked" : ""}> Pode ser líder de grupo</label>
    <label class="chk"><input type="checkbox" id="j-fed" ${p.federado ? "checked" : ""}> É federado</label>
    <p class="note bad" id="j-err" hidden></p>
    ${key ? `<h3>Histórico em torneios</h3><div id="hist"><p class="muted small">Carregando…</p></div>` : ""}
  </div>
  <div class="dlg-f">${key ? `<button type="button" class="btn danger left" data-act="del-jog" data-k="${esc(key)}">Excluir jogador</button>` : ""}<button type="button" class="btn" data-act="fechar">Cancelar</button><button type="button" class="btn pri" id="j-ok">Salvar jogador</button></div></div>`;
  d.showModal();
  if (key) mostrarHistorico(key);
  $("#fjog").addEventListener("keydown", ev => { if (ev.key === "Enter" && ev.target.tagName === "INPUT" && ev.target.type !== "checkbox") { ev.preventDefault(); $("#j-ok").click(); } });
  $("#j-ok").onclick = ev => {
    ev.preventDefault();
    const nome = $("#j-nome").value.trim(); const err = $("#j-err");
    if (!nome) { err.textContent = "Informe o nome do jogador."; err.hidden = false; return; }
    const gen = ($('input[name="j-gen"]:checked') || {}).value || "";
    let codigo = $("#j-cod").value.trim(); const cidade = $("#j-cid").value.trim();
    if (!codigo) codigo = proximoCodigo(cidade || nome, S.players);
    const dup = Object.entries(S.players).find(([k, o]) => k !== key && normCode(o.codigo) === normCode(codigo));
    if (dup) { err.textContent = `O ID ${codigo} já é de ${dup[1].nome} ${dup[1].sobrenome}. Use outro ID ou deixe vazio para gerar um.`; err.hidden = false; return; }
    const np = { ...p, codigo, nome, sobrenome: $("#j-sob").value.trim(), genero: gen, cidade, nascimento: $("#j-nasc").value, lider: $("#j-lid").checked, federado: $("#j-fed").checked, atualizadoEm: new Date().toISOString() };
    let k = key; if (!k) { k = keyFromCode(codigo) || "J" + uid(); while (S.players[k]) k += "-2"; }
    salvarJogador(k, np); d.close(); toast(key ? "Jogador salvo." : "Jogador adicionado.");
  };
}
async function excluirJogador(key) {
  const p = S.players[key]; if (!p) return;
  const emUso = Object.values(S.torneios).some(t => (t.inscritos || []).includes(key));
  if (!(await confirmar(`Excluir ${p.nome} ${p.sobrenome} do cadastro?${emUso ? "\n\nEle está inscrito em algum torneio; os grupos já sorteados mantêm os dados dele." : ""}`, { titulo: "Excluir jogador", ok: "Excluir jogador", perigo: true }))) return;
  const n = { ...S.players }; delete n[key]; salvarBase(n); $("#dlg").close(); toast("Jogador excluído."); reagrupar();
}

async function corrigirIds() {
  const porCod = {}; Object.entries(S.players).forEach(([k, p]) => { const c = normCode(p.codigo); if (c) (porCod[c] = porCod[c] || []).push(k); });
  const usoEm = k => Object.values(S.torneios).filter(t => (t.inscritos || []).includes(k)).length;
  const mudancas = []; const extras = [];
  Object.values(porCod).filter(a => a.length > 1).forEach(ks => {
    ks.sort((a, b) => usoEm(b) - usoEm(a) || byName(S.players[a], S.players[b]));
    ks.slice(1).forEach(k => { const p = S.players[k]; const novo = proximoCodigo(p.cidade || p.nome, S.players, extras); extras.push({ codigo: novo, cidade: p.cidade }); mudancas.push({ k, de: p.codigo, para: novo, nome: `${p.nome} ${p.sobrenome}` }); });
  });
  if (!mudancas.length) return;
  if (!(await confirmar(`Cada ID repetido fica com quem jogou mais torneios (ou, em empate, o primeiro em ordem alfabética). Os demais recebem um ID novo:\n\n${mudancas.map(m => `${m.nome}: ${m.de} → ${m.para}`).join("\n")}`, { titulo: "Corrigir IDs repetidos", ok: `Trocar ${plural(mudancas.length, "ID")}` }))) return;
  const n = { ...S.players }; mudancas.forEach(m => { n[m.k] = { ...n[m.k], codigo: m.para, atualizadoEm: new Date().toISOString() }; });
  await salvarBase(n); toast(`${plural(mudancas.length, "ID corrigido", "IDs corrigidos")}. Os impressos já usam os IDs novos.`);
}
function togLider(k, p) { return `<button class="lid ${p.lider ? "on" : ""}" data-act="tog" data-f="lider" data-k="${esc(k)}" aria-pressed="${!!p.lider}" aria-label="Pode ser líder: ${p.lider ? "sim" : "não"}" title="${p.lider ? "Pode ser líder de grupo. Clique para tirar" : "Clique para marcar como líder de grupo"}">${ic("flag")}</button>`; }
async function aplicarLote(campo, valor) {
  const sel = S.selJog || new Set(); if (!sel.size) return;
  const n = { ...S.players }; let m = 0; const agora = new Date().toISOString();
  sel.forEach(k => { if (n[k] && !!n[k][campo] !== valor) { n[k] = { ...n[k], [campo]: valor, atualizadoEm: agora }; m++; } });
  S.selJog = new Set(); await salvarBase(n);
  const nomes = { lider: valor ? "marcados como líder" : "sem perfil de líder", federado: valor ? "marcados como federados" : "marcados como não federados" };
  toast(`${plural(m, "jogador", "jogadores")} ${nomes[campo]}.`);
  if (campo === "lider" && T() && !estaTravado(T())) reagrupar(true);
}
/* ---- Importação ---- */
let IMP = null;
function abrirImportar() {
  IMP = null; const d = $("#dlg");
  d.innerHTML = `<div class="dlg-h"><h3>Importar planilha</h3><button class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b"><div class="drop" id="drop"><p><b>Escolha ou arraste a planilha de jogadores</b></p><p class="muted small">Excel (.xlsx, .xls, .xlsm) ou CSV. A primeira linha com títulos como ID, NOME, SOBRENOME, GENERO, CIDADE, DATA NASCIMENTO, PERFIL LIDER, FEDERADO e INSCRITOS é reconhecida sozinha.</p><label class="btn pri" style="margin-top:6px">Escolher arquivo<input type="file" id="imp-file" accept=".xlsx,.xls,.xlsm,.csv" hidden></label></div>
  <p class="muted small" style="margin-top:12px">Nada é alterado antes de você revisar e confirmar. Jogadores são reconhecidos pelo ID; sem ID, pelo nome e sobrenome.</p></div>`;
  d.showModal();
  const drop = $("#drop");
  drop.ondragover = e => { e.preventDefault(); drop.classList.add("over"); };
  drop.ondragleave = () => drop.classList.remove("over");
  drop.ondrop = e => { e.preventDefault(); drop.classList.remove("over"); if (e.dataTransfer.files[0]) lerArquivo(e.dataTransfer.files[0]); };
  $("#imp-file").onchange = e => { if (e.target.files[0]) lerArquivo(e.target.files[0]); };
}
async function lerArquivo(file) { if (arquivoGrande(file)) return;
  if (typeof XLSX === "undefined") { toast("O leitor de planilhas não carregou. Verifique a conexão e recarregue a página."); return; }
  try {
    const buf = await file.arrayBuffer();
    const nomes = XLSX.read(buf, { type: "array", bookSheets: true }).SheetNames || [];
    const cad = nomes.find(n => norm(n) === "CADASTRO");
    const wb = XLSX.read(buf, { type: "array", cellDates: true, sheetRows: 20000, ...(cad ? { sheets: cad } : {}) });
    const abas = wb.SheetNames.filter(n => wb.Sheets[n]).map(n => ({ n, rows: XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null }) }));
    let escolha = abas.find(a => norm(a.n) === "CADASTRO") || null;
    let det = escolha ? detectarCabecalho(escolha.rows) : null;
    if (!escolha) { abas.forEach(a => { const d = detectarCabecalho(a.rows); if (!det || d.score > det.score) { det = d; escolha = a; } }); }
    IMP = { arquivo: file.name, abas, aba: escolha.n, rows: escolha.rows, hdr: det.idx, map: det.map, manterVazios: true, inscrever: det.map.inscrito !== undefined, inscreverTodos: false, lista: null };
    analisarEMostrar();
  } catch (e) { console.error(e); toast("Não foi possível ler este arquivo. Salve como .xlsx ou .csv e tente de novo."); }
}
function analisarEMostrar() {
  IMP.res = analisarImportacao(IMP.rows, IMP.hdr, IMP.map, S.players, { manterVazios: IMP.manterVazios });
  const r = IMP.res; const t = T(); const hdr = IMP.rows[IMP.hdr] || [];
  if (!IMP.lista || !r[IMP.lista]) IMP.lista = ["novos", "atualizados", "problemas", "iguais"].find(k => r[k].length) || "novos";
  const opts = ci => `<option value="">Não usar</option>` + hdr.map((h, i) => h !== null && h !== "" ? `<option value="${i}" ${String(ci) === String(i) ? "selected" : ""}>${esc(h)}</option>` : "").join("");
  const listas = { novos: r.novos, atualizados: r.atualizados, iguais: r.iguais, problemas: r.problemas };
  const nomes = { novos: "Novos", atualizados: "Com alterações", iguais: "Sem alterações", problemas: "Com problema" };
  const lab = { nome: "Nome", sobrenome: "Sobrenome", genero: "Gênero", cidade: "Cidade", nascimento: "Nascimento", codigo: "ID", lider: "Líder", federado: "Federado" };
  const fv = (f, v) => typeof v === "boolean" ? (v ? "Sim" : "Não") : (f === "nascimento" ? fmtDate(v) : v) || "vazio";
  const cur = listas[IMP.lista];
  const linhaHtml = it => {
    const rr = it.rec; const nm = `<b>${esc(rr.nome)} ${esc(rr.sobrenome)}</b> <span class="muted small">linha ${it.linha}${rr.codigo ? ", ID " : ""}${esc(rr.codigo)}${rr.codigoGerado ? " (ID novo)" : ""}</span>`;
    if (IMP.lista === "problemas") return `<li>${nm}<div class="diff">${it.motivos.join("; ")}</div></li>`;
    if (IMP.lista === "atualizados") return `<li>${nm}<div class="diff">${Object.entries(it.mud).map(([f, [a, b]]) => `${lab[f]}: ${esc(fv(f, a))} → <b>${esc(fv(f, b))}</b>`).join("<br>")}</div></li>`;
    return `<li>${nm} <span class="muted small">${esc(rr.cidade)}</span></li>`;
  };
  $("#dlg").innerHTML = `<div class="dlg-h"><h3>Revisar importação</h3><button class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b">
    <p class="small muted">Arquivo <b>${esc(IMP.arquivo)}</b>${IMP.abas.length > 1 ? `, aba <select id="imp-aba" style="width:auto;min-height:34px;padding:4px 8px">${IMP.abas.map(a => `<option ${a.n === IMP.aba ? "selected" : ""}>${esc(a.n)}</option>`).join("")}</select>` : ""}, títulos na linha ${IMP.hdr + 1}.</p>
    <details ${Object.keys(IMP.map).length < 3 ? "open" : ""}><summary><b>Colunas reconhecidas</b> <span class="muted small">(${Object.keys(IMP.map).length} de ${CAMPOS_IMPORT.length})</span></summary><div style="margin-top:10px">${CAMPOS_IMPORT.map(c => `<div class="maprow"><label for="map-${c.k}">${c.label}</label><select id="map-${c.k}" data-map="${c.k}" style="min-height:36px;padding:4px 8px">${opts(IMP.map[c.k])}</select></div>`).join("")}</div></details>
    <div class="facts" style="margin-top:14px">${Object.entries(listas).map(([k, a]) => `<button class="btn sm ${IMP.lista === k ? "pri" : ""}" data-implista="${k}">${nomes[k]}: ${a.length}</button>`).join("")}</div>
    ${cur.length ? `<ul style="padding-left:20px;max-height:34vh;overflow:auto;margin:0">${cur.slice(0, 400).map(linhaHtml).join("")}</ul>${cur.length > 400 ? `<p class="muted small">e mais ${cur.length - 400}.</p>` : ""}` : `<p class="muted">Nenhum jogador nesta lista.</p>`}
    ${r.problemas.length ? `<p class="note warn small">As linhas com problema não serão importadas. Corrija na planilha e importe de novo, ou ajuste o jogador aqui depois.</p>` : ""}
    <hr style="border:0;border-top:1px solid var(--line);margin:16px 0">
    <label class="chk"><input type="checkbox" id="imp-vaz" ${IMP.manterVazios ? "checked" : ""}> Células vazias na planilha não apagam o que já está no cadastro</label>
    ${t ? `${IMP.map.inscrito !== undefined ? `<label class="chk"><input type="checkbox" id="imp-ins" ${IMP.inscrever ? "checked" : ""}> Inscrever em “${esc(t.nome)}” quem estiver marcado como inscrito na planilha</label>` : ""}
    <label class="chk"><input type="checkbox" id="imp-todos" ${IMP.inscreverTodos ? "checked" : ""}> Inscrever em “${esc(t.nome)}” todos os jogadores deste arquivo</label>` : ""}
  </div>
  <div class="dlg-f"><button class="btn left" data-act="importar">Escolher outro arquivo</button><button class="btn" data-act="fechar">Cancelar</button><button class="btn pri" data-act="aplicar-imp" ${r.novos.length + r.atualizados.length + (IMP.inscrever || IMP.inscreverTodos ? r.iguais.length : 0) ? "" : "disabled"}>Aplicar importação</button></div>`;
  $$("[data-map]").forEach(s => s.onchange = () => { const v = s.value; if (v === "") delete IMP.map[s.dataset.map]; else IMP.map[s.dataset.map] = +v; analisarEMostrar(); });
  $$("[data-implista]").forEach(b => b.onclick = () => { IMP.lista = b.dataset.implista; analisarEMostrar(); });
  const a = $("#imp-aba"); if (a) a.onchange = () => { const ab = IMP.abas.find(x => x.n === a.value); const det = detectarCabecalho(ab.rows); Object.assign(IMP, { aba: ab.n, rows: ab.rows, hdr: det.idx, map: det.map }); analisarEMostrar(); };
  $("#imp-vaz").onchange = e => { IMP.manterVazios = e.target.checked; analisarEMostrar(); };
  const ins = $("#imp-ins"); if (ins) ins.onchange = e => { IMP.inscrever = e.target.checked; analisarEMostrar(); };
  const tod = $("#imp-todos"); if (tod) tod.onchange = e => { IMP.inscreverTodos = e.target.checked; analisarEMostrar(); };
}
async function aplicarImp() {
  const r = IMP.res; const { players, chaves } = aplicarImportacao(r, S.players);
  await salvarBase(players);
  const t = T(); let nIns = 0;
  if (t && (IMP.inscrever || IMP.inscreverTodos)) {
    const set = new Set(t.inscritos || []);
    chaves.forEach(c => { if (IMP.inscreverTodos || (IMP.inscrever && c.inscrito === true)) { if (!set.has(c.key)) nIns++; set.add(c.key); } });
    patchTorneio(S.atual, { inscritos: [...set] });
    reagrupar();
  }
  $("#dlg").close();
  toast(`Importação aplicada: ${r.novos.length} novos, ${r.atualizados.length} atualizados${nIns ? `, ${nIns} inscritos` : ""}.`);
  IMP = null;
}

/* ============ 2. Torneio ============ */
function vTorneio() {
  const t = T();
  const lista = Object.entries(S.torneios).sort((a, b) => String(b[1].datas?.[0] || "").localeCompare(String(a[1].datas?.[0] || "")));
  if (!t) return `<h1>Torneio</h1><p class="lead">Defina nome, datas, tamanho dos grupos, campos e categorias. Você pode ter vários torneios salvos e escolher o atual no topo da página.</p><div class="panel empty"><p>Nenhum torneio criado ainda.</p><button class="btn pri" data-act="novo-torneio">Criar torneio</button></div>`;
  const cat = g => (t.categorias[g] || []).map((c, i) => `<div class="bar" style="margin:6px 0"><input type="text" data-cat="${g}" data-i="${i}" data-cf="nome" value="${esc(c.nome)}" aria-label="Nome da categoria" style="max-width:110px"><span class="muted">a partir de</span><input type="number" min="0" max="110" data-cat="${g}" data-i="${i}" data-cf="min" value="${esc(c.min)}" aria-label="Idade mínima" style="max-width:96px"><span class="muted">anos</span><button class="btn sm ghost" data-act="del-cat" data-g="${g}" data-i="${i}" aria-label="Remover categoria">Remover</button></div>`).join("");
  const sorteado = (t.grupos || []).length > 0;
  return `<h1>Torneio</h1>
  <p class="lead">As alterações são salvas automaticamente.</p>
  <div class="panel">
    <div class="field"><label class="f" for="t-nome">Nome do torneio</label><input type="text" id="t-nome" data-tf="nome" value="${esc(t.nome)}"></div>
    <div class="row2">
      <div class="field"><span class="f">Duração</span><div class="seg"><label><input type="radio" name="t-dias" value="1" ${t.dias == 1 ? "checked" : ""}>1 dia</label><label><input type="radio" name="t-dias" value="2" ${t.dias == 2 ? "checked" : ""}>2 dias</label></div></div>
      <div class="field"><label class="f" for="t-d1">${t.dias == 2 ? "Data do 1º dia" : "Data"}</label><input type="date" id="t-d1" data-td="0" value="${esc(t.datas?.[0] || "")}"></div>
      ${t.dias == 2 ? `<div class="field"><label class="f" for="t-d2">Data do 2º dia</label><input type="date" id="t-d2" data-td="1" value="${esc(t.datas?.[1] || "")}"></div>` : ""}
    </div>
    <div class="row2">
      <div class="field"><span class="f">Jogadores por grupo</span><div class="seg"><label><input type="radio" name="t-pg" value="3" ${t.porGrupo == 3 ? "checked" : ""}>3</label><label><input type="radio" name="t-pg" value="4" ${t.porGrupo == 4 ? "checked" : ""}>4</label></div>
      <p class="muted small">${t.porGrupo == 4 ? "Grupos de 4; quando a conta não fecha, alguns ficam com 3." : "Grupos de 3; quando a conta não fecha, alguns ficam com 4."} Nenhum grupo fica com menos de 3.</p></div>
      <div class="field"><span class="f">Campos em uso</span><div class="seg seg-c">${CAMPOS_TODOS.map(c => `<label><input type="checkbox" data-campo="${c}" ${t.campos.includes(c) ? "checked" : ""}>${c}</label>`).join("")}</div></div>
      <div class="field"><label class="f" for="t-bur">Buracos por campo</label><input type="number" id="t-bur" min="1" max="18" value="${esc(t.buracos)}" style="max-width:120px"></div>
    </div>
    <p class="muted small">Capacidade com 1 grupo por buraco: ${t.campos.length * t.buracos} grupos (${t.campos.length * t.buracos * t.porGrupo} jogadores). Os grupos ocupam os buracos sempre a partir do A1, alternando buracos e revezando entre os campos (A1, B2, C1, D2, A3, B4…). Acima da capacidade, os que sobram ganham um segundo lugar nos buracos na mesma ordem.</p>
    <div class="sedes">
      ${t.multiSede ? "" : `<div class="field" style="max-width:420px"><label class="f" for="t-local">Local (cidade ou parque)</label><input type="text" id="t-local" data-tf="local" value="${esc(t.local || "")}" placeholder="ex.: Ponta Grossa"><span class="muted small">Separa os indicadores por campo no Ranking do ano.</span></div>`}
      <label class="chk"><input type="checkbox" id="t-multi" ${t.multiSede ? "checked" : ""}> Torneio em duas sedes (cidades)</label>
      ${t.multiSede ? `<div class="row2" style="margin-top:6px"><div class="field"><label class="f" for="t-sede0">Sede 1</label><input type="text" id="t-sede0" data-sede="0" value="${esc((t.sedes || [])[0] ? t.sedes[0].nome : "")}" placeholder="ex.: Ponta Grossa"></div><div class="field"><label class="f" for="t-sede1">Sede 2</label><input type="text" id="t-sede1" data-sede="1" value="${esc((t.sedes || [])[1] ? t.sedes[1].nome : "")}" placeholder="ex.: Curitiba"></div></div>
      <p class="muted small" style="margin:0">Os grupos são divididos em duas turmas. A <b>turma 1</b> joga o 1º dia em ${esc(nomeSede(t, 0))}${t.dias == 2 ? ` e o 2º dia em ${esc(nomeSede(t, 1))}` : ""}; a <b>turma 2</b> faz o inverso. Cada grupo sai do mesmo buraco nos dois dias, e cada sede usa os campos e buracos definidos acima.${t.dias != 2 ? " Com 1 dia, cada turma joga só na sua sede." : ""}</p>` : ""}
    </div>
    ${sorteado ? `<p class="note warn small">${estaTravado(t) ? "Os grupos estão travados. Mudar campos, buracos ou o tamanho dos grupos ajusta os grupos atuais sem novo sorteio; para redistribuir tudo, use Sortear de novo na tela Grupos." : "Mudar campos, buracos ou o tamanho dos grupos refaz o sorteio automaticamente."}</p>` : ""}
  </div>
  <h2>Categorias por idade</h2>
  <div class="panel" style="margin-bottom:12px"><div class="field" style="margin:0"><span class="f">Como contar a idade</span>
    <div class="seg"><label><input type="radio" name="t-idade" value="ano" ${t.regraIdade !== "data" ? "checked" : ""} ${t.finalizado ? "disabled" : ""}>Idade que completa no ano</label><label><input type="radio" name="t-idade" value="data" ${t.regraIdade === "data" ? "checked" : ""} ${t.finalizado ? "disabled" : ""}>Idade na data do torneio</label></div>
    <p class="muted small" style="margin:8px 0 0">${t.regraIdade === "data" ? `Conta a idade completa no 1º dia do torneio (${t.datas?.[0] ? fmtDate(t.datas[0]) : "defina a data"}), considerando se o jogador já fez aniversário. Ex.: quem nasceu em 10/12/1947 tem ${exIdade(t, "data")} anos nesse dia.` : `Conta a idade que o jogador completa no ano do torneio (${anoRef(t)} menos o ano de nascimento), fazendo aniversário antes ou depois do torneio. Ex.: quem nasceu em 10/12/1947 conta como ${exIdade(t, "ano")} anos.`} Cada jogador fica na maior categoria cuja idade mínima ele alcança.${t.finalizado ? " O torneio está finalizado; reabra-o para mudar a regra." : ""}</p></div></div>
  <div class="row2"><div class="panel"><h3 style="margin-top:0">Masculino</h3>${cat("M")}<button class="btn sm" data-act="add-cat" data-g="M">Adicionar categoria</button></div>
  <div class="panel" style="margin-top:0"><h3 style="margin-top:0">Feminino</h3>${cat("F")}<button class="btn sm" data-act="add-cat" data-g="F">Adicionar categoria</button></div></div>
  <h2>Pontuação e premiação</h2>
  <div class="panel"><div class="row2">
    ${t.dias == 2 ? `<div class="field"><span class="f">Resultado final</span><div class="seg"><label><input type="radio" name="t-fmt" value="soma" ${t.formato !== "melhor" ? "checked" : ""}>Soma dos 2 dias</label><label><input type="radio" name="t-fmt" value="melhor" ${t.formato === "melhor" ? "checked" : ""}>Melhor dia</label></div></div>` : ""}
    <div class="field"><label class="f" for="t-prem">Premiados por categoria</label><input type="number" id="t-prem" min="1" max="20" value="${esc(t.premiados)}" style="max-width:120px"></div>
  </div><p class="muted small">Menor pontuação vence. O handicap, se houver, é somado ao total. Empates dividem a mesma colocação.</p>
  <label class="chk"><input type="checkbox" id="t-fed" ${t.exigirFederado ? "checked" : ""}> Avisar quando um inscrito não for federado</label>
  <label class="chk"><input type="checkbox" id="t-rank" ${t.rankingAnual ? "checked" : ""} ${t.finalizado ? "disabled" : ""}> Torneio interno: conta para o ranking anual de ${esc(anoTorneio(t))}</label>
  ${t.rankingAnual ? `<p class="muted small" style="margin:-4px 0 0 30px">O handicap de cada jogador é calculado pelo ranking do ano e ajustado pela colocação. Regras em <button class="linkish" data-go="ranking" style="color:var(--pri)">Ranking do ano</button>.</p>` : ""}</div>
  <h2>Classificação por agremiação</h2>
  <div class="panel"><div class="row2">
    <div class="field"><span class="f">Regra</span><div class="seg"><label><input type="radio" name="t-agm" value="melhores" ${t.agremModo !== "media" ? "checked" : ""}>Soma dos melhores</label><label><input type="radio" name="t-agm" value="media" ${t.agremModo === "media" ? "checked" : ""}>Média de todos</label></div></div>
    ${t.agremModo !== "media" ? `<div class="field"><label class="f" for="t-agn">Quantos totais contam por agremiação</label><input type="number" id="t-agn" min="1" max="20" value="${esc(t.agremN || 4)}" style="max-width:120px"></div>` : ""}
  </div><p class="muted small" style="margin:0">A agremiação é a cidade ou clube do cadastro de cada jogador. Menor pontuação vence.</p></div>
  <h2>Torneios salvos</h2>
  <div class="tw"><table class="t"><thead><tr><th>Torneio</th><th>Data</th><th class="r">Inscritos</th><th class="r">Grupos</th><th></th></tr></thead><tbody>
  ${lista.map(([id, x]) => `<tr><td class="nm">${esc(x.nome)}${id === S.atual ? ` <span class="tag lider">atual</span>` : ""}</td><td class="num">${fmtDate(x.datas?.[0])}${x.dias == 2 && x.datas?.[1] ? " e " + fmtDate(x.datas[1]) : ""}</td><td class="r num">${(x.inscritos || []).length}</td><td class="r num">${(x.grupos || []).length}</td><td class="r">${id === S.atual ? "" : `<button class="btn sm" data-act="usar-t" data-id="${esc(id)}">Abrir</button>`}</td></tr>`).join("")}
  </tbody></table></div>
  <div class="bar"><button class="btn pri" data-act="novo-torneio">Criar novo torneio</button><button class="btn" data-act="dup-torneio">Criar novo com estas configurações</button><button class="btn danger" data-act="del-torneio" style="margin-left:auto">Excluir este torneio</button></div>`;
}
function criarTorneio(copia) {
  const tid = "t" + uid(); const base = copia ? { nome: T().nome + " (cópia)", dias: T().dias, porGrupo: T().porGrupo, campos: T().campos.slice(), buracos: T().buracos, categorias: JSON.parse(JSON.stringify(T().categorias)), formato: T().formato, premiados: T().premiados, regraIdade: T().regraIdade || "ano", agremModo: T().agremModo, agremN: T().agremN, multiSede: T().multiSede, sedes: T().sedes, local: T().local || "", evitarCidade: T().evitarCidade, exigirFederado: T().exigirFederado, rankingAnual: !!T().rankingAnual } : {};
  const t = novoTorneio(base);
  salvarTorneio(tid, t); Store.set("placares/" + tid, { notas: {} }); definirAtual(tid); irPara("torneio"); toast("Torneio criado.");
  setTimeout(() => { const el = $("#t-nome"); if (el) { el.focus(); el.select(); } }, 50);
}

/* ============ 3. Inscrições ============ */
function vInscricoes() {
  const t = T(); if (!t) return `<h1>Inscrições</h1>` + semTorneio();
  const insc = new Set(t.inscritos || []); const f = S.fIns; const q = norm(f.q);
  const lista = Object.entries(S.players).filter(([k, p]) => {
    if (q && !norm(`${p.codigo} ${p.nome} ${p.sobrenome} ${p.cidade}`).includes(q)) return false;
    if (f.cidade && p.cidade !== f.cidade) return false;
    if (f.mostrar === "sim" && !insc.has(k)) return false;
    if (f.mostrar === "nao" && insc.has(k)) return false;
    return true;
  }).sort((a, b) => byName(a[1], b[1]));
  const ins = [...insc].map(k => S.players[k]).filter(Boolean);
  const G = nGrupos(ins.length, t.porGrupo); const nL = ins.filter(p => p.lider).length;
  const porCat = {}; ins.forEach(p => { const c = categoriaDe(p, t) || "Sem categoria"; porCat[c] = (porCat[c] || 0) + 1; });
  const naoFed = ins.filter(p => !p.federado); const semCat = ins.filter(p => !categoriaDe(p, t));
  const avisos = [];
  if (G && nL < G) avisos.push(`<b>Faltam líderes:</b> são ${G} grupos e só ${plural(nL, "inscrito tem", "inscritos têm")} perfil de líder. Marque mais líderes na lista ou na tela Jogadores. Sem isso, ${G - nL} ${G - nL === 1 ? "grupo fica" : "grupos ficam"} sem líder.`);
  if (t.exigirFederado && naoFed.length) avisos.push(`<b>${plural(naoFed.length, "inscrito não é federado", "inscritos não são federados")}:</b> ${naoFed.slice(0, 8).map(p => esc(nomeExib(p))).join(", ")}${naoFed.length > 8 ? "…" : ""}`);
  if (semCat.length) avisos.push(`<b>${plural(semCat.length, "inscrito sem categoria", "inscritos sem categoria")}</b> (falta data de nascimento ou gênero): ${semCat.slice(0, 8).map(p => esc(nomeExib(p))).join(", ")}`);
  const dif = (t.grupos || []).length ? diffInscricoes(t) : null;
  return `${cab("Inscrições", `Marque quem joga em “${esc(t.nome)}”. A categoria sai da idade no ano do torneio.`, `<button class="btn" data-act="importar">${ic("upload")}Importar lista de inscritos</button>`)}
  <div class="facts"><div class="fact"><strong class="num">${ins.length}</strong><span>inscritos</span></div><div class="fact"><strong class="num">${G}</strong><span>grupos de até ${t.porGrupo}</span></div><div class="fact"><strong class="num">${nL}</strong><span>líderes inscritos</span></div></div>
  <div class="cats">${todasCategorias(t).map(c => `<span class="cat"><b>${esc(c.nome)}</b> ${porCat[c.nome] || 0}</span>`).join("")}${porCat["Sem categoria"] ? `<span class="cat tag warn">Sem categoria ${porCat["Sem categoria"]}</span>` : ""}</div>
  ${avisos.length ? `<div class="note warn row">${ic("alert")}<ul class="nt" style="margin:0">${avisos.map(a => `<li>${a}</li>`).join("")}</ul></div>` : ins.length ? `<div class="note ok">Tudo certo para sortear os grupos.</div>` : ""}
  ${dif ? `<p class="muted small">${estaTravado(t) ? `Os grupos estão travados: cada mudança aqui só encaixa ou retira o jogador dos grupos atuais.` : `Os grupos estão sendo refeitos ao acaso a cada mudança aqui.`} <button class="linkish" data-go="grupos">Ver grupos</button></p>` : ""}
  <div class="bar filtros"><div class="grow"><input type="search" id="q-ins" placeholder="Buscar por nome, ID ou cidade" value="${esc(f.q)}" aria-label="Buscar"></div>
  <div class="seg"><label><input type="radio" name="i-m" value="todos" ${f.mostrar === "todos" ? "checked" : ""}>Todos</label><label><input type="radio" name="i-m" value="sim" ${f.mostrar === "sim" ? "checked" : ""}>Inscritos</label><label><input type="radio" name="i-m" value="nao" ${f.mostrar === "nao" ? "checked" : ""}>Não inscritos</label></div>
  <select id="i-cid" style="width:auto" aria-label="Cidade"><option value="">Todas as cidades</option>${cidades().map(c => `<option value="${esc(c)}" ${f.cidade === c ? "selected" : ""}>${esc(tc(c, 1))}</option>`).join("")}</select></div>
  <div class="bar"><button class="btn" data-act="ins-todos">Inscrever os ${lista.length} da lista</button><button class="btn" data-act="desins-todos">Retirar os ${lista.length} da lista</button></div>
  <div class="tw"><table class="t"><thead><tr><th class="c" style="width:56px">Joga</th><th>Nome</th><th>Cidade</th><th class="c" title="${esc(dicaIdade(t))}">${esc(rotIdade(t))}</th><th class="c">Cat.</th><th class="c">Líder</th><th class="c hide-sm">Federado</th></tr></thead><tbody>
  ${lista.map(([k, p]) => `<tr class="${p.genero === "F" ? "f" : ""}"><td class="c"><input type="checkbox" class="ins" data-k="${esc(k)}" ${insc.has(k) ? "checked" : ""} aria-label="Inscrever ${esc(tc(p.nome))}" style="width:20px;height:20px;accent-color:var(--pri)"></td>
  <td class="nm">${esc(nomeExib(p))} <span class="id">${esc(p.codigo)}</span></td><td>${esc(tc(p.cidade, 1))}</td><td class="c num">${idadeNoTorneio(p, t) ?? `<span class="tag warn">?</span>`}</td><td class="c">${esc(categoriaDe(p, t)) || `<span class="tag warn">?</span>`}</td>
  <td class="c">${togLider(k, p)}</td><td class="c hide-sm">${p.federado ? `<span class="fed on">${ic("check")}<span class="sr">Federado</span></span>` : `<span class="fed off">Não federado</span>`}</td></tr>`).join("") || `<tr><td colspan="7" class="empty">Nenhum jogador encontrado.</td></tr>`}
  </tbody></table></div>`;
}

/* ============ 4. Grupos ============ */
function vGrupos() {
  const t = T(); if (!t) return `<h1>Grupos</h1>` + semTorneio();
  if (S.manual && S.manual.tid === S.atual) return vGruposManual(t);
  const n = (t.inscritos || []).length; const gs = ordenarGruposLista(t.grupos || []);
  const G = nGrupos(n, t.porGrupo); const cap = t.campos.length * t.buracos;
  if (!gs.length) {
    return `<h1>Grupos</h1><p class="lead">O sorteio coloca um líder em cada grupo e distribui os demais ao acaso. Os buracos são ocupados sempre a partir do A1, alternando buracos e revezando entre os campos (A1, B2, C1, D2, A3, B4…). Se houver mais grupos que buracos, os que sobram entram como segundo grupo nos buracos, na mesma ordem.</p>
    <div class="panel"><div class="facts"><div class="fact"><strong class="num">${n}</strong><span>inscritos</span></div><div class="fact"><strong class="num">${G}</strong><span>grupos</span></div><div class="fact"><strong class="num">${cap}</strong><span>buracos disponíveis (${t.campos.join(", ")} × ${t.buracos})</span></div></div>
    ${G > cap ? `<p class="muted">${G - cap} ${G - cap === 1 ? "buraco terá" : "buracos terão"} 2 grupos, repartidos entre os campos.</p>` : G < cap ? `<p class="muted">${cap - G} ${cap - G === 1 ? "buraco fica" : "buracos ficam"} livres; a ocupação começa no A1 e alterna buracos em cada campo.</p>` : ""}
    <label class="chk"><input type="checkbox" id="g-cid" ${t.evitarCidade ? "checked" : ""}> Evitar jogadores da mesma cidade no mesmo grupo</label>
    <div class="bar"><button class="btn pri" data-act="sortear" ${n < MIN_GRUPO ? "disabled" : ""}>Sortear grupos</button><button class="btn" data-act="manual-abrir" ${n < 1 ? "disabled" : ""} title="Para quando o sorteio é feito no local, em papel">Montar grupos manualmente</button>${n < MIN_GRUPO ? `<span class="muted">Inscreva pelo menos ${MIN_GRUPO} jogadores.</span>` : ""}</div>
    <p class="muted small">Depois do primeiro sorteio, os grupos são refeitos ao acaso sozinhos a cada mudança nas inscrições, sempre com no mínimo ${MIN_GRUPO} jogadores por grupo.</p></div>`;
  }
  const dif = diffInscricoes(t); const semL = gs.filter(g => !g.jogadores.some(j => j.lider)).length;
  const ms = multiSede(t);
  const mapaDe = gsub => { const porBur = {}; gsub.forEach(g => { (porBur[g.campo + g.buraco] = porBur[g.campo + g.buraco] || []).push(g); }); return t.campos.map(c => `<div class="course" style="--h:${t.buracos}"><div class="cl" aria-label="Campo ${c}">${c}</div>${Array.from({ length: t.buracos }, (_, h) => { const lst = porBur[c + (h + 1)] || []; return `<div class="hole ${lst.length ? "" : "empty-h"} ${lst.length > 1 ? "dbl" : ""}"><span class="hn">${c}${h + 1}</span>${lst.map(g => `<button class="gchip ${g.jogadores.some(j => j.lider) ? "" : "nolider"}" data-act="ver-grupo" data-id="${esc(g.id)}" title="Ver grupo ${esc(rotulo(g.id))}">${esc(rotulo(g.id))}<span class="sz">${g.jogadores.length}</span></button>`).join("")}</div>`; }).join("")}</div>`).join(""); };
  const turmaTxt = tm => `Turma ${tm}: 1º dia em ${nomeSede(t, tm - 1)}${t.dias == 2 ? `, 2º dia em ${nomeSede(t, tm % 2)}` : ""}`;
  const mapa = ms ? [1, 2].map(tm => { const sub = gs.filter(g => (g.turma || 1) === tm); return `<div class="turma-h"><b>${esc(turmaTxt(tm))}</b><span class="muted small">${plural(sub.length, "grupo")}, ${plural(sub.reduce((a, g) => a + g.jogadores.length, 0), "jogador", "jogadores")}</span></div>${mapaDe(sub)}`; }).join("") : mapaDe(gs);
  const semTurma = ms && gs.some(g => !g.turma);
  const tam = {}; gs.forEach(g => { tam[g.jogadores.length] = (tam[g.jogadores.length] || 0) + 1; });
  return `<h1>Grupos</h1>
  <p class="lead">Sorteado em ${t.sorteadoEm ? new Date(t.sorteadoEm).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }) : "—"}. Clique num grupo para ver os jogadores, mover alguém ou trocar o líder.</p>
  <div class="facts"><div class="fact"><strong class="num">${gs.length}</strong><span>grupos</span></div>${Object.entries(tam).sort((a, b) => b[0] - a[0]).map(([k, v]) => `<div class="fact"><strong class="num">${v}</strong><span>com ${k} jogadores</span></div>`).join("")}<div class="fact"><strong class="num">${gs.reduce((a, g) => a + g.jogadores.length, 0)}</strong><span>jogadores</span></div></div>
  ${estaTravado(t) ? `<div class="note ok"><b>Grupos travados.</b> ${temPontos() ? "Já há pontos lançados, então" : "Enquanto estiverem travados,"} mudanças nas inscrições só encaixam ou retiram jogadores, sem refazer o sorteio; grupos com menos de ${MIN_GRUPO} são desfeitos e, se sobrar gente, um grupo novo é criado. ${temPontos() ? "" : `<button class="btn sm" data-act="travar">Destravar</button>`}</div>` : `<div class="note warn"><b>Sorteio automático ligado.</b> A cada inscrição ou retirada, os grupos são refeitos ao acaso, com no mínimo ${MIN_GRUPO} jogadores. Trave os grupos antes de imprimir para não mudarem mais. <button class="btn sm pri" data-act="travar">Travar grupos</button></div>`}
  ${semL ? `<div class="note bad">${plural(semL, "grupo está", "grupos estão")} sem líder (contorno vermelho no mapa). Abra o grupo e escolha um líder.</div>` : ""}
  ${dif.novos || dif.saiu ? `<div class="note warn">As inscrições mudaram depois do sorteio: ${dif.novos ? plural(dif.novos, "novo inscrito", "novos inscritos") : ""}${dif.novos && dif.saiu ? " e " : ""}${dif.saiu ? plural(dif.saiu, "removido", "removidos") : ""}. <button class="btn sm pri" data-act="ajustar">Encaixar sem refazer o sorteio</button></div>` : ""}
  ${semTurma ? `<div class="note warn row">${ic("alert")}<span class="nt">O torneio agora tem duas sedes, mas os grupos foram sorteados antes. Use <b>Sortear de novo</b> para dividi-los entre as sedes.</span></div>` : ""}
  <div class="map" role="region" aria-label="Mapa de saída por campo e buraco">${mapa}</div>
  <div class="legend"><span><i style="background:var(--surface);border:1px solid var(--line)"></i>1 grupo no buraco</span><span><i style="background:var(--surface);border:2px solid var(--flag)"></i>2 grupos no buraco (o -2 sai depois do -1)</span><span><i style="border:1px dashed var(--line)"></i>buraco livre</span></div>
  <div class="bar" style="margin-top:18px"><button class="btn pri" data-go="impressos">Gerar impressos</button><button class="btn" data-act="exp-grupos">Baixar grupos em Excel</button><label class="chk" style="margin-left:8px"><input type="checkbox" id="g-cid" ${t.evitarCidade ? "checked" : ""}> Evitar mesma cidade no grupo</label><button class="btn" data-act="manual-abrir" style="margin-left:auto" ${t.finalizado ? "disabled" : ""}>Editar manualmente</button><button class="btn danger" data-act="sortear">Sortear de novo</button></div>
  <h2>Lista de grupos</h2>
  <div class="groups">${gs.map(g => `<div class="gcard"><h4><span><span class="code">${esc(rotulo(g.id))}</span>${ms && g.turma ? ` <span class="muted small">turma ${g.turma}</span>` : ""}</span><button class="btn sm ghost" data-act="ver-grupo" data-id="${esc(g.id)}">Editar</button></h4><ol>${g.jogadores.map(j => { const p = P(j.key, j.snap); return `<li class="${p.genero === "F" ? "f" : ""}">${esc(nomeExib(p))} <span class="muted small">${esc(categoriaDe(p, t))}</span>${j.lider ? ` <span class="tag lider">líder</span>` : ""}</li>`; }).join("")}</ol></div>`).join("")}</div>`;
}
/* ============ Montagem manual dos grupos ============
   Para torneios internos em que o sorteio é feito no local (em papel, por exemplo):
   escolhe-se o grupo (campo, buraco e ordem de saída) de cada inscrito. */
function vagasManuais(t) {
  const out = []; const H = +t.buracos || 9; const turmas = multiSede(t) ? [1, 2] : [0];
  turmas.forEach(tm => t.campos.forEach(c => { for (let h = 1; h <= H; h++) for (let o = 1; o <= 2; o++) out.push({ id: idGrupo(tm || null, c, h, o), turma: tm || undefined, campo: c, buraco: h, ordem: o, rot: `${tm ? `Turma ${tm} · ` : ""}${c}${h}${o > 1 ? " (2º grupo)" : ""}` }); }));
  return out;
}
function abrirManual() {
  const t = T(); if (!t) return;
  if (t.finalizado) { toast("O torneio está finalizado. Reabra-o em Resultados para mudar os grupos."); return; }
  const mapa = {}; (t.grupos || []).forEach(g => g.jogadores.forEach(j => { mapa[j.key] = g.id; }));
  const lid = {}; (t.grupos || []).forEach(g => g.jogadores.forEach(j => { if (j.lider) lid[g.id] = j.key; }));
  S.manual = { tid: S.atual, mapa, lid, busca: "", soSem: false }; render(); window.scrollTo(0, 0);
}
function vGruposManual(t) {
  const M = S.manual; const vagas = vagasManuais(t); const porId = Object.fromEntries(vagas.map(v => [v.id, v]));
  const insc = (t.inscritos || []).filter(k => S.players[k]).map(k => ({ k, p: S.players[k] })).sort((a, b) => nomeExib(a.p).localeCompare(nomeExib(b.p), "pt-BR"));
  Object.keys(M.mapa).forEach(k => { if (!insc.some(x => x.k === k) || !porId[M.mapa[k]]) delete M.mapa[k]; });
  const usados = {}; insc.forEach(({ k }) => { const g = M.mapa[k]; if (g) (usados[g] = usados[g] || []).push(k); });
  const ids = ordenarGruposLista(Object.keys(usados).map(id => porId[id]));
  const sem = insc.filter(x => !M.mapa[x.k]).length; const peq = ids.filter(v => usados[v.id].length < MIN_GRUPO).length;
  const opts = sel => `<option value="">Sem grupo</option>${vagas.map(v => `<option value="${esc(v.id)}" ${v.id === sel ? "selected" : ""}>${esc(v.rot)}${usados[v.id] ? ` · ${usados[v.id].length}` : ""}</option>`).join("")}`;
  const q = norm(M.busca);
  return `<div class="ph"><div><h1>Montar grupos manualmente</h1><p class="lead">Escolha o grupo de cada jogador, como no sorteio feito no local. O grupo é o buraco de saída: A1 sai do campo A, buraco 1. Use “2º grupo” quando dois grupos saem do mesmo buraco.</p></div><div class="ph-a"><button class="btn" data-act="manual-cancelar">Cancelar</button><button class="btn pri" data-act="manual-salvar">${ic("check")}Salvar grupos</button></div></div>
  <div class="facts"><div class="fact"><strong class="num">${insc.length}</strong><span>inscritos</span></div><div class="fact"><strong class="num">${insc.length - sem}</strong><span>com grupo</span></div><div class="fact"><strong class="num">${sem}</strong><span>sem grupo</span></div><div class="fact"><strong class="num">${ids.length}</strong><span>grupos</span></div></div>
  ${peq ? `<div class="note warn row">${ic("alert")}<span class="nt">${plural(peq, "grupo tem", "grupos têm")} menos de ${MIN_GRUPO} jogadores. Dá para salvar assim, mas confira se é isso mesmo.</span></div>` : ""}
  ${ids.length ? `<div class="groups" style="margin-bottom:18px">${ids.map(v => `<div class="gcard" ${usados[v.id].length < MIN_GRUPO ? `style="border-color:var(--bad-line)"` : ""}><h4><span><span class="code">${esc(rotulo(v.id))}</span>${v.turma ? ` <span class="muted small">turma ${v.turma}</span>` : ""}</span><span class="muted small">${plural(usados[v.id].length, "jogador", "jogadores")}</span></h4><ol>${usados[v.id].map(k => { const p = S.players[k]; const ehL = M.lid[v.id] === k; return `<li class="${p.genero === "F" ? "f" : ""}">${esc(nomeExib(p))} ${ehL ? `<span class="tag lider">líder</span>` : `<button class="linkish small muted" data-act="manual-lider" data-g="${esc(v.id)}" data-k="${esc(k)}" style="font-weight:500">tornar líder</button>`}</li>`; }).join("")}</ol></div>`).join("")}</div>` : ""}
  <div class="bar filtros"><input type="search" id="q-man" class="grow" placeholder="Buscar jogador" value="${esc(M.busca)}" aria-label="Buscar jogador"><label class="chk"><input type="checkbox" id="man-sem" ${M.soSem ? "checked" : ""}> Só quem está sem grupo</label>${sem && ids.length ? `<button class="btn" data-act="manual-auto" title="Coloca quem falta nos grupos já montados, completando os menores">Distribuir os ${sem} que faltam</button>` : ""}</div>
  <div class="tw"><table class="t jog"><thead><tr><th>Jogador</th><th class="hide-sm">Cidade</th><th class="c">Cat.</th><th style="min-width:200px">Grupo</th></tr></thead><tbody>
  ${insc.map(({ k, p }) => { const vis = (!q || norm(nomeExib(p) + " " + p.codigo).includes(q)) && (!M.soSem || !M.mapa[k]); return `<tr data-man-row="${esc(k)}" class="${p.genero === "F" ? "f" : ""}" ${vis ? "" : "hidden"}><td class="nm">${esc(nomeExib(p))}${p.lider ? ` <span class="tag lider">líder</span>` : ""}<div class="muted small" style="font-weight:400">${esc(p.codigo || "")}</div></td><td class="hide-sm">${esc(tc(p.cidade, 1))}</td><td class="c">${esc(categoriaDe(p, t))}</td><td><select data-man="${esc(k)}" aria-label="Grupo de ${esc(nomeExib(p))}" style="min-height:36px;padding:4px 8px">${opts(M.mapa[k])}</select></td></tr>`; }).join("")}
  </tbody></table></div>
  <div class="bar" style="margin-top:14px"><button class="btn" data-act="manual-cancelar">Cancelar</button><button class="btn pri" data-act="manual-salvar" style="margin-left:auto">${ic("check")}Salvar grupos</button></div>`;
}
function manualAuto() {
  const t = T(); const M = S.manual; const insc = (t.inscritos || []).filter(k => S.players[k]);
  const ids = [...new Set(insc.map(k => M.mapa[k]).filter(Boolean))];
  if (!ids.length) { toast("Monte pelo menos um grupo antes."); return; }
  const cont = {}; ids.forEach(id => { cont[id] = insc.filter(k => M.mapa[k] === id).length; });
  shuffle(insc.filter(k => !M.mapa[k])).forEach(k => { const min = Math.min(...ids.map(id => cont[id])); const c = ids.filter(id => cont[id] === min); const id = c[rnd(c.length)]; M.mapa[k] = id; cont[id]++; });
  render(); toast("Jogadores distribuídos nos grupos já montados.");
}
async function salvarManual() {
  const t = T(); const M = S.manual; if (!t || !M) return;
  const vagas = Object.fromEntries(vagasManuais(t).map(v => [v.id, v]));
  const insc = (t.inscritos || []).filter(k => S.players[k]);
  const sem = insc.filter(k => !M.mapa[k]);
  if (insc.length === sem.length) { toast("Nenhum jogador tem grupo ainda."); return; }
  const por = {}; insc.forEach(k => { const id = M.mapa[k]; if (id) (por[id] = por[id] || []).push(k); });
  const peq = Object.values(por).filter(l => l.length < MIN_GRUPO).length;
  const avisos = [sem.length ? `${plural(sem.length, "inscrito fica", "inscritos ficam")} sem grupo e não ${sem.length === 1 ? "aparece" : "aparecem"} nos impressos nem nos resultados.` : "", peq ? `${plural(peq, "grupo tem", "grupos têm")} menos de ${MIN_GRUPO} jogadores.` : "", temPontos() ? "Os pontos já lançados continuam com cada jogador." : ""].filter(Boolean);
  if (avisos.length && !(await confirmar(avisos.join("\n\n") + "\n\nSalvar os grupos assim?", { titulo: "Salvar grupos", ok: "Salvar" }))) return;
  /* Monta os grupos; num buraco com um grupo só, ele vira o 1º a sair */
  const porBur = {}; Object.keys(por).forEach(id => { const v = vagas[id]; const b = `${v.turma || 0}|${v.campo}|${v.buraco}`; (porBur[b] = porBur[b] || []).push(v); });
  const grupos = [];
  Object.values(porBur).forEach(lst => lst.sort((a, b) => a.ordem - b.ordem).forEach((v, i) => {
    const ordem = i + 1; const id = idGrupo(v.turma || null, v.campo, v.buraco, ordem);
    let jog = por[v.id].map(k => ({ key: k, lider: M.lid[v.id] === k, snap: snap(S.players[k]) }));
    const g = { campo: v.campo, buraco: v.buraco, ordem, id, ...(v.turma ? { turma: v.turma } : {}), jogadores: ordenarGrupo(jog) };
    garantirLider(g, S.players); grupos.push(g);
  }));
  const fora = new Set(sem);
  patchTorneio(S.atual, { grupos: ordenarGruposLista(grupos), travado: true, manual: true, sorteadoEm: new Date().toISOString(), ...(fora.size ? { inscritos: (t.inscritos || []).filter(k => !fora.has(k)) } : {}) });
  S.manual = null; render(); window.scrollTo(0, 0);
  toast(`${plural(grupos.length, "grupo salvo", "grupos salvos")}. Os grupos ficam travados${fora.size ? `; ${plural(fora.size, "inscrição sem grupo foi retirada", "inscrições sem grupo foram retiradas")}` : ""}.`);
}
async function fazerSorteio() {
  const t = T(); if (!t) return;
  if (t.finalizado) { toast("O torneio está finalizado. Reabra-o em Resultados para mudar os grupos."); return; }
  if ((t.grupos || []).length) { const temNotas = Object.values(S.notas).some(n => n && (somaDia(n.d1) !== null || somaDia(n.d2) !== null)); if (!(await confirmar(temNotas ? "Já existem pontos lançados. Sortear de novo muda todos os grupos, mas mantém os pontos de cada jogador." : "Sortear de novo muda todos os grupos.", { titulo: "Sortear de novo", ok: "Sortear de novo" }))) return; }
  const r = sortearGrupos(t, S.players);
  patchTorneio(S.atual, { grupos: r.grupos, sorteadoEm: new Date().toISOString() });
  render(); toast(`${r.grupos.length} grupos sorteados${r.semLider ? `; ${r.semLider} sem líder` : ""}.`);
}
function temPontos() { return Object.values(S.notas).some(n => n && (somaDia(n.d1) !== null || somaDia(n.d2) !== null)); }
function estaTravado(t) { return !!(t && (t.travado || temPontos())); }
let timerReag;
/* Refaz (ou ajusta, se travado) os grupos depois de qualquer mudança nas inscrições */
function reagrupar(soSeJaSorteado) {
  clearTimeout(timerReag);
  timerReag = setTimeout(() => {
    const t = T(); if (!t || t.finalizado) return;
    const temGrupos = (t.grupos || []).length > 0;
    if (soSeJaSorteado && !temGrupos) return;
    const n = (t.inscritos || []).filter(k => S.players[k]).length;
    if (estaTravado(t)) {
      if (!temGrupos) return;
      const d = diffInscricoes(t); if (!d.novos && !d.saiu && !soSeJaSorteado) return;
      const antes = t.grupos.length; const gs = ajustarGrupos(t, S.players);
      patchTorneio(S.atual, { grupos: gs });
      toast(`Grupos ajustados sem novo sorteio${gs.length !== antes ? `: agora são ${gs.length}` : ""}.`);
    } else {
      if (n < MIN_GRUPO) { if (temGrupos) { patchTorneio(S.atual, { grupos: [], sorteadoEm: null }); toast(`Grupos desfeitos: são necessários pelo menos ${MIN_GRUPO} inscritos.`); } render(); return; }
      const r = sortearGrupos(t, S.players);
      patchTorneio(S.atual, { grupos: r.grupos, sorteadoEm: new Date().toISOString() });
      toast(`Grupos refeitos ao acaso: ${r.grupos.length} grupos${r.semLider ? `, ${r.semLider} sem líder` : ""}.`);
    }
    render();
  }, 900);
}
function abrirGrupo(id) {
  const t = T(); const g = (t.grupos || []).find(x => x.id === id); if (!g) return;
  const outros = ordenarGruposLista(t.grupos).filter(x => x.id !== id);
  const d = $("#dlg");
  d.innerHTML = `<div class="dlg-h"><h3>Grupo ${esc(rotulo(g.id))} <span class="muted small">campo ${esc(g.campo)}, buraco ${g.buraco}${g.ordem > 1 ? ", sai em " + g.ordem + "º" : ""}${multiSede(t) && g.turma ? ` · turma ${g.turma}: 1º dia em ${esc(sedeDe(t, g, 1))}` : ""}</span></h3><button class="x" data-act="fechar" aria-label="Fechar">×</button></div>
  <div class="dlg-b"><div class="tw"><table class="t"><thead><tr><th>Jogador</th><th class="c">Cat.</th><th class="c">Líder</th><th>Mover para</th></tr></thead><tbody>
  ${g.jogadores.map(j => { const p = P(j.key, j.snap); return `<tr class="${p.genero === "F" ? "f" : ""}"><td class="nm">${esc(nomeExib(p))}<div class="muted small" style="font-weight:400">${esc(tc(p.cidade, 1))}${(S.players[j.key] || {}).lider ? ", perfil de líder" : ""}</div></td><td class="c">${esc(categoriaDe(p, t))}</td>
  <td class="c">${j.lider ? `<span class="tag lider">líder</span>` : `<button class="btn sm" data-act="set-lider" data-g="${esc(g.id)}" data-k="${esc(j.key)}">Tornar líder</button>`}</td>
  <td><select data-mover="${esc(j.key)}" data-g="${esc(g.id)}" aria-label="Mover ${esc(tc(p.nome))}" style="min-height:36px;padding:4px 8px"><option value="">Fica aqui</option>${outros.map(o => `<option value="${esc(o.id)}">${esc(o.id)} (${o.jogadores.length})</option>`).join("")}</select></td></tr>`; }).join("")}
  </tbody></table></div><p class="muted small">Trocar de grupo não muda o buraco de saída do grupo.</p></div>
  <div class="dlg-f"><button class="btn pri" data-act="fechar">Pronto</button></div>`;
  if (!d.open) d.showModal();
  $$("[data-mover]").forEach(s => s.onchange = () => { if (s.value) moverJogador(s.dataset.mover, s.dataset.g, s.value); });
}
function moverJogador(key, de, para) {
  const t = T(); if (t.finalizado) { toast("O torneio está finalizado."); return; } const gs = t.grupos.map(g => ({ ...g, jogadores: g.jogadores.slice() }));
  const a = gs.find(g => g.id === de), b = gs.find(g => g.id === para); const j = a.jogadores.find(x => x.key === key);
  if (a.jogadores.length - 1 < MIN_GRUPO) { toast(`O grupo ${de} ficaria com menos de ${MIN_GRUPO} jogadores. Traga alguém de outro grupo para cá antes.`); abrirGrupo(de); return; }
  a.jogadores = a.jogadores.filter(x => x.key !== key);
  const ja = b.jogadores.some(x => x.lider);
  b.jogadores = ordenarGrupo([...b.jogadores, { ...j, lider: j.lider && !ja }]);
  if (j.lider) { const c = a.jogadores.find(x => (S.players[x.key] || {}).lider); if (c) a.jogadores = ordenarGrupo(a.jogadores.map(x => ({ ...x, lider: x === c }))); }
  const travou = !t.travado;
  patchTorneio(S.atual, { grupos: gs.filter(g => g.jogadores.length), travado: true });
  render(); abrirGrupo(de); toast(travou ? "Jogador movido. Os grupos foram travados para manter sua alteração." : "Jogador movido.");
}
function definirLider(gid, key) {
  const t = T(); if (t.finalizado) { toast("O torneio está finalizado."); return; } const gs = t.grupos.map(g => g.id !== gid ? g : ({ ...g, jogadores: ordenarGrupo(g.jogadores.map(j => ({ ...j, lider: j.key === key }))) }));
  patchTorneio(S.atual, { grupos: gs, travado: true }); render(); abrirGrupo(gid);
}

/* ============ 5. Impressos ============ */
const DOCS = [
  ["cartoes", "Cartão do jogador", "Um por jogador, no modelo da aba PLACAS: categoria, campo de partida e pontos do 1º e 2º dia. 3 por folha deitada."],
  ["crachas", "Crachás", "Um por jogador, com ID, categoria e campo de partida. 10 por folha."],
  ["marcadores", "Marcadores de pontuação", "No modelo da aba MARCADOR: buraco a buraco para os jogadores do grupo, com a saída destacada. 2 por folha."],
  ["sumulas", "Súmula do grupo", "No modelo da aba GRUPOS: registro de pontuação de cada jogador com assinatura. 2 grupos por folha."],
  ["tabela", "Tabela de grupos", "Lista de todos os grupos com jogadores, cidade, categoria e líder."],
  ["alfabetica", "Lista alfabética", "Todos os jogadores em ordem de nome com o grupo de saída, para a mesa de recepção."]
];
function vImpressos() {
  const t = T(); if (!t) return `<h1>Impressos</h1>` + semTorneio();
  if (!(t.grupos || []).length) return `<h1>Impressos</h1><div class="panel empty"><p>Sorteie os grupos antes de gerar os impressos.</p><button class="btn pri" data-go="grupos">Ir para Grupos</button></div>`;
  const sel = DOCS.filter(d => S.docs[d[0]]);
  if (!S.docs[S.prevDoc]) S.prevDoc = sel[0] ? sel[0][0] : "cartoes";
  return `<h1>Impressos</h1><p class="lead">Escolha o que imprimir. As folhas saem em A4 e usam os dados atuais do cadastro e dos grupos.</p>
  <div class="docs">${DOCS.map(([k, n, d]) => `<label class="doc"><input type="checkbox" data-doc="${k}" ${S.docs[k] ? "checked" : ""}><div><b>${n}</b><span>${d}</span></div></label>`).join("")}</div>
  <div class="panel" style="margin-top:14px"><div class="row2">
    ${t.dias == 2 ? `<div class="field"><span class="f">Dias (marcadores e súmulas)</span><div class="seg"><label><input type="radio" name="p-dia" value="todos" ${S.printDia === "todos" ? "checked" : ""}>Os 2 dias</label><label><input type="radio" name="p-dia" value="1" ${S.printDia === "1" ? "checked" : ""}>1º dia</label><label><input type="radio" name="p-dia" value="2" ${S.printDia === "2" ? "checked" : ""}>2º dia</label></div></div>` : ""}
    ${multiSede(t) ? `<div class="field"><label class="f" for="p-sede">Sede (marcadores e súmulas)</label><select id="p-sede" style="width:auto"><option value="">As duas sedes</option><option value="0" ${S.printSede === "0" ? "selected" : ""}>${esc(nomeSede(t, 0))}</option><option value="1" ${S.printSede === "1" ? "selected" : ""}>${esc(nomeSede(t, 1))}</option></select><p class="muted small" style="margin:4px 0 0">Cada cidade imprime só os grupos que jogam lá em cada dia.</p></div>` : ""}
    <div class="field"><span class="f">Marcadores</span><label class="chk"><input type="checkbox" id="p-mpj" ${S.marcadorPorJogador ? "checked" : ""}> Uma cópia por jogador, com o nome de quem marca</label></div>
  </div>
  <div class="bar"><button class="btn" data-act="baixar-print" ${sel.length > 1 ? "" : "disabled"}>Baixar todos os marcados num arquivo só</button><span class="muted small" id="p-count"></span></div>
  <p class="muted small">Para imprimir, baixe o arquivo e abra no navegador: a janela de impressão aparece sozinha. Escolha papel A4 e, se aparecer a opção “Gráficos de plano de fundo”, marque-a para sair o amarelo do campo de partida.</p></div>
  ${sel.length ? `<h2>Prévia</h2><div class="tabs" role="tablist">${sel.map(([k, n]) => `<button class="tab" role="tab" data-prev="${k}" aria-selected="${S.prevDoc === k}">${n}</button>`).join("")}</div><div class="bar"><button class="btn pri" data-act="baixar-doc">Baixar ${esc((DOCS.find(d => d[0] === S.prevDoc) || ["", "impresso"])[1])} para imprimir</button><span class="muted small" id="p-doc"></span></div><div class="preview" id="preview"><div class="scaler" id="scaler"></div></div>` : ""}`;
}
let prevTimer;
function montarPreview() {
  const sc = $("#scaler"); if (!sc) return;
  const t = T(); const html = gerarDoc(S.prevDoc, t);
  const pags = (html.match(/class="sheet/g) || []).length;
  sc.innerHTML = limitarPaginas(html, 3);
  const tot = DOCS.filter(d => S.docs[d[0]]).reduce((a, d) => a + (gerarDoc(d[0], t).match(/class="sheet/g) || []).length, 0);
  const pc = $("#p-count"); if (pc) pc.textContent = `${plural(tot, "folha", "folhas")} somando os impressos marcados.`;
  const pdd = $("#p-doc"); if (pdd) pdd.textContent = `${plural(pags, "folha", "folhas")}${pags > 3 ? "; a prévia mostra as 3 primeiras" : ""}.`;
  const ajusta = () => { const pv = $("#preview"); if (!pv) return; const w = pv.clientWidth - 32; const el = sc.querySelector(".sheet"); if (!el) return; const s = Math.min(1, w / el.offsetWidth); sc.style.transform = `scale(${s})`; sc.style.height = (sc.scrollHeight * s) + "px"; sc.style.width = el.offsetWidth + "px"; };
  requestAnimationFrame(ajusta);
}
function limitarPaginas(html, n) { const d = document.createElement("div"); d.innerHTML = html; $$(".sheet", d).slice(n).forEach(e => e.remove()); return d.innerHTML; }
window.addEventListener("resize", () => { clearTimeout(prevTimer); prevTimer = setTimeout(() => { if (S.view === "impressos") montarPreview(); }, 150); });
function htmlImpressao() { const t = T(); return DOCS.filter(d => S.docs[d[0]]).map(d => gerarDoc(d[0], t)).join(""); }
function imprimir() {
  const root = $("#print-root"); root.innerHTML = htmlImpressao();
  try { window.print(); } catch (e) { toast("A impressão foi bloqueada aqui. Use “Baixar arquivo para imprimir”."); }
}
function docCompleto(corpo, titulo) {
  const css = document.getElementById("app-css").textContent;
  return `<!DOCTYPE html><html lang="pt-BR"><head><meta charset="utf-8"><title>${esc(titulo)}</title><link href="https://fonts.googleapis.com/css2?family=Atkinson+Hyperlegible:wght@400;700&display=swap" rel="stylesheet"><style>${css}
body{background:#ddd}#print-root{display:block}.sheet{margin:10px auto;box-shadow:0 2px 8px rgba(0,0,0,.25)}@media print{.sheet{margin:0;box-shadow:none}}</style></head><body><div id="print-root">${corpo}</div><script>window.addEventListener("load",function(){setTimeout(function(){window.print()},600)});<\/script></body></html>`;
}
async function baixarDocAtual() {
  const t = T(); const d = DOCS.find(x => x[0] === S.prevDoc); if (!t || !d) return;
  await baixar(`${t.nome} - ${d[1]}.html`.replace(/[\\/:*?"<>|]/g, "-"), docCompleto(gerarDoc(d[0], t), `${t.nome} - ${d[1]}`));
  if (!t.impressoEm) patchTorneio(S.atual, { impressoEm: new Date().toISOString() });
}
async function baixarImpressao() {
  const t = T(); const nome = `${t.nome} - impressos.html`.replace(/[\\/:*?"<>|]/g, "-");
  await baixar(nome, docCompleto(htmlImpressao(), t.nome));
  if (!t.impressoEm) patchTorneio(S.atual, { impressoEm: new Date().toISOString() });
}
async function baixar(filename, data) {
  let dl = null; try { dl = (window.hostApp && typeof window.hostApp.use === "function") ? await window.hostApp.use("downloads") : null; } catch (e) { dl = null; }
  if (dl) { try { await dl.save({ filename, data }); toast("Arquivo pronto."); } catch (e) { if (e.code === "declined") return; toast(e.code === "host_unavailable" ? "Este aplicativo não salva arquivos. Abra no navegador do computador." : "Não foi possível baixar o arquivo."); } return; }
  try { const blob = data instanceof Blob ? data : new Blob([data]); const a = document.createElement("a"); a.href = URL.createObjectURL(blob); a.download = filename; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000); }
  catch (e) { toast("Não foi possível baixar o arquivo aqui."); }
}

/* ---- Geradores das folhas ---- */
function jogadoresDoTorneio(t) { const out = []; ordenarGruposLista(t.grupos || []).forEach(g => g.jogadores.forEach((j, i) => out.push({ ...j, p: P(j.key, j.snap), g, idx: i }))); return out; }
function chunk(a, n) { const o = []; for (let i = 0; i < a.length; i += n) o.push(a.slice(i, i + n)); return o; }
/* Filtro de sede nos marcadores e súmulas: cada cidade imprime só os grupos que jogam lá em cada dia */
function naSedeImpressa(t, g, d) { return !multiSede(t) || S.printSede === undefined || S.printSede === "" || String(sedeIdx(t, g, d)) === S.printSede; }
function diasImprimir(t) { if (t.dias != 2) return [1]; return S.printDia === "todos" ? [1, 2] : [+S.printDia]; }
function dataDia(t, d) { return t.datas?.[d - 1] || ""; }
function gerarDoc(k, t) {
  if (!t || !(t.grupos || []).length) return "";
  const fc = p => p.genero === "F" ? "f" : "";
  if (k === "cartoes") {
    /* Igual à aba PLACAS: 3 cartões por folha deitada */
    const js = jogadoresDoTorneio(t);
    return chunk(js, 3).map(pg => `<div class="sheet land pl-sheet"><div class="pl-row">${pg.map(j => { const p = j.p; return `<table class="pl ${fc(p)}">
      <colgroup><col style="width:26%"><col style="width:19%"><col style="width:18%"><col style="width:18.5%"><col style="width:18.5%"></colgroup>
      <tr class="r-nome"><td colspan="5" class="nome${String(p.nome || "").trim().length > 22 || String(p.sobrenome || "").trim().length > 22 ? " longo" : ""}">${esc(String(p.nome || "").trim())}<span class="sob">${esc(String(p.sobrenome || "").trim())}</span></td></tr>
      <tr class="r-id"><td colspan="2" rowspan="2" class="id">${esc(p.codigo)}</td><td class="gen">${esc(p.genero)}</td><td colspan="2" class="ida">${idadeNoTorneio(p, t) ?? ""}</td></tr>
      <tr class="r-cid"><td colspan="3" class="cid">${esc(p.cidade)}</td></tr>
      <tr class="r-cp"><td colspan="2" rowspan="2" class="pcat">${esc(categoriaDe(p, t))}</td><td colspan="3" class="cpl">Campo de partida</td></tr>
      <tr class="r-cc"><td colspan="3" class="cc hl">${esc(rotulo(j.g.id))}</td></tr>
      <tr class="r-dia"><td></td><td colspan="2" class="dia">1º DIA${multiSede(t) ? `<small>${esc(sedeDe(t, j.g, 1))}</small>` : ""}</td><td colspan="2" class="dia">2º DIA${multiSede(t) && t.dias == 2 ? `<small>${esc(sedeDe(t, j.g, 2))}</small>` : ""}</td></tr>
      ${t.campos.map(c => `<tr class="r-cmp"><td class="let">${c}</td><td colspan="2"></td><td colspan="2"></td></tr>`).join("")}
      <tr class="r-soma"><td class="lab">SOMA</td><td colspan="2"></td><td colspan="2"></td></tr>
      <tr class="r-ho"><td class="lab">H.O.</td><td></td><td></td><td></td><td></td></tr>
      <tr class="r-tot"><td colspan="5" class="tot">TOTAL</td></tr>
      <tr class="r-totv"><td colspan="5"></td></tr>
    </table>`; }).join("")}</div></div>`).join("");
  }
  if (k === "crachas") {
    const js = jogadoresDoTorneio(t);
    return chunk(js, 10).map(pg => `<div class="sheet"><div class="badges">${pg.map(j => { const p = j.p; return `<div class="badge ${fc(p)}">
      <div><span class="np">Nº PART.</span><span class="id">${esc(p.codigo)}</span><span class="ct">${esc(categoriaDe(p, t))}</span></div>
      <div><span class="n1">${esc(p.nome)}</span><span class="n2">${esc(p.sobrenome)}</span></div>
      <div><span class="cid">${esc(p.cidade)}</span><span class="g">${esc(p.genero)}</span></div>
      <div><span class="cp">CAMPO DE PARTIDA${multiSede(t) ? `<small>1º dia: ${esc(sedeDe(t, j.g, 1))}${t.dias == 2 ? ` · 2º: ${esc(sedeDe(t, j.g, 2))}` : ""}</small>` : ""}</span><span class="cc hl">${esc(rotulo(j.g.id))}</span></div></div>`; }).join("")}</div></div>`).join("");
  }
  if (k === "sumulas") {
    /* Igual à aba GRUPOS: registro de pontuação por jogador, 2 grupos por folha */
    const gs = ordenarGruposLista(t.grupos); const blocos = [];
    diasImprimir(t).forEach(d => gs.forEach(g => { if (naSedeImpressa(t, g, d)) blocos.push({ g, d }); }));
    const C = t.campos;
    return chunk(blocos, 2).map(pg => `<div class="sheet sm-sheet">${pg.map(({ g, d }) => `<div class="smg ${g.jogadores.length > 4 ? "compact" : ""}">
      <div class="sm-ti">REGISTRO DE PONTUAÇÃO DO COMPETIDOR - ${d}º DIA${multiSede(t) ? ` - ${esc(sedeDe(t, g, d).toUpperCase())}` : ""}</div>
      ${g.jogadores.map((j, i) => { const p = P(j.key, j.snap); return `<table class="sm-t">
        <colgroup><col style="width:10.5%"><col style="width:${38.5 - (C.length - 4) * 5.3}%"><col style="width:13.3%">${C.map(() => `<col style="width:5.3%">`).join("")}<col style="width:6.9%"><col style="width:10.6%"></colgroup>
        <tr class="sm-top"><td class="gen">${esc(p.genero)}</td>${i === 0 ? `<td class="grp">GRUPO</td><td class="gcode">${esc(rotulo(g.id))}</td>` : `<td class="nb"></td><td class="nb"></td>`}<td class="ord" colspan="2">${i + 1}º</td><td class="nb" colspan="${C.length - 2}"></td>${i === 0 ? `<td class="dt" colspan="2">${fmtDate(dataDia(t, d))}</td>` : `<td class="nb" colspan="2"></td>`}</tr>
        <tr class="sm-h"><th>Nº</th><th>NOME</th><th></th>${C.map(c => `<th>${c}</th>`).join("")}<th>SOMA</th><th class="hio">HOLE IN ONE</th></tr>
        <tr class="sm-d ${fc(p)}"><td class="id">${esc(p.codigo)}</td><td class="n">${esc(p.nome)}</td><td class="n">${esc(p.sobrenome)}</td>${C.map(() => "<td></td>").join("")}<td></td><td></td></tr>
      </table><div class="sm-sig">ASSINATURA DO JOGADOR <span></span></div>`; }).join("")}
    </div>`).join("")}</div>`).join("");
  }
  if (k === "marcadores") {
    /* Igual à aba MARCADOR: um marcador por jogador (dono), 2 por folha em pé */
    const gs = ordenarGruposLista(t.grupos); const blocos = [];
    diasImprimir(t).forEach(d => gs.forEach(g => {
      if (!naSedeImpressa(t, g, d)) return;
      const donos = S.marcadorPorJogador ? g.jogadores : [null];
      donos.forEach(dono => blocos.push({ g, d, dono }));
    }));
    const C = t.campos; const H = +t.buracos || 9;
    const metade = (pls, g, cabecalho) => `<table class="mk-t">
      <colgroup><col style="width:12%">${pls.map(() => C.map(() => `<col style="width:${88 / (2 * C.length)}%">`).join("")).join("")}</colgroup>
      <tr class="mk-cab">${cabecalho}</tr>
      <tr class="mk-part"><td class="lab">PART.</td>${pls.map(p => p ? `<td colspan="${C.length - 1}" class="id ${fc(p)}">${esc(p.codigo)}</td><td class="gen ${fc(p)}">${esc(p.genero)}</td>` : `<td colspan="${C.length}"></td>`).join("")}</tr>
      <tr class="mk-nome"><td class="lab" rowspan="2">NOME</td>${pls.map(p => `<td colspan="${C.length}" class="n ${p ? fc(p) : ""}">${p ? esc(p.nome) : ""}</td>`).join("")}</tr>
      <tr class="mk-nome"><td style="display:none"></td>${pls.map(p => `<td colspan="${C.length}" class="n ${p ? fc(p) : ""}">${p ? esc(p.sobrenome) : ""}</td>`).join("")}</tr>
      <tr class="mk-cmp"><td class="lab">CAMPO</td>${pls.map(() => C.map(c => `<td class="c">${c}</td>`).join("")).join("")}</tr>
      ${Array.from({ length: H }, (_, h) => `<tr class="mk-h"><td class="hn">${h + 1}</td>${pls.map(p => C.map(c => `<td class="${p && c === g.campo && h + 1 === g.buraco ? "hl" : ""}"></td>`).join("")).join("")}</tr>`).join("")}
      <tr class="mk-s"><td class="lab">SOMA</td>${pls.map(() => C.map(() => "<td></td>").join("")).join("")}</tr>
      <tr class="mk-s2"><td class="lab">SOMA</td>${pls.map(() => { const a = Math.ceil(C.length / 2); return `<td colspan="${a}"></td>${C.length - a ? `<td colspan="${C.length - a}"></td>` : ""}`; }).join("")}</tr>
      <tr class="mk-tot"><td class="lab">TOTAL</td>${pls.map(() => `<td colspan="${C.length}"></td>`).join("")}</tr>
    </table>`;
    /* Com mais de 9 buracos por campo, um marcador por folha para caber todos os buracos */
    const porFolha = H > 9 ? 1 : 2;
    return chunk(blocos, porFolha).map(pg => `<div class="sheet mk-sheet${porFolha === 1 ? " mk-1" : ""}">${pg.map(({ g, d, dono }) => {
      const pls = g.jogadores.map(j => P(j.key, j.snap));
      const pares = chunk(pls, 2); while (pares.length < 2) pares.push([]);
      pares.forEach(pr => { while (pr.length < 2) pr.push(null); });
      const pd = dono ? P(dono.key, dono.snap) : null;
      const span = 1 + 2 * C.length;
      const cabEsq = `<td colspan="${span}" class="dono">${pd ? esc(pd.nome + " " + pd.sobrenome) : ""}</td>`;
      const cabDir = `<td colspan="${1 + C.length}" class="gcode"><span>${esc(rotulo(g.id))}</span></td><td colspan="${C.length}" class="dt">${fmtDate(dataDia(t, d))}</td>`;
      return `<div class="mk"><div class="mk-ti">${esc(t.nome)} - ${d}º DIA${multiSede(t) ? ` - ${esc(sedeDe(t, g, d).toUpperCase())}` : ""}</div><div class="mk-halves">${pares.map((pr, i) => metade(pr, g, i === 0 ? cabEsq : i === 1 ? cabDir : `<td colspan="${span}"></td>`)).join("")}</div></div>`;
    }).join("")}</div>`).join("");
  }
  if (k === "tabela") {
    const gs = ordenarGruposLista(t.grupos);
    return `<div class="sheet flow lst"><h5><span>${logoImpresso()}${esc(t.nome)}</span><span>${fmtDate(t.datas?.[0])}</span></h5><table><thead><tr><th>Grupo</th><th>ID</th><th>Nome</th><th>Sobrenome</th><th class="c">Gên.</th><th>Cidade</th><th class="c">Cat.</th><th class="c">Líder</th>${multiSede(t) ? `<th>1º dia</th>${t.dias == 2 ? "<th>2º dia</th>" : ""}` : ""}</tr></thead><tbody>
    ${gs.map(g => g.jogadores.map((j, i) => { const p = P(j.key, j.snap); return `<tr class="${i === 0 ? "gs" : ""} ${fc(p)}"><td><b>${i === 0 ? esc(rotulo(g.id)) : ""}</b></td><td>${esc(p.codigo)}</td><td>${esc(p.nome)}</td><td>${esc(p.sobrenome)}</td><td class="c">${esc(p.genero)}</td><td>${esc(p.cidade)}</td><td class="c">${esc(categoriaDe(p, t))}</td><td class="c">${j.lider ? "LÍDER" : ""}</td>${multiSede(t) ? `<td>${esc(sedeDe(t, g, 1))}</td>${t.dias == 2 ? `<td>${esc(sedeDe(t, g, 2))}</td>` : ""}` : ""}</tr>`; }).join("")).join("")}</tbody></table></div>`;
  }
  if (k === "alfabetica") {
    const js = jogadoresDoTorneio(t).sort((a, b) => byName(a.p, b.p));
    return `<div class="sheet flow lst"><h5><span>${logoImpresso()}${esc(t.nome)}: onde cada jogador começa</span><span>${fmtDate(t.datas?.[0])}</span></h5><table><thead><tr><th>Nome</th><th>Sobrenome</th><th>Cidade</th><th class="c">Cat.</th><th class="c">Campo de partida</th>${multiSede(t) ? `<th>1º dia</th>${t.dias == 2 ? "<th>2º dia</th>" : ""}` : ""}</tr></thead><tbody>
    ${js.map(j => `<tr class="${fc(j.p)}"><td><b>${esc(j.p.nome)}</b></td><td>${esc(j.p.sobrenome)}</td><td>${esc(j.p.cidade)}</td><td class="c">${esc(categoriaDe(j.p, t))}</td><td class="c"><b>${esc(rotulo(j.g.id))}</b></td>${multiSede(t) ? `<td>${esc(sedeDe(t, j.g, 1))}</td>${t.dias == 2 ? `<td>${esc(sedeDe(t, j.g, 2))}</td>` : ""}` : ""}</tr>`).join("")}</tbody></table></div>`;
  }
  if (k === "premiacao") {
    const { porCat, linhas } = classificar(t, S.players, S.notas);
    const hio = listaHoleInOne(linhas);
    return `<div class="sheet flow prz"><h5>${logoImpresso()}${esc(t.nome)}: ${t.finalizado ? "resultado final" : "premiação"}</h5>${Object.entries(porCat).map(([c, arr]) => { const pr = arr.filter(l => l.pos && l.pos <= t.premiados); if (!pr.length) return ""; const byPos = {}; pr.forEach(l => (byPos[l.pos] = byPos[l.pos] || []).push(l)); return `<div class="cb"><table><tr><th>Categoria</th><th style="width:22mm">Colocação</th><th style="width:18mm">Total</th><th>Nome</th></tr>${Object.entries(byPos).map(([pos, ls], i) => `<tr>${i === 0 ? `<td class="catn" rowspan="${Object.keys(byPos).length}">${esc(c)}</td>` : ""}<td style="text-align:center;font-weight:700">${pos}º</td><td style="text-align:center">${ls[0].total}</td><td>${ls.map(l => esc(l.p.nome + " " + l.p.sobrenome)).join("<br>")}</td></tr>`).join("")}</table></div>`; }).join("")}
    ${(() => { const ra = classificarAgremiacoes(t, linhas); const top = ra.lista.filter(a => a.pos); if (!top.length) return ""; return `<div class="cb"><h4>Classificação por agremiação (${ra.modo === "melhores" ? `soma dos ${ra.N} melhores` : "média"})</h4><table><tr><th style="width:22mm">Colocação</th><th>Agremiação</th><th style="width:30mm">Pontuação</th></tr>${top.map(a => `<tr><td style="text-align:center;font-weight:700">${a.pos}º</td><td>${esc(a.nome)}</td><td style="text-align:center">${a.valor}</td></tr>`).join("")}</table></div>`; })()}
    ${hio.length ? `<div class="cb"><h4>Hole in one (${hio.length})</h4><table><tr><th>ID</th><th>Nome</th><th>Buraco</th></tr>${hio.map(({ l, b }) => `<tr><td>${esc(l.p.codigo)}</td><td>${esc(l.p.nome)} ${esc(l.p.sobrenome)}</td><td>${esc(b)}</td></tr>`).join("")}</table></div>` : ""}</div>`;
  }
  return "";
}

/* ============ 6. Resultados ============ */
function pendenciasFinal(t) {
  const { linhas } = classificar(t, S.players, S.notas);
  return { semPontos: linhas.filter(l => l.total === null), hioErr: linhas.filter(l => analisarHIO((S.notas[l.key] || {}).hio, t).invalidos.length), total: linhas.length };
}
function painelFinal(t) {
  if (t.finalizado) return `<div class="note ok final"><div><b>Torneio finalizado</b> em ${hora(Date.parse(t.finalizado.em))}. Pontos, inscrições e grupos estão bloqueados${Store.mode === "local" && Vinc.estado === "conectado" ? " e os resultados finais estão na pasta do Google Drive" : ""}.</div><div class="bar" style="margin:8px 0 0"><button class="btn sm pri" data-act="baixar-final">Baixar planilha final</button><button class="btn sm" data-act="baixar-prem">Baixar premiação</button><button class="btn sm" data-act="exp-torneio" title="Para levar este torneio ao histórico de outra agremiação (outra conta)">Baixar arquivo do torneio</button>${t.importado ? "" : `<button class="btn sm ghost" data-act="reabrir">Reabrir para correções</button>`}</div>${t.importado ? `<div class="small muted" style="margin-top:6px">Importado de outra conta em ${hora(Date.parse(t.importado.em))}. Para corrigir, reabra no app de origem e importe de novo.</div>` : ""}</div>`;
  const p = pendenciasFinal(t);
  return `<div class="panel final-cta"><div><b>Terminou o torneio?</b><div class="small muted">${p.semPontos.length ? `${plural(p.semPontos.length, "jogador ainda está", "jogadores ainda estão")} sem pontos.` : "Todos os jogadores têm pontos lançados."} Ao finalizar, os resultados ficam bloqueados${Store.mode === "local" ? " e a planilha final é gravada no Google Drive" : " e a planilha final é baixada"}.</div></div><button class="btn pri" data-act="finalizar">Finalizar torneio</button></div>`;
}
async function finalizarTorneio() {
  const t = T(); if (!t || t.finalizado) return;
  const p = pendenciasFinal(t);
  if (p.hioErr.length) { await avisar(`Há hole in one em formato errado para ${p.hioErr.map(l => l.p.nome + " " + l.p.sobrenome).join(", ")}.\n\nCorrija em Lançar pontos (formato A-1) antes de finalizar.`, "Corrija antes de finalizar"); S.resTab = "lancar"; render(); return; }
  const msg = `Finalizar “${t.nome}”?\n\n` + (p.semPontos.length ? `Atenção: ${plural(p.semPontos.length, "jogador está", "jogadores estão")} sem pontos e ${p.semPontos.length === 1 ? "ficará" : "ficarão"} fora da classificação: ${p.semPontos.slice(0, 8).map(l => l.p.nome + " " + l.p.sobrenome).join(", ")}${p.semPontos.length > 8 ? "…" : ""}.\n\n` : "") + `Pontos, inscrições e grupos ficam bloqueados (dá para reabrir depois, se precisar corrigir). ` + (Store.mode === "local" ? (Vinc.estado === "conectado" ? `A planilha final, a consolidada e a premiação serão gravadas na pasta “${Vinc.nome}” do Google Drive.` : `A planilha final será baixada. Conecte o Google Drive para que ela vá direto para a pasta.`) : `A planilha final será baixada.`);
  if (!(await confirmar(msg, { titulo: "Finalizar torneio", ok: "Finalizar torneio" }))) return;
  clearTimeout(timerNotas); if (Object.keys(pendNotas).length) { const pn = pendNotas; pendNotas = {}; await Store.update("placares/" + S.atual, { notas: pn }).catch(() => Store.set("placares/" + S.atual, { notas: S.notas })); }
  const fimPatch = { finalizado: { em: new Date().toISOString() }, travado: true };
  if (t.rankingAnual) { const a = ajusteHcp(cfgRankingDe(S.ranking, anoTorneio(t)), t, S.players, S.notas); fimPatch.hcp = a.antes; fimPatch.hcpDepois = a.depois; }
  patchTorneio(S.atual, fimPatch);
  S.resTab = "class"; render();
  await publicarFinal(true);
  const tid = S.atual; S.recemFinalizado = tid; definirAtual(null); irPara("inicio");
}
/* Grava (ou baixa) os resultados finais do torneio atual */
async function publicarFinal(aoFinalizar) {
  const t = T(); if (!t) return;
  if (Store.mode === "local" && Vinc.estado === "conectado") {
    clearTimeout(Vinc.timer); await gravarVinculado(true);
    try { await escreverArquivo(Vinc.handle, nomeArquivoTorneio(t).replace(/ - Resultados( finais)?\.xlsx$/, " - Premiação.html"), docCompleto(gerarDoc("premiacao", t), `${t.nome} - Premiação`)); } catch (e) { console.error(e); }
    if (Vinc.estado === "conectado") { toast(`Resultados finais gravados na pasta “${Vinc.nome}” do Google Drive.`); return; }
  }
  if (aoFinalizar && Store.mode === "local") toast("Torneio finalizado. Baixando a planilha final; conecte o Google Drive para gravar direto na pasta.");
  else if (aoFinalizar) toast("Torneio finalizado. Baixando a planilha final.");
  try { await baixar(nomeArquivoTorneio(T()), new Blob([await gerarConsolidado(null, S.atual)])); } catch (e) { toast("Não foi possível gerar a planilha final."); }
}
async function reabrirTorneio() {
  const t = T(); if (!t || !t.finalizado) return;
  if (!(await confirmar(`Reabrir “${t.nome}” para correções? Pontos, inscrições e grupos voltam a poder ser alterados. Depois, finalize de novo para atualizar os resultados finais.`, { titulo: "Reabrir torneio", ok: "Reabrir" }))) return;
  patchTorneio(S.atual, { finalizado: null, ...(t.rankingAnual ? { hcp: null, hcpDepois: null } : {}) }); render(); toast("Torneio reaberto. Os grupos continuam travados.");
}
function vAgrem(t) {
  const { linhas } = classificar(t, S.players, S.notas); const r = classificarAgremiacoes(t, linhas);
  const regra = r.modo === "melhores" ? `Soma dos ${r.N} melhores totais de cada agremiação; desempate pelo ${r.N + 1}º melhor total. Agremiações com menos de ${r.N} jogadores com pontos aparecem no fim, sem colocação.` : "Média dos totais de todos os jogadores com pontos de cada agremiação.";
  return `<p class="muted small" style="margin-top:0">${regra} A agremiação é a cidade ou clube do cadastro. A regra pode ser mudada na tela Torneio.</p>
  <div class="bar"><button class="btn" data-act="baixar-agrem">Baixar classificação por agremiação</button></div>
  <div class="tw"><table class="t podium"><thead><tr><th class="c">Pos.</th><th>Agremiação</th><th class="r">Jogadores</th><th class="r">Com pontos</th><th class="r">${r.modo === "melhores" ? `Soma dos ${r.N} melhores` : "Média"}</th>${r.modo === "melhores" ? `<th class="r hide-sm">Média geral</th>` : ""}<th class="hide-sm">Melhor jogador</th><th class="r">HIO</th></tr></thead><tbody>
  ${r.lista.map(a => `<tr class="${a.pos && a.pos <= 3 ? "prem" : ""}"><td class="c pos num">${a.pos ? a.pos + "º" : "–"}</td><td class="nm">${esc(tc(a.nome, 1))}${!a.completa && r.modo === "melhores" ? ` <span class="tag">incompleta</span>` : ""}${r.modo === "melhores" && a.contam.length ? `<div class="small muted" style="font-weight:400">${a.contam.map(x => esc(tc(String(x.l.p.nome).split(" ")[0])) + " " + x.total).join(" · ")}</div>` : ""}</td><td class="r num">${a.jogadores}</td><td class="r num">${a.comPontos}</td><td class="r num"><b>${a.valor ?? ""}</b></td>${r.modo === "melhores" ? `<td class="r num hide-sm">${a.media ?? ""}</td>` : ""}<td class="hide-sm">${a.melhor ? esc(nomeExib(a.melhor.p)) + ` <span class="muted small">${a.melhor.total}</span>` : ""}</td><td class="r num">${a.hio || ""}</td></tr>`).join("") || `<tr><td colspan="8" class="empty">Sem jogadores.</td></tr>`}
  </tbody></table></div>`;
}
function vHio(t) {
  const { linhas } = classificar(t, S.players, S.notas); const h = listaHoleInOne(linhas);
  const porBur = {}, porAg = {}; h.forEach(({ l, b }) => { porBur[b] = (porBur[b] || 0) + 1; const ag = l.p.cidade || "Sem agremiação"; porAg[ag] = (porAg[ag] || 0) + 1; });
  const err = linhas.filter(l => analisarHIO((S.notas[l.key] || {}).hio, t).invalidos.length);
  return `${err.length ? `<div class="note bad"><b>Hole in one em formato errado:</b> ${err.map(l => esc(nomeExib(l.p)) + " (“" + esc((S.notas[l.key] || {}).hio) + "”)").join(", ")}. Corrija em Lançar pontos (formato A-1).</div>` : ""}
  <div class="facts"><div class="fact"><strong class="num">${h.length}</strong><span>${h.length === 1 ? "hole in one" : "holes in one"}</span></div><div class="fact"><strong class="num">${new Set(h.map(x => x.l.key)).size}</strong><span>jogadores</span></div><div class="fact"><strong class="num">${Object.keys(porBur).length}</strong><span>buracos diferentes</span></div></div>
  ${h.length ? `<div class="tw"><table class="t"><thead><tr><th>Buraco</th><th>Jogador</th><th>Agremiação</th><th class="c">Cat.</th><th class="c">Grupo</th><th class="c hide-sm">ID</th></tr></thead><tbody>
  ${h.map(({ l, b }) => `<tr class="${l.p.genero === "F" ? "f" : ""}"><td><span class="tag lider">${esc(b)}</span></td><td class="nm">${esc(nomeExib(l.p))}</td><td>${esc(tc(l.p.cidade, 1))}</td><td class="c">${esc(l.cat)}</td><td class="c">${esc(l.grupo)}</td><td class="c hide-sm num">${esc(l.p.codigo)}</td></tr>`).join("")}
  </tbody></table></div>
  <div class="row2" style="margin-top:16px"><div class="panel" style="margin:0"><b>Por buraco</b><div class="cats" style="margin-top:8px">${Object.entries(porBur).sort((a, b) => a[0].localeCompare(b[0], "pt-BR", { numeric: true })).map(([b, n]) => `<span class="cat"><b>${esc(b)}</b> ${n}</span>`).join("")}</div></div>
  <div class="panel" style="margin:0"><b>Por agremiação</b><div class="cats" style="margin-top:8px">${Object.entries(porAg).sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([a, n]) => `<span class="cat"><b>${esc(a)}</b> ${n}</span>`).join("")}</div></div></div>` : `<div class="panel empty"><p>Nenhum hole in one lançado ainda. Lance em <b>Lançar pontos</b>, no formato do buraco (A-1).</p></div>`}`;
}
/* Pontos entre computadores */
async function exportarPontos() {
  const t = T(); if (!t) return;
  const dados = { app: "torneios-park-golf-pontos", versao: 1, torneio: S.atual, nome: t.nome, exportadoEm: new Date().toISOString(), notas: S.notas };
  const n = new Date(); const c = `${String(n.getHours()).padStart(2, "0")}h${String(n.getMinutes()).padStart(2, "0")}`;
  await baixar(`${t.nome} - pontos ${c}.json`.replace(/[\\/:*?"<>|]/g, "-"), JSON.stringify(dados));
}
async function importarPontos(file) {
  const t = T(); if (!t) return;
  let d; try { d = JSON.parse(await file.text()); } catch (e) { toast("Não foi possível ler o arquivo de pontos."); return; }
  if (!d || d.app !== "torneios-park-golf-pontos" || !d.notas) { toast("Este arquivo não é um arquivo de pontos exportado pelo app."); return; }
  if (d.torneio !== S.atual && !(await confirmar(`Este arquivo é do torneio “${d.nome}”, e o torneio aberto é “${t.nome}”. Importar mesmo assim?`, { titulo: "Torneio diferente", ok: "Importar" }))) return;
  const noTorneio = new Set((t.grupos || []).flatMap(g => g.jogadores.map(j => j.key)));
  let novos = 0, atual = 0, mantidos = 0, fora = 0; const junta = {};
  Object.entries(d.notas).forEach(([k, n]) => {
    if (!noTorneio.has(k)) { fora++; return; }
    const loc = S.notas[k]; const temLoc = loc && (somaDia(loc.d1) !== null || somaDia(loc.d2) !== null || loc.hio || loc.h != null);
    if (!temLoc) { junta[k] = n; novos++; }
    else if ((+n.em || 0) > (+loc.em || 0) && JSON.stringify({ ...n, em: 0 }) !== JSON.stringify({ ...loc, em: 0 })) { junta[k] = n; atual++; }
    else mantidos++;
  });
  if (!Object.keys(junta).length) { toast(`Nada novo para importar (${plural(mantidos, "jogador já estava", "jogadores já estavam")} em dia).`); return; }
  S.notas = { ...S.notas, ...junta };
  await Store.update("placares/" + S.atual, { notas: junta }).catch(() => Store.set("placares/" + S.atual, { notas: S.notas }));
  render(); toast(`Pontos importados: ${novos} novos, ${atual} atualizados${mantidos ? `, ${mantidos} mantidos` : ""}${fora ? `, ${fora} de jogadores fora dos grupos ignorados` : ""}.`);
}
/* Torneio finalizado entre contas (ex.: torneio de duas sedes numa conta do evento) */
async function exportarTorneio() {
  const t = T(); if (!t || !t.finalizado) return;
  const dados = { app: "torneios-park-golf-torneio", versao: 1, origem: t.importado ? t.importado.origem : S.atual, exportadoEm: new Date().toISOString(), torneio: t, notas: S.notas };
  await baixar(`${t.nome} - arquivo do torneio.json`.replace(/[\\/:*?"<>|]/g, "-"), JSON.stringify(dados));
  toast("Arquivo baixado. Na outra agremiação, use Início › Importar torneio finalizado.");
}
/* Liga cada jogador do arquivo ao cadastro daqui (pelo ID e nome, ou pelo nome e nascimento); quem não está no cadastro fica só com o nome gravado no torneio */
function ligarJogador(sn) {
  if (!sn) return null;
  const cc = normCode(sn.codigo); const nm = norm(sn.nome), sb = norm(sn.sobrenome);
  const ks = Object.keys(S.players);
  if (cc) { const k = ks.find(k => normCode(S.players[k].codigo) === cc && norm(S.players[k].nome).split(" ")[0] === nm.split(" ")[0]); if (k) return k; }
  const porNome = ks.filter(k => norm(S.players[k].nome) === nm && norm(S.players[k].sobrenome) === sb && (!sn.nascimento || !S.players[k].nascimento || S.players[k].nascimento === sn.nascimento));
  return porNome.length === 1 ? porNome[0] : null;
}
async function importarTorneio(file) {
  let d; try { d = JSON.parse(await file.text()); } catch (e) { toast("Não foi possível ler o arquivo."); return; }
  if (!d || d.app !== "torneios-park-golf-torneio" || !d.torneio || !d.torneio.finalizado) { toast("Este arquivo não é um arquivo de torneio finalizado exportado pelo app."); return; }
  const src = d.torneio; const notas = d.notas || {};
  const ja = Object.entries(S.torneios).find(([, t]) => t.importado && t.importado.origem === d.origem);
  if (Object.prototype.hasOwnProperty.call(S.torneios, d.origem) && !(S.torneios[d.origem] || {}).importado) { await avisar(`O torneio “${src.nome}” foi criado neste próprio app e já está no histórico.`, "Torneio já existe"); return; }
  const usados = new Set(); let lig = 0, fora = 0; const mapa = {};
  (src.grupos || []).forEach(g => g.jogadores.forEach(j => {
    let k = ligarJogador(j.snap);
    if (k && usados.has(k)) k = null;
    if (k) { lig++; usados.add(k); } else { fora++; k = "X" + uid(); }
    mapa[j.key] = k;
  }));
  const total = lig + fora;
  const msg = `${ja ? "Este torneio já foi importado antes e será substituído pela versão do arquivo.\n\n" : ""}“${src.nome}”, ${fmtDate(src.datas?.[0])}, ${plural(total, "jogador", "jogadores")}.\n\n${plural(lig, "jogador foi reconhecido", "jogadores foram reconhecidos")} no cadastro daqui${fora ? ` e ${plural(fora, "jogador", "jogadores")} de outras agremiações ${fora === 1 ? "entra" : "entram"} só com o nome, sem ir para o cadastro` : ""}.\n\nO torneio entra no histórico já finalizado, só para consulta.`;
  if (!(await confirmar(msg, { titulo: ja ? "Substituir torneio importado" : "Importar torneio finalizado", ok: "Importar" }))) return;
  const t = JSON.parse(JSON.stringify(src));
  (t.grupos || []).forEach(g => g.jogadores.forEach(j => { j.key = mapa[j.key]; }));
  t.inscritos = (src.inscritos || []).map(k => mapa[k]).filter(Boolean);
  t.importado = { em: new Date().toISOString(), origem: d.origem, exportadoEm: d.exportadoEm };
  t.travado = true;
  const n2 = {}; Object.entries(notas).forEach(([k, n]) => { if (mapa[k]) n2[mapa[k]] = n; });
  const id = ja ? ja[0] : uid();
  await Store.set("placares/" + id, { notas: n2 }).catch(() => { });
  cacheNotas[id] = n2;
  await salvarTorneio(id, t);
  if (S.atual === id) { S.notas = n2; }
  S.recemFinalizado = null; irPara("inicio");
  toast(`Torneio “${t.nome}” importado para o histórico.`);
}
function vResultados() {
  const t = T(); if (!t) return `<h1>Resultados</h1>` + semTorneio();
  if (!(t.grupos || []).length) return `<h1>Resultados</h1><div class="panel empty"><p>Sorteie os grupos antes de lançar os pontos.</p><button class="btn pri" data-go="grupos">Ir para Grupos</button></div>`;
  const abas = [["lancar", "Lançar pontos"], ["class", "Classificação"], ["agrem", "Agremiações"], ["hio", "Hole in one"]];
  if (!abas.some(a => a[0] === S.resTab)) S.resTab = "lancar";
  const corpo = { lancar: vLancar, class: vClass, agrem: vAgrem, hio: vHio }[S.resTab](t);
  return `<h1>Resultados</h1><p class="lead">Lance os pontos de cada campo; somas, totais e classificação são calculados na hora. ${t.dias == 2 ? (t.formato === "melhor" ? "Vale o melhor dia." : "Vale a soma dos 2 dias.") : ""} Menor pontuação vence.</p>
  ${painelFinal(t)}
  <div class="tabs" role="tablist">${abas.map(([k, n]) => `<button class="tab" role="tab" data-rtab="${k}" aria-selected="${S.resTab === k}">${n}</button>`).join("")}</div>
  <div id="res-body">${corpo}</div>`;
}
function renderResultadosParcial() {
  const t = T(); const b = $("#res-body"); if (!b || !t) return render();
  if (S.resTab !== "lancar") { b.innerHTML = { class: vClass, agrem: vAgrem, hio: vHio }[S.resTab](t); return; }
  $$("tr[data-row]").forEach(tr => {
    const k = tr.dataset.row; const n = S.notas[k] || {}; const tt = totalDe(n, t, k);
    $$("input[data-sc]", tr).forEach(inp => { if (inp === document.activeElement) return; const [f, i] = inp.dataset.sc.split(":"); const v = f === "h" ? (t.rankingAnual ? tt.h : n.h) : f === "hio" ? n.hio : (n[f] || [])[+i]; inp.value = v ?? ""; });
    const s1 = $(".s1", tr), s2 = $(".s2", tr), to = $(".tot", tr);
    if (s1) s1.textContent = tt.s1 ?? ""; if (s2) s2.textContent = tt.s2 ?? ""; if (to) to.textContent = tt.total ?? "";
  });
}
function vLancar(t) {
  const gs = ordenarGruposLista(t.grupos); const f = S.fRes; const q = norm(f.q); const C = t.campos; const ms = multiSede(t);
  if (f.sede === undefined) { try { f.sede = localStorage.getItem(PGM + "sedeLanc") || ""; } catch (e) { f.sede = ""; } }
  const [fsI, fsD] = ms && f.sede ? f.sede.split("|").map(Number) : [null, null];
  const dias = fsD ? [fsD] : (t.dias == 2 ? [1, 2] : [1]);
  const naSede = g => !ms || fsI === null || sedeIdx(t, g, fsD) === fsI;
  const opSede = ms ? `<select id="r-sede" style="width:auto" aria-label="Sede e dia"><option value="">Todas as sedes e dias</option>${[1, 2].slice(0, t.dias == 2 ? 2 : 1).map(d => [0, 1].map(i => `<option value="${i}|${d}" ${f.sede === `${i}|${d}` ? "selected" : ""}>${esc(nomeSede(t, i))} · ${d}º dia</option>`).join("")).join("")}</select>` : "";
  const linhas = gs.filter(g => (!f.grupo || g.id === f.grupo) && naSede(g)).map(g => {
    const js = g.jogadores.filter(j => { const p = P(j.key, j.snap); return !q || norm(`${p.codigo} ${p.nome} ${p.sobrenome}`).includes(q); });
    if (!js.length) return "";
    return `<tr class="gsep"><td colspan="${4 + dias.length * (C.length + 1) + 2}">Grupo ${esc(rotulo(g.id))}${ms && g.turma ? ` <span class="muted small">turma ${g.turma} · ${dias.map(d => `${d}º dia em ${esc(sedeDe(t, g, d))}`).join(" · ")}</span>` : ""}</td></tr>` + js.map(j => {
      const p = P(j.key, j.snap); const n = S.notas[j.key] || {}; const tt = totalDe(n, t, j.key);
      return `<tr data-row="${esc(j.key)}" class="${p.genero === "F" ? "f" : ""}"><td class="l nm">${esc(nomeExib(p))}</td><td>${esc(categoriaDe(p, t))}</td>
      <td><input type="text" inputmode="numeric" ${t.finalizado || t.rankingAnual ? "disabled" : ""} data-sc="h" value="${esc((t.rankingAnual ? tt.h : n.h) ?? "")}" aria-label="Handicap de ${esc(tc(p.nome))}" ${t.rankingAnual ? `title="Calculado pelo ranking anual"` : ""}></td>
      ${dias.map(d => C.map((c, i) => `<td><input type="text" inputmode="numeric" ${t.finalizado ? "disabled" : ""} data-sc="d${d}:${i}" value="${esc((n["d" + d] || [])[i] ?? "")}" aria-label="${esc(tc(p.nome))}, ${d}º dia, campo ${c}"></td>`).join("") + `<td class="sub num s${d}">${tt["s" + d] ?? ""}</td>`).join("")}
      <td class="tot num">${tt.total ?? ""}</td><td>${(() => { const a = analisarHIO(n.hio, t); const err = a.invalidos.length > 0; return `<input type="text" class="hio${err ? " err" : ""}" ${t.finalizado ? "disabled" : ""} data-sc="hio" value="${esc(n.hio ?? "")}" placeholder="ex.: A-1, B-5" aria-label="Hole in one de ${esc(tc(p.nome))}" aria-invalid="${err}" title="Formato do buraco: campo e número, ex.: A-1. Mais de um: separe por vírgula, ex.: A-1, B-5"><span class="hion num${err ? " err" : ""}">${err ? "use A-1" : a.validos.length > 1 ? "×" + a.validos.length : ""}</span>`; })()}</td></tr>`;
    }).join("");
  }).join("");
  return `<div class="bar"><div class="grow"><input type="search" id="q-res" placeholder="Buscar jogador" value="${esc(f.q)}" aria-label="Buscar jogador"></div>${opSede}<select id="r-grupo" style="width:auto" aria-label="Grupo"><option value="">Todos os grupos</option>${gs.filter(naSede).map(g => `<option value="${esc(g.id)}" ${f.grupo === g.id ? "selected" : ""}>${esc(rotulo(g.id))}${ms && g.turma ? ` (turma ${g.turma})` : ""}</option>`).join("")}</select></div>
  <div class="tw scroll"><table class="sc"><thead><tr><th class="l">Jogador</th><th>Cat.</th><th>HCP</th>${dias.map(d => C.map(c => `<th>${c}${d > 1 ? d : ""}</th>`).join("") + `<th>${dias.length > 1 ? d + "º dia" : "Soma"}</th>`).join("")}<th>Total</th><th>Hole in one</th></tr></thead><tbody>${linhas || `<tr><td colspan="20" class="empty">Nenhum jogador encontrado.</td></tr>`}</tbody></table></div>
  <p class="muted small">Os pontos são salvos automaticamente enquanto você digita. Use Tab para ir ao próximo campo.${t.rankingAnual ? ` O HCP vem do ranking anual de ${esc(anoTorneio(t))} e não é digitado aqui.` : ""}</p>
  <div class="panel" style="margin-top:16px"><b>Lançando pontos em mais de um computador?</b><p class="small muted" style="margin:4px 0 10px">Em cada computador extra, use <b>Exportar pontos</b> e leve o arquivo (pendrive, e-mail, WhatsApp) para o computador principal, que usa <b>Importar pontos</b>. Os lançamentos são juntados por jogador; se o mesmo jogador foi lançado nos dois, fica o lançamento mais recente.</p>
  <div class="bar" style="margin:0"><button class="btn" data-act="exp-pontos">Exportar pontos deste computador</button>${t.finalizado ? "" : `<label class="btn">Importar pontos de outro computador<input type="file" id="imp-pontos" accept=".json,application/json" hidden></label>`}</div></div>`;
}
function vClass(t) {
  const sem = !!t.rankingAnual && S.resHcp === "sem";
  const { porCat, linhas } = classificar(t, S.players, S.notas, { semHcp: sem });
  const lanc = linhas.filter(l => l.total !== null).length; const hioTot = linhas.reduce((a, l) => a + l.hioN, 0); const hioJog = linhas.filter(l => l.hioN).length;
  const hioErr = linhas.filter(l => analisarHIO((S.notas[l.key] || {}).hio, t).invalidos.length);
  return `<div class="facts"><div class="fact"><strong class="num">${lanc}</strong><span>de ${linhas.length} jogadores com pontos</span></div><div class="fact"><strong class="num">${hioTot}</strong><span>${hioTot === 1 ? "hole in one" : "holes in one"}${hioJog ? ` (${plural(hioJog, "jogador", "jogadores")})` : ""}</span></div></div>
  ${hioErr.length ? `<div class="note bad"><b>Hole in one em formato errado:</b> ${hioErr.map(l => esc(nomeExib(l.p)) + " (“" + esc((S.notas[l.key] || {}).hio) + "”)").join(", ")}. Corrija em Lançar pontos usando o formato do buraco, como A-1. Esses lançamentos não entram na contagem.</div>` : ""}
  ${t.rankingAnual ? `<div class="bar"><div class="seg" role="radiogroup" aria-label="Classificação"><label><input type="radio" name="res-hcp" value="com" ${!sem ? "checked" : ""}>Com handicap</label><label><input type="radio" name="res-hcp" value="sem" ${sem ? "checked" : ""}>Sem handicap</label></div></div>` : ""}
  <div class="bar"><button class="btn pri" data-act="baixar-prem">Baixar premiação para imprimir</button><button class="btn" data-act="baixar-consolidado" title="Todos os torneios numa planilha só">Planilha consolidada de todos os torneios</button><button class="btn" data-act="exp-res">Baixar resultados em Excel</button></div>
  ${Object.entries(porCat).map(([c, arr]) => `<h2>${esc(c)} <span class="muted small">${plural(arr.length, "jogador", "jogadores")}</span></h2>
  <div class="tw"><table class="t podium"><thead><tr><th class="c">Pos.</th><th>Jogador</th><th class="hide-sm">Cidade</th><th class="c hide-sm">Grupo</th>${t.dias == 2 ? `<th class="r">1º dia</th><th class="r">2º dia</th>` : `<th class="r">Soma</th>`}<th class="r">HCP</th><th class="r">Total</th></tr></thead><tbody>
  ${arr.map(l => `<tr class="${l.pos && l.pos <= t.premiados ? "prem" : ""} ${l.p.genero === "F" ? "f" : ""}"><td class="c pos num">${l.pos ? l.pos + "º" : "–"}</td><td class="nm">${esc(nomeExib(l.p))}${l.hioN ? ` <span class="tag lider">${l.hioN > 1 ? l.hioN + " HIO" : "HIO"}: ${esc(l.hio)}</span>` : ""}</td><td class="hide-sm">${esc(tc(l.p.cidade, 1))}</td><td class="c hide-sm">${esc(l.grupo)}</td><td class="r num">${l.s1 ?? ""}</td>${t.dias == 2 ? `<td class="r num">${l.s2 ?? ""}</td>` : ""}<td class="r num">${l.h ?? ""}</td><td class="r num"><b>${l.total ?? ""}</b></td></tr>`).join("") || `<tr><td colspan="8" class="empty">Sem jogadores nesta categoria.</td></tr>`}
  </tbody></table></div>`).join("")}`;
}

/* ============ Excel ============ */
async function exportar(tipo) {
  if (typeof XLSX === "undefined") { toast("O gerador de Excel não carregou. Recarregue a página."); return; }
  const t = T(); const wb = XLSX.utils.book_new(); let nome = "planilha.xlsx";
  if (tipo === "base") {
    const rows = [["ID", "NOME", "SOBRENOME", "GENERO", "CIDADE", "DATA NASCIMENTO", "PERFIL LIDER", "FEDERADO", "INSCRITOS"]];
    const insc = new Set(t ? t.inscritos : []);
    Object.entries(S.players).sort((a, b) => byName(a[1], b[1])).forEach(([k, p]) => rows.push([p.codigo, p.nome, p.sobrenome, p.genero, p.cidade, p.nascimento ? new Date(p.nascimento + "T12:00:00") : "", p.lider ? "SIM" : "NÃO", p.federado ? "SIM" : "NÃO", insc.has(k) ? "SIM" : "NÃO"]));
    const ws = XLSX.utils.aoa_to_sheet(rows, { cellDates: true, dateNF: "dd/mm/yyyy" }); ws["!cols"] = [10, 18, 18, 8, 18, 14, 12, 10, 10].map(w => ({ wch: w }));
    XLSX.utils.book_append_sheet(wb, ws, "CADASTRO"); nome = "Cadastro de jogadores.xlsx";
  } else if (tipo === "grupos") {
    const rows = [["GRUPO", "CAMPO", "BURACO", "ID", "NOME", "SOBRENOME", "GENERO", "CIDADE", "IDADE", "CATEGORIA", "LIDER"]];
    ordenarGruposLista(t.grupos).forEach(g => g.jogadores.forEach(j => { const p = P(j.key, j.snap); rows.push([rotulo(g.id), g.campo, g.buraco, p.codigo, p.nome, p.sobrenome, p.genero, p.cidade, idadeNoTorneio(p, t), categoriaDe(p, t), j.lider ? "SIM" : ""]); }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "GRUPOS"); nome = `${t.nome} - grupos.xlsx`;
  } else if (tipo === "res") {
    const C = t.campos; const dias = t.dias == 2 ? [1, 2] : [1];
    const head = ["CATEGORIA", "COLOCAÇÃO", "ID", "NOME", "SOBRENOME", "CIDADE", "GRUPO", "HANDICAP"]; dias.forEach(d => { C.forEach(c => head.push(c + (d > 1 ? d : ""))); head.push(`SUBTOTAL ${d}º DIA`); }); head.push("TOTAL", "HOLE IN ONE", "QTD HOLE IN ONE");
    const rows = [head]; const { porCat } = classificar(t, S.players, S.notas);
    Object.entries(porCat).forEach(([c, arr]) => arr.forEach(l => { const n = S.notas[l.key] || {}; const r = [c, l.pos || "", l.p.codigo, l.p.nome, l.p.sobrenome, l.p.cidade, l.grupo, l.h ?? ""]; dias.forEach(d => { C.forEach((_, i) => r.push((n["d" + d] || [])[i] ?? "")); r.push(l["s" + d] ?? ""); }); r.push(l.total ?? "", l.hio || "", l.hioN || ""); rows.push(r); }));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), "RESULTADO"); nome = `${t.nome} - resultados.xlsx`;
  }
  const buf = XLSX.write(wb, { bookType: "xlsx", type: "array" });
  await baixar(nome.replace(/[\\/:*?"<>|]/g, "-"), new Blob([buf]));
}

function marcarHIO(el, t) {
  const a = analisarHIO(el.value, t); const err = a.invalidos.length > 0; const sp = el.parentNode.querySelector(".hion");
  el.classList.toggle("err", err); el.setAttribute("aria-invalid", String(err));
  if (sp) { sp.classList.toggle("err", err); sp.textContent = err ? "use A-1" : a.validos.length > 1 ? "×" + a.validos.length : ""; sp.title = err ? `Não reconhecido: ${a.invalidos.join(", ")}. Use campo e buraco, ex.: A-1` : ""; }
  return a;
}
document.addEventListener("focusout", e => {
  const el = e.target; if (!(el.dataset && el.dataset.sc === "hio")) return;
  const t = T(); if (!t) return; const a = analisarHIO(el.value, t);
  if (a.invalidos.length) { toast(`Hole in one não reconhecido: ${a.invalidos.join(", ")}. Use o formato do buraco, como A-1; vários separados por vírgula: A-1, B-5.`); return; }
  const nv = a.validos.join(", ");
  if (nv !== el.value.trim()) { el.value = nv; el.dispatchEvent(new Event("input", { bubbles: true })); }
});
/* ============ Eventos ============ */
let tBusca;
document.addEventListener("click", e => {
  const mn = document.querySelector("details.menu[open]");
  if (mn && (!mn.contains(e.target) || e.target.closest(".mi:not(label)"))) mn.open = false;
  const go = e.target.closest("[data-go]"); if (go) { irPara(go.dataset.go); if ($("#dlg").open) $("#dlg").close(); return; }
  const el = e.target.closest("[data-act]"); if (!el) {
    const pv = e.target.closest("[data-prev]"); if (pv) { S.prevDoc = pv.dataset.prev; render(); return; }
    const rt = e.target.closest("[data-rtab]"); if (rt) { S.resTab = rt.dataset.rtab; render(); return; }
    const rk = e.target.closest("[data-rk-tab]"); if (rk) { e.preventDefault(); S.rkTab = rk.dataset.rkTab; render(); return; }
    return;
  }
  const a = el.dataset.act; const t = T();
  switch (a) {
    case "fechar": $("#dlg").close(); break;
    case "ver-pend": S.fJog.pend = !S.fJog.pend; render(); break;
    case "novo-jog": abrirJogador(null); break;
    case "edit-jog": abrirJogador(el.dataset.k); break;
    case "del-jog": excluirJogador(el.dataset.k); break;
    case "tog": { const k = el.dataset.k, f = el.dataset.f; const p = S.players[k]; if (p) { salvarJogador(k, { ...p, [f]: !p[f], atualizadoEm: new Date().toISOString() }); if (f === "lider" && t && (t.inscritos || []).includes(k) && !estaTravado(t)) reagrupar(); } break; }
    case "importar": abrirImportar(); break;
    case "aplicar-imp": aplicarImp(); break;
    case "exp-base": exportar("base"); break;
    case "exp-grupos": exportar("grupos"); break;
    case "exp-res": (async () => { const t = T(); if (!t) return; try { await baixar(nomeArquivoTorneio(t), new Blob([await gerarConsolidado(null, S.atual)])); } catch (e) { toast("Não foi possível gerar a planilha."); } })(); break;
    case "novo-torneio": criarTorneio(false); break;
    case "dup-torneio": criarTorneio(true); break;
    case "usar-t": definirAtual(el.dataset.id); break;
    case "arq-ano": arquivarAno(); break;
    case "arq-ver": consultarArquivo(el.dataset.ano); break;
    case "arq-fechar": fecharConsulta(el.dataset.ano); render(); break;
    case "arq-restaurar": restaurarAno(el.dataset.ano); break;
    case "abrir-t": { if (S.arq.torneios[el.dataset.id]) { toast("Torneio arquivado: aparece no Início, no histórico dos jogadores e no Ranking do ano, só para consulta."); break; } definirAtual(el.dataset.id); const v = el.dataset.v || "torneio"; if (v === "resultados") S.resTab = "class"; irPara(v); break; }
    case "rk-xlsx": baixarRanking(); break;
    case "rk-recalc": recalcularHcp(); break;
    case "hi-add": { const k = ($("#hi-novo-j") || {}).value, raw = String(($("#hi-novo-v") || {}).value || "").replace(/[^0-9-]/g, "");
      if (!k) { toast("Escolha o jogador."); break; } if (raw === "" || raw === "-" || isNaN(parseInt(raw, 10))) { toast("Digite o handicap inicial, ex.: -10."); break; }
      const ano = anoRankingAtual(); const cfg = cfgRankingDe(S.ranking, ano); salvarCfgRanking(ano, { hcpJog: { ...cfg.hcpJog, [k]: parseInt(raw, 10) } }); render(); toast("Handicap inicial salvo."); break; }
    case "hi-del": { const ano = anoRankingAtual(); const j = { ...cfgRankingDe(S.ranking, ano).hcpJog }; delete j[el.dataset.k]; salvarCfgRanking(ano, { hcpJog: j }); render(); toast("Removido: o jogador volta ao handicap inicial geral."); break; }
    case "fechar-fim": S.recemFinalizado = null; render(); break;
    case "fechar-t": definirAtual(null); irPara("inicio"); break;
    case "proximo-t": { const id = el.dataset.id; if (id && S.torneios[id]) { S.atual = id; criarTorneio(true); } else criarTorneio(false); S.recemFinalizado = null; break; }
    case "del-torneio": excluirTorneio(); break;
    case "add-cat": { const g = el.dataset.g; const cs = JSON.parse(JSON.stringify(t.categorias)); const max = Math.max(0, ...cs[g].map(c => +c.min)); cs[g].push({ nome: g + (cs[g].length + 1), min: max + 10 }); patchTorneio(S.atual, { categorias: cs }); render(); break; }
    case "del-cat": { const g = el.dataset.g; const cs = JSON.parse(JSON.stringify(t.categorias)); cs[g].splice(+el.dataset.i, 1); patchTorneio(S.atual, { categorias: cs }); render(); break; }
    case "ins-todos": case "desins-todos": { const lista = $$("input.ins").map(i => i.dataset.k); const set = new Set(t.inscritos || []); lista.forEach(k => a === "ins-todos" ? set.add(k) : set.delete(k)); patchTorneio(S.atual, { inscritos: [...set] }, 300); render(); reagrupar(); break; }
    case "sortear": fazerSorteio(); break;
    case "manual-abrir": abrirManual(); break;
    case "manual-cancelar": S.manual = null; render(); window.scrollTo(0, 0); break;
    case "manual-salvar": salvarManual(); break;
    case "manual-auto": manualAuto(); break;
    case "manual-lider": if (S.manual) { S.manual.lid[el.dataset.g] = el.dataset.k; const y = window.scrollY; render(); window.scrollTo(0, y); } break;
    case "salvar-dados": salvarArquivoDados(); break;
    case "marca": abrirMarca(); break;
    case "sobre": abrirSobre(); break;
    case "bulk": aplicarLote(el.dataset.f, el.dataset.v === "1"); break;
    case "bulk-limpar": S.selJog = new Set(); render(); break;
    case "finalizar": finalizarTorneio(); break;
    case "reabrir": if (T() && T().importado) { toast("Torneio importado: corrija no app de origem e importe de novo."); break; } reabrirTorneio(); break;
    case "baixar-final": publicarFinal(false); break;
    case "exp-pontos": exportarPontos(); break;
    case "exp-torneio": exportarTorneio(); break;
    case "baixar-agrem": (async () => { const t = T(); try { await baixar(nomeArquivoTorneio(t).replace(/ - Resultados( finais)?\.xlsx$/, " - Agremiações.xlsx"), new Blob([await gerarConsolidado(null, S.atual, "agrem")])); } catch (e) { toast("Não foi possível gerar a planilha."); } })(); break;
    case "corrigir-ids": corrigirIds(); break;
    case "vincular": abrirVincular(); break;
    case "vinc-pasta": vincularPasta(); break;
    case "baixar-consolidado": baixarConsolidado(); break;
    case "reconectar": reconectar(); break;
    case "desvincular": desvincular(); break;
    case "travar": { const nv = !t.travado; patchTorneio(S.atual, { travado: nv }); render(); toast(nv ? "Grupos travados. Mudanças nas inscrições não refazem mais o sorteio." : "Sorteio automático ligado de novo."); break; }
    case "ajustar": { patchTorneio(S.atual, { grupos: ajustarGrupos(t, S.players) }); render(); toast("Grupos ajustados às inscrições."); break; }
    case "ver-grupo": abrirGrupo(el.dataset.id); break;
    case "set-lider": definirLider(el.dataset.g, el.dataset.k); break;
    case "imprimir": imprimir(); break;
    case "baixar-print": baixarImpressao(); break;
    case "baixar-doc": baixarDocAtual(); break;
    case "imp-prem": $("#print-root").innerHTML = gerarDoc("premiacao", t); try { window.print(); } catch (er) { toast("A impressão foi bloqueada aqui. Use o botão de baixar."); } break;
    case "baixar-prem": baixar(`${t.nome} - premiação.html`.replace(/[\\/:*?"<>|]/g, "-"), docCompleto(gerarDoc("premiacao", t), t.nome)); break;
  }
});
document.addEventListener("input", e => {
  const el = e.target; const t = T();
  if (el.id === "q-jog") { S.fJog.q = el.value; clearTimeout(tBusca); tBusca = setTimeout(render, 160); return; }
  if (el.id === "q-man" && S.manual) { S.manual.busca = el.value; const q = norm(el.value); $$("tr[data-man-row]").forEach(tr => { const p = S.players[tr.dataset.manRow]; tr.hidden = !((!q || norm(nomeExib(p) + " " + p.codigo).includes(q)) && (!S.manual.soSem || !S.manual.mapa[tr.dataset.manRow])); }); return; }
  if (el.id === "q-ins") { S.fIns.q = el.value; clearTimeout(tBusca); tBusca = setTimeout(render, 160); return; }
  if (el.id === "q-res") { S.fRes.q = el.value; clearTimeout(tBusca); tBusca = setTimeout(render, 200); return; }
  if (el.dataset.tf === "local" && t) { patchTorneio(S.atual, { local: el.value }, 700); return; }
  if (el.dataset.tf === "nome" && t) { patchTorneio(S.atual, { nome: el.value }, 700); renderTop(); return; }
  if (el.dataset.sede !== undefined && t) { const s = (t.sedes || [{ nome: "" }, { nome: "" }]).map(x => ({ ...x })); s[+el.dataset.sede] = { nome: el.value }; patchTorneio(S.atual, { sedes: s }, 700); return; }
  if (el.dataset.cat && t) { const cs = JSON.parse(JSON.stringify(t.categorias)); const c = cs[el.dataset.cat][+el.dataset.i]; c[el.dataset.cf] = el.dataset.cf === "min" ? (+el.value || 0) : el.value; patchTorneio(S.atual, { categorias: cs }, 700); return; }
  if (el.dataset.sc && t && t.finalizado) { renderResultadosParcial(); return; }
  if (el.dataset.sc && t) {
    const tr = el.closest("tr[data-row]"); const k = tr.dataset.row; const n = JSON.parse(JSON.stringify(S.notas[k] || {}));
    const [f, i] = el.dataset.sc.split(":");
    if (f === "hio") { n.hio = el.value.trim(); marcarHIO(el, t); }
    else { const raw = el.value.replace(/[^0-9-]/g, ""); if (raw !== el.value) el.value = raw; const v = raw === "" || raw === "-" ? null : parseInt(raw, 10); if (f === "h") n.h = v; else { const arr = (n[f] || []).slice(); while (arr.length < t.campos.length) arr.push(null); arr[+i] = v; n[f] = arr; } }
    patchNota(k, n);
    const tt = totalDe(n, t, k); const s1 = $(".s1", tr), s2 = $(".s2", tr), to = $(".tot", tr);
    if (s1) s1.textContent = tt.s1 ?? ""; if (s2) s2.textContent = tt.s2 ?? ""; if (to) to.textContent = tt.total ?? "";
  }
});
document.addEventListener("change", e => {
  const el = e.target; const t = T();
  if (el.id === "tsel") { definirAtual(el.value || null); return; }
  if (el.id === "imp-torneio") { if (el.files[0]) importarTorneio(el.files[0]); el.value = ""; return; }
  if (el.id === "imp-pontos") { if (el.files[0]) importarPontos(el.files[0]); el.value = ""; return; }
  if (el.name === "t-idade" && T()) { patchTorneio(S.atual, { regraIdade: el.value }); render(); toast(el.value === "data" ? "Categorias pela idade na data do torneio." : "Categorias pela idade que o jogador completa no ano."); return; }
  if (el.name === "res-hcp") { S.resHcp = el.value; render(); return; }
  if (el.dataset && el.dataset.rk) { salvarRegraRanking(el); return; }
  if (el.dataset && el.dataset.hi !== undefined) { salvarHcpInicial(el); return; }
  if (el.id === "rk-ano") { S.rkAno = el.value; render(); return; }
  if (el.id === "rk-local") { S.rkLocal = el.value; render(); return; }
  if (el.id === "rk-minrod") { S.rkMinRod = Math.max(1, +el.value || 1); render(); return; }
  if (el.name === "rk-esc") { S.rkEsc = el.value; render(); return; }
  if (el.name === "t-agm") { patchTorneio(S.atual, { agremModo: el.value }); render(); return; }
  if (el.id === "t-agn") { patchTorneio(S.atual, { agremN: Math.max(1, Math.min(20, +el.value || 4)) }); render(); return; }
  if (el.dataset && el.dataset.arqAno) { const f = el.files[0]; const ano = el.dataset.arqAno; el.value = ""; if (f) abrirArquivoAno(ano, f, el.dataset.modo); return; }
  if (el.id === "abrir-dados" || el.id === "abrir-dados2") { if (el.files[0]) abrirArquivoDados(el.files[0]); el.value = ""; return; }
  if (el.id === "sel-all") { const s = S.selJog || (S.selJog = new Set()); filtrarJogadores().forEach(([k]) => el.checked ? s.add(k) : s.delete(k)); render(); return; }
  if (el.classList.contains("sel")) { const s = S.selJog || (S.selJog = new Set()); el.checked ? s.add(el.dataset.k) : s.delete(el.dataset.k); render(); return; }
  if (el.id === "f-cidade") { S.fJog.cidade = el.value; render(); return; }
  if (el.id === "f-genero") { S.fJog.genero = el.value; render(); return; }
  if (el.id === "f-lider") { S.fJog.lider = el.value; render(); return; }
  if (el.id === "f-fed") { S.fJog.federado = el.value; render(); return; }
  if (el.name === "i-m") { S.fIns.mostrar = el.value; render(); return; }
  if (el.id === "i-cid") { S.fIns.cidade = el.value; render(); return; }
  if (el.id === "r-sede") { S.fRes.sede = el.value; S.fRes.grupo = ""; try { localStorage.setItem(PGM + "sedeLanc", el.value); } catch (e) { } render(); return; }
  if (el.id === "r-grupo") { S.fRes.grupo = el.value; render(); return; }
  if (el.classList.contains("ins") && t && t.finalizado) { el.checked = !el.checked; toast("O torneio está finalizado. Reabra-o em Resultados para mudar as inscrições."); return; }
  if (el.classList.contains("ins") && t) { const set = new Set(t.inscritos || []); el.checked ? set.add(el.dataset.k) : set.delete(el.dataset.k); patchTorneio(S.atual, { inscritos: [...set] }, 500); render(); reagrupar(); return; }
  if (!t) return;
  if (el.name === "t-dias") { patchTorneio(S.atual, { dias: +el.value }); render(); }
  else if (el.dataset.td !== undefined) { const ds = (t.datas || ["", ""]).slice(); ds[+el.dataset.td] = el.value; patchTorneio(S.atual, { datas: ds }); render(); }
  else if (el.name === "t-pg") { patchTorneio(S.atual, { porGrupo: +el.value }); render(); reagrupar(true); }
  else if (el.dataset.campo) { const cs = CAMPOS_TODOS.filter(c => c === el.dataset.campo ? el.checked : t.campos.includes(c)); if (!cs.length) { el.checked = true; toast("Deixe pelo menos um campo."); return; } patchTorneio(S.atual, { campos: cs }); render(); reagrupar(true); }
  else if (el.id === "t-bur") { const v = Math.max(1, Math.min(18, +el.value || 9)); patchTorneio(S.atual, { buracos: v }); render(); reagrupar(true); }
  else if (el.name === "t-fmt") { patchTorneio(S.atual, { formato: el.value }); render(); }
  else if (el.id === "t-prem") { patchTorneio(S.atual, { premiados: Math.max(1, +el.value || 5) }); render(); }
  else if (el.id === "t-fed") { patchTorneio(S.atual, { exigirFederado: el.checked }); }
  else if (el.id === "t-rank") { patchTorneio(S.atual, { rankingAnual: el.checked }); render(); toast(el.checked ? `Torneio incluído no ranking anual de ${anoTorneio(T())}.` : "Torneio retirado do ranking anual."); }
  else if (el.dataset.man !== undefined && S.manual) { const k = el.dataset.man; if (el.value) S.manual.mapa[k] = el.value; else delete S.manual.mapa[k]; const y = window.scrollY; render(); window.scrollTo(0, y); const s = $(`select[data-man="${CSS.escape(k)}"]`); if (s) s.focus(); }
  else if (el.id === "man-sem" && S.manual) { S.manual.soSem = el.checked; const y = window.scrollY; render(); window.scrollTo(0, y); }
  else if (el.id === "g-cid") { patchTorneio(S.atual, { evitarCidade: el.checked }); reagrupar(true); }
  else if (el.dataset.doc) { S.docs[el.dataset.doc] = el.checked; if (el.checked) S.prevDoc = el.dataset.doc; render(); }
  else if (el.name === "p-dia") { S.printDia = el.value; render(); }
  else if (el.id === "p-sede") { S.printSede = el.value; render(); }
  else if (el.id === "t-multi") {
    const sedes = (t.sedes && t.sedes.length === 2) ? t.sedes : [{ nome: "" }, { nome: "" }];
    patchTorneio(S.atual, { multiSede: el.checked, sedes }); render();
    if ((t.grupos || []).length) { if (estaTravado(t)) toast("Os grupos estão travados. Use Sortear de novo, na tela Grupos, para " + (el.checked ? "dividir entre as sedes." : "juntar numa sede só.")); else reagrupar(true); }
  }
  else if (el.id === "p-mpj") { S.marcadorPorJogador = el.checked; render(); }
});

/* ============ Início ============ */
async function iniciar() {
  const v = location.hash.slice(1); if (v === "inicio" || v === "ranking" || VIEWS.some(x => x[0] === v)) S.view = v;
  render();
  await Store.init();
  const timer = setTimeout(() => { S.demora = true; render(); }, 10000);
  let got = { base: false, cfg: false, tor: false };
  const pronto = () => { if (got.base && got.cfg && got.tor && S.carregando) { S.carregando = false; clearTimeout(timer); S.demora = false; if (S.atual && (!S.torneios[S.atual] || S.torneios[S.atual].finalizado)) { S.atual = null; Store.set("config/app", { atual: null }); } if (!S.atual) { const abertos = Object.entries(S.torneios).filter(([, x]) => !x.finalizado).sort((a, b) => String(b[1].datas?.[0] || "").localeCompare(String(a[1].datas?.[0] || ""))); if (abertos.length) definirAtual(abertos[0][0]); } else assinarPlacar(); render(); if (Store.mode === "local") iniciarVinculo(); } };
  Store.watchDoc(BASE_DOC, (d, md) => { S.players = (d && d.jogadores) || {}; if (!md || !md.fromCache) got.base = true; pronto(); if (!S.carregando && !$("#dlg").open) render(); }, e => { onDbErr(e); got.base = true; pronto(); });
  Store.watchDoc("config/arquivos", d => { S.arquivos = d || {}; if (!S.carregando && S.view === "inicio") render(); }, () => { });
  Store.watchDoc("config/ranking", d => { S.ranking = d || {}; if (!S.carregando && (S.view === "ranking" || S.view === "resultados")) render(); }, () => { });
  Store.watchDoc("config/marca", d => { S.marca = d || {}; renderTop(); setTimeout(migrarMarca, 0); }, () => { });
  Store.watchDoc("config/app", (d, md) => { const novo = d && d.atual; if (!md || !md.fromCache) got.cfg = true; if (novo && novo !== S.atual) { S.atual = novo; if (!S.carregando) assinarPlacar(); } pronto(); if (!S.carregando) render(); }, e => { onDbErr(e); got.cfg = true; pronto(); });
  Store.watchCol("torneios", (docs, md) => { const m = {}; docs.forEach(d => { const { id, ...rest } = d; m[id] = { ...rest, ...(pendTorneio[id] || {}) }; }); S.torneios = m; if (!md || !md.fromCache) got.tor = true; pronto(); if (!S.carregando && !$("#dlg").open) render(); }, e => { onDbErr(e); got.tor = true; pronto(); });
}
iniciar();

