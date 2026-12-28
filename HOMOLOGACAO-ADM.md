# LumiaPlay – integração e recuperação de reprodução (homologação)
Base: commit d425ae4bc5d3fd2c6b4cfd7b51d16a1b0774dbb7. Esta branch não altera main nem a implantação oficial.
## Testes locais
`node --test tests/*.test.cjs` cobre pareamento com código único, autenticação do ADM e dos aparelhos, publicação filtrada, comandos confirmados, bloqueio/revogação e persistência do servidor; também testa AES-GCM e correspondência de itens. A página `tests/vault-browser.html` pode ser servida por HTTP local (localhost) para verificar IndexedDB após recarga real do navegador. Não use lista real no teste automatizado.
## Configuração de uma infraestrutura de homologação
Antes de provisionar, confirme custos e recursos: o estado do servidor precisa de armazenamento persistente (não é seguro usar o sistema de arquivos efêmero). O módulo de gerenciamento fica desabilitado por padrão. Configure apenas no serviço de teste:
- LUMIA_MANAGEMENT_SECRET: valor aleatório, mínimo 32 caracteres, armazenado como segredo. Não reutilize a senha do ADM.
- LUMIA_MANAGEMENT_PLAYER_ORIGIN: origem HTTPS exata do player de teste.
- LUMIA_MANAGEMENT_STATE_FILE: caminho absoluto em volume persistente, com acesso restrito ao processo.
- ADM Sites: duas variáveis secretas de runtime, LUMIA_MANAGEMENT_URL (origem HTTPS do proxy de homologação) e LUMIA_MANAGEMENT_SECRET (mesmo segredo, nunca entregue ao navegador).
- Player: configure `assets/management-config.js` com a origem HTTPS do proxy de homologação. A origem oficial é recusada de propósito. Configure também as dependências externas e os acessos do player/proxy para o ambiente autorizado de teste, antes de usar listas reais.
- No ADM, capture, aprove e publique a versão em homologação. Em Controle remoto, envie a versão aprovada ao servidor de teste.
- Cadastre um dispositivo no ADM, gere código de vínculo de uso único (10 minutos) e digite-o no player em Ajustes > Informações. O aparelho recebe um token específico. O código e o token não devem ser compartilhados.
- Confira wallpaper/ícones do catálogo, cor, menu, idioma e os controles implementados. A publicação não exporta mídia personalizada privada, e preferências de player nativo podem depender do dispositivo.
- Envie parar reprodução, sincronizar listas, atualizar configuração, bloquear e desbloquear. Aguarde confirmação do aparelho (consulta a cada 20 s). Revogação exige novo vínculo.
- Para listas locais antigas, renove a origem uma vez quando solicitado, pois versões anteriores descartavam credenciais. Novas origens são protegidas por AES-GCM e chave Web Crypto não extraível no IndexedDB. A proteção é local em repouso, não contra scripts de mesma origem ou dispositivo comprometido. Navegadores sem Web Crypto/IndexedDB requerem nova autorização manual.
- Teste canal/filme/série com fonte autorizada; feche e reabra o app, repita. Para VOD, verifique a posição após fechar. Teste a organização das séries e as telas de Smart TVs. Não afirme funcionamento em todos os modelos sem testes físicos.
## Segurança e limites
O gerenciamento possui comandos fixos, sem execução de código remoto. O segredo do ADM é servidor-a-servidor, o token do aparelho é armazenado em hash no servidor; o aplicativo guarda o próprio token no armazenamento local. Não é um mecanismo DRM nem impede uso externo de URLs de mídia. A infra de produção não deve ser alterada até validação e aprovação explícita. O estado de gerenciamento pressupõe uma única instância do servidor e volume persistente; para escalonamento, migre para banco transacional.
