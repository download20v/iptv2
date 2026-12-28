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

## Recuperação de sessões de listas locais

A renovação automática proposta é opt-in: com `LUMIAPLAY_RENEWAL_KEY` (32 bytes
aleatórios representados como 64 caracteres hexadecimais) configurada no cofre
de variáveis do proxy, um import M3U/XC bem-sucedido pode emitir um token cifrado
com AES-256-GCM, vinculado ao MAC virtual e chave forte da instalação. O cliente
guarda o token, não a URL da lista nem a senha do fornecedor, no registro
local da lista. O token é válido por 30 dias e pode ser renovado após uma
importação autorizada; a recusa 401/403 do fornecedor é respeitada.
Sem a variável, a importação mantém o comportamento anterior. Não salve a
chave de servidor em código, arquivos de configuração públicos ou logs.

As listas importadas antes dessa configuração precisarão de uma única
reimportação para obter a autorização cifrada. A rotação da chave invalida
tokens anteriores. O token é uma credencial de renovação; apagar a lista
remove a cópia local, mas não revoga cópias já obtidas instantaneamente.
A produção não foi configurada nem testada com credenciais reais.
Os testes de integração usam um fornecedor HTTP sintético local, incluindo
recriação da instância do proxy, token adulterado, dispositivo incorreto e
recusa do fornecedor. O laboratório público permanece restrito a mídia
sintética; não é um proxy aberto.
