# Mapa funcional (estados: identificado · especificado · implementado · validado em teste · homologado)
| ID | Capacidade | Estado | Próxima tarefa |
|---|---|---|---|
| F01 | Projetos/workspaces | validado em teste (básico) | convites, CRUD |
| F02 | Dashboard (Resumo/Funis/Dinheiro/Horários/Vendas) | validado em teste | personalizar painel, placar ao vivo, última atualização |
| F03 | Dinheiro (DRE) | validado em teste (bruto/taxa/estorno/lucro) | horários, meta, custos fixos |
| F04 | Pedidos/itens/estornos/Pix | validado em teste | tela de pedidos, exportação |
| F05 | Campanhas/Conjuntos/Anúncios | implementado: import CSV Meta + tabela + export | API Meta Insights (token), colunas configuráveis, ver na Meta |
| F07 | Rastreamento/CAPI | identificado | coletor + event_id |
| F08 | Analytics › Visão geral (funil + custo por etapa) | validado em teste (fixture) | comparação, fonte por métrica |
| F05b | Atribuição de vendas (pendente/auto/manual) | validado em teste | regras de janela, sugestões |
| F20 | Configurações: Tags, Parâmetros de URL, Importar vendas (prévia + confirmação) | validado em teste | conectar contas (token Meta), plataformas (Wiven), usuários, alertas |
| F07 | Rastreador próprio (t.js: page_view, checkout por clique, lead; repassa UTMs ao checkout) | validado em teste | CAPI Meta (token), diagnóstico de instalação |
| F09 | Criativos: grade c/ capa, Retenção (Gancho/Corpo/CTA/Compra), Copy, Padrões, Remontagens; painel com vídeo, curva por segundo × média, quedas, storyboard (ffmpeg), transcrição | validado em teste (adaptador Meta com mock) | homologar com token Meta (ads_read); transcrição automática precisa de chave de serviço de voz |
| F10 | Ofertas e bumps: receita, participação, adesão | validado em teste | catálogo/versões de oferta, downsell |
| F11 | Páginas de venda: visitas→checkout por URL, amostra mínima, melhor página | validado em teste | países/estados (precisa geo do gateway) |
| F13 | Simulador: funil + mix bump/upsell + taxas + cenários + empate | implementado (cliente) | salvar cenários |
| F16 | Financeiro: DRE, custos fixos/pontuais/impostos, margem, ponto de equilíbrio, ROAS mínimo | validado em teste | competência×caixa, moedas |
| F06, F12, F14, F15, F17–F19, F21–F24, C01 | demais | identificado | ver documento de produto |

Referência visual: `DeuROI_Prints_e_Mapa_Funcional.pdf` (46 telas, 01/12/2026). Próximas telas pela ordem do PDF: Atribuição de vendas (p.13), Criativos (p.15–19), Ofertas (p.20), Páginas (p.22), Simulador (p.25), Financeiro (p.29), Configurações (p.33–42).
