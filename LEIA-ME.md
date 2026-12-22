# Planejamento de Rotas — Ambiental Transportes

Otimização de rotas periódicas (PVRP) que roda inteiramente no navegador. Não precisa de servidor.

## Arquivos
- `index.html`: interface (Leaflet + OpenStreetMap).
- `js/solver.js`: otimizador (ALNS + 2-opt/or-opt), executado em Web Worker.
- `js/modelo.js`: calendário, feriados, frequências, dados fictícios e montagem do problema.
- `js/sync.js`: armazenamento local, sincronização com Supabase, matriz OSRM e geocodificação.
- `js/meuresiduo.js`: leitura das rotas realizadas e dos clientes do meuResíduo.
- `supabase/functions/meuresiduo/index.ts`: função do Supabase que consulta a API do meuResíduo (guarda o token fora do navegador).
- `js/app.js`: telas e fluxos.

## Como abrir
- **No computador:** dê dois cliques em `iniciar.bat` (abre em http://localhost:8765; deixe a janela preta aberta enquanto usa).
  Abrir o `index.html` direto também funciona, mas sem busca de endereços e sem distâncias pelas ruas.
- **Publicar de graça:** crie um repositório no GitHub, envie os arquivos (o `.gitignore` já exclui dados reais) e ative *Settings → Pages*.

## Fluxo diário
1. **Início → Revisar e confirmar**: retire ou inclua clientes na rota do próximo dia útil.
2. **Confirmar**: o app sequencia a rota e reotimiza os 60 dias seguintes a partir do plano atual (padrão de 20 s).
3. **Avançar dia ▸** só existe para simular a passagem dos dias no protótipo.

## Modelo (resumo)
- Tolerâncias padrão: semanal ±1, quinzenal ±2, mensal ±4, bimestral ±6 dias (ajustáveis por cliente).
- 2x/semana: o otimizador escolhe entre seg+qua, ter+qui ou qua+sex. Se um dia for feriado, a coleta vai para outro dia útil da mesma semana (de preferência sem encostar na outra coleta), e a semana fica com duas coletas sempre que tiver ao menos dois dias úteis.
- Cliente semanal tem no máximo uma coleta por semana (segunda a sábado). Se o feriado tirar todas as datas da tolerância, a coleta vai para o dia útil mais próximo da mesma semana. Se não couber na semana (ex.: veículo parado), ela aparece como não alocada e a coleta da semana seguinte faz o atendimento.
- Cliente mensal tem uma coleta em cada mês, perto do mesmo dia da última coleta. Cliente quinzenal coleta em semanas alternadas (semana sim, semana não), a partir da semana da última coleta. As tolerâncias valem dentro do mês ou da semana, e o que não couber aparece como não alocado.
- Coleta avulsa sempre substitui uma coleta programada, em qualquer frequência: na mesma semana (semanal), no mesmo mês (mensal), a mais próxima da mesma semana (2x), a do mesmo dia (diário) ou a mais próxima (quinzenal, bimestral, trimestral, semestral, com o ciclo continuando a partir da avulsa). A janela precisa ter ao menos um dia útil, e o mesmo cliente nunca aparece duas vezes na rota do dia.
- Dias fixos: no cadastro do cliente (Clientes → editar → Dias fixos da coleta) dá para marcar os dias da semana em que ele é atendido. Em branco, vale a regra da cidade (Configurações → Parâmetros → Dias fixos por cidade; Araxá vem com terça e sexta); sem regra, o otimizador escolhe livremente. As regras de cada frequência continuam valendo (uma por semana, semanas alternadas, uma por mês…). Se o dia fixo for feriado, a coleta vai para outro dia da cidade na mesma semana e, se não houver, para o dia útil mais próximo do período. Os dias fixos são marcados só no programa (o dia da semana dos contratos do meuResíduo não é usado) e são preservados ao reimportar.
- Balanceamento de horas (Configurações → Parâmetros, padrão 5; 0 desliga; máximo 10): cada rota recebe uma penalidade fictícia de intensidade × horas², que faz o otimizador dividir o dia entre os veículos e passar coletas de dias cheios para dias vazios, sempre dentro das datas permitidas. O maior valor possível dessa penalidade é somado às de atraso e de coleta não programada, para o equilíbrio nunca compensar perder ou atrasar uma coleta. Com os dados de nov–dez/2026, a intensidade 5 acabou com os dias de um só veículo e custou cerca de 3% a mais de km.
- O custo é o combustível (km × diesel ÷ consumo de cada veículo) mais penalidades: jornada, balanceamento, capacidade, intervalo entre coletas, atraso, mudança de data já comunicada e visita não programada.
- Feriados nacionais e da cidade-base param a frota. Feriados de outras cidades só bloqueiam os clientes daquela cidade.

## Importar dados reais do meuResíduo
**Configurações → Importar meuResíduo**:
1. Selecione os relatórios de Clientes (obrigatório), Contratos, Coletas Realizadas e Rotas, e clique em **Importar**.
2. Localize os endereços: carregue `dados-privados/coordenadas-clientes.json` (já geocodificado) ou use **Geocodificar pendentes**. Corrija no mapa (Clientes → editar) os que ficaram com precisão "cidade" ou "bairro".
3. Confira os clientes inativados (Clientes → filtro "inativos") e reative quem ainda for cliente.
4. Ajuste capacidade, consumo e combustível dos veículos em **Configurações → Veículos** e otimize.
5. Aba **Histórico real**: compara as rotas de set–out com a ordem otimizada e com o plano.

Para reimportar depois (relatórios novos), repita o passo 1: coordenadas, tolerâncias e ativações manuais são preservadas.

## Leitura do meuResíduo (rotas realizadas e clientes)
Em **Configurações → Sincronização → Leitura do meuResíduo**. Só consulta; nunca grava no meuResíduo. A primeira leitura (3 meses) é feita pelo botão e pede confirmação. Depois roda uma vez por dia, quando alguém com login abre o planejador, relendo os últimos 7 dias.

**Regras:**
- Visita com coleta ou com o motivo "Não gerou resíduos" conta como feita e atualiza a última coleta e a coleta avulsa.
- "Fechada", ou outro motivo sem coleta, não conta: o cliente volta ao planejamento. Cliente confirmado que não aparece na rota só é tratado como não visitado se a rota do veículo estiver encerrada e completa no meuResíduo; senão, vale a confirmação e ele aparece na lista "sem registro".
- Rotas de veículos que não estão em Configurações → Veículos são ignoradas (hoje, o CXK4E85). Cliente ativo que nos últimos 3 meses só foi atendido por esses veículos gera um aviso.
- Cliente novo entra inativo, como "novo, revisar". A API não informa a frequência: ele só vai para as rotas depois que ela for escolhida.
- Frequência, dias fixos, peso e localização do planejador nunca são alterados pela leitura. Inativação, reativação e mudança de endereço viram avisos, aplicados só com um clique.

**Instalar (uma vez), no painel do Supabase (supabase.com → projeto do planejador):**
1. **Edge Functions → Secrets**: crie o segredo `MEURESIDUO_TOKEN` com o token de meuResíduo → Configurações → Ambiente. O token não deve ir para o GitHub, para o planejador nem para mensagens.
2. **Edge Functions → Deploy a new function → Via Editor**: dê o nome `meuresiduo`, apague o exemplo, cole todo o conteúdo de `supabase/functions/meuresiduo/index.ts` e clique em **Deploy function**.
3. Nos detalhes da função, desligue **Verify JWT with legacy secret** (o nome pode variar). A própria função confere o login de quem chama; sem login válido, ela recusa.
4. Em **Authentication → Sign In / Providers**, confirme que novos cadastros estão desativados: qualquer usuário do projeto pode ler os dados pela função.
5. No planejador, exporte um backup e clique em **Fazer a primeira leitura (3 meses)**.

Se o token for trocado no meuResíduo, basta atualizar o segredo.

## Enviar a rota confirmada ao meuResíduo
A extensão fica na pasta `extensao-meuresiduo/` e funciona no Chrome e no Edge.

**Instalar:** abra `chrome://extensions` (ou `edge://extensions`), ligue o **Modo do desenvolvedor**, clique em **Carregar sem compactação** e escolha a pasta `extensao-meuresiduo`. Recarregue o Planejamento de Rotas.

**Usar:**
1. Faça login no meuResíduo.
2. No planejador, abra o dia confirmado e clique em **Enviar ao meuResíduo** na rota do veículo.
3. A extensão abre um formulário novo e preenche instruções, clientes na ordem do planejador, origem (Empresa), destino (SERQUIP Uberlândia), retorno (Empresa) e motorista. A descrição da rota é a cidade e o dia (com mais de uma cidade, todas são listadas, começando pela que tem mais clientes). A aba Resíduo fica em branco.
4. Confira o resumo no canto da tela e as 5 abas. **Quem clica em Salvar é sempre você.**

A extensão nunca marca "Emitir MTR ao gerar a Rota" e nunca usa "Otimizar Rota". O motorista de cada veículo fica em **Configurações → Veículos**, com o nome igual ao do meuResíduo. Clientes criados só no planejador não têm código do meuResíduo e ficam fora do envio, com aviso.

## Privacidade
Os dados reais ficam só no navegador (e no Supabase, se configurado). **Nunca publique** a pasta `dados-privados/`, planilhas ou backups `.json` no GitHub: o `.gitignore` já os exclui.
