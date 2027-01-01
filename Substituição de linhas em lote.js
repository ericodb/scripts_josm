"use strict";

// Substitui a geometria de linhas antigas (com ID) pela de linhas novas (sem ID), em lote.
// Selecione as antigas e as novas e execute: cada antiga forma par com a nova mais parecida,
// recebe a geometria dela e mantém ID, etiquetas e relações. A nova é apagada.

// --- IMPORTAÇÕES ---
const Way = Java.type("org.openstreetmap.josm.data.osm.Way");
const Node = Java.type("org.openstreetmap.josm.data.osm.Node");
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification = Java.type("org.openstreetmap.josm.gui.Notification");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const ChangeCommand = Java.type("org.openstreetmap.josm.command.ChangeCommand");
const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
const DeleteCommand = Java.type("org.openstreetmap.josm.command.DeleteCommand");
const UIManager = Java.type("javax.swing.UIManager");
const JLabel = Java.type("javax.swing.JLabel");
const JOptionPane = Java.type("javax.swing.JOptionPane");
const BorderFactory = Java.type("javax.swing.BorderFactory");
const Color = Java.type("java.awt.Color");
const ArrayList = Java.type("java.util.ArrayList");

(function() {
    const ds = MainApplication.getLayerManager().getEditDataSet();

    // --- FUNÇÕES AUXILIARES ---

    // Usa um JLabel próprio porque o texto padrão da Notification pode sair cortado
    function avisar(linhas, icone) {
        const html = linhas.map(l => l.replace(/ /g, "&nbsp;")).join("<br>");
        const rotulo = new JLabel("<html>" + html + "</html>");
        rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
        rotulo.setForeground(Color.BLACK);
        const aviso = new Notification();
        aviso.setContent(rotulo);
        aviso.setIcon(UIManager.getIcon("OptionPane." + icone)).show();
    }

    function paraArray(colecao) {
        const lista = [];
        const it = colecao.iterator();
        while (it.hasNext()) lista.push(it.next());
        return lista;
    }

    function paraLista(array) {
        const lista = new ArrayList();
        array.forEach(item => lista.add(item));
        return lista;
    }

    function nosDe(way) {
        return paraArray(way.getNodes());
    }

    // Em graus de latitude; corrige o encurtamento da longitude
    function distancia(a, b) {
        const dLon = (a.lon - b.lon) * Math.cos(a.lat * Math.PI / 180);
        return Math.hypot(dLon, a.lat - b.lat);
    }

    function posicao(node) {
        return { lon: node.lon(), lat: node.lat() };
    }

    // Nós na mesma posição (precisão do OSM, 7 casas) são tratados como um só
    function chave(node) {
        return node.lat().toFixed(7) + "|" + node.lon().toFixed(7);
    }

    function linhasQueUsam(node) {
        return paraArray(node.getReferrers()).filter(r => r instanceof Way);
    }

    function emRelacao(prim) {
        return paraArray(prim.getReferrers()).some(r => !(r instanceof Way));
    }

    // Nó com etiqueta ou membro de relação nunca é apagado
    function temValorProprio(node) {
        return node.isTagged() || emRelacao(node);
    }

    // --- FORMAÇÃO DOS PARES ---

    // Pontos igualmente espaçados ao longo da linha, para comparar traçados
    // sem depender da quantidade de nós de cada um
    function amostrar(way) {
        const TOTAL = 9;
        const pts = nosDe(way).map(posicao);
        const acumulado = [0];
        for (let i = 1; i < pts.length; i++) {
            acumulado.push(acumulado[i - 1] + distancia(pts[i - 1], pts[i]));
        }
        const comprimento = acumulado[acumulado.length - 1];
        const amostras = [];
        let s = 0;
        for (let k = 0; k < TOTAL; k++) {
            const alvo = comprimento * k / (TOTAL - 1);
            while (s < pts.length - 2 && acumulado[s + 1] < alvo) s++;
            const fim = pts[Math.min(s + 1, pts.length - 1)];
            const trecho = comprimento > 0 ? acumulado[s + 1] - acumulado[s] : 0;
            const t = trecho > 0 ? Math.min(1, (alvo - acumulado[s]) / trecho) : 0;
            amostras.push({
                lon: pts[s].lon + (fim.lon - pts[s].lon) * t,
                lat: pts[s].lat + (fim.lat - pts[s].lat) * t
            });
        }
        return amostras;
    }

    function media(a, b) {
        return a.reduce((soma, p, i) => soma + distancia(p, b[i]), 0) / a.length;
    }

    // Os pares mais parecidos são formados primeiro, qualquer que seja a ordem da seleção
    function formarPares(antigas, novas) {
        const amostrasNovas = novas.map(amostrar);
        const candidatos = [];
        antigas.forEach(antiga => {
            const a = amostrar(antiga);
            novas.forEach((nova, i) => {
                const direta = media(a, amostrasNovas[i]);
                const inversa = media(a, amostrasNovas[i].slice().reverse());
                candidatos.push({
                    antiga: antiga, nova: nova,
                    dist: Math.min(direta, inversa),
                    invertida: inversa < direta && !antiga.isClosed() && !nova.isClosed()
                });
            });
        });
        candidatos.sort((x, y) => x.dist - y.dist);
        const usadas = new Set();
        return candidatos.filter(c => {
            if (usadas.has(c.antiga) || usadas.has(c.nova)) return false;
            usadas.add(c.antiga);
            usadas.add(c.nova);
            return true;
        });
    }

    // --- PLANEJAMENTO ---
    // Todos os pares são tratados em conjunto, e cada posição das linhas novas recebe UM nó final:
    //   1. um nó que já está lá e não pode sair: tem ID, etiqueta, relação ou liga a outra linha;
    //   2. senão, um nó da linha antiga, movido para lá (preserva ID e histórico);
    //   3. senão, o próprio nó da linha nova.
    // Assim nós compartilhados continuam compartilhados, sem cópias sobrepostas,
    // e tudo que ficou sem uso pode ser apagado.
    function planejar(pares) {
        const envolvidas = new Set();
        pares.forEach(p => { envolvidas.add(p.antiga); envolvidas.add(p.nova); });
        const ligadoAFora = n => linhasQueUsam(n).some(w => !envolvidas.has(w));

        const nosNovas = new Set(), nosAntigas = new Set();
        pares.forEach(p => {
            nosDe(p.nova).forEach(n => nosNovas.add(n));
            nosDe(p.antiga).forEach(n => nosAntigas.add(n));
        });
        const posicoesNovas = new Set(Array.from(nosNovas, chave));

        // 1. Nós que já estão no lugar e ficam
        const finalEm = new Map();
        const fixar = n => { if (!finalEm.has(chave(n))) finalEm.set(chave(n), n); };
        const ficam = Array.from(nosNovas).filter(n => !n.isNew() || temValorProprio(n) || ligadoAFora(n));
        ficam.filter(n => !n.isNew()).forEach(fixar);
        nosAntigas.forEach(n => {
            if (!nosNovas.has(n) && ligadoAFora(n) && posicoesNovas.has(chave(n))) fixar(n);
        });
        ficam.forEach(fixar);

        // Nó novo que só liga linhas pode ceder o lugar a outro na mesma posição
        function finalDe(n) {
            return !n.isNew() || temValorProprio(n) ? n : finalEm.get(chave(n));
        }

        // 2. Reaproveita os nós antigos que não prendem nenhuma linha de fora
        const livres = new Set(Array.from(nosAntigas).filter(n => !nosNovas.has(n) && !ligadoAFora(n)));
        const mover = [];

        function ocupar(antigo, vaga) {
            finalEm.set(chave(vaga), antigo);
            livres.delete(antigo);
            if (chave(antigo) !== chave(vaga)) mover.push({ no: antigo, destino: vaga.getCoor() });
        }

        function vagas(nos) {
            const vistas = new Set();
            return nos.filter(n => {
                const k = chave(n);
                if (finalEm.has(k) || vistas.has(k)) return false;
                vistas.add(k);
                return true;
            });
        }

        // Retira da lista e devolve o nó mais próximo (undefined se ela estiver vazia)
        function retirarMaisProximo(node, lista) {
            let melhor = -1, menor = Infinity;
            lista.forEach((outro, i) => {
                const d = distancia(posicao(node), posicao(outro));
                if (d < menor) { menor = d; melhor = i; }
            });
            return melhor === -1 ? undefined : lista.splice(melhor, 1)[0];
        }

        function ocuparMaisProxima(antigo, disponiveis) {
            const vaga = retirarMaisProximo(antigo, disponiveis);
            if (vaga) ocupar(antigo, vaga);
        }

        // Quem já está na posição certa não sai dela
        const vagaEm = new Map(vagas(Array.from(nosNovas)).map(n => [chave(n), n]));
        Array.from(livres).forEach(n => {
            if (vagaEm.has(chave(n)) && !finalEm.has(chave(n))) ocupar(n, vagaEm.get(chave(n)));
        });

        // Cruzamento entre antigas vai para o cruzamento entre as novas correspondentes
        const paresPorPosicao = new Map(), paresPorAntigo = new Map();
        const anotar = (mapa, k, i) => {
            if (!mapa.has(k)) mapa.set(k, new Set());
            mapa.get(k).add(i);
        };
        pares.forEach((p, i) => {
            nosDe(p.nova).forEach(n => anotar(paresPorPosicao, chave(n), i));
            nosDe(p.antiga).forEach(n => anotar(paresPorAntigo, n, i));
        });
        const cruzamentosNovos = vagas(Array.from(nosNovas)).filter(n => paresPorPosicao.get(chave(n)).size > 1);
        Array.from(livres).filter(n => paresPorAntigo.get(n).size > 1).forEach(n => {
            const dele = paresPorAntigo.get(n);
            const emComum = v => Array.from(paresPorPosicao.get(chave(v))).filter(i => dele.has(i)).length;
            const disponiveis = vagas(cruzamentosNovos);
            const maximo = Math.max(0, ...disponiveis.map(emComum));
            if (maximo > 1) ocuparMaisProxima(n, disponiveis.filter(v => emComum(v) === maximo));
        });

        // Os demais, dentro do próprio par; os com etiqueta ou relação escolhem primeiro
        pares.forEach(p => {
            const disponiveis = vagas(nosDe(p.nova));
            Array.from(new Set(nosDe(p.antiga))).filter(n => livres.has(n) && temValorProprio(n))
                .forEach(n => ocuparMaisProxima(n, disponiveis));
        });
        pares.forEach(p => {
            const disponiveis = vagas(nosDe(p.nova));
            const comuns = Array.from(new Set(nosDe(p.antiga))).filter(n => livres.has(n) && !temValorProprio(n));
            // Quem está em menor número escolhe, para cada nó se mover o mínimo
            if (comuns.length > disponiveis.length) {
                disponiveis.forEach(vaga => ocupar(retirarMaisProximo(vaga, comuns), vaga));
            } else {
                comuns.forEach(n => ocuparMaisProxima(n, disponiveis));
            }
        });

        // 3. Sem nó antigo disponível: fica o próprio nó novo
        nosNovas.forEach(fixar);

        // Lista de nós de uma linha com as trocas aplicadas, sem repetir vizinhos
        const trocar = nos => {
            const lista = [];
            nos.map(n => nosNovas.has(n) ? finalDe(n) : n)
                .forEach(n => { if (lista[lista.length - 1] !== n) lista.push(n); });
            return lista;
        };
        const alteracoes = pares.map(p => ({ way: p.antiga, nos: trocar(nosDe(p.nova)) }));
        const emUso = new Set();
        alteracoes.forEach(a => a.nos.forEach(n => emUso.add(n)));

        // Linha de fora presa a um nó novo que cedeu o lugar acompanha a troca
        const deFora = new Set();
        nosNovas.forEach(n => {
            if (finalDe(n) === n) return;
            linhasQueUsam(n).forEach(w => { if (!envolvidas.has(w)) deFora.add(w); });
        });
        deFora.forEach(w => alteracoes.push({ way: w, nos: trocar(nosDe(w)) }));

        // Sobras: nós das linhas envolvidas que ninguém mais usa
        const sobras = Array.from(new Set([...nosAntigas, ...nosNovas])).filter(n =>
            !emUso.has(n) && linhasQueUsam(n).every(w => envolvidas.has(w) || deFora.has(w)));

        // Ligações com linhas de fora que a nova geometria não tem mais
        let desligadas = 0;
        pares.forEach((p, i) => {
            const vizinhas = nos => {
                const s = new Set();
                nos.forEach(n => linhasQueUsam(n).forEach(w => { if (!envolvidas.has(w)) s.add(w); }));
                return s;
            };
            const depois = vizinhas(alteracoes[i].nos);
            vizinhas(nosDe(p.antiga)).forEach(w => { if (!depois.has(w)) desligadas++; });
        });

        return {
            mover: mover,
            alteracoes: alteracoes,
            apagar: sobras.filter(n => !temValorProprio(n)),
            soltosComDados: sobras.filter(temValorProprio).length,
            adicionados: Array.from(emUso).filter(n => n.isNew()).length,
            desligadas: desligadas
        };
    }

    // Fora da área baixada pode haver linhas presas a estes nós que o JOSM não mostra
    function confirmarAreaBaixada(plano) {
        const area = ds.getDataSourceArea();
        const fora = plano.mover.map(m => m.no).concat(plano.apagar).filter(n =>
            !n.isNew() && (area === null || !area.contains(n.lon(), n.lat()))).length;
        if (fora === 0) return true;
        const opcoes = Java.to(["Continuar mesmo assim", "Cancelar"], "java.lang.Object[]");
        const texto = "<html>Nós fora da área baixada que seriam movidos ou apagados: <b>" + fora + "</b><br><br>"
            + "Pode haver outras linhas ligadas a eles que não aparecem no mapa.<br>"
            + "O mais seguro é cancelar e baixar a área antes.</html>";
        return JOptionPane.showOptionDialog(MainApplication.getMainFrame(), texto,
            "Fora da área baixada", JOptionPane.DEFAULT_OPTION, JOptionPane.WARNING_MESSAGE,
            null, opcoes, opcoes[1]) === 0;
    }

    // --- LÓGICA PRINCIPAL ---
    if (!ds) {
        avisar(["Nenhuma camada de edição ativa."], "errorIcon");
        return;
    }

    const antigas = [], novas = [];
    paraArray(ds.getSelectedWays()).forEach(w => {
        if (w.isDeleted() || w.hasIncompleteNodes() || w.getNodesCount() < 2) return;
        if (w.isNew()) novas.push(w);
        else antigas.push(w);
    });

    if (antigas.length === 0 || novas.length === 0) {
        avisar(["Selecione linhas antigas (com ID) e novas (sem ID)."], "warningIcon");
        return;
    }

    const pares = formarPares(antigas, novas);

    // Apagar uma nova que é membro de relação deixaria a relação quebrada
    if (pares.some(p => emRelacao(p.nova))) {
        avisar(["Há linha nova que é membro de relação.",
            "Remova-a da relação antes de substituir."], "warningIcon");
        return;
    }

    const plano = planejar(pares);
    if (!confirmarAreaBaixada(plano)) return;

    // Tudo em uma única etapa de desfazer
    const cmds = new ArrayList();
    plano.mover.forEach(m => {
        const copia = new Node(m.no);
        copia.setCoor(m.destino);
        cmds.add(new ChangeCommand(m.no, copia));
    });
    plano.alteracoes.forEach(a => cmds.add(new ChangeNodesCommand(a.way, paraLista(a.nos))));
    pares.forEach(p => cmds.add(new DeleteCommand(ds, p.nova)));
    plano.apagar.forEach(n => cmds.add(new DeleteCommand(ds, n)));
    const etiquetadosMovidos = plano.mover.filter(m => m.no.isTagged()).length;
    const antigosApagados = plano.apagar.filter(n => !n.isNew()).length;
    UndoRedoHandler.getInstance().add(new SequenceCommand("Substituir linhas em lote", cmds));

    const linhas = [
        "Linhas substituídas: <b>" + pares.length + "</b>",
        "Nós movidos (IDs mantidos): <b>" + plano.mover.length + "</b>",
        "Nós adicionados (novos): <b>" + plano.adicionados + "</b>",
        "Nós antigos (com ID) apagados: <b>" + antigosApagados + "</b>"
    ];
    const semPar = antigas.length + novas.length - 2 * pares.length;
    const invertidas = pares.filter(p => p.invertida).length;
    const conferir = [];
    if (semPar > 0) conferir.push("Linhas sem par (não alteradas): <b>" + semPar + "</b>");
    if (invertidas > 0) conferir.push("Linhas com o sentido invertido: <b>" + invertidas + "</b>");
    if (plano.desligadas > 0) conferir.push("Ligações desfeitas com outras linhas: <b>" + plano.desligadas + "</b>");
    if (etiquetadosMovidos > 0) conferir.push("Nós com etiqueta movidos: <b>" + etiquetadosMovidos + "</b>");
    if (plano.soltosComDados > 0) {
        conferir.push("Nós soltos mantidos (têm etiqueta ou relação): <b>" + plano.soltosComDados + "</b>");
    }
    if (conferir.length > 0) linhas.push("<b>Confira:</b>");
    avisar(linhas.concat(conferir), conferir.length > 0 ? "warningIcon" : "informationIcon");
})();
