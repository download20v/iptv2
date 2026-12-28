# LumiaPlay — homologação isolada do proxy

A branch `fix/render-otimizacao` contém as correções do proxy e os testes
automatizados. A configuração padrão permanece inalterada para produção.

## Executar os testes (sem acessar Render/Supabase de produção)

Na raiz do repositório, com Node.js moderno:

```sh
node --check stream-proxy/server.cjs
node --test stream-proxy/test/*.test.cjs
```

A suíte de integração cria servidores HTTP locais e gera vídeo sintético com
FFmpeg (sem dados de clientes, sem listas IPTV externas e sem áudio). Se FFmpeg
não estiver disponível no PATH, os testes de mídia são explicitamente pulados.
A resolução de destino é substituída apenas dentro dos testes para o servidor
local; não há exceção à proteção de destinos privados no código implantado.

## Preparar ambiente separado

Não reconfigure, reinicie ou altere a branch de um serviço de produção.
Confira a franquia de horas gratuitas, tráfego e minutos de build no painel
de cobrança antes de criar um serviço adicional: as cotas são compartilhadas.

Para um proxy de homologação, use um serviço distinto na branch de correções,
com origem do player e origem do proxy exclusivas. Aplique as variáveis:

- `LUMIAPLAY_STAGING=1`
- `LUMIAPLAY_PLAYER_ORIGIN`: origem HTTPS do player de teste (sem caminho)
- `LUMIAPLAY_PROXY_ORIGIN`: origem HTTPS do proxy de teste (sem caminho)

Em execução local, origens HTTP de loopback são permitidas. A configuração
falha ao iniciar se faltar uma origem ou se for indicada uma origem de produção
conhecida. No modo de homologação, `/cloud` é bloqueado para impedir o acesso
ao Supabase de produção; `XC_FIXED_SERVER` de produção não é usado como fallback.
A autorização e sincronização na nuvem só devem ser testadas com backend e
dados de teste separados. CORS não substitui autenticação: não exponha o proxy
de teste a usuários não autorizados.

Configuração de referência do serviço isolado:
- Build: `cd stream-proxy && npm install --omit=dev`
- Start: `node stream-proxy/server.cjs`
- Health check: `/health` (deve retornar `ok:true, environment:"staging"`)

Antes de disponibilizar publicamente: confirmar orçamento e cotas; configurar
controle de acesso ao ambiente; configurar o player de homologação para apontar
para o novo proxy (sem alterar o player de produção); usar fontes de mídia
autorizadas; validar logs, CPU, memória, rede, recuperação de sessão e
reprodução em Smart TV. Não promover à produção durante esta validação.
