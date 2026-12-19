/*
 * Modelo de dados: datas/feriados, dados fictícios, matriz de distâncias e
 * montagem do problema PVRP a partir do estado da aplicação.
 */
(function (root) {
  'use strict';

  // ---------------------------------------------------------------- datas
  const MS_DIA = 86400000;
  function dnum(s) { const [y, m, d] = s.split('-').map(Number); return Math.round(Date.UTC(y, m - 1, d) / MS_DIA); }
  function dstr(n) { const dt = new Date(n * MS_DIA); return dt.toISOString().slice(0, 10); }
  function wday(n) { return new Date(n * MS_DIA).getUTCDay(); } // 0=dom
  const DIAS_SEM = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sáb'];
  function fmtCurto(s) { const n = dnum(s); const [y, m, d] = s.split('-'); return `${DIAS_SEM[wday(n)]} ${d}/${m}`; }
  function fmtData(s) { const [y, m, d] = s.split('-'); return `${d}/${m}/${y}`; }

  function pascoa(ano) {
    const a = ano % 19, b = Math.floor(ano / 100), c = ano % 100, d = Math.floor(b / 4), e = b % 4,
      f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30,
      i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451),
      mes = Math.floor((h + l - 7 * m + 114) / 31), dia = ((h + l - 7 * m + 114) % 31) + 1;
    return dnum(`${ano}-${String(mes).padStart(2, '0')}-${String(dia).padStart(2, '0')}`);
  }

  function feriadosPadrao(anos) {
    const out = [];
    for (const ano of anos) {
      const fixos = [['01-01', 'Confraternização Universal'], ['04-21', 'Tiradentes'], ['05-01', 'Dia do Trabalho'],
        ['09-07', 'Independência'], ['10-12', 'N. Sra. Aparecida'], ['11-02', 'Finados'], ['11-15', 'Proclamação da República'],
        ['11-20', 'Consciência Negra'], ['12-25', 'Natal']];
      for (const [md, nome] of fixos) out.push({ data: `${ano}-${md}`, nome, cidade: '' });
      const p = pascoa(ano);
      out.push({ data: dstr(p - 48), nome: 'Carnaval (ponto facultativo)', cidade: '' });
      out.push({ data: dstr(p - 47), nome: 'Carnaval (ponto facultativo)', cidade: '' });
      out.push({ data: dstr(p - 2), nome: 'Sexta-feira Santa', cidade: '' });
      out.push({ data: dstr(p + 60), nome: 'Corpus Christi', cidade: '' });
      out.push({ data: `${ano}-05-02`, nome: 'Aniversário de Uberaba (conferir calendário municipal)', cidade: 'Uberaba' });
    }
    return out.sort((a, b) => a.data.localeCompare(b.data));
  }

  // ---------------------------------------------------------------- frequências
  const FREQ = {
    '2x': { nome: '2x por semana', intervalo: 3.5, tol: 0 },
    semanal: { nome: 'Semanal', intervalo: 7, tol: 1 },
    quinzenal: { nome: 'Quinzenal', intervalo: 14, tol: 2 },
    mensal: { nome: 'Mensal', intervalo: 30, tol: 4 },
    bimestral: { nome: 'Bimestral', intervalo: 60, tol: 6 },
    trimestral: { nome: 'Trimestral', intervalo: 91, tol: 7 },
    semestral: { nome: 'Semestral', intervalo: 182, tol: 10 },
    diario: { nome: 'Diário (dias úteis)', intervalo: 1, tol: 0 },
    demanda: { nome: 'Conforme necessidade', intervalo: null, tol: 0 },
  };
  const PADROES_2X = [[1, 3], [2, 4], [3, 5]]; // seg+qua, ter+qui, qua+sex (o otimizador escolhe)

  // Dias fixos da semana (1 = seg … 6 = sáb). Vale o do cliente; em branco, o da cidade (ex.: Araxá ter e sex);
  // sem nenhum dos dois, o otimizador escolhe livremente. Feriado nesse dia: a coleta vai para outro dia útil do período.
  const normCidade = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();
  const limparDias = (a) => (Array.isArray(a) ? [...new Set(a.map(Number).filter(w => w >= 1 && w <= 6))].sort((x, y) => x - y) : []);
  function diasFixosDe(c, p) {
    const proprio = limparDias(c.diasFixos);
    const regra = ((p && p.diasCidade) || []).find(r => normCidade(r.cidade) === normCidade(c.cidade));
    const daCidade = regra ? limparDias(regra.dias) : [];
    if (proprio.length) return { dias: proprio, origem: 'cliente', cidade: daCidade.length ? daCidade : null };
    return daCidade.length ? { dias: daCidade, origem: 'cidade' } : null;
  }
  // 2x com dias fixos: pares padrão dentro dos dias fixos; senão os próprios dias fixos (ex.: ter + sex)
  function padroes2x(F) {
    if (!F || !F.length) return PADROES_2X;
    const dentro = PADROES_2X.filter(pd => pd.every(w => F.includes(w)));
    if (dentro.length) return dentro;
    const pares = [];
    for (let i = 0; i < F.length; i++) for (let j = i + 1; j < F.length; j++) if (F[j] - F[i] >= 2) pares.push([F[i], F[j]]);
    if (pares.length) return pares;
    if (F.length >= 2) return [[F[0], F[1]]];
    const com = PADROES_2X.filter(pd => pd.includes(F[0]));
    return com.length ? com : [[F[0] > 3 ? F[0] - 3 : F[0], F[0] > 3 ? F[0] : F[0] + 3]];
  }

  // ---------------------------------------------------------------- distâncias
  function haversine(a, b) {
    const R = 6371, toR = Math.PI / 180;
    const dLat = (b[0] - a[0]) * toR, dLng = (b[1] - a[1]) * toR;
    const s = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * toR) * Math.cos(b[0] * toR) * Math.sin(dLng / 2) ** 2;
    return 2 * R * Math.asin(Math.sqrt(s));
  }
  // Tempo de deslocamento (min) a partir da distância: os primeiros 10 km na velocidade urbana,
  // o restante na velocidade de rodovia (parâmetros configuráveis).
  function tempoDesloc(km, p) {
    const vu = (p && p.velUrbana) || 35, vr = (p && p.velRodovia) || 70;
    return (Math.min(km, 10) / vu + Math.max(0, km - 10) / vr) * 60;
  }
  // Estimativa por linha reta × fator de desvio.
  function estimativa(a, b, p) {
    const km = haversine(a, b) * ((p && p.fatorDesvio) || 1.35);
    return [km, tempoDesloc(km, p)];
  }
  const precoComb = (v, p) => (v.combustivel === 'diesel' ? p.precoDiesel : p.precoGasolina);
  const servicoDe = (c, p) => (c.servico !== null && c.servico !== undefined && c.servico !== '' ? Number(c.servico) : p.tempoParada);

  // Atualiza estados salvos por versões anteriores (parâmetros novos, combustível, jornada)
  function migrar(st) {
    const p = st.params, d = PARAMS_PADRAO;
    if (p.precoDiesel === undefined) p.precoDiesel = p.diesel !== undefined ? p.diesel : d.precoDiesel;
    delete p.diesel;
    for (const k of Object.keys(d)) if (p[k] === undefined) p[k] = d[k];
    if (!st.migr2) {
      if (p.Ptime <= 2) p.Ptime = d.Ptime;          // jornada passa a ser praticamente rígida
      st.veiculos.forEach(v => { delete v.jornada; });
      st.clientes.forEach(c => { if (c.origem === 'meuResíduo' && c.servico === 8) c.servico = null; });
      st.migr2 = true;
    }
    if (!st.migr3) {  // otimizador mais robusto: até 5 min do zero e 1 min na reotimização diária
      if (p.tempoCompleto < 300) p.tempoCompleto = 300;
      if (p.tempoDiario < 60) p.tempoDiario = 60;
      st.migr3 = true;
    }
    if (!Array.isArray(p.diasCidade)) p.diasCidade = [];
    if (!st.migr4) {  // Araxá: duas visitas por semana, terça e sexta
      if (!p.diasCidade.some(r => normCidade(r.cidade) === 'araxa')) p.diasCidade.push({ cidade: 'Araxá', dias: [2, 5] });
      st.migr4 = true;
    }
    st.veiculos.forEach(v => {
      if (!v.combustivel) v.combustivel = 'gasolina';
      if (v.motorista === undefined) v.motorista = MOTORISTAS[v.placa] || '';
    });
    return st;
  }

  // Parâmetros de cálculo (valores padrão). Tempo de parada e velocidade calibrados com as coletas de set–out/2026
  // (≈5,7 min por parada e ≈39 km/h entre paradas; ≈1h20 até Araxá), arredondados para o lado conservador.
  // nome do motorista como aparece no meuResíduo (usado só no envio da rota)
  const MOTORISTAS = { CPN3G98: 'FABIANO', RUV0C87: 'SIDINEY' };   // só o primeiro nome: este código é público
  const PARAMS_PADRAO = {
    precoGasolina: 6.39, precoDiesel: 6.29, jornadaH: 7, jornadaAlvoH: 6, Pfolga: 0.5, Pbal: 5, tempoParada: 6, velUrbana: 35, velRodovia: 85, tempoGaragem: 0,
    aviso: 5, penMudancaProx: 8, penMudancaLonge: 1.5, Pcap: 50, Ptime: 50, Pun: 400, Pgap: 4, Patraso: 150, atrasoMax: 5,
    tempoDiario: 60, tempoCompleto: 300, fatorDesvio: 1.35, seed: 7,
  };

  const GARAGEM = { nome: 'Garagem', endereco: 'Av. Hiroschi Aramaki, 230 — Residencial 2000, Uberaba/MG', lat: -19.77139, lng: -47.88806 };

  function estadoInicial(hoje) {
    hoje = hoje || new Date().toISOString().slice(0, 10);
    const ano = Number(hoje.slice(0, 4));
    return {
      versao: 1,
      atualizadoEm: new Date().toISOString(),
      garagem: Object.assign({}, GARAGEM),
      params: {
        hoje, cidadeBase: 'Uberaba', horizonte: 60, sabado: false, ...PARAMS_PADRAO,
      },
      migr2: true, migr3: true,
      // valores provisórios: ajuste capacidade e consumo em "Frota e eventos"
      veiculos: [
        { id: 'v1_CPN3G98', nome: 'CPN3G98', placa: 'CPN3G98', capacidade: 1500, consumo: 8, combustivel: 'gasolina', tipos: ['saude', 'industrial'] },
        { id: 'v2_RUV0C87', nome: 'RUV0C87', placa: 'RUV0C87', capacidade: 1500, consumo: 8, combustivel: 'gasolina', tipos: ['saude', 'industrial'] },
      ],
      clientes: [],
      feriados: feriadosPadrao([ano, ano + 1]),
      indisponibilidades: [],
      avulsas: [],
      confirmados: {},
      plano: null,
    };
  }

  // ---------------------------------------------------------------- calendário
  function calendario(st) {
    const p = st.params;
    const base = normCidade(p.cidadeBase);
    const ferFrota = new Map(), ferCidade = new Map();
    for (const f of st.feriados) {
      const c = normCidade(f.cidade);
      if (!c || c === base) ferFrota.set(f.data, f.nome);
      else { if (!ferCidade.has(c)) ferCidade.set(c, new Map()); ferCidade.get(c).set(f.data, f.nome); }
    }
    function diaUtilFrota(s) { const w = wday(dnum(s)); if (w === 0 || (w === 6 && !p.sabado)) return false; return !ferFrota.has(s); }
    function diaUtilCliente(s, cidade) { if (!diaUtilFrota(s)) return false; const m = ferCidade.get(normCidade(cidade)); return !(m && m.has(s)); }
    function motivo(s) { const w = wday(dnum(s)); if (ferFrota.has(s)) return ferFrota.get(s); if (w === 0) return 'domingo'; if (w === 6 && !p.sabado) return 'sábado'; return ''; }
    return { diaUtilFrota, diaUtilCliente, motivo };
  }

  function ultimoConfirmado(st) {
    const ks = Object.keys(st.confirmados || {}).sort();
    return ks.length ? ks[ks.length - 1] : null;
  }

  // ---------------------------------------------------------------- mês de calendário
  // Mensal: uma coleta em cada mês. Quinzenal: semanas alternadas (semana sim, semana não).
  const POR_CALENDARIO = { quinzenal: true, mensal: true };
  const semanaDe = (n) => n - ((wday(n) + 6) % 7);

  // Quinzenal: as coletas ficam sempre duas semanas de calendário uma da outra, a partir da semana da última coleta.
  function alvosAlternados(c, tol, ini, fim, primeiroUtil) {
    const pu = primeiroUtil === undefined ? ini : primeiroUtil;
    const ult = c.ultimaColeta ? dnum(c.ultimaColeta) : null;
    const comeco = ult === null && c.inicio ? dnum(c.inicio) : null;
    let alvo, tolA;
    if (ult !== null) { alvo = ult + 14; tolA = tol; }
    else if (comeco !== null) { alvo = comeco; tolA = 0; }
    else {
      // sem histórico: metade dos clientes começa uma semana depois, para equilibrar as semanas alternadas
      const soma = String(c.id).split('').reduce((s, ch) => s + ch.charCodeAt(0), 0);
      alvo = ini + 5 + 7 * (soma % 2); tolA = 5;
    }
    let atrasado = false;
    if (alvo + tolA < ini || semanaDe(alvo) + 6 < pu) { alvo = pu; tolA = Math.max(2, tol); atrasado = true; }
    const bloco = (n) => ({ de: semanaDe(n), ate: semanaDe(n) + 6 });
    const alvos = [];
    if (alvo <= fim) alvos.push({ alvo, tol: tolA, atrasado, per: bloco(alvo) });
    for (let n = alvo + 14; n <= fim; n += 14) alvos.push({ alvo: n, tol, atrasado: false, per: bloco(n) });
    return alvos;
  }

  // Avulsa pendente (quinzenal, bimestral, trimestral, semestral): ela ocupa o lugar da coleta programada mais próxima
  // e o ciclo continua a partir dela. Se a mais próxima for a de depois do horizonte, nada sai do plano agora
  // (o ciclo é recalculado quando a avulsa for confirmada).
  function substituirMaisProxima(alvos, pend, I, tol, fim, porSemana) {
    for (const x of pend.slice().sort((a, b) => a.ns[0] - b.ns[0])) {
      if (x.bloco) continue;
      const n0 = x.ns[0];
      let i = -1, melhor = Infinity;
      alvos.forEach((a, k) => { if (a.sub) return; const dd = Math.abs(a.alvo - n0); if (dd < melhor) { melhor = dd; i = k; } });
      if (i >= 0 && Math.abs(alvos[alvos.length - 1].alvo + I - n0) < melhor) i = -1;
      if (i < 0) continue;
      x.subAlvo = Math.round(alvos[i].alvo);
      const bloco = (n) => (porSemana ? { de: semanaDe(n), ate: semanaDe(n) + 6 } : null);
      x.bloco = porSemana ? [semanaDe(n0), Math.min(semanaDe(n0) + 6, fim)] : [x.ns[0], x.ns[x.ns.length - 1]];
      const novos = [{ alvo: n0, tol, atrasado: false, per: bloco(n0), sub: x }];
      for (let n = n0 + I; n <= fim; n += I) novos.push({ alvo: n, tol, atrasado: false, per: bloco(n) });
      alvos = alvos.slice(0, i).concat(novos);
    }
    return alvos;
  }

  // 2x por semana: dias do par em cada semana. Se o dia não for útil (feriado), usa outro dia útil da mesma semana,
  // de preferência sem encostar na outra coleta e o mais perto possível do dia original.
  // Assim ficam duas coletas sempre que a semana tiver ao menos dois dias úteis.
  function diasPadrao2x(pad, ini, fim, util, sabado) {
    const out = [];
    const menor = (a, b) => { for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] < b[i]; return false; };
    for (let seg = semanaDe(ini); seg <= fim; seg += 7) {
      const ultimo = Math.min(seg + 4 + (sabado ? 1 : 0), fim);
      const orig = pad.map(wd => seg + wd - 1);
      const alvos = orig.filter(n => n >= ini && n <= fim);    // dias do par que ainda cabem no horizonte
      if (!alvos.length) continue;
      const livres = [];
      for (let x = Math.max(seg, ini); x <= ultimo; x++) if (util(x)) livres.push(x);
      // compara todas as combinações: mantém os dias originais úteis, evita dias seguidos e desloca o mínimo
      const fora = orig.filter(n => n < ini);                  // dia do par que já passou nesta semana
      let melhor = null, chaveMelhor = null;
      const avaliar = (sel) => {
        const mantidos = sel.filter(n => alvos.includes(n)).length;
        const todos = sel.concat(fora).sort((a, b) => a - b);
        let seguidos = 0; for (let i = 1; i < todos.length; i++) if (todos[i] - todos[i - 1] === 1) seguidos++;
        const desloc = sel.reduce((s, n, i) => s + Math.abs(n - alvos[i]), 0);
        const antes = sel.reduce((s, n, i) => s + (n < alvos[i] ? 1 : 0), 0);
        const chave = [-sel.length, -mantidos, seguidos, desloc, antes];
        if (!chaveMelhor || menor(chave, chaveMelhor)) { melhor = sel; chaveMelhor = chave; }
      };
      if (alvos.length === 2) {
        for (let i = 0; i < livres.length; i++) for (let j = i + 1; j < livres.length; j++) avaliar([livres[i], livres[j]]);
      }
      if (!melhor) livres.forEach(x => avaliar([x]));
      if (melhor) out.push(...melhor);
    }
    return out.sort((a, b) => a - b);
  }

  function periodosCalendario(ini, fim) {
    const out = [];
    const d0 = new Date(ini * MS_DIA);
    for (let y = d0.getUTCFullYear(), m = d0.getUTCMonth(); ; m++) {
      const mes = Math.round(Date.UTC(y, m, 1) / MS_DIA);
      if (mes > fim) break;
      const ultimo = Math.round(Date.UTC(y, m + 1, 0) / MS_DIA);
      const dias = ultimo - mes + 1;
      out.push({ de: mes, ate: ultimo, mes, dias });
    }
    return out;
  }

  // Mensal: mantém o dia habitual do cliente. O mês em que a última coleta já ocorreu fica atendido e não recebe outra.
  function alvosPorCalendario(c, tol, ini, fim, primeiroUtil) {
    if (c.freq === 'quinzenal') return alvosAlternados(c, tol, ini, fim, primeiroUtil);
    const ult = c.ultimaColeta ? dnum(c.ultimaColeta) : null;
    const comeco = ult === null && c.inicio ? dnum(c.inicio) : null;
    const ref = ult !== null ? ult : (comeco !== null ? comeco : ini + 5);
    const diaRef = new Date(ref * MS_DIA).getUTCDate();
    const alvos = [];
    for (const per of periodosCalendario(ini, fim)) {
      if (per.ate < ini) continue;
      if (ult !== null && ult >= per.de && ult <= per.ate) continue;
      if (ult === null && per.ate < ref) continue;
      const dia = Math.min(diaRef, per.dias);
      let alvo = per.mes + dia - 1, tolA = tol, atrasado = false;
      if (ult === null && ref >= per.de && ref <= per.ate) { alvo = ref; tolA = comeco !== null ? 0 : 5; }
      if (alvo > fim) continue;
      if (alvo + tolA < ini) { alvo = ini; tolA = Math.max(2, tol); atrasado = true; }
      alvos.push({ alvo, tol: tolA, atrasado, per });
    }
    return alvos;
  }

  // Semana, quinzena ou mês a que uma data pertence (null para as demais frequências).
  const SUBSTITUI_AVULSA = { semanal: true, quinzenal: true, mensal: true };
  function periodoDe(freq, n) {
    if (!SUBSTITUI_AVULSA[freq]) return null;
    if (freq === 'semanal' || freq === 'quinzenal') { const de = semanaDe(n); return { de, ate: de + 6 }; }
    return periodosCalendario(n, n).find(p => n >= p.de && n <= p.ate);
  }

  // ---------------------------------------------------------------- montagem do problema
  function montarProblema(st, matriz) {
    const p = st.params;
    const cal = calendario(st);
    const hojeN = dnum(p.hoje);
    const uc = ultimoConfirmado(st);
    const ini = Math.max(hojeN, uc ? dnum(uc) : -1) + 1;
    const fim = ini + p.horizonte - 1;
    const dias = [];
    for (let n = ini; n <= fim; n++) if (cal.diaUtilFrota(dstr(n))) dias.push(dstr(n));
    const idxDia = new Map(dias.map((s, i) => [s, i]));
    const D = dias.length;

    const clientes = st.clientes.filter(c => c.ativo && temCoord(c));
    const ids = ['__garagem__'].concat(clientes.map(c => c.id));
    const coords = [[st.garagem.lat, st.garagem.lng]].concat(clientes.map(c => [c.lat, c.lng]));
    const n = ids.length;
    const dist = new Float64Array(n * n), time = new Float64Array(n * n);
    let fonte = 'estimativa', faltantes = 0;
    const mIdx = matriz && matriz.ids ? new Map(matriz.ids.map((x, i) => [x, i])) : null;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      let ok = false;
      if (mIdx) {
        const a = mIdx.get(ids[i]), b = mIdx.get(ids[j]);
        if (a !== undefined && b !== undefined && matriz.coords[a][0] === coords[i][0] && matriz.coords[a][1] === coords[i][1]
          && matriz.coords[b][0] === coords[j][0] && matriz.coords[b][1] === coords[j][1]) {
          const k = a * matriz.ids.length + b;
          const dv = matriz.dist[k];
          if (dv >= 0) { dist[i * n + j] = dv; time[i * n + j] = tempoDesloc(dv, p); ok = true; }
        }
      }
      if (!ok) { const e = estimativa(coords[i], coords[j], p); dist[i * n + j] = e[0]; time[i * n + j] = e[1]; faltantes++; }
    }
    if (mIdx) fonte = faltantes === 0 ? 'ruas' : 'misto';

    const V = st.veiculos.length;
    const vehicles = st.veiculos.map(v => ({ capacity: v.capacidade, costPerKm: precoComb(v, p) / v.consumo, maxMin: p.jornadaH * 60, softMin: Math.min(p.jornadaAlvoH || p.jornadaH, p.jornadaH) * 60, baseMin: Number(p.tempoGaragem) || 0 }));
    const avail = new Uint8Array(D * V);
    for (let d = 0; d < D; d++) for (let v = 0; v < V; v++) {
      const vid = st.veiculos[v].id;
      const fora = st.indisponibilidades.some(x => x.veiculoId === vid && dias[d] >= x.de && dias[d] <= x.ate);
      avail[d * V + v] = fora ? 0 : 1;
    }
    const dayNum = new Int32Array(dias.map(dnum));

    // índice do plano anterior: cliente -> [{dia, v, ord}]
    const prevIdx = new Map();
    if (st.plano && st.plano.dias) {
      for (const [dia, rotas] of Object.entries(st.plano.dias)) {
        if (!idxDia.has(dia)) continue;
        rotas.forEach((rt) => {
          const v = st.veiculos.findIndex(x => x.id === rt.veiculoId);
          rt.clientes.forEach((cid, ord) => {
            if (!prevIdx.has(cid)) prevIdx.set(cid, []);
            prevIdx.get(cid).push({ dia, d: idxDia.get(dia), v, ord });
          });
        });
      }
    }

    // Balanceamento por horas. Trava: uma rota de jornada cheia custa no máximo Pbal × jornada², então esse valor é somado
    // às penalidades de coleta não programada e de atraso. Assim o equilíbrio nunca compensa perder ou atrasar uma coleta.
    const Pbal = Math.min(10, Math.max(0, Number(p.Pbal) || 0));
    const trava = Pbal * p.jornadaH * p.jornadaH;
    const Pun = p.Pun + trava, Patraso = p.Patraso + trava;

    const tasks = [], meta = [];
    const aviso = p.aviso;
    const locOf = new Map(clientes.map((c, i) => [c.id, i + 1]));
    function mudPen(d) { return d < aviso ? p.penMudancaProx : p.penMudancaLonge; }

    // coletas avulsas pendentes: dias úteis possíveis de cada uma
    const pendentes = new Map();
    for (const av of st.avulsas || []) {
      if (av.status === 'feita') continue;
      const c = st.clientes.find(x => x.id === av.clienteId);
      if (!c || !locOf.has(c.id)) continue;
      const util = (n) => { const s = dstr(n); return cal.diaUtilCliente(s, c.cidade) && idxDia.has(s); };
      let ns = [];
      for (let x = Math.max(dnum(av.de), ini); x <= Math.min(dnum(av.ate), fim); x++) if (util(x)) ns.push(x);
      if (!ns.length && dnum(av.ate) < ini) {       // prazo já vencido: primeiro dia útil possível
        const d = dias.find(s => cal.diaUtilCliente(s, c.cidade));
        if (d) ns = [dnum(d)];
      }
      if (!ns.length) continue;                     // janela sem dia útil dentro do horizonte
      if (!pendentes.has(c.id)) pendentes.set(c.id, []);
      pendentes.get(c.id).push({ av, c, ns, bloco: null });
    }

    for (const c of clientes) {
      const loc = locOf.get(c.id);
      const allowedV = st.veiculos.map(v => (v.tipos || []).includes(c.tipo) ? 1 : 0);
      if (!allowedV.some(Boolean)) continue;
      const okDia = (s) => cal.diaUtilCliente(s, c.cidade);
      const prev = prevIdx.get(c.id) || [];
      const f = FREQ[c.freq];
      if (!f) continue;
      const fixo = diasFixosDe(c, p);
      const F = fixo ? fixo.dias : null;
      const permitido = (n) => !F || F.includes(wday(n));
      if (c.freq === 'diario') {
        let ds = dias.map((s, i) => [s, i]).filter(([s]) => okDia(s)).map(x => x[1]);
        // avulsa: substitui a coleta diária daquele dia
        for (const x of pendentes.get(c.id) || []) {
          if (x.bloco) continue;
          x.bloco = [x.ns[0], x.ns[0]]; x.subAlvo = x.ns[0];
          ds = ds.filter(d => d !== idxDia.get(dstr(x.ns[0])));
        }
        if (!ds.length) continue;
        const init = prev.length ? { opt: 0, v: ds.map(d => { const x = prev.find(y => y.d === d); return x ? x.v : -1; }), ord: ds.map(d => { const x = prev.find(y => y.d === d); return x ? x.ord : 0; }) } : null;
        tasks.push({ loc, dem: c.kg, svc: servicoDe(c, p), options: [ds], allowedV, prevOpt: -1, changePen: 0, chainPrev: -1, chainNext: -1, gapMin: 0, gapMax: 1e9, targetOpt: 0, init });
        meta.push({ clienteId: c.id, tipo: 'diario' });
        continue;
      }
      if (c.freq === '2x') {
        // avulsa: substitui a coleta mais próxima da mesma semana (a semana continua com duas coletas)
        const avs2x = (pendentes.get(c.id) || []).filter(x => !x.bloco);
        avs2x.forEach(x => { const de = semanaDe(x.ns[0]); x.bloco = [de, Math.min(de + 6, fim)]; x.subAlvo = x.ns[0]; });
        const util = (n) => okDia(dstr(n)) && idxDia.has(dstr(n));
        const opts = [];
        for (const pad of padroes2x(F)) {
          let set = diasPadrao2x(pad, ini, fim, util, p.sabado);
          for (const x of avs2x) {
            const daSemana = set.filter(n => n >= x.bloco[0] && n <= x.bloco[1]);
            if (!daSemana.length) continue;
            const tirar = daSemana.reduce((m, n) => (Math.abs(n - x.ns[0]) < Math.abs(m - x.ns[0]) ? n : m));
            set = set.filter(n => n !== tirar);
          }
          opts.push(set.map(n => idxDia.get(dstr(n))));
        }
        const optsNE = opts.filter(o => o.length);
        if (!optsNE.length) continue;
        // opção do plano anterior: a que mais coincide
        let prevOpt = -1, init = null;
        if (prev.length) {
          const sc = optsNE.map(o => o.filter(d => prev.some(x => x.d === d)).length);
          let bi = 0; sc.forEach((s, i) => { if (s > sc[bi]) bi = i; });
          if (sc[bi] > 0) {
            prevOpt = bi;
            init = {
              opt: bi,
              v: optsNE[bi].map(d => { const x = prev.find(y => y.d === d); return x ? x.v : -1; }),
              ord: optsNE[bi].map(d => { const x = prev.find(y => y.d === d); return x ? x.ord : 0; }),
            };
          }
        }
        tasks.push({ loc, dem: c.kg, svc: servicoDe(c, p), options: optsNE, allowedV, prevOpt, changePen: p.penMudancaProx * 3,
          chainPrev: -1, chainNext: -1, gapMin: 0, gapMax: 1e9, targetOpt: 0, init });
        meta.push({ clienteId: c.id, tipo: '2x' });
        continue;
      }
      if (!f.intervalo) continue; // conforme necessidade: só via coleta avulsa
      const I = f.intervalo, tol = (c.tol !== null && c.tol !== undefined && c.tol !== '') ? Number(c.tol) : f.tol;
      // âncora
      let alvos = [];
      if (POR_CALENDARIO[c.freq]) {
        const primeiro = dias.find(okDia);
        alvos = alvosPorCalendario(c, tol, ini, fim, primeiro ? dnum(primeiro) : ini);
        if (c.freq === 'quinzenal' && pendentes.has(c.id)) alvos = substituirMaisProxima(alvos, pendentes.get(c.id), 14, tol, fim, true);
      } else if (c.ultimaColeta) {
        let anc = dnum(c.ultimaColeta);
        if (anc + I + tol < ini) anc = ini - I; // atrasado: primeira coleta já no 1º dia
        for (let k = 1; anc + k * I <= fim; k++) alvos.push({ alvo: anc + k * I, tol: k === 1 && anc === ini - I ? Math.max(2, tol) : tol, atrasado: k === 1 && anc === ini - I });
      } else if (c.inicio) {
        const anc = dnum(c.inicio);
        for (let k = 0; anc + k * I <= fim; k++) alvos.push({ alvo: anc + k * I, tol: k === 0 ? 0 : tol });
      } else {
        // sem histórico: primeira coleta nos próximos dias, livre dentro de um intervalo
        for (let k = 0; ini + k * I <= fim; k++) alvos.push({ alvo: ini + Math.min(I, 10) / 2 + k * I, tol: k === 0 ? Math.ceil(Math.min(I, 10) / 2) : tol });
      }
      const semanal = c.freq === 'semanal';
      if (!POR_CALENDARIO[c.freq] && !semanal && pendentes.has(c.id)) alvos = substituirMaisProxima(alvos, pendentes.get(c.id), I, tol, fim, false);
      let prevTask = -1, alvoAnterior = null;
      const usadosPrev = new Set();
      for (const a of alvos) {
        if (a.sub) { prevTask = -1; alvoAnterior = null; continue; }   // quinzenal: a avulsa ocupa este lugar
        const alvo = Math.round(a.alvo);
        let lo = Math.max(alvo - a.tol, ini), hi = Math.min(alvo + a.tol, fim);
        // Semanal: no máximo uma coleta por semana. Quinzenal e mensal: uma por período do mês.
        // Todas as datas possíveis ficam dentro do período da data-alvo.
        const segAlvo = alvo - ((wday(alvo) + 6) % 7);
        const inicioBloco = a.per ? a.per.de : segAlvo;
        const fimBloco = Math.min(a.per ? a.per.ate : segAlvo + 6, fim);
        const limitado = semanal || !!a.per;
        if (limitado) {
          // Avulsa no mesmo período: ela substitui a coleta programada, e fica uma coleta só.
          const sub = (pendentes.get(c.id) || []).find(x => !x.bloco && x.ns.some(n => n >= inicioBloco && n <= fimBloco));
          if (sub) { sub.bloco = [inicioBloco, fimBloco]; sub.subAlvo = alvo; prevTask = -1; alvoAnterior = null; continue; }
          lo = Math.max(lo, inicioBloco); hi = Math.min(hi, fimBloco);
        }
        let ds = [];
        const coletar = () => { ds = []; for (let x = lo; x <= hi; x++) { const s = dstr(x); if (okDia(s) && idxDia.has(s)) ds.push(idxDia.get(s)); } };
        // Dias fixos: só os dias da semana combinados, perto da data-alvo e dentro do período.
        // Se nenhum deles for útil (feriado), segue a regra normal e usa outro dia útil do período.
        let noDiaFixo = false;
        // fim do horizonte: o dia fixo do período fica depois do último dia planejado → a coleta entra na próxima otimização
        if (F && limitado) {
          const fimReal = a.per ? a.per.ate : segAlvo + 6;
          let dentro = false, depois = false;
          for (let x = Math.max(inicioBloco, ini); x <= fimReal; x++) {
            if (!F.includes(wday(x)) || !cal.diaUtilFrota(dstr(x))) continue;
            if (x <= fim) dentro = true; else depois = true;
          }
          if (!dentro && depois) continue;
        }
        // Dia fixo do cliente em feriado: tenta antes os dias da cidade (ex.: Araxá terça → sexta), sem viagem extra.
        for (const G of F ? [F, fixo.cidade].filter(Boolean) : []) {
          if (noDiaFixo) break;
          const W = Math.max(a.tol, 3);
          const de = limitado ? Math.max(inicioBloco, ini) : Math.max(alvo - W - 7, ini);
          const ate = limitado ? fimBloco : Math.min(alvo + W + 7, fim);
          const cand = [];
          for (let x = de; x <= ate; x++) { const s = dstr(x); if (G.includes(wday(x)) && okDia(s) && idxDia.has(s)) cand.push(x); }
          let sel = cand.filter(x => Math.abs(x - alvo) <= W);
          if (!sel.length && cand.length) {
            const dmin = Math.min(...cand.map(x => Math.abs(x - alvo)));
            sel = cand.filter(x => Math.abs(x - alvo) === dmin).slice(0, 1);
          }
          if (sel.length) { ds = sel.map(x => idxDia.get(dstr(x))); lo = sel[0]; hi = sel[sel.length - 1]; noDiaFixo = true; }
        }
        if (!noDiaFixo) coletar();
        if (noDiaFixo) { /* dia fixo encontrado */ } else if (limitado) {
          // sem dia útil na tolerância (feriados): usa o dia útil mais próximo do mesmo período
          for (let k = 1; !ds.length && k <= 31; k++) {
            for (const x of [alvo - k, alvo + k]) {
              if (x < Math.max(inicioBloco, ini) || x > fimBloco) continue;
              const s = dstr(x);
              if (okDia(s) && idxDia.has(s)) { ds.push(idxDia.get(s)); hi = x; }
            }
          }
        } else {
          for (let ext = 0; !ds.length && ext < 4; ext++) { hi = Math.min(hi + 1, fim); if (ext >= 1) lo = Math.max(lo - 1, ini); coletar(); }
        }
        if (!ds.length) continue;
        // opções de atraso (só usadas se necessário, ex.: veículo parado), com penalidade por dia útil.
        // O atraso não passa do período; se não couber, a coleta fica não alocada e a do período seguinte faz o atendimento.
        const optPen = ds.map(() => 0);
        let extra = 0;
        const limiteAtraso = limitado ? fimBloco : fim;
        // Mês e quinzena: como último recurso aceita qualquer dia útil do período, sempre mais barato que perder a coleta.
        const penFora = (n) => (a.per ? Math.min(n * Patraso, Pun * 0.75 + n) : n * Patraso);
        const maxExtra = a.per ? Infinity : (p.atrasoMax || 0);
        for (let x = hi + 1; x <= limiteAtraso && extra < maxExtra; x++) {
          const s = dstr(x);
          if (okDia(s) && idxDia.has(s)) { extra++; ds.push(idxDia.get(s)); optPen.push(penFora(extra)); }
        }
        if (a.per) {
          let antes = 0;
          for (let x = lo - 1; x >= Math.max(inicioBloco, ini); x--) {
            const s = dstr(x);
            if (!okDia(s) || !idxDia.has(s) || ds.includes(idxDia.get(s))) continue;
            antes++; ds.unshift(idxDia.get(s)); optPen.unshift(penFora(antes));
          }
          extra += antes;
        }
        let targetOpt = 0, bd = 1e9;
        ds.forEach((d, i) => { const dd = Math.abs(dayNum[d] - alvo); if (dd < bd) { bd = dd; targetOpt = i; } });
        // plano anterior
        let prevOpt = -1, init = null;
        let bp = null, bpd = 1e9;
        for (const x of prev) {
          if (usadosPrev.has(x)) continue;
          const i = ds.indexOf(x.d);
          if (i < 0) continue;
          const dd = Math.abs(dayNum[x.d] - alvo);
          if (dd < bpd) { bpd = dd; bp = x; }
        }
        if (bp) { usadosPrev.add(bp); prevOpt = ds.indexOf(bp.d); init = { opt: prevOpt, v: [bp.v], ord: [bp.ord] }; }
        const ti = tasks.length;
        // no calendário o intervalo esperado é a distância real entre as datas-alvo (28 a 31 dias no mês, por exemplo)
        const sep = a.per && alvoAnterior !== null ? alvo - alvoAnterior : I;
        tasks.push({ loc, dem: c.kg, svc: servicoDe(c, p), options: ds.map(d => [d]), allowedV, prevOpt,
          changePen: prevOpt >= 0 ? mudPen(ds[prevOpt]) : 0, chainPrev: prevTask, chainNext: -1,
          gapMin: sep - tol, gapMax: sep + tol, targetOpt, init, optPen: extra ? optPen : null });
        if (prevTask >= 0) tasks[prevTask].chainNext = ti;
        prevTask = ti;
        alvoAnterior = alvo;
        meta.push({ clienteId: c.id, tipo: 'periodica', alvo: dstr(alvo), atrasado: !!a.atrasado });
      }
    }

    // coletas avulsas (conforme necessidade / extras)
    for (const { av, c, ns, bloco, subAlvo } of [].concat(...pendentes.values())) {
      const ds = ns.filter(n => !bloco || (n >= bloco[0] && n <= bloco[1])).map(n => idxDia.get(dstr(n)));
      const prev = (prevIdx.get(c.id) || []).find(x => ds.includes(x.d));
      const prevOpt = prev ? ds.indexOf(prev.d) : -1;
      tasks.push({ loc: locOf.get(c.id), dem: Number(av.kg || c.kg), svc: servicoDe(c, p), options: ds.map(d => [d]), allowedV: st.veiculos.map(v => (v.tipos || []).includes(c.tipo) ? 1 : 0),
        prevOpt, changePen: prevOpt >= 0 ? mudPen(ds[prevOpt]) : 0, chainPrev: -1, chainNext: -1, gapMin: 0, gapMax: 1e9, targetOpt: 0,
        init: prev ? { opt: prevOpt, v: [prev.v], ord: [prev.ord] } : null });
      meta.push({ clienteId: c.id, tipo: 'avulsa', avulsaId: av.id, substitui: subAlvo !== undefined ? dstr(subAlvo) : null });
    }

    const P = {
      n, dist, time, D, V, vehicles, avail, tasks, dayNum, coords, depot: coords[0],
      params: { Pcap: p.Pcap, Ptime: p.Ptime, Pfolga: p.Pfolga, Pbal, Pun, Pgap: p.Pgap, timeLimitMs: 1000 * p.tempoDiario, seed: p.seed },
    };
    return { P, dias, ids, meta, fonte, faltantes, clientes, locOf };
  }

  // Converte o resultado do otimizador em plano (por data e veículo)
  function aplicarResultado(st, prob, res) {
    const { dias, ids, meta, P } = prob;
    const planoDias = {};
    const vistosDia = new Map();
    for (const r of res.routes) {
      const dia = dias[r.d];
      if (!planoDias[dia]) planoDias[dia] = st.veiculos.map(v => ({ veiculoId: v.id, clientes: [], km: 0, min: 0, kg: 0, combustivel: 0 }));
      // o mesmo cliente nunca entra duas vezes no mesmo dia (ex.: avulsa de cliente 2x por semana)
      const vistos = vistosDia.get(dia) || new Set();
      vistosDia.set(dia, vistos);
      const clientes = [];
      let min = r.min, kg = r.load;
      for (const t of r.tasks) {
        const cid = ids[P.tasks[t].loc];
        if (vistos.has(cid)) { min -= P.tasks[t].svc; kg -= P.tasks[t].dem; continue; }
        vistos.add(cid); clientes.push(cid);
      }
      planoDias[dia][r.v] = { veiculoId: st.veiculos[r.v].id, clientes, km: r.km, min, kg, combustivel: r.fuel, extraMin: r.overMin, extraKg: r.overKg };
    }
    // uso dos veículos: dias em que um deles ficou parado podendo rodar e horas previstas de cada um
    const usados = new Array(dias.length).fill(0), livres = new Array(dias.length).fill(0), horas = new Array(P.V).fill(0);
    for (const r of res.routes) { if (r.tasks.length) usados[r.d]++; if (P.avail[r.d * P.V + r.v]) livres[r.d]++; horas[r.v] += r.min / 60; }
    const uso = { parcial: usados.filter((u, d) => u < livres[d]).length, horas: st.veiculos.map((v, i) => ({ nome: v.nome, h: horas[i] })) };
    const naoAlocadas = res.unassigned.map(t => ({ clienteId: meta[t].clienteId, janela: [dias[P.tasks[t].options[0][0]], dias[P.tasks[t].options[P.tasks[t].options.length - 1][0]]], tipo: meta[t].tipo }));
    st.plano = {
      geradoEm: new Date().toISOString(), primeiroDia: dias[0], ultimoDia: dias[dias.length - 1], dias: planoDias, naoAlocadas,
      resumo: {
        km: res.km, combustivel: res.fuel, litros: res.routes.reduce((s, r) => s + r.km / st.veiculos[r.v].consumo, 0),
        extraMin: res.overMin, extraKg: res.overKg,
        rotasAcimaAlvo: res.routes.filter(r => r.acimaAlvo > 1).length, rotasUsadas: res.routes.filter(r => r.tasks.length).length, mudancas: res.changed.length, intervalosFora: res.gapIssues.length, atrasadas: (res.late || []).length,
        perdidas: res.lostVisits, visitas: res.routes.reduce((s, r) => s + r.tasks.length, 0), custo: res.cost,
        referencia: res.baseline || null, fonteDistancias: prob.fonte, nDias: dias.length, uso,
      },
      stats: res.stats,
    };
    return st.plano;
  }

  function temCoord(c) { return c && c.lat !== null && c.lng !== null && c.lat !== '' && isFinite(c.lat) && isFinite(c.lng) && Math.abs(c.lat) > 0.01; }

  // Matriz garagem + lista de clientes (para o histórico de rotas reais)
  function matrizIds(st, matriz, idsCli) {
    const mapa = new Map(st.clientes.map(c => [c.id, c]));
    const ids = ['__garagem__'].concat(idsCli);
    const coords = [[st.garagem.lat, st.garagem.lng]].concat(idsCli.map(i => [mapa.get(i).lat, mapa.get(i).lng]));
    const n = ids.length, dist = new Float64Array(n * n), time = new Float64Array(n * n);
    const mIdx = matriz && matriz.ids ? new Map(matriz.ids.map((x, i) => [x, i])) : null;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      if (i === j) continue;
      if (mIdx) {
        const a = mIdx.get(ids[i]), b = mIdx.get(ids[j]);
        if (a !== undefined && b !== undefined) { const k = a * matriz.ids.length + b; if (matriz.dist[k] >= 0) { dist[i * n + j] = matriz.dist[k]; time[i * n + j] = tempoDesloc(matriz.dist[k], st.params); continue; } }
      }
      const e = estimativa(coords[i], coords[j], st.params); dist[i * n + j] = e[0]; time[i * n + j] = e[1];
    }
    return { n, dist, time, coords };
  }

  // Descrição da rota no meuResíduo: cidade e dia; com várias cidades, a que tem mais clientes vem primeiro.
  function descricaoRota(cidades, data) {
    const cont = new Map();
    cidades.forEach(c => {
      const nome = String(c || '').trim();
      if (!nome) return;
      const k = nome.normalize('NFD').replace(/[̀-ͯ]/g, '').toUpperCase();
      if (cont.has(k)) cont.get(k).n++; else cont.set(k, { nome, n: 1 });
    });
    const nomes = [...cont.values()].sort((a, b) => b.n - a.n).map(e => e.nome);
    return (nomes.length ? nomes.join(' / ') + ' - ' : '') + data;
  }

  const api = { PARAMS_PADRAO, MOTORISTAS, descricaoRota, diasFixosDe, padroes2x, normCidade, POR_CALENDARIO, alvosPorCalendario, periodoDe, diasPadrao2x, migrar, tempoDesloc, precoComb, servicoDe, temCoord, matrizIds, dnum, dstr, wday, fmtCurto, fmtData, DIAS_SEM, FREQ, PADROES_2X, feriadosPadrao, haversine, estimativa, estadoInicial, calendario, montarProblema, aplicarResultado, ultimoConfirmado, GARAGEM };
  root.Modelo = api;
  if (typeof module !== 'undefined') module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
