-- ============================================================================
-- 08_fichas_finais.sql — SIGWEB SBN Maricá (v3.5.0)
--
-- As fichas finais das 43 soluções (imagens em img/fichas/ no site) trouxeram
-- o nome definitivo de duas soluções. Este script alinha o banco a elas, para
-- que a lista, a trilha de navegação e o título da ficha mostrem o mesmo nome.
-- O "slug" (identificador usado no endereço e no nome do arquivo da ficha) NÃO
-- muda — por isso nada mais precisa ser alterado.
-- Pequeno e idempotente: pode rodar de novo.
-- ============================================================================

update public.sbn_solucao set nome = 'Conservação e recomposição florestal'
 where slug = 'vegetacao-e-recomposicao-florestal-com-especies-nativas-da-m';

update public.sbn_solucao set nome = 'Parque linear ou Parque fluvial'
 where slug = 'parque-linear';

-- Todas as 43 soluções agora têm ficha final.
update public.sbn_solucao set status_conteudo = 'Concluído', status_ilustracao = 'Concluído';

-- Conferência: esperado 2 linhas com os nomes novos e total_concluidas 43.
select slug, nome from public.sbn_solucao
 where slug in ('vegetacao-e-recomposicao-florestal-com-especies-nativas-da-m', 'parque-linear');
select count(*) filter (where status_conteudo = 'Concluído') as total_concluidas from public.sbn_solucao;
