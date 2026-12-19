// "Como usar": guia do sistema dentro do próprio painel (funciona sem internet, não depende de link compartilhado)
const SECOES = [
  { id: 'inicio', icone: '🚀', titulo: 'Primeiros passos', html: `
    <p>No primeiro acesso, o painel mostra o quadro <b>Primeiros passos da loja</b> com 7 tarefas. Com elas feitas, a loja já pode vender. Enquanto a loja não tiver endereço, a tela do endereço abre sozinha uma vez por dia.</p>
    <ol>
      <li><b>Endereço da loja</b>: escreva o endereço e acerte o pino no mapa. É com ele que o app calcula o frete e mostra o mapa ao cliente e ao motoboy.</li>
      <li><b>Horário</b>: os dias e horas em que a loja abre. Sem horário, a loja aparece ABERTA 24 horas para os clientes; fora do horário, o site avisa que está fechada.</li>
      <li><b>Logo e cor</b>: coloque o logo, a foto de capa, as cores e o WhatsApp da loja.</li>
      <li><b>Produtos</b>: cadastre o cardápio com fotos e preços. Para ganhar tempo, use <b>Configurações → Importar cardápio</b> (modelo pronto do seu ramo ou planilha).</li>
      <li><b>Taxa de frete</b>: como cobrar a entrega (taxa única, por distância ou por bairro).</li>
      <li><b>Chave Pix</b>: o sistema gera o QR Code do Pix já com o valor, no caixa, no balcão e no app do motoboy.</li>
      <li><b>Abrir caixa CX1</b>: abra o primeiro caixa, informando quanto dinheiro tem na gaveta para troco.</li>
    </ol>
    <p>Depois, ajuste em <b>Configurações</b>:</p>
    <ul>
      <li><b>Equipe e entregadores</b>: convide funcionários e motoboys.</li>
    </ul>
    <p>O link da sua loja fica no topo de <b>Configurações</b>, com <b>Copiar link</b> e <b>Ver como o cliente vê</b>. É esse link que você divulga no WhatsApp, Instagram e Google.</p>` },
  { id: 'planos', icone: '⭐', titulo: 'Planos: Essencial e Pro', html: `
    <p>Os dois planos vendem pelo cardápio online sem comissão. A diferença está em quantas pessoas e caixas a loja usa e em alguns recursos de controle. O teste grátis vem com tudo do Pro.</p>
    <table><thead><tr><th>Recurso</th><th>Essencial</th><th>Pro</th></tr></thead><tbody>
      <tr><td>Cardápio, pedidos, painel, cozinha, Pix, frete, estoque, fidelidade</td><td>Sim</td><td>Sim</td></tr>
      <tr><td>App do motoboy e cliente vendo a moto no mapa</td><td>Sim</td><td>Sim</td></tr>
      <tr><td>Funcionários com login (o dono não conta)</td><td>1</td><td>10</td></tr>
      <tr><td>Motoboys</td><td>2</td><td>15</td></tr>
      <tr><td>Caixas</td><td>1</td><td>8</td></tr>
      <tr><td>Relatórios, auditoria, acerto e repasse dos motoboys</td><td>Não</td><td>Sim</td></tr>
      <tr><td>CPF/CNPJ na nota e emissão de NFC-e (Nota Fiscal Paulista)</td><td>Não</td><td>Sim</td></tr>
    </tbody></table>
    <p>No Essencial, o que é do Pro aparece com 🔒; ao tocar, dá para mudar de plano por Pix ou falar com o suporte. A tela <b>Equipe</b> mostra quantos logins já estão em uso.</p>
    <p><b>Passou do limite?</b> Ninguém é apagado: os cadastrados há mais tempo continuam, os outros ficam sem entrar até alguém sair da equipe ou a loja mudar para o Pro. Cada pagamento libera 30 dias e soma os dias que faltavam, mesmo trocando de plano.</p>` },
  { id: 'cliente', icone: '🛍️', titulo: 'Como o cliente compra', html: `
    <p>O cliente pede pelo link da loja, no celular ou no computador, sem baixar aplicativo.</p>
    <ol>
      <li><b>Escolhe os produtos</b> na vitrine, com fotos, ofertas e estoque atualizado.</li>
      <li><b>Informa entrega ou retirada.</b> Na entrega, o frete é calculado pelo endereço antes de fechar.</li>
      <li><b>Escolhe como pagar:</b> Pix (QR Code com o valor exato), cartão pelo app (com o Pix automático do Mercado Pago ligado), cartão na entrega ou dinheiro com troco.</li>
      <li><b>Acompanha o pedido</b>: vê cada etapa, o motoboy no mapa e conversa com a loja e com o entregador pelo chat.</li>
      <li><b>Avalia o pedido</b> depois da entrega (o dono vê em <b>Relatórios → Avaliações</b>).</li>
    </ol>
    <p>Outros jeitos de vender:</p>
    <ul>
      <li><b>QR Code para mesa</b>: cartaz para imprimir; o cliente pede da mesa pelo celular.</li>
      <li><b>Pedido Balcão / Telefone</b>: o funcionário lança o pedido de quem ligou ou está no balcão.</li>
      <li><b>Cartão fidelidade</b>: a cada X pedidos, o cliente ganha desconto automático.</li>
    </ul>
    <p>Proteção contra golpe: o site lembra o cliente de pagar só o valor exato e só pelos canais da loja, e trocar a conta Pix exige a senha do dono de novo.</p>` },
  { id: 'pedidos', icone: '📋', titulo: 'Painel de pedidos', html: `
    <p>Os pedidos andam por quatro colunas (no celular, viram abas com contador):</p>
    <table><thead><tr><th>Coluna</th><th>O que significa</th><th>O que fazer</th></tr></thead><tbody>
      <tr><td>Novos</td><td>Pedido acabou de chegar</td><td>Aceitar e mandar para o preparo</td></tr>
      <tr><td>Preparo / Separação</td><td>Cozinha ou estoque montando</td><td>Marcar como pronto</td></tr>
      <tr><td>Rota</td><td>Saiu com o motoboy (ou aguarda retirada)</td><td>Acompanhar; o motoboy dá a baixa</td></tr>
      <tr><td>Feitos</td><td>Entregues e ocorrências do dia</td><td>Conferir os avisos</td></tr>
    </tbody></table>
    <ul>
      <li><b>Resumo no WhatsApp</b>: ao tocar em <b>Aceitar</b>, o WhatsApp abre na conversa do cliente com o número do pedido, itens, total, tempo de entrega e o link para acompanhar. É só tocar em enviar. Se fechar sem querer, abra "Ver detalhes" › <b>Reenviar resumo</b>. Para desligar: Configurações › Aparência.</li>
      <li><b>Topo do painel</b>: as etiquetas mostram se a loja está recebendo pedidos, o caixa e a internet (verde = tudo certo). Os números mostram, ao vivo, os pedidos novos, em preparo, na rota e o vendido hoje.</li>
      <li><b>Campainha</b>: toque na etiqueta amarela "Campainha desligada" para ligar o som de pedido novo (a tela também fica acordada).</li>
      <li><b>Pausar pedidos</b>: para de receber pedidos pelo site por um tempo.</li>
      <li><b>Entrega + Retirada / Só retirada / Entrega própria</b>: como a loja está atendendo agora.</li>
      <li><b>Cozinha</b>: tela só com os pedidos a preparar, em letras grandes, para tablet ou TV.</li>
      <li><b>Estoque</b>: ajuste rápido de quantidade.</li>
      <li><b>Motoboys</b>: mapa com os motoboys na rua e as entregas do dia.</li>
    </ul>
    <p>A tela de pedidos pode ficar aberta em vários aparelhos ao mesmo tempo; todos veem os mesmos pedidos na hora.</p>` },
  { id: 'caixa', icone: '💰', titulo: 'Caixa e PDV', html: `
    <p><b>Abrir o caixa:</b> toque em <b>Abrir caixa</b> e informe o dinheiro de troco na gaveta. O sistema sugere o valor que o último fechamento deixou; se for diferente, o dono recebe um aviso. Quando um funcionário do caixa entra com a senha e o caixa está fechado, ele abre sozinho com o valor que ficou na gaveta.</p>
    <p><b>PDV (caixa do balcão):</b> busca por nome ou código de barras, pagamento misto, recibo e atalhos: segure Alt e aperte o número (Alt+2 busca, Alt+4 pagamento, Alt+Enter conclui a venda). As teclas F2, F4 e F10 também valem num teclado comum; no notebook elas costumam ser do Windows.</p>
    <p><b>Vários caixas:</b> cada aparelho que abre o PDV vira um caixa (CX1, CX2...), com operador, dinheiro e fechamento próprios. O Essencial tem 1 caixa; o Pro, até 8.</p>
    <ul>
      <li>A mesma pessoa não abre dois caixas ao mesmo tempo.</li>
      <li>Ninguém assume um caixa aberto por outra pessoa sem que ela feche antes.</li>
      <li>Pedidos do site entram no caixa principal (CX1).</li>
      <li>Todo caixa aceita todas as formas de pagamento, inclusive dinheiro. Para um caixa não receber dinheiro, desligue a gaveta em <b>Configurações → Configurar caixas</b>.</li>
    </ul>
    <p><b>Durante o turno</b>, em <b>Central do caixa → Despesa, sangria ou suprimento</b>:</p>
    <table><thead><tr><th>Lançamento</th><th>Quando usar</th></tr></thead><tbody>
      <tr><td>Despesa</td><td>Pago com dinheiro da gaveta (gás, gelo, embalagem)</td></tr>
      <tr><td>Sangria</td><td>Dinheiro tirado para guardar (cofre, banco)</td></tr>
      <tr><td>Suprimento</td><td>Dinheiro colocado na gaveta (reforço de troco)</td></tr>
      <tr><td>Troco ao motoboy</td><td>Dinheiro que o motoboy leva para dar troco</td></tr>
    </tbody></table>
    <p><b>Fechar o caixa</b> (<b>Central do caixa → Fechar o caixa agora</b>):</p>
    <ol>
      <li>O sistema avisa pendências (pedidos em andamento, motoboy sem acerto).</li>
      <li>Contagem cega: conta o dinheiro sem ver quanto deveria ter.</li>
      <li>Na conferência, se um pedido foi marcado com a forma errada, use <b>Corrigir forma de pagamento de um pedido</b>.</li>
      <li>Informa quanto fica na gaveta e quanto foi retirado.</li>
      <li>O fechamento é selado: não muda mais, só pode ser reaberto.</li>
    </ol>
    <p><b>Corrigir uma diferença:</b></p>
    <ul>
      <li><b>Abertura digitada errado</b> (tinha R$ 50, digitou R$ 40): com o caixa aberto, lance um <b>Suprimento</b> da diferença com o motivo. Digitou a mais: lance uma <b>Sangria</b>.</li>
      <li><b>Caixa já fechado:</b> <b>Central do caixa → Histórico e consolidado do dia → Reabrir</b> (PIN do dono e motivo), corrija e toque em <b>Fechar de novo</b>. Fica a versão 2; a versão 1 continua no histórico.</li>
      <li><b>Não achou a causa:</b> deixe a diferença e escreva a justificativa. Não lance nada só para zerar.</li>
    </ul>` },
  { id: 'motoboy', icone: '🛵', titulo: 'Motoboys e entregas', html: `
    <p>O motoboy usa o app do entregador no celular, pelo link da loja terminado em <b>/motoboy</b>, com a conta cadastrada em <b>Equipe e entregadores</b>.</p>
    <table><thead><tr><th>Aba</th><th>Para que serve</th></tr></thead><tbody>
      <tr><td>Assumir entrega</td><td>Pedidos prontos esperando motoboy</td></tr>
      <tr><td>Minha rota</td><td>Entregas dele, em ordem, com mapa, chat e baixa</td></tr>
      <tr><td>Hoje</td><td>Quanto ele ganhou no dia</td></tr>
      <tr><td>Acerto</td><td>O que ele deve à loja e o que a loja deve a ele</td></tr>
    </tbody></table>
    <ol>
      <li>O motoboy assume o pedido e sai; o cliente passa a vê-lo no mapa.</li>
      <li>Ao chegar, pode pedir para a loja avisar o cliente pelo WhatsApp.</li>
      <li>A baixa exige estar a até 100 m do endereço (150 m em condomínio ou zona rural). Mais longe, o app pede justificativa, que o dono vê no aviso do painel, em <b>Feitos</b> e nos relatórios.</li>
      <li>Sem sinal, a baixa fica guardada no celular e é enviada quando o sinal voltar.</li>
    </ol>
    <p><b>Chat:</b> cliente e motoboy conversam sem trocar telefone; mensagem nova aparece com contador vermelho em <b>Minha rota</b>.</p>
    <p><b>Acerto (plano Pro):</b> em <b>Configurações → Repasse dos motoboys</b> o dono define diária, valor por entrega, chuva e meta. O acerto é feito no caixa, com PIN e recibo em duas vias.</p>` },
  { id: 'equipe', icone: '👥', titulo: 'Equipe e acessos', html: `
    <table><thead><tr><th>Acesso</th><th>O que vê e faz</th></tr></thead><tbody>
      <tr><td>Dono</td><td>Tudo, inclusive valores financeiros, configurações e equipe</td></tr>
      <tr><td>Gerente</td><td>Pedidos, caixa e relatórios da operação; recebe os avisos de divergência</td></tr>
      <tr><td>Balcão</td><td>Pedidos, PDV e o próprio caixa</td></tr>
      <tr><td>Cozinha</td><td>Só a tela da cozinha</td></tr>
      <tr><td>Entregador</td><td>Só o app do motoboy</td></tr>
    </tbody></table>
    <p>Limite de logins: Essencial, 1 funcionário e 2 motoboys; Pro, 10 funcionários e 15 motoboys (o dono não conta).</p>
    <p><b>PIN do dono:</b> senha curta para cancelar venda, tirar item, reabrir caixa ou corrigir pagamento. No Pro, tudo fica em <b>Central do caixa → Auditoria</b>.</p>` },
  { id: 'relatorios', icone: '📊', titulo: 'Relatórios e avisos', html: `
    <p>Tudo no botão <b>Relatórios</b>. <b>Como está a loja</b> e <b>Relatório de vendas</b> são do plano Pro:</p>
    <ul>
      <li><b>Como está a loja</b>: vendas, pedidos, pagamentos, valor médio, tempo de entrega, mais vendidos e caixas fechados (hoje, 7 ou 30 dias).</li>
      <li><b>Relatório de vendas</b>, <b>Clientes</b>, <b>Avaliações</b> e <b>Carrinhos abandonados</b>.</li>
    </ul>
    <p>O quadro <b>Precisa da sua atenção</b> junta o que saiu do normal: falta ou sobra na gaveta, diferença na passagem de caixa, motoboy sem acerto, entrega concluída longe do endereço, consumo interno alto e cancelamentos.</p>
    <p>Quando há divergência, dono e gerente veem um <b>aviso no topo do painel</b>. No Pro, <b>Ver agora</b> abre o relatório; no Essencial, mostra cada divergência com o que fazer. <b>Ok, já vi</b> esconde o aviso naquele aparelho.</p>` },
  { id: 'nota', icone: '🧾', titulo: 'Nota fiscal (CPF e NFC-e)', html: `
    <p>Recurso do plano <b>Pro</b>. Fica em <b>⚙ Configurações → 🧾 Nota fiscal</b>.</p>
    <p><b>1. CPF/CNPJ na nota:</b> ligue "Perguntar CPF ou CNPJ na nota?". O campo aparece no cardápio online e no pagamento do caixa. É opcional e o sistema confere se o número é válido. No pedido aparece 🧾 e o número escondido (***.982.247-**); toque em <b>👁 Ver completo</b> para emitir a nota no seu sistema fiscal.</p>
    <p><b>Atenção:</b> o comprovante do sistema não é nota fiscal. A Nota Fiscal Paulista só vale com a NFC-e autorizada pela Secretaria da Fazenda.</p>
    <p><b>2. Emissão automática (NFC-e):</b> precisa de CNPJ, Inscrição Estadual, cadastro de emissor de NFC-e, certificado digital A1, código CSC e um serviço de emissão de notas (o contador ajuda). Preencha os dados, ligue o botão <b>🧾 Emitir NFC-e</b> e use-o no caixa ou no pedido. Se faltar algo, o botão avisa o que falta.</p>` },
  { id: 'rotina', icone: '🗓️', titulo: 'Rotina de um dia', html: `
    <ol>
      <li>Abrir o painel e tocar na etiqueta amarela <b>Campainha desligada</b> (ela fica verde: ligada).</li>
      <li>Abrir o caixa, conferindo o troco deixado pelo fechamento anterior.</li>
      <li>Abrir a tela da cozinha no tablet ou TV, se usar.</li>
      <li>Receber os pedidos: aceitar, preparar, marcar como pronto.</li>
      <li>Despachar: o motoboy assume no app, entrega e dá a baixa.</li>
      <li>Vender no balcão pelo PDV e lançar despesas, sangrias e trocos na hora.</li>
      <li>Ficar de olho nos avisos do topo do painel.</li>
      <li>Fazer o acerto dos motoboys.</li>
      <li>Fechar o caixa: contar, conferir, corrigir e selar.</li>
      <li>Conferir o dia em <b>Relatórios → Como está a loja</b>.</li>
    </ol>
    <p>Uma vez por semana, baixe o backup em <b>Configurações → Baixar backup da loja</b>.</p>` }
];

// Palavras parecidas: quem digita a palavra da esquerda também acha as da direita
const SINONIMOS = {
  entregador: 'motoboy', entregadores: 'motoboy', moto: 'motoboy', corrida: 'motoboy', acerto: 'acerto',
  funcionario: 'equipe', funcionarios: 'equipe', atendente: 'equipe', gerente: 'gerente', senha: 'pin', acesso: 'equipe',
  sangria: 'sangria', gaveta: 'gaveta', troco: 'troco', fechar: 'fechamento', turno: 'turno', venda: 'pdv',
  cupom: 'nota fiscal', fiscal: 'nfc', cnpj: 'cpf', nfce: 'nfc',
  preco: 'produto', foto: 'produto', frete: 'taxa', bairro: 'frete', comprar: 'cliente',
  cartao: 'maquininha', assinatura: 'plano', vendas: 'relatorio', faturamento: 'relatorio', cozinha: 'preparo'
};
const semAcento = (t) => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function abrirAjuda(secaoInicial) {
  const overlay = document.createElement('div');
  overlay.className = 'gc-overlay dp-tela-cheia aj-overlay';
  overlay.innerHTML = `
    <div class="card aj-janela" role="dialog" aria-label="Como usar o sistema">
      <div class="aj-cabeca">
        <div><h3>📘 Como usar</h3><small>Pesquise uma palavra ou toque num assunto</small></div>
        <button class="btn-outline-sm" type="button" data-fechar aria-label="Fechar">✕ Fechar</button>
      </div>
      <div class="aj-busca">
        <input type="text" data-busca placeholder="🔎 O que você procura? Ex.: pix, fechar caixa, motoboy" aria-label="Pesquisar no guia" autocomplete="off" enterkeyhint="search" />
        <button type="button" class="btn-outline-sm" data-limpar hidden aria-label="Limpar a pesquisa">✕</button>
      </div>
      <p class="aj-nada" data-nada hidden>Não achei nada com essa palavra. Tente outra, como <b>caixa</b> ou <b>pedido</b>. <button type="button" class="btn-outline-sm" data-limpar2>Limpar a pesquisa</button></p>
      <div class="aj-indice">${SECOES.map(s => `<button type="button" data-ir="${s.id}">${s.icone} ${s.titulo}</button>`).join('')}</div>
      ${SECOES.map(s => `<details class="aj-secao" id="aj-${s.id}"${s.id === secaoInicial ? ' open' : ''}><summary>${s.icone} ${s.titulo}</summary><div class="aj-corpo">${s.html}</div></details>`).join('')}
    </div>`;
  document.body.appendChild(overlay);
  const fechar = () => { overlay.remove(); document.removeEventListener('keydown', tecla); };
  const tecla = (e) => { if (e.key === 'Escape') fechar(); };
  document.addEventListener('keydown', tecla);
  overlay.querySelector('[data-fechar]').onclick = fechar;
  overlay.querySelectorAll('[data-ir]').forEach(b => b.onclick = () => {
    const d = overlay.querySelector(`#aj-${b.dataset.ir}`);
    d.open = true;
    d.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });
  // ---- Pesquisa por palavra-chave ----
  const campo = overlay.querySelector('[data-busca]');
  const nada = overlay.querySelector('[data-nada]');
  const limpar = overlay.querySelector('[data-limpar]');
  const indice = overlay.querySelector('.aj-indice');
  const secoes = [...overlay.querySelectorAll('.aj-secao')].map(el => {
    const corpo = el.querySelector('.aj-corpo');
    return { el, corpo, original: corpo.innerHTML, texto: semAcento(el.querySelector('summary').textContent + ' ' + corpo.textContent) };
  });
  // Marca em amarelo cada palavra achada (só no texto, sem mexer nas tags)
  const marcar = (raiz, termos) => {
    const andar = document.createTreeWalker(raiz, NodeFilter.SHOW_TEXT);
    const nos = []; while (andar.nextNode()) nos.push(andar.currentNode);
    for (const no of nos) {
      const t = no.nodeValue; const base = semAcento(t); // mesma quantidade de letras (só tira acentos de letras simples)
      if (base.length !== t.length) continue;
      const trechos = [];
      for (const termo of termos) { let i = base.indexOf(termo); while (i >= 0) { trechos.push([i, i + termo.length]); i = base.indexOf(termo, i + termo.length); } }
      if (!trechos.length) continue;
      trechos.sort((a, b) => a[0] - b[0]);
      const frag = document.createDocumentFragment(); let pos = 0;
      for (const [a, b] of trechos) { if (a < pos) continue; frag.append(t.slice(pos, a)); const m = document.createElement('mark'); m.textContent = t.slice(a, b); frag.append(m); pos = b; }
      frag.append(t.slice(pos)); no.replaceWith(frag);
    }
  };
  const pesquisar = () => {
    const palavras = semAcento(campo.value).split(/\s+/).filter(w => w.length >= 2);
    limpar.hidden = !campo.value;
    secoes.forEach(s => { s.corpo.innerHTML = s.original; });
    if (!palavras.length) {
      secoes.forEach(s => { s.el.hidden = false; s.el.open = s.el.id === `aj-${secaoInicial}`; s.el.querySelector('.aj-qtd')?.remove(); s.el.parentNode.appendChild(s.el); });
      indice.hidden = false; nada.hidden = true; return;
    }
    // Cada palavra digitada precisa aparecer (ela mesma ou uma parecida). Nota: no título vale mais.
    const grupos = palavras.map(w => [w, ...Object.entries(SINONIMOS).filter(([k]) => w.length >= 3 && (k.startsWith(w) || w.startsWith(k))).flatMap(([, v]) => v.split(' '))]);
    const conta = (txt, t) => { let n = 0, i = txt.indexOf(t); while (i >= 0) { n++; i = txt.indexOf(t, i + t.length); } return n; };
    const notas = secoes.map(s => {
      const titulo = semAcento(s.el.querySelector('summary').textContent);
      let nota = 0;
      for (const g of grupos) {
        const n = g.reduce((acc, t) => acc + conta(s.texto, t) + (titulo.includes(t) ? 10 : 0), 0);
        if (!n) return { s, nota: 0 };
        nota += n;
      }
      return { s, nota };
    });
    const melhor = Math.max(0, ...notas.map(x => x.nota));
    let achou = 0;
    // Mostra do mais certeiro para o menos; abre só os mais certeiros (os outros ficam fechados, com o número de vezes)
    notas.sort((x, y) => y.nota - x.nota).forEach(({ s, nota }) => {
      s.el.hidden = !nota;
      s.el.parentNode.appendChild(s.el);
      const sum = s.el.querySelector('summary');
      sum.querySelector('.aj-qtd')?.remove();
      if (!nota) return;
      achou++;
      s.el.open = nota >= melhor * 0.4;
      if (!s.el.open) { const q = document.createElement('small'); q.className = 'aj-qtd'; q.textContent = ` · aparece aqui também`; sum.appendChild(q); }
      marcar(s.corpo, [...new Set(grupos.flat())].filter(t => t.length >= 2));
    });
    indice.hidden = true; nada.hidden = achou > 0;
  };
  campo.addEventListener('input', pesquisar);
  const zerar = () => { campo.value = ''; pesquisar(); campo.focus(); };
  limpar.onclick = zerar;
  overlay.querySelector('[data-limpar2]').onclick = zerar;
  if (secaoInicial) setTimeout(() => overlay.querySelector(`#aj-${secaoInicial}`)?.scrollIntoView({ block: 'start' }), 50);
}
