# Inicialização do NexoComanda

## Sequência e limites

A rota privada inicia GET simples em VITE_API_URL/health e o carregamento do módulo autenticado em paralelo. O Firebase restaura a sessão sem aguardar a API. O contexto do operador só é solicitado com sessão e servidor disponíveis. A rota pública /m/:restaurantId/:mesaId permanece isolada. Sem VITE_API_URL, o proxy Vite local continua atendendo /api. Para ensaiar o gate localmente, use VITE_API_URL=http://127.0.0.1:8000 e abra http://127.0.0.1:5173. Nunca aponte testes de escrita para produção.

A sondagem usa no-store, um parâmetro de tempo e nenhum token. Apenas 200 application/json com status ok libera o servidor. Cada tentativa tem até 30 s, seguida de 3 s após falha, dentro do limite global de 180 s. Ao expirar, o operador pode reiniciar a espera. A barra indica tempo consumido. Não há keep-alive novo. O SW não guarda /health nem as respostas da API. A exceção de origem para nexocomanda.web.app vale só para a resposta pública de liveness. Mantenha CORS_ORIGINS para a aplicação autenticada.

O listener do Firebase tem um aviso após 30 s. A API aplica 30 s às leituras e 120 s às escritas, incluindo o token. Os erros de sessão bloqueiam as rotas até nova tentativa ou saída. Nunca reenviar automaticamente uma escrita de resultado incerto. Conferir o pedido, pagamento ou estoque antes de tentar novamente. Manter chaves de idempotência. O endpoint /ready usa um único slot por processo, sem fila e sem retry da SDK. A resposta expira em 1,5 s. Se a SDK bloquear fora do RPC, um trabalho pode continuar até retornar. Nesse intervalo as outras sondagens recebem 503. O monitor continua em /health.

## Leituras e segurança

A verificação com check_revoked=True e a leitura de vínculo ativo ocorrem a cada requisição. O perfil acompanha CurrentAuth somente durante a requisição. O papel ativo prevalece sobre claims antigos. A interface aproveita o tema desse perfil e a seleção usa o contexto carregado. Com vínculo, restaurante existente e sem sincronização de e-mail, a contagem lógica cai de 5 para 4 leituras em /auth/me, mais 2 evitadas no GET de preferências. Sem vínculo, a seleção deixa de buscar novamente o documento de proprietários. Estimativa pelo código, excluindo listeners, Firebase Auth, sincronização excepcional e novas tentativas. Nenhuma permissão persistida. Configurações continuam condicionadas à existência do restaurante. Não se adicionaram threads para paralelizar leituras sem ganho demonstrado.

## Diagnóstico e reprodução

No console do navegador, use performance.getEntriesByType('mark').filter(m => m.name.startsWith('nexo:')).map(m => [m.name, m.startTime]). Tempos em ms desde a navegação. frontend-loaded mede o início do módulo principal após as dependências. health-start, backend-ready, firebase-session, auth-me-start, auth-me-end e interface-ready registram os eventos aplicáveis. A última marca indica montagem da rota após Suspense, sem garantir que todos os dados da tela chegaram. Comparar recargas com a mesma sessão e rede, separando processo recém-iniciado de processo quente pelos logs Render. O log startup mede idade do processo Linux, imports, Sentry, montagem e Admin. O provisionamento anterior ao processo fica fora desse log.

Em 19/12/2026, com Python 3.12, Uvicorn local, Sentry desligado, sem credencial explícita e sem consulta ao banco, cinco partidas alternadas por versão (base 09422f9). Mediana do lançamento até o primeiro GET /health concluído de 622,3 ms na base e 654,7 ms na branch. Mediana das medianas de dez GETs seguintes por processo de 0,73 e 0,69 ms. Amostra pequena, sem ganho comprovado de partida. Mantidos routers, Admin no lifespan, cliente Firestore sob demanda, pins GCP e comando Render. Não há medição da branch na infraestrutura de produção.

A partir de backend, execute python -m pytest tests -q. Em frontend, use npm ci, npx tsc --noEmit e npm run build. Com Playwright e Chromium instalados como no CI, execute node tests/startup.cjs. O teste usa porta 5173 livre, Firebase e rede simulados, incluindo relógio virtual para o prazo de 180 s. Antes da publicação, testar em homologação com sessão válida, revogada e deslogada, ambos os temas, convite, QR, venda e PWA. Após autorização, integrar pela PR em master, aguardar Render, conferir commit de /health e status de /ready e publicar o Hosting nexocomanda. Reversão via Revert da PR, validar CI e republicar a versão revertida. Sem migração de dados.

## Ensaio controlado no navegador

Em Vite local com Chromium e Playwright, abrir /select-restaurant em contextos novos e medir performance.now() quando o título do restaurante fica visível. Descartar uma navegação de aquecimento do Vite por versão. Usar sessão simulada de 600 ms, perfil com vínculo sem troca de e-mail, 30 ms por resposta e atraso compartilhado de 1.800 ms a partir da primeira chamada ao backend no cenário frio. Três observações por cenário, em ms.

| Cenário | Base 09422f9 | Branch | Mediana antes e depois |
| --- | --- | --- | --- |
| Quente | 917, 919, 949 | 930, 949, 923 | 919 → 930 |
| Frio simulado | 2923, 2932, 2940 | 2440, 2423, 2495 | 2932 → 2440 |

A base chamou /auth/me duas vezes e /usuarios/me uma vez nessa rota. A branch chamou /health e /auth/me uma vez cada. O ensaio isola a sobreposição de espera com a sessão e a eliminação de consultas. Não mede provisionamento do Render, Firestore real nem o tempo para popular o caixa. A sessão deslogada, que antes podia mostrar o login sem a API, agora aguarda o servidor.
