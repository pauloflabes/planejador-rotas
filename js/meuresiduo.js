/*
 * Leitura do meuResíduo: rotas realizadas e clientes, pela função "meuresiduo" do Supabase (só consulta).
 * As funções daqui só alteram o estado recebido; a tela fica no app.js.
 */
(function (root) {
  'use strict';
  const M = root.Modelo;
  const DIAS_INICIAL = 91, DIAS_RELER = 7;   // 3 meses no primeiro acesso; depois relê 7 dias, para pegar correções tardias
  const norm = (s) => root.Importar.norm(s);
  const mais = (d, n) => M.dstr(M.dnum(d) + n);

  function dados(st) {
    if (!st.mr) st.mr = {};
    const d = st.mr;
    if (!d.avisos) d.avisos = [];
    if (!d.ignorados) d.ignorados = {};
    if (!d.vistos) d.vistos = {};      // último cadastro visto no meuResíduo, por cliente
    if (!d.atend) d.atend = {};        // última visita por veículo do planejador e por outros veículos
    return d;
  }

  function periodo(st, hoje) {
    const ate = mais(hoje, -1), u = st.mr && st.mr.ate;
    const inicial = mais(hoje, -DIAS_INICIAL);
    const de = u ? mais(u, 1 - DIAS_RELER) : inicial;
    return { de: de < inicial ? inicial : (de > ate ? ate : de), ate };
  }

  async function baixar(chamar, per, aoProgresso) {
    const tudo = async (corpo, nome) => {
      const out = [];
      for (let p = 1, k = 0; p && k < 200; k++) {
        const r = await chamar(Object.assign({ pagina: p }, corpo));
        out.push(...r.itens); p = r.proxima;
        if (aoProgresso) aoProgresso(`${out.length} ${nome} lidos do meuResíduo…`);
      }
      return out;
    };
    const clientes = await tudo({ op: 'clientes' }, 'clientes');
    const visitas = await tudo({ op: 'visitas', de: per.de, ate: per.ate }, 'registros de visita');
    return { clientes, visitas };
  }

  // Coletado ou "Não gerou resíduos" = visita feita. "Fechada" (ou outro motivo, sem coleta) = não feita.
  const feita = (v) => v.finalizada && (v.coletas > 0 || /nao gerou/.test(norm(v.motivo)));
  // Dia da visita: o da finalização, sem sair do período da rota (rota encerrada depois no escritório)
  function diaVisita(v) {
    let d = v.fim ? String(v.fim).slice(0, 10) : v.rotaDe;
    if (d && v.rotaAte && d > v.rotaAte) d = v.rotaAte;
    if (d && v.rotaDe && d < v.rotaDe) d = v.rotaDe;
    return d;
  }
  const placaDe = (v) => String(v.placa || v.nome || '').replace(/[^A-Za-z0-9]/g, '').toUpperCase();

  // ------------------------------------------------------------------ rotas realizadas
  function aplicarVisitas(st, visitas, per) {
    const d = dados(st);
    const veic = new Map(st.veiculos.map(v => [placaDe(v), v.id]));
    const cli = new Map(st.clientes.map(c => [c.id, c]));
    const res = { visitas: 0, feitas: 0, naoFeitas: [], foraVeiculo: {}, rotas: 0, corrigidos: 0, semRegistro: [] };
    const unicas = new Map();
    for (const v of visitas) if (v.finalizada && diaVisita(v)) unicas.set(v.rota + '/' + v.cliente, v);

    const feitasCli = new Map();          // cliente -> datas feitas
    const porDia = new Map();             // dia -> { feitas:Set, nao:Map(cliente->motivo), rotas:Map(rota->{veic,n,ok}) }
    const seq = new Map();                // dia|placa -> visitas
    for (const v of unicas.values()) {
      const dia = diaVisita(v), nosso = veic.has(v.placa), at = d.atend[v.cliente] || (d.atend[v.cliente] = {});
      if (!nosso) {
        res.foraVeiculo[v.placa || '?'] = (res.foraVeiculo[v.placa || '?'] || 0) + 1;
        if (v.placa && (!at.fora || at.fora < dia)) { at.fora = dia; at.placa = v.placa || '?'; }
        continue;
      }
      if (!at.nosso || at.nosso < dia) at.nosso = dia;
      res.visitas++;
      if (!porDia.has(dia)) porDia.set(dia, { feitas: new Set(), nao: new Map(), rotas: new Map() });
      const pd = porDia.get(dia);
      if (!pd.rotas.has(v.rota)) pd.rotas.set(v.rota, { veic: veic.get(v.placa), n: 0, esperado: v.rotaVisitas, fim: v.rotaFinalizada });
      pd.rotas.get(v.rota).n++;
      const ks = dia + '|' + v.placa;
      if (!seq.has(ks)) seq.set(ks, []);
      seq.get(ks).push(v);
      if (feita(v)) {
        res.feitas++; pd.feitas.add(v.cliente);
        if (!feitasCli.has(v.cliente)) feitasCli.set(v.cliente, []);
        feitasCli.get(v.cliente).push({ dia, kg: v.kg });
      } else pd.nao.set(v.cliente, v.motivo || 'sem coleta e sem motivo');
    }
    for (const pd of porDia.values()) for (const id of pd.feitas) pd.nao.delete(id);   // voltou no mesmo dia e coletou

    // Dias confirmados no planejador: separa o que não foi feito. Só conclui "não feita" se houver motivo registrado,
    // ou se a rota do veículo estiver encerrada e completa; senão, mantém a confirmação e avisa.
    const invalidas = new Map();          // cliente -> Set(dias confirmados que não aconteceram)
    for (const [dia, cf] of Object.entries(st.confirmados || {})) {
      if (dia < per.de || dia > per.ate) continue;
      const pd = porDia.get(dia);
      const nao = {}, sem = [];
      for (const r of cf.rotas) {
        const rs = pd ? [...pd.rotas.values()].filter(x => x.veic === r.veiculoId) : [];
        const completa = rs.length > 0 && rs.every(x => x.fim && x.n >= x.esperado);
        for (const id of r.clientes) {
          if (pd && pd.feitas.has(id)) continue;
          if (pd && pd.nao.has(id)) nao[id] = pd.nao.get(id);
          else if (completa) nao[id] = 'não visitado';
          else sem.push(id);
        }
      }
      cf.real = { nao, sem };
      for (const id of Object.keys(nao)) { if (!invalidas.has(id)) invalidas.set(id, new Set()); invalidas.get(id).add(dia); }
      sem.forEach(id => res.semRegistro.push({ dia, id }));
    }
    for (const [dia, pd] of porDia) for (const [id, motivo] of pd.nao) res.naoFeitas.push({ dia, id, motivo });
    for (const [id, ds] of invalidas) for (const dia of ds) if (!(porDia.get(dia) && porDia.get(dia).nao.has(id))) res.naoFeitas.push({ dia, id, motivo: 'não visitado' });
    res.naoFeitas.sort((a, b) => b.dia.localeCompare(a.dia));

    // última coleta de cada cliente
    for (const id of new Set([...feitasCli.keys(), ...invalidas.keys()])) {
      const c = cli.get(id);
      if (!c) continue;
      const ruins = invalidas.get(id) || new Set();
      const ultima = (feitasCli.get(id) || []).map(x => x.dia).sort().pop() || null;
      let alvo = c;                       // onde a data fica guardada: no cliente ou na confirmação futura que a cobriu
      const anterior = (dia) => { const cf = st.confirmados[dia]; return cf && cf.anteriores && cf.anteriores[id]; };
      while (alvo.ultimaColeta && alvo.ultimaColeta > per.ate && anterior(alvo.ultimaColeta)) alvo = anterior(alvo.ultimaColeta);
      let data = alvo.ultimaColeta || null, inicio = alvo.inicio || null;
      while (data && ruins.has(data) && anterior(data)) { const a = anterior(data); inicio = a.inicio || null; data = a.ultimaColeta || null; }
      if (ultima && (!data || ultima > data)) data = ultima;
      if (data && ultima && (!inicio || inicio <= ultima)) inicio = null;
      if (data !== (alvo.ultimaColeta || null) || inicio !== (alvo.inicio || null)) { alvo.ultimaColeta = data; alvo.inicio = inicio; if (c.ativo) res.corrigidos++; }
    }

    // coletas avulsas: baixa pelas visitas feitas; volta a ficar pendente se a visita confirmada não aconteceu
    for (const a of st.avulsas || []) {
      if (a.status === 'feita' && a.feitaEm && (invalidas.get(a.clienteId) || new Set()).has(a.feitaEm)) { a.status = 'pendente'; delete a.feitaEm; res.corrigidos++; }
      if (a.status === 'feita') continue;
      const f = (feitasCli.get(a.clienteId) || []).map(x => x.dia).filter(x => x >= a.de).sort()[0];
      if (f) { a.status = 'feita'; a.feitaEm = f; res.corrigidos++; }
    }

    // histórico real: troca os dias lidos, só dos veículos do planejador
    if (seq.size) {
      const novos = [...seq].map(([ks, lst]) => {
        const [data, placa] = ks.split('|'), hora = (v) => String(v.fim || '').slice(11, 19);
        lst.sort((a, b) => hora(a).localeCompare(hora(b)));
        return { data, placa, clientes: [...new Set(lst.map(v => v.cliente))], inicio: hora(lst[0]), fim: hora(lst[lst.length - 1]) };
      });
      res.rotas = novos.length;
      const antes = JSON.stringify(st.historico || []);
      st.historico = (st.historico || []).filter(h => !seq.has(h.data + '|' + placaDe({ placa: h.placa }))).concat(novos).sort((a, b) => (a.data + a.placa).localeCompare(b.data + b.placa));
      if (JSON.stringify(st.historico) !== antes) delete st.historicoCalc;
    }

    // cliente novo: peso médio das coletas com resíduo
    for (const c of st.clientes) {
      if (!c.revisar) continue;
      const ks = (feitasCli.get(c.id) || []).map(x => x.kg).filter(k => k > 0);
      if (ks.length) c.kg = Math.max(0.5, Math.round(ks.reduce((s, k) => s + k, 0) / ks.length * 10) / 10);
    }
    return res;
  }

  // ------------------------------------------------------------------ clientes
  function avisar(st, a) {
    const d = dados(st);
    a.id = [a.tipo, a.clienteId, norm(a.chave || '')].join('|');
    if (d.ignorados[a.id]) return;
    d.avisos = d.avisos.filter(x => !(x.tipo === a.tipo && x.clienteId === a.clienteId));
    d.avisos.push(a);
  }
  const gpsOk = (st, x) => x.lat && x.lng && M.haversine([x.lat, x.lng], [st.garagem.lat, st.garagem.lng]) < 600;
  const endereco = (x) => [x.rua, x.bairro, x.cidade].filter(Boolean).join(' — ');
  function separaNumero(rua) {
    const m = String(rua || '').match(/^(.*?),?\s+(?:n[º°.]?\s*)?(\d+\s*[A-Za-z]?)\s*$/);
    return m ? { rua: m[1].trim(), numero: m[2].trim() } : { rua: String(rua || '').trim(), numero: '' };
  }
  const mesmaRua = (a, b) => { const x = norm(a), y = norm(b); return !x || !y || x.includes(y) || y.includes(x); };

  function aplicarClientes(st, lista) {
    const d = dados(st), res = { novos: [] };
    const cli = new Map(st.clientes.map(c => [c.id, c]));
    const nomes = new Map(st.clientes.filter(c => c.origem !== 'meuResíduo').map(c => [norm(c.nome), c]));
    for (const x of lista) {
      const c = cli.get(x.id), antes = d.vistos[x.id];
      d.vistos[x.id] = { rua: x.rua, bairro: x.bairro, cidade: x.cidade, ativo: x.ativo, lat: x.lat, lng: x.lng };
      if (!c) {
        if (!x.ativo) continue;
        const e = separaNumero(x.rua), gps = gpsOk(st, x), dup = nomes.get(norm(x.nome)) || nomes.get(norm(x.razao));
        const novo = {
          id: x.id, nome: String(x.nome || x.razao || x.id).trim(), razao: String(x.razao).trim(), cnpj: x.cnpj, rua: e.rua, numero: e.numero, bairro: x.bairro, cep: '',
          cidade: String(x.cidade).trim(), uf: x.uf || 'MG', endereco: endereco(x), tipo: !x.segmento || /saude/.test(norm(x.segmento)) ? 'saude' : 'industrial',
          freq: 'demanda', tol: null, kg: 3, servico: null, ultimaColeta: null, inicio: null,
          ativo: false, revisar: true, motivoInativo: 'Novo no meuResíduo: informe a frequência para entrar nas rotas', cadastro: x.cadastro,
          contrato: '', lat: gps ? x.lat : null, lng: gps ? x.lng : null, geoPrecisao: gps ? 'meuResíduo' : null, origem: 'meuResíduo',
        };
        if (dup) novo.parecido = dup.id;
        st.clientes.push(novo); cli.set(novo.id, novo); res.novos.push(novo.id);
        continue;
      }
      if (c.revisar) { if (!x.ativo) { c.revisar = false; c.motivoInativo = 'Inativo no meuResíduo'; } continue; }
      if (c.ativo && !x.ativo) avisar(st, { tipo: 'inativo', clienteId: c.id });
      else d.avisos = d.avisos.filter(a => !(a.tipo === 'inativo' && a.clienteId === c.id));
      if (!c.ativo && x.ativo && antes && !antes.ativo) avisar(st, { tipo: 'reativado', clienteId: c.id, chave: String(st.mr.ate || '') });
      // endereço: compara com o último visto; na primeira vez, com o que está no planejador
      const mudou = antes ? norm(endereco(antes)) !== norm(endereco(x)) : !mesmaRua(x.rua, c.rua) || (x.cidade && norm(x.cidade) !== norm(c.cidade));
      if (c.ativo && c.origem === 'meuResíduo' && mudou && x.rua) {
        const gpsNovo = gpsOk(st, x) && (!antes || antes.lat !== x.lat || antes.lng !== x.lng);
        avisar(st, { tipo: 'endereco', clienteId: c.id, chave: endereco(x), novo: { rua: x.rua, bairro: x.bairro, cidade: x.cidade, lat: gpsNovo ? x.lat : null, lng: gpsNovo ? x.lng : null } });
      }
    }
    return res;
  }

  // Clientes ativos que, nas visitas lidas, só foram atendidos por veículo que não está no planejador
  function avisarOutroVeiculo(st, hoje) {
    const d = dados(st), limite = mais(hoje, -DIAS_INICIAL);
    for (const c of st.clientes) {
      const a = d.atend[c.id];
      if (c.ativo && a && a.fora && a.fora >= limite && (!a.nosso || a.nosso < limite)) avisar(st, { tipo: 'outroVeiculo', clienteId: c.id, chave: a.placa, placa: a.placa });
      else d.avisos = d.avisos.filter(x => !(x.tipo === 'outroVeiculo' && x.clienteId === c.id));
    }
  }

  function aplicarTudo(st, baixado, per, hoje) {
    const d = dados(st);
    const cl = aplicarClientes(st, baixado.clientes);
    const vi = aplicarVisitas(st, baixado.visitas, per);
    avisarOutroVeiculo(st, hoje);
    d.ate = per.ate; d.dia = hoje; d.em = new Date().toISOString();
    d.resumo = { de: per.de, ate: per.ate, novos: cl.novos.length, avisos: d.avisos.length, visitas: vi.visitas, feitas: vi.feitas, rotas: vi.rotas, naoFeitas: vi.naoFeitas.slice(0, 200), semRegistro: vi.semRegistro.slice(0, 200), foraVeiculo: vi.foraVeiculo };
    return { novos: cl.novos, corrigidos: vi.corrigidos, resumo: d.resumo };
  }

  // Resposta do usuário a um aviso. Devolve true se o plano ficou desatualizado.
  function resolverAviso(st, id, aplicar) {
    const d = dados(st), a = d.avisos.find(x => x.id === id);
    if (!a) return false;
    d.avisos = d.avisos.filter(x => x !== a);
    const c = st.clientes.find(x => x.id === a.clienteId);
    if (!aplicar) { d.ignorados[a.id] = true; return false; }
    if (!c) return false;
    if (a.tipo === 'inativo' || a.tipo === 'outroVeiculo') {
      c.ativo = false; c.ativoManual = false;
      c.motivoInativo = a.tipo === 'inativo' ? 'Inativo no meuResíduo' : `Atendido por veículo fora do planejador (${a.placa})`;
    } else if (a.tipo === 'reativado') { c.ativo = true; c.ativoManual = true; c.motivoInativo = ''; }
    else if (a.tipo === 'endereco') {
      const e = separaNumero(a.novo.rua);
      Object.assign(c, { rua: e.rua, numero: e.numero, bairro: a.novo.bairro, cidade: a.novo.cidade || c.cidade, cep: '', endereco: endereco(a.novo), lat: a.novo.lat, lng: a.novo.lng, geoPrecisao: a.novo.lat ? 'meuResíduo' : null });
    }
    return true;
  }

  root.MeuResiduo = { dados, periodo, baixar, aplicarTudo, aplicarVisitas, aplicarClientes, resolverAviso, feita, diaVisita };
})(typeof window !== 'undefined' ? window : globalThis);
