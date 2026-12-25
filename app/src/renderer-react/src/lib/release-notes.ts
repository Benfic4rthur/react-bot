export interface ReleaseNote {
  version: string;
  date: string;
  items: readonly string[];
}

export const RELEASE_NOTES: readonly ReleaseNote[] = [
  {
    version: "0.113.1",
    date: "25/12/2026",
    items: [
      "Entre as etapas, o campo de texto fica fechado e só abre quando você clica em Solicitar alterações.",
      "Cada melhoria aumenta só o último número da versão do projeto; cada etapa pronta aumenta o do meio.",
    ],
  },
  {
    version: "0.113.0",
    date: "25/12/2026",
    items: [
      "Depois de aprovar uma etapa, dá para pedir uma melhoria antes de continuar. Ela não conta como etapa.",
      "A próxima etapa só começa quando você clicar em Continuar.",
    ],
  },
  {
    version: "0.112.0",
    date: "24/12/2026",
    items: [
      "Quando um agente precisa de permissão, o pedido aparece aqui e no celular, com Permitir e Recusar.",
      "O trabalho não falha mais por causa de um pedido de permissão escondido.",
    ],
  },
  {
    version: "0.111.9",
    date: "24/12/2026",
    items: ["Ao reabrir e retomar, a tela mostra a lista de tarefas atual do agente, sem os itens cancelados."],
  },
  {
    version: "0.111.8",
    date: "24/12/2026",
    items: [
      "Ao retomar, o que você cancelou ou adiou sai da lista de tarefas do agente.",
      "Os envios ao GitHub saem só no seu nome, sem coautor.",
    ],
  },
  {
    version: "0.111.7",
    date: "24/12/2026",
    items: [
      "Novo botão Solicitar alteração: o que você escreve vai na hora para quem está trabalhando. O chat normal só responde perguntas.",
    ],
  },
  {
    version: "0.111.6",
    date: "24/12/2026",
    items: ["O que você escreve durante o trabalho chega na hora ao agente que está trabalhando, sem pausar."],
  },
  {
    version: "0.111.5",
    date: "24/12/2026",
    items: ["Continuar mesmo assim: com a franquia no fim, o trabalho avisa do risco e volta sem esperar ela renovar."],
  },
  {
    version: "0.111.4",
    date: "23/12/2026",
    items: ["O esforço de um agente volta ao que você escolheu mesmo se você mudar o do reserva no meio."],
  },
  {
    version: "0.111.3",
    date: "23/12/2026",
    items: ["Atualizar um programa seu não falha mais por o TunaBot estar aberto."],
  },
  {
    version: "0.111.2",
    date: "23/12/2026",
    items: [
      "O instalador da versão que você aprovou abre sem o aviso de segurança do Windows.",
      "O registro da publicação mostra certo se o repositório é privado ou público.",
    ],
  },
  {
    version: "0.111.1",
    date: "23/12/2026",
    items: ["A confirmação do seu recado aparece embaixo da mensagem, com a hora em que o agente recebeu."],
  },
  {
    version: "0.111.0",
    date: "23/12/2026",
    items: [
      "Botões para mostrar a janela que o agente está testando e tirar o som dela.",
      "Quem implementa testa só o que mudou; o teste mais completo fica com o revisor, com limite de tempo.",
    ],
  },
  {
    version: "0.110.0",
    date: "23/12/2026",
    items: [
      "O agente sabe quanto resta da franquia e pausa antes de ela acabar, com tudo salvo.",
      "Quando a franquia renova, ele continua sozinho, na mesma conversa.",
    ],
  },
  {
    version: "0.109.1",
    date: "23/12/2026",
    items: ["As pastas fechadas para os agentes voltam ao normal também quando dois trabalham ao mesmo tempo."],
  },
  {
    version: "0.109.0",
    date: "23/12/2026",
    items: [
      "Repositório privado: o TunaBot avisa quando o programa não vai se atualizar sozinho.",
      "Um passo a passo ensina a configurar a atualização automática, com código pronto e teste no final.",
    ],
  },
  {
    version: "0.108.1",
    date: "23/12/2026",
    items: [
      "Nos cartões com botões, o texto usa a largura toda e os botões ficam embaixo.",
      "O recado do agente, ao abrir em Ver mais, aparece inteiro e com títulos, listas e tabelas.",
    ],
  },
  {
    version: "0.108.0",
    date: "23/12/2026",
    items: [
      "Botão Atualizar programa quando há uma versão do projeto mais nova que a instalada.",
      "Aplicativos com repositório privado podem receber atualizações por um endereço próprio.",
    ],
  },
  {
    version: "0.107.4",
    date: "23/12/2026",
    items: ["O computador e o celular mostram a mesma porcentagem da rodada, sempre a real."],
  },
  {
    version: "0.107.3",
    date: "23/12/2026",
    items: [
      "Quando as rodadas acabam e sobra problema, a tela de aprovação avisa e lista o que ficou pendente.",
      "Solicitar ajustes já leva essa lista para quem implementa.",
      "Cada resposta mostra quanto tempo o agente levou, junto dos tokens.",
    ],
  },
  {
    version: "0.107.2",
    date: "23/12/2026",
    items: [
      "O cartão do agente mostra quantos arquivos mudaram de verdade na etapa, mesmo quando ele edita por comando.",
      "A barra do trabalho inteiro agora é da rodada: começa do zero em cada uma e anda com as tarefas.",
      "A temperatura máxima tem a opção de 103 °C, e o desligamento espera 1 minuto depois do aviso.",
      "Comandos que só leem o código contam como consultas ao código, e não mais como comandos ou testes.",
    ],
  },
  {
    version: "0.107.1",
    date: "23/12/2026",
    items: [
      "As respostas de quem implementa e de quem avalia aparecem inteiras na conversa.",
      "As respostas antigas que estavam cortadas são recuperadas ao abrir.",
      "O aviso de esforço explica quem decidiu não subir e por quê.",
    ],
  },
  {
    version: "0.107.0",
    date: "23/12/2026",
    items: [
      "Ao aprovar, o TunaBot também publica a versão do aplicativo que você está criando, e quem já o tem recebe a atualização.",
      "Vale para programas de computador preparados para se atualizar pelo GitHub, em repositório público.",
      "Se só a versão falhar, o botão Publicar a versão tenta de novo sem travar a próxima etapa.",
    ],
  },
  {
    version: "0.106.0",
    date: "23/12/2026",
    items: [
      "Botão direito no ícone da bandeja mostra quem está trabalhando, a tarefa, o andamento e a franquia.",
      "Passar o mouse no ícone da bandeja mostra um resumo rápido.",
      "Ver todas as etapas abre para cima, com a lista inteira à vista.",
      "A porcentagem da etapa segue a contagem de tarefas prontas.",
    ],
  },
  {
    version: "0.105.2",
    date: "23/12/2026",
    items: ["O botão Retomar trabalho libera sozinho quando os agentes terminam de carregar."],
  },
  {
    version: "0.105.1",
    date: "23/12/2026",
    items: [
      "A lista de tarefas continua a mesma quando a franquia volta ou o trabalho é retomado.",
      "As mensagens do agente aparecem inteiras, sem corte, com Ver mais nas longas.",
      "O ícone do painel no iPhone mostra quantos avisos chegaram.",
    ],
  },
  {
    version: "0.105.0",
    date: "22/12/2026",
    items: [
      "Aprovar uma etapa sobe para o GitHub e para. A próxima só começa quando você clicar em Continuar.",
      "O celular avisa quando o envio ao GitHub terminou ou falhou.",
    ],
  },
  {
    version: "0.104.1",
    date: "22/12/2026",
    items: [
      "Pausa pedida vale mesmo se a franquia acabar ou a internet cair antes.",
      "Trabalho arquivado não volta a rodar sozinho.",
      "Nunca há dois agentes do mesmo trabalho mexendo nos arquivos.",
      "Se o computador dormir durante a contagem, ele não desliga ao acordar.",
      "Mudar o esforço não zera mais o tempo de trabalho.",
    ],
  },
  {
    version: "0.104.0",
    date: "22/12/2026",
    items: [
      "O celular mostra o esforço de cada agente e deixa mudar.",
      "Com o trabalho rodando, só o esforço de quem está trabalhando fica travado.",
      "Mudar o esforço à mão não desliga mais o aumento automático do revisor.",
    ],
  },
  {
    version: "0.103.5",
    date: "22/12/2026",
    items: ["Retomar um trabalho não refaz mais uma etapa que já tinha terminado: segue para a próxima."],
  },
  {
    version: "0.103.4",
    date: "22/12/2026",
    items: ["Pausar com segurança não espera mais uma lista de tarefas parada: pausa no fim do passo atual."],
  },
  {
    version: "0.103.3",
    date: "22/12/2026",
    items: ["Ao retomar um trabalho, o agente refaz a lista de tarefas com o que já está pronto marcado."],
  },
  {
    version: "0.103.2",
    date: "22/12/2026",
    items: [
      "Se a franquia for redefinida antes da hora, o trabalho continua sozinho em cerca de 1 minuto.",
      "O celular mostra a franquia do agente também com o trabalho pausado.",
    ],
  },
  {
    version: "0.103.1",
    date: "22/12/2026",
    items: [
      "Pausar um trabalho agora interrompe o agente de verdade.",
      "Depois de atualizar ou reiniciar, o agente só volta quando você clica em Retomar trabalho.",
      "Dois agentes não mexem mais nos mesmos arquivos ao mesmo tempo.",
    ],
  },
  {
    version: "0.103.0",
    date: "22/12/2026",
    items: [
      "O topo do painel do celular mostra a franquia de 5 horas e da semana do agente que está trabalhando.",
      "Toque nela para ver quando cada uma renova.",
    ],
  },
  {
    version: "0.102.0",
    date: "22/12/2026",
    items: [
      "O celular mostra ao vivo a temperatura do computador. Ligue em Configurações > Remote Control.",
      "Você escolhe a temperatura máxima e recebe um aviso quando passar dela.",
      "Se quiser, o computador desliga sozinho quando fica 1 minuto acima do máximo e não esfria.",
      "Dá para desligar o computador pelo celular. Os trabalhos param e ficam salvos.",
    ],
  },
  {
    version: "0.101.0",
    date: "22/12/2026",
    items: [
      "O painel do celular tem um visual novo, com o agente trabalhando, o progresso e as tarefas organizadas.",
      "O celular agora mostra os projetos, além dos trabalhos.",
      "Pelo celular você cria um trabalho novo, renomeia, arquiva e apaga direto da lista.",
      "Apagar pede confirmação e não mexe nos arquivos do projeto.",
    ],
  },
  {
    version: "0.100.1",
    date: "22/12/2026",
    items: [
      "Quem administra o painel do celular vê a franquia diária mesmo com o Remote Control fechado em Configurações.",
      "O repositório do GitHub e os agentes do projeto agora ficam só na conversa, não mais no topo da tela inicial.",
      "Clicar no robô do TunaBot abre sempre a tela inicial geral, sem o projeto selecionado.",
      "O painel do celular não fica mais preso em Conectando.",
      "A tela da franquia mostra as duas permissões que a chave do Cloudflare precisa.",
    ],
  },
  {
    version: "0.100.0",
    date: "22/12/2026",
    items: [
      "Pelo celular você aprova, pede ajustes, pergunta, pausa, retoma e começa a próxima etapa.",
      "Arquive trabalhos e projetos pelo celular. A lista é a mesma do computador.",
      "Já tinha um celular conectado? Ligue Permitir comandos pelo celular em Configurações, Remote Control.",
      "O esforço da revisão que ficou alto por causa de uma versão antiga volta ao que você escolheu.",
    ],
  },
  {
    version: "0.99.1",
    date: "22/12/2026",
    items: [
      "A próxima etapa de um projeto continua na mesma tarefa, sem abrir um trabalho de manutenção.",
      "Corrigida a falha ao planejar em projetos que já geraram um instalador.",
      "Apagar o trabalho de uma etapa não faz mais o projeto perder o botão de continuar.",
    ],
  },
  {
    version: "0.99.0",
    date: "22/12/2026",
    items: [
      "Remote Control: conecte o celular por QR Code em Configurações e acompanhe os trabalhos de qualquer lugar.",
      "O celular recebe avisos de plano pronto, entrega para aprovar, franquia, trabalho concluído e erro.",
      "Você vê os celulares liberados, quem está conectado agora e pode desconectar quando quiser.",
    ],
  },
  {
    version: "0.98.1",
    date: "22/12/2026",
    items: ["Escolher Nenhuma como agente reserva agora fica salvo."],
  },
  {
    version: "0.98.0",
    date: "22/12/2026",
    items: [
      "O esforço da implementação só sobe quando a avaliação escreve um motivo, e só para aquela rodada.",
      "Cada etapa ou pedido novo começa no esforço que você escolheu, sem herdar o aumento da etapa anterior.",
    ],
  },
  {
    version: "0.97.0",
    date: "22/12/2026",
    items: [
      "Se a franquia de todos os agentes do papel acabar, o trabalho espera e continua sozinho quando ela renovar.",
      "Sem agente reserva, o trabalho espera o principal voltar. A tela mostra o horário e deixa cancelar a espera.",
      "Quando a franquia do principal volta, ele reassume o lugar do reserva na etapa seguinte.",
    ],
  },
  {
    version: "0.96.0",
    date: "22/12/2026",
    items: [
      "Você pode perguntar durante o trabalho: outro agente responde na conversa e quem está trabalhando não para.",
      "O que você escreve durante o trabalho agora chega de verdade aos agentes das etapas seguintes.",
      "Os agentes recebem a regra de fechar as janelas e os programas que abriram assim que cada teste termina.",
    ],
  },
  {
    version: "0.95.0",
    date: "22/12/2026",
    items: [
      "Em projeto com etapas, cada etapa aprovada sobe para o GitHub. O TunaBot confere o envio e só então começa a próxima.",
      "Se o envio de uma etapa falhar, ele avisa e mostra o botão Enviar de novo antes de seguir.",
      "O instalador e as atualizações ficaram bem menores: eles levavam uma cópia do modelo de ditado que não era usada.",
      "Ao abrir, o TunaBot apaga essa cópia antiga e libera cerca de 640 MB. O ditado continua igual.",
    ],
  },
  {
    version: "0.94.0",
    date: "22/12/2026",
    items: [
      "Projetos grandes são divididos em etapas, e o TunaBot guarda a lista. Ao aprovar uma, aparece o botão para continuar na próxima, com o seu pedido original.",
      "Enquanto faltar etapa, o projeto aparece como pendente. Cada etapa só começa com o seu clique.",
      "Quando você responde a um plano, o planejador ajusta o plano anterior em vez de começar outro.",
    ],
  },
  {
    version: "0.93.6",
    date: "22/12/2026",
    items: [
      'Prompts muito grandes, com mais de 100 mil caracteres, funcionam sem cortar nada. Antes, o trabalho parava com "Message is too long".',
      "Trabalhos que pararam por esse motivo continuam em Retomar trabalho.",
    ],
  },
  {
    version: "0.93.5",
    date: "22/12/2026",
    items: [
      "Dá para excluir projetos vazios pela lixeira ou pelo botão direito. A pasta do computador não é apagada.",
      "Projetos com trabalhos, incluindo os arquivados, continuam protegidos contra exclusão.",
    ],
  },
  {
    version: "0.93.4",
    date: "22/12/2026",
    items: [
      "Trabalho novo tem um campo só para descrever a tarefa, com anexos e ditado por voz. O chat aparece depois do início.",
      "O texto da tarefa não se perde mais quando você sai da tela e volta.",
    ],
  },
  {
    version: "0.93.3",
    date: "21/12/2026",
    items: [
      "O Onboarding com agentes reais funciona do começo ao fim. Antes, parava na primeira fase.",
      "Os agentes isolados rodam Node, npm, Git e sites locais. Eles gravam só na pasta da tarefa e não abrem suas pastas pessoais nem outros projetos.",
      "Projetos com ganchos de commit ou com .env.example publicam sem travar, e o commit leva exatamente o que você aprovou.",
      "Se um agente não abre, o TunaBot avisa na hora. Discos que o Windows não consegue proteger, como HD externo em exFAT, ganham um aviso no trabalho.",
    ],
  },
  {
    version: "0.93.2",
    date: "21/12/2026",
    items: ["Na atualização, um atum nada enchendo a faixa de água no lugar da barra verde."],
  },
  {
    version: "0.93.1",
    date: "21/12/2026",
    items: [
      "Isolamento real de leitura e escrita no Windows (AppContainer) para Antigravity, Claude Code e GPT Codex nas etapas protegidas, sem mexer nas permissões das suas pastas pessoais.",
      "Botão Auditar sempre acessível no cabeçalho da manutenção, inclusive sem tarefa ativa, com comparação de achados na reauditoria e suporte a alterações locais e arquivos novos.",
      "Identidade independente entre tarefas, branches e pull requests: feedbacks voltam para o mesmo PR, o merge de um PR antigo não fecha tarefas novas e publicações interrompidas retomam sem duplicar.",
      "Memória técnica preservada após arquivar o Onboarding, detecção de alterações locais sem commit e sincronização paginada do GitHub com proteção contra limites da API.",
    ],
  },
  {
    version: "0.93.0",
    date: "21/12/2026",
    items: [
      "Onboarding: os agentes estudam um projeto existente (pasta ou GitHub) sem mudar nada e entregam um relatório com o que aprenderam.",
      "Projetos de empresa ou de outras pessoas: cada tarefa ganha uma branch e um pull request, sem escrita direta na base.",
      "Botão Auditar: dois agentes procuram problemas no projeto ou nas alterações, e você escolhe o que corrigir.",
      "O TunaBot acompanha o pull request: avisa quando pedem alterações, resolve o feedback na mesma branch e comemora o merge.",
    ],
  },
  {
    version: "0.92.5",
    date: "21/12/2026",
    items: [
      "Cada tarefa ganha o próprio resumo de tempo, tokens e franquia, com o tempo real dos agentes trabalhando.",
      "O esforço da implementação sobe sozinho a cada rodada de correção.",
      "O TunaBot procura atualização com mais frequência e tenta de novo se a busca falhar.",
    ],
  },
  {
    version: "0.92.4",
    date: "21/12/2026",
    items: [
      "O cartão mostra o que o agente faz agora (lendo, editando, rodando testes) e um placar de leituras, edições e testes.",
      "A reserva só fica enquanto o principal está sem franquia: quando a franquia volta, o principal reassume.",
      "Pausar com segurança também funciona quando o agente não tem lista de tarefas.",
    ],
  },
  {
    version: "0.92.3",
    date: "21/12/2026",
    items: [
      "Pausar com segurança: o trabalho pausa quando a tarefa atual termina, com o progresso salvo.",
      "Ao sair pela bandeja com trabalho rodando, o TunaBot pergunta antes de fechar.",
      "Depois de fechar, faltar luz ou cair a internet, o agente retoma de onde parou, sem refazer tudo. Se for a internet, ele volta sozinho.",
    ],
  },
  {
    version: "0.92.2",
    date: "21/12/2026",
    items: [
      "Agente reserva: escolha em Detalhes quem assume cada papel se a franquia acabar. Ele recebe o contexto e continua de onde o outro parou.",
      "O cartão do trabalho mostra o percentual do trabalho inteiro e o da etapa, a tarefa atual e a lista de tarefas do agente.",
      "Cada tarefa concluída aparece na conversa, e os avisos dos agentes vêm em português.",
    ],
  },
  {
    version: "0.92.1",
    date: "21/12/2026",
    items: [
      "Os seus trabalhos agora ficam num arquivo com o nome TunaBot. A troca é automática e o arquivo antigo só é apagado depois de conferido.",
    ],
  },
  {
    version: "0.92.0",
    date: "20/12/2026",
    items: [
      "O ReactBot agora se chama TunaBot (Task Unification Network for Agents).",
      "Seus projetos, conversas e configurações continuam todos aqui.",
      "O aviso do robô na bandeja agora fica na tela até você abrir a conversa, abrir o TunaBot ou fechar no ×.",
    ],
  },
  {
    version: "0.91.53",
    date: "20/12/2026",
    items: ["Preparação para o novo nome do app: o atualizador já reconhece o TunaBot."],
  },
  {
    version: "0.91.52",
    date: "20/12/2026",
    items: [
      "Escalonamento automático e configurável de esforço exclusivo da Revisão: a rodada 1 respeita a configuração do usuário e, nas rodadas seguintes, o avaliador pode subir 1 nível apenas da revisão quando há riscos críticos, regressões recorrentes ou correções complexas.",
      "Nova chave para ligar ou desligar o escalonamento automático em Configuração dos agentes e franquias, com prioridade para alterações manuais, registros completos no histórico e restauração do padrão em novos trabalhos.",
      "Cards de trabalhos recentes redesenhados em visual minimalista e inteiro clicável, com tipo, menu ⋯, título, projeto, status, avatar real do agente, etapa e horário.",
      "Trabalhos arquivados não aparecem mais na barra lateral dos projetos com o filtro Todos ativo — somente em Arquivados ou na aba Trabalhos arquivados.",
    ],
  },
  {
    version: "0.91.51",
    date: "19/12/2026",
    items: [
      "Todas as seções do painel Detalhes (Nome do trabalho, Aplicativo Windows/Site Web, Agentes, Arquivos alterados, Testes e Revisões) agora são sanfonáveis com persistência ao navegar ou reiniciar o ReactBot.",
    ],
  },
  {
    version: "0.91.50",
    date: "19/12/2026",
    items: [
      "Novo visual do banner de Trabalho de criação concluído e aprovado: texto em largura total, selo Chat encerrado, botões alinhados embaixo e remoção do botão Nova manutenção.",
    ],
  },
  {
    version: "0.91.49",
    date: "19/12/2026",
    items: [
      "O card de Aprovação final (Aprovar entrega) agora renderiza Markdown completo (tabelas, títulos, listas, negrito e links clicáveis) e inclui os botões de Copiar, Ouvir e resumo de tokens/franquia.",
      "Os achados da revisão em Ver registro também usam Markdown completo, e prévias curtas não exibem mais sintaxe crua.",
      "A barra de filtros (Todos, Ativos, Aprovação e Arquivados) agora fica sempre em uma única linha, sem quebrar Arquivados para baixo.",
      "O ReactBot agora sempre abre maximizado ao iniciar.",
    ],
  },
  {
    version: "0.91.48",
    date: "19/12/2026",
    items: [
      "Destaque visual diferenciado entre trabalhos de Manutenção (âmbar) e de Criação (azul) nos cards e na barra lateral.",
      "Novo arquivamento de trabalhos e projetos pelo botão direito, com abas Trabalhos recentes / Trabalhos arquivados no centro e filtro Arquivados na barra lateral.",
      "Arquivar um projeto também arquiva os trabalhos dele dos recentes; desarquivar o projeto devolve o projeto sem reenviar os trabalhos para os recentes até você desarquivá-los manualmente.",
      "Cada etapa em execução agora exibe uma porcentagem estimada de avanço (~XX%) e uma barra de progresso baseada nos passos do plano, marcos concluídos e atividade da etapa.",
    ],
  },
  {
    version: "0.91.47",
    date: "19/12/2026",
    items: [
      "Removidos os cards duplicados de Abrir aplicativo no painel Detalhes, deixando apenas um card limpo no topo.",
      "O campo de mensagem agora expande automaticamente conforme o texto cresce (tanto digitando quanto ditando).",
      "Corrigido o ditado por voz para aguardar o fim da transcrição antes de enviar, limpar sempre o campo após o envio e finalizar mais rápido sem duplicar mensagens.",
    ],
  },
  {
    version: "0.91.46",
    date: "19/12/2026",
    items: [
      "Ao finalizar ou aprovar um trabalho, um banner com gráfico no fim da conversa detalha o tempo total, os tokens e a franquia consumida separadamente por agente (GPT · Codex, Claude Code e Antigravity).",
      "Trabalhos de criação aprovados agora encerram o chat de texto para manter o histórico limpo e oferecem o botão Abrir trabalho de manutenção, já configurado com a mesma pasta, repositório GitHub e agentes.",
      "O painel Detalhes (e o banner final) agora identifica se o projeto é um Aplicativo Windows instalado ou um Site Web, com botões diretos para abrir o aplicativo, rodar o instalador (.exe), abrir no GitHub Pages ou iniciar a prévia local.",
      "Os marcadores de decisão e revisão agora usam português acentuado natural (ex.: Decisão: Pronto para aprovação e Veredicto: Correções necessárias), corrigindo também mensagens antigas já salvas e a leitura em voz alta.",
    ],
  },
  {
    version: "0.91.45",
    date: "19/12/2026",
    items: [
      "As respostas do Implementador, Revisor e Avaliador agora vêm formatadas em Markdown completo (títulos, listas, tabelas e links clicáveis) e trazem botões de Copiar, Ouvir e contagem de tokens.",
      "Respostas curtas já aparecem abertas; respostas extensas abrem com a formatação completa na sanfona e também expandem automaticamente quando você clica em Ouvir.",
    ],
  },
  {
    version: "0.91.44",
    date: "19/12/2026",
    items: [
      "Agora você pode renomear qualquer trabalho pelo menu do botão direito, pelo botão de lápis no topo da conversa ou no painel Detalhes.",
      "Enquanto um agente trabalha, a barra de status mostra em tempo real os retornos parciais de progresso e há quanto tempo houve atividade, além de ler tokens de contexto em provedores como o Antigravity.",
      "A lista lateral de projetos agora lembra quais sanfonas você deixou recolhidas ou abertas ao navegar entre trabalhos, abrir Configurações ou reabrir o ReactBot.",
    ],
  },
  {
    version: "0.91.43",
    date: "18/12/2026",
    items: [
      "O ícone do ReactBot na bandeja do Windows mostra quantas conversas têm avisos não lidos, mesmo após reiniciar. Clique para abrir a conversa ou escolher uma na lista. O robô animado continua aparecendo por 15 segundos.",
    ],
  },
  {
    version: "0.91.42",
    date: "18/12/2026",
    items: [
      "Com o ReactBot na bandeja do Windows, o robô aparece quando um trabalho termina, precisa de aprovação ou é interrompido por um erro. Clique nele para abrir a conversa correspondente.",
    ],
  },
  {
    version: "0.91.41",
    date: "18/12/2026",
    items: [
      "O botão Ouvir guarda no computador os dois primeiros blocos das três respostas mais recentes de cada conversa, começando pela última. O cache reaproveita o áudio ao reabrir o ReactBot, acompanha a voz escolhida e remove os trechos menos usados recentemente ao atingir 3 GB.",
    ],
  },
  {
    version: "0.91.40",
    date: "18/12/2026",
    items: [
      "O botão Ouvir agora lê cada recurso e sua disponibilidade na mesma frase. Santa, Alex e Douglas distinguem as marcas de sim e não nas tabelas.",
    ],
  },
  {
    version: "0.91.39",
    date: "18/12/2026",
    items: [
      "O ReactBot baixa sozinho, um por vez, tudo o que precisa: a voz, o modelo do ditado e os programas do GPT e do Claude. Um aviso no topo mostra o que está baixando.",
    ],
  },
  {
    version: "0.91.38",
    date: "18/12/2026",
    items: ["O agente parado na linha das etapas voltou a aparecer dormindo, com os zZ."],
  },
  {
    version: "0.91.37",
    date: "18/12/2026",
    items: [
      "Em Configurações > Tela do trabalho, escolha entre a tela Minimalista e a Detalhada, que mostra tudo como antes. Muda na hora.",
    ],
  },
  {
    version: "0.91.36",
    date: "18/12/2026",
    items: [
      "Tela do trabalho mais limpa: as etapas ficam numa linha só, e Simulação e Agentes reais viraram um botão único.",
      "Copiar e Ouvir viraram ícones. Nas respostas antigas, eles e o gasto aparecem ao passar o mouse.",
      "Fluxogramas aparecem desenhados na resposta, com um botão para ver o código.",
      "O título da janela mostra o nome do trabalho aberto.",
    ],
  },
  {
    version: "0.91.35",
    date: "18/12/2026",
    items: [
      "Ditado: em Configurações > Ditado por voz, escolha se o pedido é enviado sozinho quando você fica 3 segundos sem falar, ou se você mesmo envia.",
    ],
  },
  {
    version: "0.91.34",
    date: "18/12/2026",
    items: [
      "Prévia de sites: quando a resposta traz um endereço local (como http://localhost:5173), a página abre num painel ao lado da conversa.",
      "No painel dá para recarregar, abrir no navegador de verdade ou fechar.",
    ],
  },
  {
    version: "0.91.33",
    date: "18/12/2026",
    items: [
      "Ditado por voz: clique no microfone ao lado do clipe, fale, e o texto aparece na caixa enquanto você fala.",
      "O ditado roda no seu computador, sem internet. Na primeira vez ele baixa o modelo de voz (670 MB).",
    ],
  },
  {
    version: "0.91.32",
    date: "18/12/2026",
    items: ['Nova seção "Novidades" aqui nas Configurações, com o que mudou em cada versão.'],
  },
  {
    version: "0.91.31",
    date: "18/12/2026",
    items: [
      "Anexos grandes mostram uma barra de progresso enquanto são lidos e enviados.",
      "Enquanto o agente trabalha, a faixa dos robôs mostra o tempo desde o seu pedido e os tokens gastos até agora.",
      "A última resposta de cada pedido mostra o total: tempo, tokens e quanto foi gasto da franquia de 5h e da semanal.",
      "Agora dá para anexar arquivos antes de escolher a pasta do trabalho.",
    ],
  },
  {
    version: "0.91.30",
    date: "18/12/2026",
    items: ["O gasto de tokens e de franquia também aparece nas respostas que só tiram uma dúvida."],
  },
  {
    version: "0.91.29",
    date: "18/12/2026",
    items: [
      "Clique em qualquer anexo para ver uma prévia dentro do app, antes ou depois de enviar.",
      "PDF abre no leitor, planilha CSV vira tabela, e Word ou Excel abrem no programa do Windows.",
    ],
  },
  {
    version: "0.91.28",
    date: "18/12/2026",
    items: [
      "O agente não tem mais limite de tempo enquanto trabalha. A etapa só é encerrada se ele ficar 15 minutos parado.",
      "Um selo mostra a permissão dos agentes: acesso total, sem pedir aprovação.",
    ],
  },
  {
    version: "0.91.27",
    date: "18/12/2026",
    items: ['Em "Ver registro", textos repetidos aparecem fechados.'],
  },
  {
    version: "0.91.26",
    date: "18/12/2026",
    items: [
      "Cada resposta mostra quantos tokens gastou e quanto usou da franquia de 5h e da semanal.",
      "A caixa de texto não encolhe mais ao ser puxada.",
    ],
  },
  {
    version: "0.91.25",
    date: "18/12/2026",
    items: [
      "Clique numa imagem anexada para vê-la grande.",
      "A barra de download da atualização também aparece nas Configurações.",
    ],
  },
  {
    version: "0.91.24",
    date: "18/12/2026",
    items: ["A engrenagem das Configurações foi para o pé da barra lateral.", "O Ouvir não lê mais emojis."],
  },
  {
    version: "0.91.23",
    date: "18/12/2026",
    items: ["Links nas respostas abrem com um clique: sites no navegador, arquivos no programa certo."],
  },
  {
    version: "0.91.22",
    date: "18/12/2026",
    items: ['Botão "Início" nas Configurações para voltar à tela inicial.'],
  },
  {
    version: "0.91.21",
    date: "18/12/2026",
    items: [
      "A voz do Ouvir é baixada sozinha logo que o app abre.",
      "O Ouvir começa a falar na hora, sem esperar a resposta inteira virar áudio.",
    ],
  },
  {
    version: "0.91.20",
    date: "18/12/2026",
    items: [
      "Botões Copiar e Ouvir embaixo de cada resposta, com vozes brasileiras que rodam no seu computador.",
      "Apagar um trabalho também apaga os anexos dele.",
    ],
  },
  {
    version: "0.91.19",
    date: "18/12/2026",
    items: ["Passe o mouse num provedor para ver as franquias de 5h e semanal e quando renovam."],
  },
  {
    version: "0.91.18",
    date: "18/12/2026",
    items: ["As seções das Configurações abrem e fecham, e lembram como você deixou."],
  },
  {
    version: "0.91.16",
    date: "18/12/2026",
    items: ["Anexe PDF, Word, planilhas e imagens nas mensagens: pelo clipe, arrastando ou colando com Ctrl+V."],
  },
  {
    version: "0.91.15",
    date: "18/12/2026",
    items: [
      "Uma faixa acima da caixa de texto mostra os robôs: dormindo quando nada roda, acordado quando trabalham.",
      "As respostas aparecem formatadas, com tabelas, listas e negrito.",
    ],
  },
  {
    version: "0.91.12",
    date: "18/12/2026",
    items: ['A tela inicial mostra as franquias numa faixa compacta. Clique em "Franquias" para ver os detalhes.'],
  },
  {
    version: "0.91.10",
    date: "18/12/2026",
    items: [
      'Botão "Reenviar" numa mensagem que falhou.',
      'Botão "Não fazer nada agora" para fechar um plano sem implementar.',
      "Uma pergunta simples recebe só a resposta, sem pedir aprovação de plano.",
    ],
  },
  {
    version: "0.91.9",
    date: "17/12/2026",
    items: ["Quando a franquia de um provedor acaba, o aviso explica isso com clareza."],
  },
  {
    version: "0.91.7",
    date: "17/12/2026",
    items: ["Cada papel já começa com o melhor modelo do seu provedor."],
  },
  {
    version: "0.91.6",
    date: "17/12/2026",
    items: [
      "Escolha modelo e esforço para cada papel: no padrão, no projeto ou no trabalho.",
      "Novo tipo de trabalho: projeto de manutenção.",
      "O plano espera a sua aprovação antes da implementação.",
    ],
  },
  {
    version: "0.91.4",
    date: "17/12/2026",
    items: [
      "Projetos se abrem para mostrar os trabalhos de cada um.",
      "Mande um novo pedido num trabalho já concluído para continuar nele.",
    ],
  },
  {
    version: "0.91.3",
    date: "17/12/2026",
    items: ["O ReactBot pergunta antes de baixar uma atualização e mostra o progresso do download."],
  },
];
