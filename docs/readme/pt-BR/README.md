# Primeiros passos com o Oh My Dev Company

[Todos os idiomas](../README.md) · [English](../../../README.md) · [한국어](../../../README.ko.md)

O Oh My Dev Company (OMDC) é um aplicativo para Windows x64 que permite coordenar uma equipe de desenvolvimento formada por agentes de IA. Converse com o diretor técnico de IA sobre o seu objetivo, confira a proposta e decida quando iniciar a tarefa. Você pode acompanhar o trabalho de cada agente e consultar o resultado de uma revisão independente.

**A interface está disponível apenas em inglês e coreano.** Este guia usa os nomes dos botões em inglês.

[![Lista de tarefas e conversa no projeto de exemplo de gestão de pedidos, com a interface em inglês](../../images/office-en-130.jpg)](../../tour-en.md#workspace)

[Ver mais telas da interface em inglês (v1.3.0)](../../tour-en.md)

**Prévia da versão 1.4.0 (ainda não publicada)**

Vários agentes com a mesma função podem trabalhar em paralelo. Você pode acompanhar o consumo de cada agente. Os testes de interação no navegador comparam o estado antes e depois da ação. Se o resultado da integração contínua for desconhecido, ele fica pendente de verificação.

Use **Check test environment** para conferir os pré-requisitos locais. Para executar todos os testes do Vitest, autorize um único pacote confiável por commit de base. O script de teste deve ser exatamente `vitest run`. Comandos de shell arbitrários não são permitidos.

## Instalação e atualização no Windows

**Antes de atualizar**, feche o OMDC. Na pasta `%LOCALAPPDATA%\Oh My Dev Company\ai-office-os-data`, faça backup do banco de dados, dos arquivos associados e das cópias de trabalho que quiser manter. Deixe a pasta `codex-home` fora do backup, pois ela contém credenciais de acesso.

1. Baixe o ZIP para Windows x64 e o arquivo `.sha256` na página da [versão estável mais recente](https://github.com/YoungsikMoon/oh-my-dev-company/releases/latest). Confira se o hash SHA-256 do ZIP corresponde ao valor publicado.
2. Extraia todo o conteúdo do ZIP em uma nova pasta no computador. O aplicativo requer o Microsoft Edge WebView2. O Windows pode exibir um aviso porque o executável não tem assinatura digital.
3. Abra `omdc.exe` e selecione **English** na primeira execução. Em **Settings → Language · 한국어**, você pode definir separadamente o idioma da interface e o das respostas da IA.

## Experimente o projeto de exemplo

Selecione **Open sample project** para explorar uma tarefa simulada em outra janela sem precisar entrar na sua conta. Se você já tiver projetos, execute `.\omdc.exe --demo` na pasta onde extraiu o ZIP.

- Abra uma tarefa e acesse **Workflow** para ver como os agentes passam o trabalho de um para o outro e quais ajustes foram solicitados na revisão.
- Em **Final report**, veja primeiro as alterações, os resultados dos testes e os riscos pendentes. Depois de revisar o relatório, selecione **Mark complete** para encerrar a tarefa.

Os nomes no organograma são apelidos dos agentes de IA. Em **Team & roles**, você pode alterar os apelidos e as funções. O uso desses nomes não indica que as pessoas citadas participem do projeto ou o recomendem.

## Trabalhe no seu próprio projeto

1. Volte à janela principal. Instale uma versão compatível do Codex pela Microsoft Store, selecione **Sign in with ChatGPT** e conclua o login no navegador. Para alterar código, você também precisa do Git.
2. Use **Add project** para selecionar uma pasta local. Clique em **Enable director chat** para conversar com o diretor técnico de IA.
3. Descreva seu objetivo em **New task → Discuss**. Confira o plano e o material a compartilhar antes de clicar em **Start task**.

As instruções e os materiais que você autorizar serão enviados à OpenAI e poderão consumir parte da sua cota de uso. Remova dados confidenciais antes do envio. A equipe trabalha em uma cópia isolada do repositório Git. Tanto a aplicação das alterações no repositório original quanto o envio ao GitHub exigem sua aprovação.

Em [**New task → Record external work**](../../tour-en.md#external), você pode registrar para revisão o trabalho concluído em outra ferramenta. O OMDC separa os resultados enviados das verificações que ele próprio realizou e salva o relatório sem acionar a IA nem alterar o código original.
