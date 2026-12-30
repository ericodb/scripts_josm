"use strict";

import { addResetCallback } from 'josm/context';

// IMPORTS
const Way             = Java.type("org.openstreetmap.josm.data.osm.Way");
const Node            = Java.type("org.openstreetmap.josm.data.osm.Node");
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const ChangeCommand   = Java.type("org.openstreetmap.josm.command.ChangeCommand");
const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
const ChangePropertyCommand = Java.type("org.openstreetmap.josm.command.ChangePropertyCommand");
const DeleteCommand   = Java.type("org.openstreetmap.josm.command.DeleteCommand");
const UIManager       = Java.type("javax.swing.UIManager");
const JLabel          = Java.type("javax.swing.JLabel");
const JOptionPane     = Java.type("javax.swing.JOptionPane");
const JPanel          = Java.type("javax.swing.JPanel");
const JRadioButton    = Java.type("javax.swing.JRadioButton");
const ButtonGroup     = Java.type("javax.swing.ButtonGroup");
const JDialog         = Java.type("javax.swing.JDialog");
const WindowConstants = Java.type("javax.swing.WindowConstants");
const Color           = Java.type("java.awt.Color");
const GridLayout      = Java.type("java.awt.GridLayout");
const BorderLayout    = Java.type("java.awt.BorderLayout");
const FlowLayout      = Java.type("java.awt.FlowLayout");
const JButton         = Java.type("javax.swing.JButton");
const BorderFactory   = Java.type("javax.swing.BorderFactory");
const ArrayList       = Java.type("java.util.ArrayList");
const SwingUtilities  = Java.type("javax.swing.SwingUtilities");

// Java.extend no escopo global — padrão correto GraalVM
const WindowAdapter = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const ActiveLayerChangeListener = Java.extend(
    Java.type("org.openstreetmap.josm.gui.layer.MainLayerManager$ActiveLayerChangeListener")
);

(function() {
    const layer   = MainApplication.getLayerManager().getEditLayer();
    const dataset = layer ? layer.data : null;

    if (!dataset) {
        new Notification("Nenhuma camada de edição ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    // AUXILIARES

    // Recebe uma ou mais linhas. Usa um JLabel próprio porque o texto padrão da Notification
    // pode quebrar linha depois de o tamanho ser calculado, cortando o final. Com espaços
    // inseparáveis e folga à direita, cada linha fica inteira.
    function avisar(linhas, icone) {
        const html = linhas.map(function(l) { return l.replace(/ /g, "&nbsp;"); }).join("<br>");
        const rotulo = new JLabel("<html>" + html + "</html>");
        rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
        // Preto, como nas notificações padrão do JOSM (a cor do JLabel é mais apagada)
        rotulo.setForeground(Color.BLACK);
        const aviso = new Notification();
        aviso.setContent(rotulo);
        aviso.setIcon(UIManager.getIcon("OptionPane." + icone)).show();
    }

    // Coleção Java → array JS (dataset.getNodes() e afins não têm .get(i))
    function paraArray(colecao) {
        const lista = [];
        const it = colecao.iterator();
        while (it.hasNext()) lista.push(it.next());
        return lista;
    }

    function paraLista(array) {
        const lista = new ArrayList();
        array.forEach(function(item) { lista.add(item); });
        return lista;
    }

    function getCleanNodes(way) {
        const nodes = paraArray(way.getNodes());
        return way.isClosed() ? nodes.slice(0, -1) : nodes;
    }

    function getCentroid(way) {
        const nodes = getCleanNodes(way);
        let lon = 0, lat = 0;
        nodes.forEach(function(n) { lon += n.lon(); lat += n.lat(); });
        return { lon: lon / nodes.length, lat: lat / nodes.length };
    }

    // Serve para comparar proximidade; corrige o encurtamento da longitude pela latitude
    function calcularDistancia(c1, c2) {
        const dLon = (c1.lon - c2.lon) * Math.cos(c1.lat * Math.PI / 180);
        return Math.hypot(dLon, c1.lat - c2.lat);
    }

    function posicao(node) {
        return { lon: node.lon(), lat: node.lat() };
    }

    // Nós na mesma posição (precisão do OSM, 7 casas) são tratados como um só
    function chavePosicao(node) {
        return node.lat().toFixed(7) + "|" + node.lon().toFixed(7);
    }

    function emRelacao(prim) {
        return paraArray(prim.getReferrers()).some(function(r) { return !(r instanceof Way); });
    }

    // Nó com etiqueta ou membro de relação nunca é apagado
    function temValorProprio(node) {
        return node.isTagged() || emRelacao(node);
    }

    function lerSelecao() {
        const antigas = [], novas = [];
        paraArray(dataset.getSelectedWays()).forEach(function(w) {
            if (w.isDeleted() || w.getNodesCount() === 0 || w.hasIncompleteNodes()) return;
            if (w.isNew()) novas.push(w); else antigas.push(w);
        });
        return { antigas: antigas, novas: novas };
    }

    // Fora da área baixada pode haver geometrias grudadas nestes nós que o JOSM não mostra.
    // Uma camada sem área baixada (ex.: objetos baixados por ID) também não dá essa garantia.
    function foraDaAreaBaixada(way) {
        const area = dataset.getDataSourceArea();
        return getCleanNodes(way).some(function(n) {
            return !n.isNew() && (area === null || !area.contains(n.lon(), n.lat()));
        });
    }

    // Retorna true se pode prosseguir
    function confirmarAreaBaixada(antigas) {
        const fora = antigas.filter(foraDaAreaBaixada).length;
        if (fora === 0) return true;
        const opcoes = Java.to(["Continuar mesmo assim", "Cancelar"], "java.lang.Object[]");
        const texto = "<html>Geometrias com ID total ou parcialmente fora da área baixada: <b>" + fora + "</b><br><br>"
            + "Pode haver outras geometrias grudadas nos nós delas que não aparecem no mapa<br>"
            + "e que seriam deformadas. O mais seguro é cancelar e baixar a área antes.</html>";
        return JOptionPane.showOptionDialog(MainApplication.getMainFrame(), texto,
            "Fora da área baixada", JOptionPane.DEFAULT_OPTION, JOptionPane.WARNING_MESSAGE,
            null, opcoes, opcoes[1]) === 0;
    }

    // TROCA DE GEOMETRIA
    // trocas: [{ destino, molde }] — destino recebe a geometria de molde.
    //   Modo 1: destino = antiga, molde = nova.
    //   Modo 2: a antiga recebe a nova principal; cada nova restante é destino e molde de si mesma.
    // doadoras: ways antigas cujos nós (com ID) serão reaproveitados.
    // apagar: ways novas que deixam de existir.
    //
    // Cada posição do molde recebe UM nó final, decidido antes de criar qualquer comando:
    //   1. o próprio nó do molde, se ele tem ID, etiqueta, ou liga a uma way/relação de fora;
    //   2. senão, um nó antigo livre, movido para lá (preserva ID e histórico);
    //   3. senão, o próprio nó novo do molde.
    // Quem ficou sem uso é apagado. Assim não sobram órfãos nem nós sobrepostos, e nós
    // compartilhados entre novas continuam compartilhados.
    function trocarGeometrias(nomeComando, trocas, doadoras, apagar) {
        const waysEnvolvidas = new Set(doadoras.concat(apagar));
        trocas.forEach(function(t) { waysEnvolvidas.add(t.destino); waysEnvolvidas.add(t.molde); });

        function soUsadoPelasEnvolvidas(node) {
            return paraArray(node.getReferrers()).every(function(r) {
                return !(r instanceof Way) || waysEnvolvidas.has(r);
            });
        }

        const nosMolde = new Set();
        trocas.forEach(function(t) {
            getCleanNodes(t.molde).forEach(function(n) { nosMolde.add(n); });
        });

        // 1. Nós do molde que precisam ficar
        const finalPorPosicao = new Map();
        const manter = new Set();
        nosMolde.forEach(function(n) {
            if (n.isNew() && !temValorProprio(n) && soUsadoPelasEnvolvidas(n)) return;
            manter.add(n);
            const chave = chavePosicao(n);
            if (!finalPorPosicao.has(chave)) finalPorPosicao.set(chave, n);
        });

        // Nós antigos livres: não pertencem a nenhum molde nem a ways de fora
        const livres = new Set();
        doadoras.forEach(function(w) {
            getCleanNodes(w).forEach(function(n) {
                if (!nosMolde.has(n) && soUsadoPelasEnvolvidas(n)) livres.add(n);
            });
        });

        // 2. Reaproveita os nós antigos, cada um na posição pendente mais próxima
        const mover = [];
        function reaproveitar(vagas, candidatos) {
            // Os que têm etiqueta/relação escolhem primeiro, para não sobrarem soltos
            const especiais = candidatos.filter(temValorProprio);
            const comuns = candidatos.filter(function(n) { return !temValorProprio(n); });
            especiais.concat(comuns).forEach(function(antigo) {
                let melhor = -1, menor = Infinity;
                vagas.forEach(function(vaga, i) {
                    const d = calcularDistancia(posicao(antigo), posicao(vaga));
                    if (d < menor) { menor = d; melhor = i; }
                });
                if (melhor === -1) return;
                const vaga = vagas.splice(melhor, 1)[0];
                finalPorPosicao.set(chavePosicao(vaga), antigo);
                livres.delete(antigo);
                mover.push([antigo, vaga.getCoor()]);
            });
        }

        function vagasDe(way) {
            const vistas = new Set();
            return getCleanNodes(way).filter(function(n) {
                const chave = chavePosicao(n);
                if (finalPorPosicao.has(chave) || vistas.has(chave)) return false;
                vistas.add(chave);
                return true;
            });
        }

        // Primeiro cada way com os próprios nós; depois o que sobrou vai para quem ainda precisa
        trocas.forEach(function(t) {
            const proprios = getCleanNodes(t.destino).filter(function(n) { return livres.has(n); });
            reaproveitar(vagasDe(t.molde), Array.from(new Set(proprios)));
        });
        trocas.forEach(function(t) {
            reaproveitar(vagasDe(t.molde), Array.from(livres));
        });

        // 3. Sem nó antigo disponível: usa o próprio nó novo
        nosMolde.forEach(function(n) {
            const chave = chavePosicao(n);
            if (!finalPorPosicao.has(chave)) finalPorPosicao.set(chave, n);
        });

        // Listas finais de nós
        const emUso = new Set();
        const listas = trocas.map(function(t) {
            const lista = [];
            paraArray(t.molde.getNodes()).forEach(function(n) {
                const no = manter.has(n) ? n : finalPorPosicao.get(chavePosicao(n));
                if (lista[lista.length - 1] !== no) lista.push(no);
                emUso.add(no);
            });
            return lista;
        });

        // Candidatos a apagar: tudo que as ways envolvidas usavam e ninguém mais usa
        const sobras = new Set();
        waysEnvolvidas.forEach(function(w) {
            getCleanNodes(w).forEach(function(n) {
                if (!emUso.has(n) && soUsadoPelasEnvolvidas(n)) sobras.add(n);
            });
        });
        const nosApagar = Array.from(sobras).filter(function(n) { return !temValorProprio(n); });

        // Comandos, em uma única etapa de desfazer
        const cmds = new ArrayList();
        mover.forEach(function(m) {
            const copia = new Node(m[0]);
            copia.setCoor(m[1]);
            cmds.add(new ChangeCommand(m[0], copia));
        });
        trocas.forEach(function(t, i) {
            cmds.add(new ChangeNodesCommand(t.destino, paraLista(listas[i])));
            if (t.destino !== t.molde) transferirTags(t.destino, t.molde, cmds);
        });
        apagar.forEach(function(w) { cmds.add(new DeleteCommand(dataset, w)); });
        nosApagar.forEach(function(n) { cmds.add(new DeleteCommand(dataset, n)); });

        UndoRedoHandler.getInstance().add(new SequenceCommand(nomeComando, cmds));

        return {
            reaproveitados: mover.length,
            antigosRemovidos: nosApagar.filter(function(n) { return !n.isNew(); }).length,
            soltosComDados: sobras.size - nosApagar.length
        };
    }

    // TRANSFERÊNCIA DE TAGS
    // Copia tags da nova para a antiga:
    // - Se a antiga não tem tags: copia todas da nova
    // - Se a antiga já tem tags: atualiza apenas as chaves que já existem na antiga
    function transferirTags(antiga, nova, cmds) {
        const semTags = !antiga.hasKeys();
        paraArray(nova.keySet()).forEach(function(k) {
            if (semTags || antiga.hasKey(k)) {
                cmds.add(new ChangePropertyCommand(antiga, k, nova.get(k)));
            }
        });
    }

    function resumo(linhas, r) {
        linhas.push("Nós com ID reaproveitados: <b>" + r.reaproveitados + "</b>");
        linhas.push("Nós antigos removidos: <b>" + r.antigosRemovidos + "</b>");
        if (r.soltosComDados > 0) {
            linhas.push("Nós soltos mantidos (têm etiqueta ou relação): <b>" + r.soltosComDados + "</b>");
        }
        avisar(linhas, "informationIcon");
    }

    // MODO 1: N-PARA-N
    // Forma pares antiga/nova pelos centroides mais próximos e substitui a geometria.
    // Quem fica sem par não é alterado.
    function substituirVarias(antigas, novas) {
        const candidatos = [];
        const centroNovas = novas.map(getCentroid);
        antigas.forEach(function(a) {
            const centro = getCentroid(a);
            novas.forEach(function(n, i) {
                candidatos.push({ destino: a, molde: n, dist: calcularDistancia(centro, centroNovas[i]) });
            });
        });
        candidatos.sort(function(x, y) { return x.dist - y.dist; });

        const usadas = new Set();
        const pares = candidatos.filter(function(c) {
            if (usadas.has(c.destino) || usadas.has(c.molde)) return false;
            usadas.add(c.destino); usadas.add(c.molde);
            return true;
        });

        const antigasUsadas = pares.map(function(p) { return p.destino; });
        if (!confirmarAreaBaixada(antigasUsadas)) return;

        const r = trocarGeometrias("Substituir múltiplas geometrias", pares, antigasUsadas,
            pares.map(function(p) { return p.molde; }));

        const semPar = antigas.length + novas.length - 2 * pares.length;
        const linhas = ["Modo 1 concluído.", "Substituídas: <b>" + pares.length + "</b>"];
        if (semPar > 0) linhas.push("Sem par (não alteradas): <b>" + semPar + "</b>");
        resumo(linhas, r);
    }

    // MODO 2: 1-PARA-N
    // A antiga recebe a geometria da nova mais próxima;
    // as demais novas viram ways independentes com nós da antiga redistribuídos
    function substituirDiferenca(antigas, novas) {
        if (antigas.length !== 1) {
            avisar(["O Modo 2 precisa de exatamente uma geometria com ID.",
                "Selecionadas: <b>" + antigas.length + "</b>"], "warningIcon");
            return;
        }

        const antiga = antigas[0];
        if (!confirmarAreaBaixada([antiga])) return;

        const centro = getCentroid(antiga);
        const ordenadas = novas.map(function(n) {
            return { way: n, dist: calcularDistancia(centro, getCentroid(n)) };
        }).sort(function(x, y) { return x.dist - y.dist; }).map(function(o) { return o.way; });

        const principal = ordenadas[0];
        const trocas = [{ destino: antiga, molde: principal }].concat(
            ordenadas.slice(1).map(function(n) { return { destino: n, molde: n }; }));

        const r = trocarGeometrias("Substituir 1-N", trocas, [antiga], [principal]);
        resumo(["Modo 2 concluído.", "Ways distribuídas: <b>" + (ordenadas.length - 1) + "</b>"], r);
    }

    // VALIDAÇÃO (ao abrir e de novo no OK, pois o diálogo não bloqueia o mapa)
    function validarSelecao() {
        const sel = lerSelecao();
        if (sel.antigas.length === 0 || sel.novas.length === 0) {
            avisar(["Selecione geometrias com ID e novas (sem ID)."], "warningIcon");
            return null;
        }
        // Apagar uma nova que é membro de relação deixaria a relação quebrada
        if (sel.novas.some(emRelacao)) {
            avisar(["Há geometria nova que é membro de relação.",
                "Remova-a da relação antes de substituir."], "warningIcon");
            return null;
        }
        return sel;
    }

    if (!validarSelecao()) return;

    // DIÁLOGO NÃO MODAL de seleção de modo
    const dialog = new JDialog(MainApplication.getMainFrame(), "Substituição em Lote", false);
    dialog.setDefaultCloseOperation(WindowConstants.DISPOSE_ON_CLOSE);

    const layerListener = new ActiveLayerChangeListener({
        activeOrEditLayerChanged: function(e) {
            if (MainApplication.getLayerManager().getEditDataSet() !== dataset) {
                SwingUtilities.invokeLater(function() {
                    MainApplication.getLayerManager().removeActiveLayerChangeListener(layerListener);
                    dialog.dispose();
                    new Notification("Camada removida. Fechando diálogo.")
                        .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                });
            }
        }
    });
    MainApplication.getLayerManager().addActiveLayerChangeListener(layerListener);

    dialog.addWindowListener(new WindowAdapter({
        windowClosing: function() {
            MainApplication.getLayerManager().removeActiveLayerChangeListener(layerListener);
        }
    }));

    addResetCallback(function() {
        try { MainApplication.getLayerManager().removeActiveLayerChangeListener(layerListener); } catch(e) {}
        dialog.dispose();
    });

    const panel = new JPanel(new GridLayout(0, 1));
    panel.setBorder(BorderFactory.createEmptyBorder(10, 15, 10, 15));
    const rb1 = new JRadioButton("Modo 1: Múltiplos pares (N-para-N)", true);
    const rb2 = new JRadioButton("Modo 2: Distribuir IDs (1-para-N)");
    const group = new ButtonGroup();
    group.add(rb1); group.add(rb2);
    panel.add(rb1); panel.add(rb2);

    const btnPanel = new JPanel(new FlowLayout(FlowLayout.CENTER, 10, 6));
    const btn_ok  = new JButton("OK",       UIManager.getIcon("OptionPane.yesIcon"));
    const btn_can = new JButton("Cancelar", UIManager.getIcon("OptionPane.noIcon"));

    btn_ok.addActionListener(function() {
        MainApplication.getLayerManager().removeActiveLayerChangeListener(layerListener);
        dialog.dispose();
        const sel = validarSelecao();
        if (!sel) return;
        if (rb1.isSelected()) substituirVarias(sel.antigas, sel.novas);
        else substituirDiferenca(sel.antigas, sel.novas);
    });
    btn_can.addActionListener(function() {
        MainApplication.getLayerManager().removeActiveLayerChangeListener(layerListener);
        dialog.dispose();
        new Notification("Operação cancelada.")
            .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
    });

    btnPanel.add(btn_ok);
    btnPanel.add(btn_can);

    dialog.add(panel,    BorderLayout.CENTER);
    dialog.add(btnPanel, BorderLayout.SOUTH);
    dialog.pack();
    dialog.setSize(275, dialog.getPreferredSize().height + 10);
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());
    dialog.setVisible(true);
})();
