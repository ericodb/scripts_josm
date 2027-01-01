"use strict";

// Substitui a geometria de linhas antigas (com ID) pela de linhas novas (sem ID), em lote.
// Execute e selecione as antigas e as novas. O painel fica aberto, acompanha a seleção e mostra os pares
// e o que acontecerá com os nós antes de alterar qualquer coisa. Cada antiga recebe a geometria da nova do seu par e mantém ID,
// etiquetas e relações. A nova é apagada.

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
const JDialog = Java.type("javax.swing.JDialog");
const JPanel = Java.type("javax.swing.JPanel");
const JButton = Java.type("javax.swing.JButton");
const JRadioButton = Java.type("javax.swing.JRadioButton");
const ButtonGroup = Java.type("javax.swing.ButtonGroup");
const JTable = Java.type("javax.swing.JTable");
const JScrollPane = Java.type("javax.swing.JScrollPane");
const JComponent = Java.type("javax.swing.JComponent");
const KeyStroke = Java.type("javax.swing.KeyStroke");
const WindowConstants = Java.type("javax.swing.WindowConstants");
const ListSelectionModel = Java.type("javax.swing.ListSelectionModel");
const DefaultTableModel = Java.type("javax.swing.table.DefaultTableModel");
const DefaultTableCellRenderer = Java.type("javax.swing.table.DefaultTableCellRenderer");
const BorderFactory = Java.type("javax.swing.BorderFactory");
const BorderLayout = Java.type("java.awt.BorderLayout");
const FlowLayout = Java.type("java.awt.FlowLayout");
const Dimension = Java.type("java.awt.Dimension");
const Timer = Java.type("javax.swing.Timer");
const SelectionEventManager = Java.type("org.openstreetmap.josm.data.osm.event.SelectionEventManager");
const DatasetEventManager = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager");
const FireMode = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager$FireMode");
const DataSetListenerAdapter = Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter");
const Color = Java.type("java.awt.Color");
const ImageProvider = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const BoundingXYVisitor = Java.type("org.openstreetmap.josm.data.osm.visitor.BoundingXYVisitor");
const ArrayList = Java.type("java.util.ArrayList");

(function() {
    // Uma execução anterior ainda aberta é fechada antes
    if (typeof globalThis.scriptCleanup === "function") {
        try { globalThis.scriptCleanup(); } catch (e) { /* já fechada */ }
    }

    const MouseListener = Java.extend(Java.type("java.awt.event.MouseAdapter"));
    const WindowListener = Java.extend(Java.type("java.awt.event.WindowAdapter"));
    const SelectionListener = Java.extend(Java.type("org.openstreetmap.josm.data.osm.DataSelectionListener"));
    const LayerListener = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MainLayerManager$ActiveLayerChangeListener"));
    const DadosListener = Java.extend(Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter$Listener"));
    const Modelo = Java.extend(DefaultTableModel);

    // Camada e seleção atuais, relidas a cada atualização do painel
    let ds = null, antigas = [], novas = [];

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

    // Compara cada antiga com cada nova: distância média entre os traçados e sentido
    function compararLinhas(antigas, novas) {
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
        return candidatos.sort((x, y) => x.dist - y.dist);
    }

    // Os pares mais parecidos são formados primeiro, qualquer que seja a ordem da seleção
    function paresPorTracado(candidatos) {
        const usadas = new Set();
        return candidatos.filter(c => {
            if (usadas.has(c.antiga) || usadas.has(c.nova)) return false;
            usadas.add(c.antiga);
            usadas.add(c.nova);
            return true;
        });
    }

    // A antiga com mais nós fica com a nova com mais nós, e assim por diante.
    // Entre linhas com a mesma quantidade, vale o traçado mais parecido.
    function paresPorQuantidade(candidatos) {
        const porNos = (x, y) => y.getRealNodesCount() - x.getRealNodesCount();
        const filaAntigas = antigas.slice().sort(porNos), filaNovas = novas.slice().sort(porNos);
        const doTopo = fila => new Set(fila.filter(w => w.getRealNodesCount() === fila[0].getRealNodesCount()));
        const tirar = (fila, w) => fila.splice(fila.indexOf(w), 1);
        const pares = [];
        while (filaAntigas.length > 0 && filaNovas.length > 0) {
            const maioresAntigas = doTopo(filaAntigas), maioresNovas = doTopo(filaNovas);
            paresPorTracado(candidatos.filter(c => maioresAntigas.has(c.antiga) && maioresNovas.has(c.nova)))
                .forEach(par => {
                    pares.push(par);
                    tirar(filaAntigas, par.antiga);
                    tirar(filaNovas, par.nova);
                });
        }
        return pares;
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

        const apagar = sobras.filter(n => !temValorProprio(n));
        const seraApagado = new Set(apagar);
        const vizinhas = nos => {
            const s = new Set();
            nos.forEach(n => linhasQueUsam(n).forEach(w => { if (!envolvidas.has(w)) s.add(w); }));
            return s;
        };

        // Números de cada par, para o panorama
        const porPar = pares.map((p, i) => {
            const finais = Array.from(new Set(alteracoes[i].nos));
            const depois = vizinhas(finais);
            return {
                mantidos: finais.filter(n => !n.isNew()).length,
                adicionados: finais.filter(n => n.isNew()).length,
                apagados: Array.from(new Set(nosDe(p.antiga))).filter(n => !n.isNew() && seraApagado.has(n)).length,
                // Ligações com linhas de fora que a nova geometria não tem mais
                desligadas: Array.from(vizinhas(nosDe(p.antiga))).filter(w => !depois.has(w)).length
            };
        });

        // Fora da área baixada pode haver linhas presas a estes nós que o JOSM não mostra
        const area = ds.getDataSourceArea();
        const foraDaArea = mover.map(m => m.no).concat(apagar).filter(n =>
            !n.isNew() && (area === null || !area.contains(n.lon(), n.lat()))).length;

        return {
            mover: mover,
            alteracoes: alteracoes,
            apagar: apagar,
            porPar: porPar,
            mantidos: Array.from(emUso).filter(n => !n.isNew()).length,
            adicionados: Array.from(emUso).filter(n => n.isNew()).length,
            antigosApagados: apagar.filter(n => !n.isNew()).length,
            etiquetadosMovidos: mover.filter(m => m.no.isTagged()).length,
            soltosComDados: sobras.length - apagar.length,
            desligadas: porPar.reduce((soma, x) => soma + x.desligadas, 0),
            foraDaArea: foraDaArea
        };
    }

    // --- LÓGICA PRINCIPAL ---
    // Lê a camada e a seleção; devolve o que impede a substituição, ou null
    function lerSelecao() {
        ds = MainApplication.getLayerManager().getEditDataSet();
        antigas = [];
        novas = [];
        if (!ds) return "Nenhuma camada de edição ativa.";
        paraArray(ds.getSelectedWays()).forEach(w => {
            if (w.isDeleted() || w.hasIncompleteNodes() || w.getNodesCount() < 2) return;
            if (w.isNew()) novas.push(w);
            else antigas.push(w);
        });
        if (antigas.length === 0 && novas.length === 0) return "Selecione linhas antigas (com ID) e novas (sem ID).";
        if (antigas.length === 0) return "Selecione também as linhas antigas (com ID).";
        if (novas.length === 0) return "Selecione também as linhas novas (sem ID).";
        // O cálculo se repete a cada mudança na seleção; uma seleção enorme travaria o JOSM
        if (antigas.length * novas.length > 90000) return "Seleção grande demais. Selecione menos linhas por vez.";
        // Apagar uma nova que é membro de relação deixaria a relação quebrada
        if (novas.some(emRelacao)) {
            return "Há linha nova que é membro de relação.<br>Remova-a da relação antes de substituir.";
        }
        return null;
    }

    // porQuantidade: true = pares pela quantidade de nós; false = pelo traçado mais parecido
    function calcular(porQuantidade) {
        const candidatos = compararLinhas(antigas, novas);
        const parecidos = paresPorTracado(candidatos);
        const pares = porQuantidade ? paresPorQuantidade(candidatos) : parecidos;
        // Linhas grandes primeiro, na mesma ordem do panorama
        pares.sort((x, y) => y.antiga.getRealNodesCount() - x.antiga.getRealNodesCount());
        const usadas = new Set();
        pares.forEach(p => { usadas.add(p.antiga); usadas.add(p.nova); });
        return {
            pares: pares,
            plano: planejar(pares),
            outroTracado: pares.map(p => !parecidos.includes(p)),
            antigasSemPar: antigas.filter(w => !usadas.has(w)),
            novasSemPar: novas.filter(w => !usadas.has(w))
        };
    }

    // Avisos do conjunto, usados no diálogo e na notificação final
    function avisosGerais(r) {
        const itens = [];
        const incluir = (texto, n) => { if (n > 0) itens.push(texto + ": <b>" + n + "</b>"); };
        incluir("Linhas antigas sem par (não serão substituídas)", r.antigasSemPar.length);
        incluir("Linhas novas sem par (não serão usadas)", r.novasSemPar.length);
        incluir("Linhas com o sentido invertido", r.pares.filter(p => p.invertida).length);
        incluir("Ligações desfeitas com outras linhas", r.plano.desligadas);
        incluir("Nós com etiqueta movidos", r.plano.etiquetadosMovidos);
        incluir("Nós soltos mantidos (têm etiqueta ou relação)", r.plano.soltosComDados);
        return itens;
    }

    // --- EXECUÇÃO ---
    function substituir(r) {
        const plano = r.plano;
        // Tudo em uma única etapa de desfazer
        const cmds = new ArrayList();
        plano.mover.forEach(m => {
            const copia = new Node(m.no);
            copia.setCoor(m.destino);
            cmds.add(new ChangeCommand(m.no, copia));
        });
        plano.alteracoes.forEach(a => cmds.add(new ChangeNodesCommand(a.way, paraLista(a.nos))));
        r.pares.forEach(p => cmds.add(new DeleteCommand(ds, p.nova)));
        plano.apagar.forEach(n => cmds.add(new DeleteCommand(ds, n)));
        const linhas = [
            "Linhas substituídas: <b>" + r.pares.length + "</b>",
            "Nós antigos mantidos (IDs preservados): <b>" + plano.mantidos + "</b>",
            "Nós adicionados (novos): <b>" + plano.adicionados + "</b>",
            "Nós antigos (com ID) apagados: <b>" + plano.antigosApagados + "</b>"
        ];
        const conferir = avisosGerais(r).map(t => t.replace("não serão", "não foram"));
        UndoRedoHandler.getInstance().add(new SequenceCommand("Substituir linhas em lote", cmds));
        if (conferir.length > 0) linhas.push("<b>Confira:</b>");
        avisar(linhas.concat(conferir), conferir.length > 0 ? "warningIcon" : "informationIcon");
    }

    // --- PAINEL ---
    const PRINCIPAIS = ["highway", "waterway", "railway", "power", "barrier", "natural", "landuse", "building", "boundary"];

    function descrever(way) {
        const chavePrincipal = PRINCIPAIS.find(k => way.hasKey(k));
        return way.get("name") || way.get("ref") ||
            (chavePrincipal ? chavePrincipal + "=" + way.get(chavePrincipal) : "");
    }

    function rotuloAntiga(way) {
        const d = descrever(way);
        return (d ? d + " " : "") + "(" + way.getUniqueId() + ")";
    }

    function rotuloNova(way) {
        const d = descrever(way);
        return "Nova " + (novas.indexOf(way) + 1) + (d ? " (" + d + ")" : "");
    }

    const LIMITE_LINHAS = 300; // linhas mostradas na tabela
    let resultado = null;      // o que o painel está mostrando; null = nada a substituir
    let linhasTabela = [];     // ways correspondentes a cada linha da tabela
    let destacadas = [];
    let encerrado = false;

    const dialog = new JDialog(MainApplication.getMainFrame(), "Substituição de linhas em lote", false);
    dialog.setDefaultCloseOperation(WindowConstants.DO_NOTHING_ON_CLOSE); // quem fecha é encerrar()

    const modelo = new Modelo({ isCellEditable: () => false });
    const COLUNAS = [["Linha antiga", 165], ["Nós", 40], ["Linha nova", 110], ["Nós", 40], ["IDs apagados", 110],
        ["IDs mantidos", 110], ["Nós novos", 80], ["Situação", 330]];
    COLUNAS.forEach(c => modelo.addColumn(c[0]));
    const tabela = new JTable(modelo);
    tabela.setSelectionMode(ListSelectionModel.SINGLE_SELECTION);
    tabela.setAutoResizeMode(JTable.AUTO_RESIZE_OFF); // colunas mantêm a largura; o resto fica na rolagem
    tabela.setRowHeight(24);
    tabela.getTableHeader().setReorderingAllowed(false);
    tabela.setToolTipText("Clique para destacar o par no mapa; clique duplo para aproximar");
    const centro = new DefaultTableCellRenderer();
    centro.setHorizontalAlignment(0);
    COLUNAS.forEach((c, i) => {
        const coluna = tabela.getColumnModel().getColumn(i);
        coluna.setPreferredWidth(c[1]);
        if ([1, 3, 4, 5, 6].includes(i)) coluna.setCellRenderer(centro);
    });
    const rolagem = new JScrollPane(tabela);
    rolagem.setPreferredSize(new Dimension(480, 200));

    const resumo = new JLabel();
    resumo.setBorder(BorderFactory.createEmptyBorder(8, 2, 0, 2));
    resumo.setVerticalAlignment(1); // no alto

    const rbQuantidade = new JRadioButton("Quantidade de nós", true);
    rbQuantidade.setToolTipText("Maior com maior, menor com menor; em caso de empate, o traçado mais parecido");
    const rbTracado = new JRadioButton("Traçado mais parecido");

    function botao(texto, icone, acao) {
        const b = new JButton(texto);
        try { b.setIcon(ImageProvider.get("", icone, ImageSizes.SMALLICON)); } catch (e) { /* sem ícone */ }
        b.setPreferredSize(new Dimension(b.getPreferredSize().width + 10, 30));
        b.addActionListener(acao);
        return b;
    }
    const btnSubstituir = botao("Substituir", "ok", () => confirmar());
    const btnFechar = botao("Fechar", "cancel", () => encerrar());

    function destacar(ways) {
        destacadas.forEach(w => { try { w.setHighlighted(false); } catch (e) { /* camada removida */ } });
        destacadas = ways;
        destacadas.forEach(w => w.setHighlighted(true));
        const mapa = MainApplication.getMap();
        if (mapa) mapa.mapView.repaint();
    }

    function textosResumo(r) {
        const plano = r.plano;
        const textos = [
            "Linhas a substituir: <b>" + r.pares.length + "</b>",
            "Nós com ID que sobram e serão apagados: <b>" + plano.antigosApagados + "</b>",
            "IDs de nós mantidos: <b>" + plano.mantidos + "</b> &nbsp;|&nbsp; Nós novos: <b>" + plano.adicionados + "</b>"
        ];
        const soma = campo => plano.porPar.reduce((t, x) => t + x[campo], 0);
        if (soma("mantidos") !== plano.mantidos || soma("adicionados") !== plano.adicionados
            || soma("apagados") !== plano.antigosApagados) {
            textos.push("<i>Nós compartilhados contam uma vez só nestes totais.</i>");
        }
        avisosGerais(r).forEach(t => textos.push(t));
        if (plano.foraDaArea > 0) {
            textos.push("<b>Atenção:</b> nós fora da área baixada, movidos ou apagados: <b>" + plano.foraDaArea + "</b>",
                "Pode haver linhas ligadas a eles que não aparecem no mapa.");
        }
        return textos;
    }

    // Relê a seleção e refaz a tabela e o resumo
    function atualizar() {
        if (encerrado) return;
        espera.stop();
        const impedimento = lerSelecao();
        const r = impedimento
            ? { pares: [], antigasSemPar: antigas, novasSemPar: novas }
            : calcular(rbQuantidade.isSelected());
        resultado = impedimento ? null : r;

        destacar([]);
        linhasTabela = [];
        modelo.setRowCount(0);
        const incluir = (valores, ways) => {
            if (linhasTabela.length >= LIMITE_LINHAS) return;
            linhasTabela.push(ways);
            modelo.addRow(Java.to(valores, "java.lang.Object[]"));
        };
        r.pares.forEach((p, i) => {
            const n = r.plano.porPar[i], avisos = [];
            if (r.outroTracado[i]) avisos.push("há par de traçado mais próximo");
            if (p.invertida) avisos.push("sentido invertido");
            if (n.desligadas > 0) avisos.push("ligações desfeitas: " + n.desligadas);
            incluir([rotuloAntiga(p.antiga), p.antiga.getRealNodesCount(),
                rotuloNova(p.nova), p.nova.getRealNodesCount(),
                n.apagados, n.mantidos, n.adicionados,
                avisos.length > 0 ? "Confira: " + avisos.join("; ") : "Será substituída"], [p.antiga, p.nova]);
        });
        const semPar = impedimento ? "–" : "sem par";
        r.antigasSemPar.forEach(w => incluir([rotuloAntiga(w), w.getRealNodesCount(), semPar, "–", "–", "–", "–",
            impedimento ? "–" : "Não será substituída"], [w]));
        r.novasSemPar.forEach(w => incluir([semPar, "–", rotuloNova(w), w.getRealNodesCount(), "–", "–", "–",
            impedimento ? "–" : "Não será usada"], [w]));

        const textos = impedimento
            ? [impedimento, "Selecionadas: <b>" + antigas.length + "</b> com ID e <b>" + novas.length + "</b> sem ID"]
            : textosResumo(r);
        const total = r.pares.length + r.antigasSemPar.length + r.novasSemPar.length;
        if (total > LIMITE_LINHAS) textos.push("A tabela mostra só as primeiras " + LIMITE_LINHAS + " linhas de " + total + ".");
        resumo.setText("<html>" + textos.join("<br>") + "</html>");
        btnSubstituir.setEnabled(!impedimento);

        // O painel só cresce, e só se o texto não couber, para não ficar mudando de tamanho
        if (dialog.isShowing()) {
            const ideal = dialog.getPreferredSize();
            if (ideal.height > dialog.getHeight()) dialog.setSize(dialog.getWidth(), ideal.height);
            dialog.validate();
        }
    }

    function confirmar() {
        atualizar(); // garante que a substituição usa a seleção e os dados deste instante
        if (resultado) {
            const r = resultado;
            destacar([]);
            substituir(r);
        }
    }

    // Várias mudanças seguidas resultam em uma atualização só
    const espera = new Timer(150, () => atualizar());
    espera.setRepeats(false);
    function pedir() {
        if (!encerrado) espera.restart();
    }

    const ouveSelecao = new SelectionListener({ selectionChanged: () => pedir() });
    const ouveCamada = new LayerListener({ activeOrEditLayerChanged: () => pedir() });
    const ouveDados = new DataSetListenerAdapter(new DadosListener({ processDatasetEvent: () => pedir() }));

    function encerrar() {
        if (encerrado) return;
        encerrado = true;
        espera.stop();
        try { SelectionEventManager.getInstance().removeSelectionListener(ouveSelecao); } catch (e) { /* já removido */ }
        try { DatasetEventManager.getInstance().removeDatasetListener(ouveDados); } catch (e) { /* já removido */ }
        try { MainApplication.getLayerManager().removeActiveLayerChangeListener(ouveCamada); } catch (e) { /* já removido */ }
        try { destacar([]); } catch (e) { /* mapa já fechado */ }
        // Sem os ouvintes antes do dispose: o "janela fechada" chega depois e, com o contexto
        // do plugin já cancelado, derrubaria o JOSM
        try { [...dialog.getWindowListeners()].forEach(o => dialog.removeWindowListener(o)); } catch (e) { /* segue */ }
        try { dialog.dispose(); } catch (e) { /* já fechada */ }
        if (globalThis.scriptCleanup === encerrar) globalThis.scriptCleanup = null;
    }

    tabela.getSelectionModel().addListSelectionListener(() => {
        const i = tabela.getSelectedRow();
        destacar(i >= 0 && i < linhasTabela.length ? linhasTabela[i] : []);
    });
    tabela.addMouseListener(new MouseListener({
        mouseClicked: function(e) {
            const i = tabela.rowAtPoint(e.getPoint());
            const mapa = MainApplication.getMap();
            if (e.getClickCount() !== 2 || i < 0 || !mapa) return;
            const limites = new BoundingXYVisitor();
            limites.computeBoundingBox(paraLista(linhasTabela[i]));
            limites.enlargeBoundingBox();
            mapa.mapView.zoomTo(limites);
        }
    }));

    const criterios = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 0));
    criterios.setBorder(BorderFactory.createEmptyBorder(0, 0, 8, 0));
    criterios.add(new JLabel("Pares por: "));
    const grupo = new ButtonGroup();
    [rbQuantidade, rbTracado].forEach(rb => {
        grupo.add(rb);
        // Folga para o texto não sair cortado no Windows
        rb.setPreferredSize(new Dimension(rb.getPreferredSize().width + 12, rb.getPreferredSize().height));
        rb.addActionListener(() => atualizar());
        criterios.add(rb);
    });
    const botoes = new JPanel(new FlowLayout(FlowLayout.RIGHT, 8, 0));
    botoes.setBorder(BorderFactory.createEmptyBorder(10, 0, 0, 0));
    botoes.add(btnSubstituir);
    botoes.add(btnFechar);
    const sul = new JPanel(new BorderLayout());
    sul.add(resumo, BorderLayout.CENTER);
    sul.add(botoes, BorderLayout.SOUTH);
    const conteudo = new JPanel(new BorderLayout());
    conteudo.setBorder(BorderFactory.createEmptyBorder(10, 10, 10, 10));
    conteudo.add(criterios, BorderLayout.NORTH);
    conteudo.add(rolagem, BorderLayout.CENTER);
    conteudo.add(sul, BorderLayout.SOUTH);
    dialog.setContentPane(conteudo);
    dialog.getRootPane().setDefaultButton(btnSubstituir);
    dialog.getRootPane().registerKeyboardAction(() => encerrar(),
        KeyStroke.getKeyStroke("ESCAPE"), JComponent.WHEN_IN_FOCUSED_WINDOW);
    dialog.addWindowListener(new WindowListener({ windowClosing: () => encerrar() }));

    SelectionEventManager.getInstance().addSelectionListenerForEdt(ouveSelecao);
    DatasetEventManager.getInstance().addDatasetListener(ouveDados, FireMode.IN_EDT_CONSOLIDATED);
    MainApplication.getLayerManager().addActiveLayerChangeListener(ouveCamada);
    globalThis.scriptCleanup = encerrar;
    // "Reset context" do plugin: fecha o painel e solta os ouvintes antes de o contexto morrer
    if (typeof __josmContextResetHooks__ !== "undefined") __josmContextResetHooks__.register(encerrar);
    if (typeof josmContextResetHooks !== "undefined") josmContextResetHooks.register(encerrar);

    atualizar();
    dialog.pack();
    // Canto superior direito do mapa, para não cobrir o centro
    const mapaInicial = MainApplication.getMap();
    if (mapaInicial && mapaInicial.mapView.isShowing()) {
        const canto = mapaInicial.mapView.getLocationOnScreen();
        dialog.setLocation(Math.max(canto.x, canto.x + mapaInicial.mapView.getWidth() - dialog.getWidth() - 10), canto.y + 10);
    } else {
        dialog.setLocationRelativeTo(MainApplication.getMainFrame());
    }
    dialog.setVisible(true);
})();
