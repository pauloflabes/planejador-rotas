// Função do Supabase: consulta a API do meuResíduo para o Planejamento de Rotas.
// - Só leitura: faz apenas GET, e só nos dois endereços listados em baixarVisitas e baixarClientes.
// - O token do meuResíduo fica no segredo MEURESIDUO_TOKEN (Supabase > Edge Functions > Secrets), nunca neste código.
// - Só responde a quem fez login no planejador; devolve apenas os campos que o planejador usa.

const API = "https://api.meuresiduo.com";
const ORIGENS = ["https://pauloflabes.github.io", "http://localhost:8765", "http://127.0.0.1:8765"];
const PARALELAS = 4;         // chamadas simultâneas ao meuResíduo
const PAGINAS_POR_VEZ = 8;   // páginas por pedido do planejador (cada página da API traz 10 itens)

class Falha extends Error {
  constructor(public codigo: string, msg: string, public status = 502) { super(msg); }
}

function cabecalhos(req: Request): Record<string, string> {
  const origem = req.headers.get("origin") ?? "";
  return {
    "Access-Control-Allow-Origin": ORIGENS.includes(origem) ? origem : ORIGENS[0],
    "Access-Control-Allow-Headers": "authorization, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Vary": "Origin",
    "Content-Type": "application/json",
    "Cache-Control": "no-store",
  };
}

// Confere no próprio Supabase se quem chamou é um usuário com login válido.
async function exigirUsuario(req: Request) {
  const auth = req.headers.get("authorization") ?? "";
  const chave = req.headers.get("apikey") ?? Deno.env.get("SUPABASE_ANON_KEY") ?? "";
  if (!/^Bearer .+/i.test(auth)) throw new Falha("login", "Entre no planejador para sincronizar.", 401);
  const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/auth/v1/user`, { headers: { Authorization: auth, apikey: chave } });
  const u = r.ok ? await r.json().catch(() => null) : null;
  if (!u || !u.id || u.is_anonymous) throw new Falha("login", "Sessão inválida ou expirada. Entre de novo no planejador.", 401);
}

// deno-lint-ignore no-explicit-any
async function consultar(caminho: string, params: Record<string, string>): Promise<any> {
  const token = (Deno.env.get("MEURESIDUO_TOKEN") ?? "").trim().replace(/^Bearer\s+/i, "");
  if (!token) throw new Falha("sem-token", "O token do meuResíduo ainda não foi cadastrado nos segredos da função.", 500);
  const url = `${API}${caminho}?${new URLSearchParams(params)}`;
  for (let tentativa = 0; ; tentativa++) {
    let r: Response;
    try {
      r = await fetch(url, { headers: { Authorization: `Bearer ${token}`, Accept: "application/json" }, signal: AbortSignal.timeout(30000) });
    } catch (_e) {
      if (tentativa < 2) { await new Promise((ok) => setTimeout(ok, 1500 * (tentativa + 1))); continue; }
      throw new Falha("fora-do-ar", "O meuResíduo não respondeu.");
    }
    if (r.status === 401 || r.status === 403) throw new Falha("token-recusado", "O meuResíduo recusou o token. Confira o token em Configurações > Ambiente.");
    if ((r.status === 429 || r.status >= 500) && tentativa < 2) { await r.body?.cancel(); await new Promise((ok) => setTimeout(ok, 2000 * (tentativa + 1))); continue; }
    if (r.status === 204) return null;
    if (!r.ok) throw new Falha("erro-api", `O meuResíduo respondeu com erro ${r.status}.`);
    return await r.json();
  }
}

// Busca páginas em sequência, em blocos paralelos, até acabar ou completar PAGINAS_POR_VEZ.
async function paginas<T>(inicio: number, buscar: (p: number) => Promise<{ itens: T[]; ultima: boolean }>) {
  const itens: T[] = [];
  let p = inicio;
  while (p < inicio + PAGINAS_POR_VEZ) {
    const lote = await Promise.all(Array.from({ length: PARALELAS }, (_, i) => buscar(p + i)));
    for (const x of lote) {
      itens.push(...x.itens);
      if (x.ultima) return { itens, proxima: null };
    }
    p += PARALELAS;
  }
  return { itens, proxima: p };
}

const dia = (s: unknown) => (typeof s === "string" && s.length >= 10 ? s.slice(0, 10) : null);

function baixarVisitas(de: string, ate: string, pagina: number) {
  return paginas(pagina, async (p) => {
    const j = await consultar("/api/CollectionOrder/GetCollectionOrderCustomers", { StartDate: de, EndDate: ate, PageNumber: String(p) });
    const lista = j?.response ?? [];
    if (!Array.isArray(lista)) throw new Falha("formato", "Resposta inesperada do meuResíduo na consulta de rotas.");
    // deno-lint-ignore no-explicit-any
    const itens = lista.map((v: any) => {
      const o = v.collectionOrder ?? {}, coletas = Array.isArray(v.collections) ? v.collections : [];
      const m = v.visitReasonCollectionOrderCustomer;
      return {
        rota: v.collectionOrderNumber, cliente: String(v.customerNumber), fim: v.collectionFinishedDate ?? null, finalizada: !!v.isFinished,
        coletas: coletas.length,
        // deno-lint-ignore no-explicit-any
        kg: Math.round(coletas.reduce((s: number, c: any) => s + (/^kg$/i.test(String(c.unitOfMeasure ?? "").trim()) ? Number(c.amount) || 0 : 0), 0) * 1000) / 1000,
        motivo: m ? String(m.description || m.otherReason || "") : "",
        placa: String(o.license_Plate ?? "").replace(/[^A-Za-z0-9]/g, "").toUpperCase(),
        rotaDe: dia(o.startDate), rotaAte: dia(o.endDate), rotaFinalizada: !!o.isFinished, rotaVisitas: Number(o.ordersFinished) || 0,
      };
    });
    return { itens, ultima: lista.length < 10 };
  });
}

function baixarClientes(pagina: number) {
  return paginas(pagina, async (p) => {
    const j = await consultar("/GetListCustomer", { page: String(p), pageSize: "10" });
    const r = j?.response ?? {};
    if (!Array.isArray(r.items)) throw new Falha("formato", "Resposta inesperada do meuResíduo na consulta de clientes.");
    // deno-lint-ignore no-explicit-any
    const itens = r.items.map((c: any) => ({
      id: String(c.customerNumber), nome: c.tradingName || c.companyName || "", razao: c.companyName || "", cnpj: c.companyDocument || "",
      rua: c.address || "", bairro: c.neighborhood || "", cidade: c.cityName || "", uf: c.stateAbbreviation || "",
      lat: Number(c.gpsLat) || null, lng: Number(c.gpsLng) || null, ativo: !!c.isActive, segmento: c.customerSegmentName || "",
      cadastro: dia(c.insertDate), ultimaColeta: dia(c.lastCollectionDate),
    }));
    return { itens, ultima: p >= (Number(r.totalPages) || 0) };
  });
}

Deno.serve(async (req) => {
  const h = cabecalhos(req);
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: h });
  try {
    if (req.method !== "POST") throw new Falha("metodo", "Use POST.", 405);
    await exigirUsuario(req);
    const b = await req.json().catch(() => ({}));
    const pagina = Number.isInteger(b.pagina) && b.pagina >= 1 && b.pagina <= 5000 ? b.pagina : 1;
    let res;
    if (b.op === "visitas") {
      const ok = (s: unknown) => typeof s === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s) && !isNaN(Date.parse(s));
      if (!ok(b.de) || !ok(b.ate) || b.ate < b.de || Date.parse(b.ate) - Date.parse(b.de) > 100 * 86400000) throw new Falha("periodo", "Período inválido.", 400);
      res = await baixarVisitas(b.de, b.ate, pagina);
    } else if (b.op === "clientes") res = await baixarClientes(pagina);
    else throw new Falha("operacao", "Operação desconhecida.", 400);
    return new Response(JSON.stringify(res), { headers: h });
  } catch (e) {
    const f = e instanceof Falha ? e : new Falha("interno", "Falha interna na função.", 500);
    if (!(e instanceof Falha)) console.error(e);
    return new Response(JSON.stringify({ erro: f.message, codigo: f.codigo }), { status: f.status, headers: h });
  }
});
