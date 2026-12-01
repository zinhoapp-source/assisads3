# Central ROI — Progresso

## Ciclo 1 (01/12/2026) — Fundação + dinheiro conciliado (Fase 0/1 parcial)
Rodar: `npm test` (6 testes de aceite) · `npm start` → http://localhost:3000 (token demo `tok-owner-1`).
Stack: Node 22, `node:sqlite`, zero dependências. Migração p/ PostgreSQL planejada (ver ARQUITETURA abaixo).

| Aceite | Status |
|---|---|
| 2 workspaces isolados, papéis owner/viewer | validado em teste |
| Fixture Traço & Som 33→17→4→1, duas capturas de gasto preservadas (R$63,09 export / R$63,26 tela; dashboard usa a mais recente) | validado em teste |
| Webhook 10x → 1 efeito financeiro (tentativas contadas) | validado em teste (sequencial; concorrência real exige Postgres) |
| Reembolso parcial + evento fora de ordem | validado em teste |
| Pix manual: duplicata sinalizada, revisão auditada, receita só após confirmação | validado em teste |
| Adaptador Wiven | **bloqueado**: falta doc oficial de payload e assinatura. Hoje há só o evento normalizado `POST /api/projects/:id/sales` |
| Meta Insights / CAPI | não iniciado: falta app Meta + token |

## Ciclo 2–3 (01/12/2026) — Dashboard completo, Campanhas, Analytics
- Dashboard: abas Resumo, Funis, Dinheiro, Horários, Vendas (`/summary`, `/details`), comparação com período anterior.
- Campanhas: import do CSV do Gerenciador (PT/EN, `;`/`,`, decimal BR), hierarquia campanha›conjunto›anúncio com roll-up idempotente, tabela, busca, exportação CSV.
- Analytics › Visão geral: funil impressões→compras com taxas e custo por etapa.
- 8 testes de aceite passando.

## Ciclo 4 — Configurações e Atribuição
- Tags por projeto (`[TAG]` no nome da campanha) com lista de campanhas sem tag; parâmetros de URL prontos para copiar.
- Importar vendas por planilha: prévia com erros por linha, data BR, decimal BR, reimportação sem duplicar.
- Atribuição automática por utm_content/utm_campaign; manual auditada; filtro pendentes/automáticas/manuais.
- Token Meta: adiado pelo usuário. 9 testes passando.

## Ciclo 5 — Analytics profundo
Criativos, Ofertas e bumps, Páginas de venda (+ rastreador `/t.js` e `POST /collect/:projeto`), Simulador, Financeiro. 10 testes passando.
Pendentes de credencial: Meta (Insights/CAPI/curva de vídeo), Wiven (webhook). Pendente de decisão: hospedagem.

## Ciclo 6 — Criativos no padrão de referência
- `src/creative.js`: upload de vídeo → duração + storyboard (1 quadro/2 s) + capa; curva por segundo; transcrição; quedas com a frase falada; Copy; Padrões; Remontagens (≥2 transcritos com ≥1000 impressões).
- `src/meta.js`: cliente Marketing API (paginação por cursor, backoff em limite de taxa, erro de token), `syncCreatives` busca curva `video_play_curve_actions` e baixa o vídeo. Testado com fetch simulado; homologação real pendente do token.
- Requer `ffmpeg`/`ffprobe` no servidor. 12 testes passando.

## Arquitetura (resumo)
`src/db.js` esquema · `src/domain.js` regras (auth/escopo, ingestão idempotente, Pix, dashboard) · `src/server.js` HTTP · `public/index.html` painel mobile.
Dinheiro em centavos; instantes em UTC; fuso por projeto. Métrica sem denominador → `null` (“—”).

## Dicionário de métricas
Líquido = pagamentos − taxas − estornos · Lucro = líquido − mídia · ROAS caixa = líquido ÷ mídia · CPA confirmado = mídia ÷ pedidos pagos ·
CTR = cliques/impressões · Connect = visitas/cliques · Conv. página = checkouts/visitas · Conv. checkout = compras/checkouts.

## Próximo
1. Docs Wiven (payload + assinatura) → adaptador + verificação de assinatura.
2. Import CSV Meta validado; depois leitura Meta Insights com paginação.
3. Login real (hoje: token fixo de demo) e Postgres com RLS.
4. Rastreador (PageView/IC/Purchase + UTMs) e CAPI com event_id compartilhado.
