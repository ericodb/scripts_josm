"use strict";

// Imports Java
const MainApplication        = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification            = Java.type("org.openstreetmap.josm.gui.Notification");
const Node                    = Java.type("org.openstreetmap.josm.data.osm.Node");
const Way                     = Java.type("org.openstreetmap.josm.data.osm.Way");
const SequenceCommand         = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const AddCommand              = Java.type("org.openstreetmap.josm.command.AddCommand");
const ProjectionRegistry      = Java.type("org.openstreetmap.josm.data.projection.ProjectionRegistry");
const EastNorth               = Java.type("org.openstreetmap.josm.data.coor.EastNorth");
const ImageProvider           = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes              = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const MapViewPaintable        = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const UndoRedoHandler         = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");

const JDialog        = Java.type("javax.swing.JDialog");
const JPanel         = Java.type("javax.swing.JPanel");
const JLabel         = Java.type("javax.swing.JLabel");
const JButton        = Java.type("javax.swing.JButton");
const JSpinner       = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
const BoxLayout      = Java.type("javax.swing.BoxLayout");
const Box            = Java.type("javax.swing.Box");
const BorderFactory  = Java.type("javax.swing.BorderFactory");
const UIManager      = Java.type("javax.swing.UIManager");
const Dimension      = Java.type("java.awt.Dimension");
const FlowLayout     = Java.type("java.awt.FlowLayout");
const BorderLayout   = Java.type("java.awt.BorderLayout");
const Component      = Java.type("java.awt.Component");
const Color          = Java.type("java.awt.Color");
const BasicStroke    = Java.type("java.awt.BasicStroke");
const RenderingHints = Java.type("java.awt.RenderingHints");
const Path2D         = Java.type("java.awt.geom.Path2D$Double");
const Ellipse2D      = Java.type("java.awt.geom.Ellipse2D$Double");
const ArrayList      = Java.type("java.util.ArrayList");
const SwingUtilities  = Java.type("javax.swing.SwingUtilities");
const WindowAdapter   = Java.extend(Java.type("java.awt.event.WindowAdapter"));

// Estado global da sessão
let dialog         = null;   // JDialog não-modal
let sourceDs       = null;   // DataSet da camada na abertura
let spinner        = null;   // quantidade de cópias
let mapView        = null;   // mapa onde a seta é desenhada
let aplicados      = [];     // { cmd, n } de cada Aplicar da sessão
let layerListener  = null;
let isCleanedUp    = false;

// Limpeza de listeners e diálogo
const cleanup = function() {
    if (isCleanedUp) return;
    isCleanedUp = true;

    if (layerListener !== null) {
        try { MainApplication.getLayerManager().removeLayerChangeListener(layerListener); }
        catch (e) {}
        layerListener = null;
    }
    if (mapView !== null) {
        try { mapView.removeTemporaryLayer(pintorSeta); mapView.repaint(); } catch (e) {}
        mapView = null;
    }
    sourceDs = null;

    if (dialog !== null) {
        try {
            const listeners = dialog.getWindowListeners();
            for (let i = 0; i < listeners.length; i++) {
                dialog.removeWindowListener(listeners[i]);
            }
        } catch (e) {}
        try { dialog.dispose(); } catch (e) {}
        dialog = null;
    }
};

if (typeof __josmContextResetHooks__ !== 'undefined') {
    __josmContextResetHooks__.register(cleanup);
}
if (typeof josmContextResetHooks !== 'undefined') {
    josmContextResetHooks.register(cleanup);
}

// Nome só deste script: a janela convive com as dos outros, que usam "scriptCleanup"
// para se fecharem entre si. Rodar este mesmo script de novo troca a janela anterior.
if (globalThis.repeticoesSelecaoCleanup) {
    try { globalThis.repeticoesSelecaoCleanup(); } catch(e) {}
}
globalThis.repeticoesSelecaoCleanup = cleanup;

// LayerChangeListener
const LayerChangeListener = Java.extend(
    Java.type("org.openstreetmap.josm.gui.layer.LayerManager$LayerChangeListener"), {
        layerAdded:        function (_e) {},
        layerOrderChanged: function (_e) {},
        layerRemoving:     function (e) {
            // Fecha se a camada de dados da sessão for removida
            try {
                const removed = e.getRemovedLayer();
                if (removed && removed.data && removed.data === sourceDs) {
                    SwingUtilities.invokeLater(function () {
                        cleanup();
                        new Notification("Camada removida. Diálogo fechado.")
                            .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                    });
                }
            } catch (ex) {}
        }
    }
);

// Os dois polígonos selecionados, na ordem da seleção, ou { erro }
function lerSelecao(ds) {
    const ways = [];
    const it = ds.getSelectedWays().iterator();
    while (it.hasNext()) ways.push(it.next());

    if (ways.length !== 2) {
        return { erro: "Selecione exatamente dois polígonos para definir o vetor de cópia." };
    }
    if (!ways[0].isClosed() || !ways[1].isClosed()) {
        return { erro: "Ambos os objetos devem ser polígonos fechados." };
    }
    if (ways[0].hasIncompleteNodes() || ways[1].hasIncompleteNodes()) {
        return { erro: "Há nós não baixados nos polígonos selecionados." };
    }
    return { ways: ways };
}

// Nós do polígono em EastNorth (sem repetir o de fechamento) e o centro da caixa que o envolve
function geometria(way) {
    const pts = [];
    for (let i = 0; i < way.getNodesCount() - 1; i++) {
        const en = way.getNode(i).getEastNorth();
        pts.push([en.east(), en.north()]);
    }
    const meio = function (k) {
        const v = pts.map(function (p) { return p[k]; });
        return (Math.min.apply(null, v) + Math.max.apply(null, v)) / 2;
    };
    return { pts: pts, cx: meio(0), cy: meio(1) };
}

// Deslocamento entre uma cópia e a seguinte: do 1º para o 2º polígono selecionado.
// Compara o nó inicial do 1º com o nó que ocupa a mesma posição no 2º, pois os dois
// polígonos podem ter sido desenhados a partir de cantos diferentes.
function calcularVetor(ways) {
    const a = geometria(ways[0]), b = geometria(ways[1]);
    const rx = a.pts[0][0] - a.cx, ry = a.pts[0][1] - a.cy;
    let melhor = null, menor = Infinity;
    b.pts.forEach(function (p) {
        const d = Math.hypot(p[0] - b.cx - rx, p[1] - b.cy - ry);
        if (d < menor - 1e-6) { menor = d; melhor = p; }
    });
    return { dx: melhor[0] - a.pts[0][0], dy: melhor[1] - a.pts[0][1], cx: b.cx, cy: b.cy };
}

function quantidade() {
    try { spinner.commitEdit(); } catch (e) {}
    return parseInt(String(spinner.getValue()), 10);
}

// Seta no mapa
// Sai do 2º polígono e vai até a última cópia, com uma ponta no centro de cada cópia.
// É recalculada a cada pintura, então acompanha a seleção, as edições e o zoom.
function desenharSeta(g, mv) {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (sourceDs === null || !layer || layer.data !== sourceDs) return;
    const sel = lerSelecao(sourceDs);
    if (sel.erro) return;

    const v   = calcularVetor(sel.ways);
    const num = parseInt(String(spinner.getValue()), 10);
    const p0  = mv.getPoint2D(new EastNorth(v.cx, v.cy));
    const p1  = mv.getPoint2D(new EastNorth(v.cx + v.dx, v.cy + v.dy));
    const x0  = p0.getX(), y0 = p0.getY();
    const passo = Math.hypot(p1.getX() - x0, p1.getY() - y0); // pixels entre cópias
    if (!(passo > 0.01)) return;
    const ux = (p1.getX() - x0) / passo, uy = (p1.getY() - y0) / passo;
    const comprimento = passo * num;

    // Ponta e traço encolhem junto com o mapa ao afastar o zoom
    const TAM = Math.max(4, Math.min(16, passo * 0.35));
    const escala = TAM / 16;
    const forma = new Path2D();
    const ponta = function (d) {
        const x = x0 + ux * d, y = y0 + uy * d;
        const bx = x - ux * TAM, by = y - uy * TAM, m = TAM * 0.6;
        forma.moveTo(bx - uy * m, by + ux * m);
        forma.lineTo(x, y);
        forma.lineTo(bx + uy * m, by - ux * m);
    };
    forma.moveTo(x0, y0);
    forma.lineTo(x0 + ux * comprimento, y0 + uy * comprimento);
    ponta(comprimento);
    if (passo >= 8) for (let i = 1; i < num; i++) ponta(passo * i);

    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    // Contorno escuro por baixo, para aparecer sobre qualquer imagem de fundo
    [[7 * escala, new Color(0, 0, 0, 170)], [3 * escala, new Color(0, 220, 255)]].forEach(function (c) {
        g.setColor(c[1]);
        // fround: o Java só aceita aqui números que caibam exatamente em float
        g.setStroke(new BasicStroke(Math.fround(c[0]), BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        g.draw(forma);
        const r = c[0] / 2 + 3.5 * escala;
        g.fill(new Ellipse2D(x0 - r, y0 - r, 2 * r, 2 * r));
    });
}

const pintorSeta = new (Java.extend(MapViewPaintable))({
    paint: function (g0, mv, _limites) {
        if (isCleanedUp) return;
        const g = g0.create();
        try { desenharSeta(g, mv); } catch (e) {} finally { g.dispose(); }
    }
});

// Lógica de cópia
function executarCopia() {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer || !layer.data) {
        new Notification("Nenhuma camada ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    // Segurança: bloqueia se a camada mudou desde a abertura do diálogo
    if (sourceDs !== null && layer.data !== sourceDs) {
        new Notification("A camada foi alterada. Feche e reabra o script.")
            .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    // Lê seleção atual (permite nova seleção a cada Aplicar)
    const sel = lerSelecao(layer.data);
    const v   = sel.erro ? null : calcularVetor(sel.ways);
    const erro = sel.erro || (Math.hypot(v.dx, v.dy) < 1e-3
        ? "Os dois polígonos estão no mesmo lugar: não há direção para as cópias." : null);
    if (erro) {
        new Notification(erro).setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    const num  = quantidade();
    const proj = ProjectionRegistry.getProjection();
    const ds   = layer.data;
    const cmds = new ArrayList();

    // As cópias continuam a partir do 2º polígono selecionado
    const sourcePoly    = sel.ways[1];
    const originalNodes = sourcePoly.getNodes();
    const nodeCount     = originalNodes.size();

    for (let i = 1; i <= num; i++) {
        const newNodes = new ArrayList();

        for (let j = 0; j < nodeCount - 1; j++) {
            const en    = originalNodes.get(j).getEastNorth();
            const newEn = new EastNorth(en.east() + v.dx * i, en.north() + v.dy * i);
            const newNode = new Node(proj.eastNorth2latlon(newEn));
            cmds.add(new AddCommand(ds, newNode));
            newNodes.add(newNode);
        }
        // Fecha o polígono reutilizando o primeiro nó novo
        newNodes.add(newNodes.get(0));

        const newWay = new Way();
        newWay.setNodes(newNodes);
        newWay.setKeys(sourcePoly.getKeys());
        cmds.add(new AddCommand(ds, newWay));
    }

    const cmd = new SequenceCommand("Cópia em Série (" + num + ")", cmds);
    UndoRedoHandler.getInstance().add(cmd);
    aplicados.push({ cmd: cmd, n: num });

    // Limpa seleção para forçar nova seleção no próximo Aplicar
    layer.data.clearSelection();
}

// Cópias da sessão que ainda valem (o usuário pode ter usado Ctrl+Z)
function copiasAtivas() {
    const lista = UndoRedoHandler.getInstance().getUndoCommands();
    return aplicados.reduce(function (t, a) { return t + (lista.contains(a.cmd) ? a.n : 0); }, 0);
}

// Desfaz só as cópias da sessão, parando em qualquer edição feita depois delas
function desfazerCopias() {
    const handler = UndoRedoHandler.getInstance();
    while (true) {
        const lista = handler.getUndoCommands();
        if (lista.isEmpty()) return;
        const ultimo = lista.get(lista.size() - 1);
        if (!aplicados.some(function (a) { return a.cmd.equals(ultimo); })) return;
        handler.undo();
    }
}

// Ponto de entrada
function copyPolygons() {
    // Garante que não abre dois diálogos simultâneos
    if (dialog !== null) {
        dialog.toFront();
        return;
    }

    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer || !layer.data) {
        new Notification("Nenhuma camada ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    // Fixa o DataSet da sessão e registra listener de camada
    sourceDs       = layer.data;
    layerListener  = new LayerChangeListener();
    MainApplication.getLayerManager().addLayerChangeListener(layerListener);

    // Diálogo NÃO-MODAL
    dialog = new JDialog(MainApplication.getMainFrame(),
                         "Cópia em Série", false); // false = não-modal
    dialog.setDefaultCloseOperation(2);

    const panel = new JPanel();
    panel.setLayout(new BoxLayout(panel, BoxLayout.Y_AXIS));
    panel.setBorder(BorderFactory.createEmptyBorder(15, 20, 10, 20));

    // Quantidade
    const lbl = new JLabel("Quantidade de cópias:");
    lbl.setAlignmentX(Component.CENTER_ALIGNMENT);
    spinner = new JSpinner(new SpinnerNumberModel(1, 1, 100, 1));
    spinner.setMaximumSize(new Dimension(80, 35));
    spinner.setAlignmentX(Component.CENTER_ALIGNMENT);

    // Direção: mostrada pela seta no mapa
    const lblDirecao = new JLabel("<html><center>A seta no mapa mostra a direção:<br>do 1º para o 2º selecionado.</center></html>");
    lblDirecao.setAlignmentX(Component.CENTER_ALIGNMENT);

    panel.add(lbl);
    panel.add(Box.createVerticalStrut(5));
    panel.add(spinner);
    panel.add(Box.createVerticalStrut(12));
    panel.add(lblDirecao);
    panel.add(Box.createVerticalStrut(12));

    // Botões
    // Aplicar — executa sem notificar e sem fechar
    const criarBotao = function (texto, icone) {
        const b = new JButton(texto);
        try { b.setIcon(ImageProvider.get("", icone, ImageSizes.SMALLICON)); } catch (e) {}
        const d = new Dimension(b.getPreferredSize().width + 10, 30);
        b.setPreferredSize(d);
        b.setMaximumSize(d);
        return b;
    };
    const btnAplicar = criarBotao("Aplicar", "apply");
    btnAplicar.setAlignmentX(Component.CENTER_ALIGNMENT);
    panel.add(btnAplicar);
    panel.add(Box.createVerticalStrut(6));

    const btnRowPanel = new JPanel(new FlowLayout(FlowLayout.CENTER, 15, 8));
    const btnOk  = criarBotao("OK", "ok");
    const btnCan = criarBotao("Cancelar", "cancel");
    btnRowPanel.add(btnOk);
    btnRowPanel.add(btnCan);

    dialog.add(panel,       BorderLayout.CENTER);
    dialog.add(btnRowPanel, BorderLayout.SOUTH);

    // Listeners
    // Aplicar: copia, limpa seleção, não fecha nem notifica
    btnAplicar.addActionListener(function (_e) {
        executarCopia();
    });

    // A seta vai até a última cópia
    spinner.addChangeListener(function (_e) {
        if (mapView !== null) mapView.repaint();
    });

    // OK: fecha e notifica o total já aplicado
    btnOk.addActionListener(function (_e) {
        const total = copiasAtivas();
        cleanup();

        if (total > 0) {
            new Notification(total + " polígono(s) copiado(s) no total.")
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        } else {
            new Notification("Nenhuma cópia foi aplicada.")
                .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        }
    });

    // Cancelar: desfaz todas as operações da sessão e fecha
    btnCan.addActionListener(function (_e) {
        const antes = copiasAtivas();
        cleanup();
        desfazerCopias();
        const restantes = copiasAtivas();

        let msg = "Nenhuma cópia para desfazer.";
        if (restantes > 0) {
            msg = restantes + " cópia(s) mantida(s): há edições feitas depois. Use Ctrl+Z.";
        } else if (antes > 0) {
            msg = "Operação cancelada. Alterações desfeitas.";
        }
        new Notification(msg).setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
    });

    // Fechar via X: limpa estado mas sem desfazer
    dialog.addWindowListener(new WindowAdapter({
        windowClosed: function() {
            cleanup();
        },
        windowClosing: function() {
            cleanup();
        }
    }));

    dialog.pack();
    dialog.setSize(new Dimension(275, dialog.getPreferredSize().height));
    dialog.setResizable(false);
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());

    mapView = MainApplication.getMap().mapView;
    mapView.addTemporaryLayer(pintorSeta);
    mapView.repaint();

    dialog.setVisible(true);
}

copyPolygons();
