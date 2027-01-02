"use strict";

const MainApplication  = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification     = Java.type("org.openstreetmap.josm.gui.Notification");
const MapViewPaintable = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const Node             = Java.type("org.openstreetmap.josm.data.osm.Node");
const Way              = Java.type("org.openstreetmap.josm.data.osm.Way");
const AddCommand       = Java.type("org.openstreetmap.josm.command.AddCommand");
const SequenceCommand  = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const LatLon           = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const UndoRedoHandler  = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const ImageProvider    = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes       = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");

const JDialog          = Java.type("javax.swing.JDialog");
const JPanel           = Java.type("javax.swing.JPanel");
const JLabel           = Java.type("javax.swing.JLabel");
const JButton          = Java.type("javax.swing.JButton");
const JRadioButton     = Java.type("javax.swing.JRadioButton");
const ButtonGroup      = Java.type("javax.swing.ButtonGroup");
const BoxLayout        = Java.type("javax.swing.BoxLayout");
const Box              = Java.type("javax.swing.Box");
const BorderFactory    = Java.type("javax.swing.BorderFactory");
const UIManager        = Java.type("javax.swing.UIManager");
const SwingUtilities   = Java.type("javax.swing.SwingUtilities");
const BorderLayout     = Java.type("java.awt.BorderLayout");
const FlowLayout       = Java.type("java.awt.FlowLayout");
const Component        = Java.type("java.awt.Component");
const Dimension        = Java.type("java.awt.Dimension");
const Color            = Java.type("java.awt.Color");
const BasicStroke      = Java.type("java.awt.BasicStroke");
const RenderingHints   = Java.type("java.awt.RenderingHints");
const Path2D           = Java.type("java.awt.geom.Path2D$Double");
const Ellipse2D        = Java.type("java.awt.geom.Ellipse2D$Double");
const ArrayList        = Java.type("java.util.ArrayList");
const WindowAdapter    = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const LayerChangeListener = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.LayerManager$LayerChangeListener"));

// Constante geodésica para cálculos métricos rápidos
const METERS_PER_DEGREE = 111320.0;
// Distância (m) abaixo da qual dois pontos são considerados o mesmo lugar
const MESMO_LUGAR = 0.05;

// Estado da sessão
let dialog        = null;
let mapView       = null;
let layerListener = null;
let isCleanedUp   = false;
let indice        = 0;       // nó ou aresta em uso; cresce sem limite e dá a volta no polígono
let outroLado     = false;   // modo base: polígono do outro lado da linha
let aplicados     = [];      // { cmd, n, chave } de cada Aplicar da sessão
const rbNo        = new JRadioButton("Nó");
const rbBase      = new JRadioButton("Base", true);

// --- LIMPEZA ---
const cleanup = function() {
    if (isCleanedUp) return;
    isCleanedUp = true;

    if (layerListener !== null) {
        try { MainApplication.getLayerManager().removeLayerChangeListener(layerListener); } catch (e) {}
        layerListener = null;
    }
    if (mapView !== null) {
        try { mapView.removeTemporaryLayer(pintorPrevia); mapView.repaint(); } catch (e) {}
        mapView = null;
    }
    if (dialog !== null) {
        // Os ouvintes saem antes do dispose(): depois do "Reset context" eles não podem mais rodar
        try {
            const listeners = dialog.getWindowListeners();
            for (let i = 0; i < listeners.length; i++) dialog.removeWindowListener(listeners[i]);
        } catch (e) {}
        try { dialog.dispose(); } catch (e) {}
        dialog = null;
    }
};

if (typeof __josmContextResetHooks__ !== "undefined") __josmContextResetHooks__.register(cleanup);
if (typeof josmContextResetHooks !== "undefined") josmContextResetHooks.register(cleanup);

// Nome só deste script: a janela convive com as dos outros, que usam "scriptCleanup"
// para se fecharem entre si. Rodar este mesmo script de novo troca a janela anterior.
if (globalThis.repeticoesPontosLinhaCleanup) {
    try { globalThis.repeticoesPontosLinhaCleanup(); } catch (e) {}
}
globalThis.repeticoesPontosLinhaCleanup = cleanup;

function notificar(texto, icone) {
    new Notification(texto).setIcon(UIManager.getIcon("OptionPane." + icone + "Icon")).show();
}

// --- GEOMETRIA ---
function vetorEmMetros(c1, c2) {
    const latRad = (c1.lat() + c2.lat()) / 2 * Math.PI / 180.0;
    return {
        dx: (c2.lon() - c1.lon()) * METERS_PER_DEGREE * Math.cos(latRad),
        dy: (c2.lat() - c1.lat()) * METERS_PER_DEGREE
    };
}

function distancia(c1, c2) {
    const v = vetorEmMetros(c1, c2);
    return Math.hypot(v.dx, v.dy);
}

function angulo(c1, c2) {
    const v = vetorEmMetros(c1, c2);
    return Math.atan2(v.dy, v.dx);
}

// Polígono e linha selecionados, ou { erro }. Nós selecionados são ignorados.
function lerSelecao(ds) {
    const ways = [];
    const it = ds.getSelectedWays().iterator();
    while (it.hasNext()) ways.push(it.next());

    if (ways.length !== 2 || ways[0].isClosed() === ways[1].isClosed()) {
        return { erro: "Selecione um polígono fechado e uma linha aberta." };
    }
    const poligono = ways[0].isClosed() ? ways[0] : ways[1];
    const linha    = ways[0].isClosed() ? ways[1] : ways[0];
    if (poligono.hasIncompleteNodes() || linha.hasIncompleteNodes()) {
        return { erro: "Há nós não baixados no polígono ou na linha." };
    }
    if (linha.getNodesCount() < 2) {
        return { erro: "A linha deve ter pelo menos 2 nós." };
    }
    return { poligono: poligono, linha: linha };
}

function coordenadas(way, quantos) {
    const lista = [];
    for (let i = 0; i < quantos; i++) lista.push(way.getNode(i).getCoor());
    return lista;
}

// --- PLANO DAS CÓPIAS ---
// Calcula onde cada cópia vai ficar, sem alterar nada. A prévia e a criação usam
// este mesmo plano, então as cópias saem exatamente onde a prévia mostrou.
function planejar(ds) {
    const sel = lerSelecao(ds);
    if (sel.erro) return sel;

    const base   = rbBase.isSelected();
    const cantos = coordenadas(sel.poligono, sel.poligono.getNodesCount() - 1);
    const pontos = coordenadas(sel.linha, sel.linha.getNodesCount());

    // Aresta i: do nó i ao seguinte. Percorrida ao contrário, o polígono passa para o outro lado.
    let ini = indice % cantos.length, fim = (ini + 1) % cantos.length;
    if (base && outroLado) { const t = ini; ini = fim; fim = t; }
    if (base && distancia(cantos[ini], cantos[fim]) === 0) {
        return { erro: "A aresta escolhida tem comprimento zero. Use Rotacionar." };
    }

    // Cantos em metros, a partir do que fica no ponto da linha
    const forma   = cantos.map(function (c) { return vetorEmMetros(cantos[ini], c); });
    const angBase = base ? angulo(cantos[ini], cantos[fim]) : 0;

    const copias = [];
    // Nó: uma cópia em cada ponto da linha. Base: uma por trecho, a partir do início dele.
    for (let i = 0; i < pontos.length - (base ? 1 : 0); i++) {
        // Nós seguidos da linha no mesmo lugar contam como um só
        if (i + 1 < pontos.length && distancia(pontos[i], pontos[i + 1]) === 0) continue;
        const copia = { em: pontos[i], ang: base ? angulo(pontos[i], pontos[i + 1]) - angBase : 0 };
        // Não empilha uma cópia sobre o próprio polígono, se ele já estiver em um dos pontos
        if (cantos.some(function (c) { return distancia(c, copia.em) < MESMO_LUGAR; }) &&
            posicionar(forma, copia).every(function (p) {
                return cantos.some(function (c) { return distancia(c, p) < MESMO_LUGAR; });
            })) continue;
        copias.push(copia);
    }

    const texto = function (l) { return l.map(function (c) { return c.lat() + "," + c.lon(); }).join(";"); };
    return {
        poligono: sel.poligono, forma: forma, copias: copias, base: base,
        c1: cantos[ini], c2: cantos[fim],
        raio: Math.max.apply(null, forma.map(function (v) { return Math.hypot(v.dx, v.dy); })),
        chave: [sel.poligono.getUniqueId(), base, ini, base ? fim : "", texto(cantos), texto(pontos)].join("|")
    };
}

// Coordenadas dos cantos de uma cópia
function posicionar(forma, copia) {
    const cos = Math.cos(copia.ang), sen = Math.sin(copia.ang);
    const lat = copia.em.lat(), lon = copia.em.lon();
    const metrosLon = METERS_PER_DEGREE * Math.cos(lat * Math.PI / 180.0);
    return forma.map(function (v) {
        return new LatLon(lat + (v.dx * sen + v.dy * cos) / METERS_PER_DEGREE,
                          lon + (v.dx * cos - v.dy * sen) / metrosLon);
    });
}

// --- CÓPIAS JÁ APLICADAS ---
// Só as que ainda valem: o usuário pode ter usado Ctrl+Z
function aplicadosAtivos() {
    const lista = UndoRedoHandler.getInstance().getUndoCommands();
    return aplicados.filter(function (a) { return lista.contains(a.cmd); });
}

function totalAtivo() {
    return aplicadosAtivos().reduce(function (t, a) { return t + a.n; }, 0);
}

function jaAplicado(plano) {
    return aplicadosAtivos().some(function (a) { return a.chave === plano.chave; });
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

// --- PRÉVIA NO MAPA ---
// É recalculada a cada pintura, então acompanha a seleção, as edições e o zoom.
function desenharPrevia(g, mv) {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer) return;
    const plano = planejar(layer.data);
    if (plano.erro) return;

    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);

    if (!jaAplicado(plano)) {
        const linha = new Color(0, 220, 255), fundo = new Color(0, 220, 255, 60);
        // Cópias inteiramente fora da tela não são desenhadas
        const margem = plano.raio * 100 / mv.getDist100Pixel() * 1.1 + 5;
        const larg = mv.getWidth(), alt = mv.getHeight();
        g.setStroke(new BasicStroke(2));
        plano.copias.forEach(function (copia) {
            const p = mv.getPoint2D(copia.em);
            if (p.getX() < -margem || p.getX() > larg + margem ||
                p.getY() < -margem || p.getY() > alt + margem) return;
            const contorno = new Path2D();
            posicionar(plano.forma, copia).forEach(function (c, i) {
                const q = mv.getPoint2D(c);
                if (i === 0) contorno.moveTo(q.getX(), q.getY()); else contorno.lineTo(q.getX(), q.getY());
            });
            contorno.closePath();
            g.setColor(fundo);
            g.fill(contorno);
            g.setColor(linha);
            g.draw(contorno);
        });
    }

    // No polígono original, destaca o nó ou a aresta em uso
    const a = mv.getPoint2D(plano.c1), b = mv.getPoint2D(plano.c2);
    g.setColor(new Color(255, 140, 0));
    if (plano.base) {
        const aresta = new Path2D();
        aresta.moveTo(a.getX(), a.getY());
        aresta.lineTo(b.getX(), b.getY());
        g.setStroke(new BasicStroke(5));
        g.draw(aresta);
    } else {
        g.fill(new Ellipse2D(a.getX() - 6, a.getY() - 6, 12, 12));
    }
}

const pintorPrevia = new (Java.extend(MapViewPaintable))({
    paint: function (g0, mv, _limites) {
        if (isCleanedUp) return;
        const g = g0.create();
        try { desenharPrevia(g, mv); } catch (e) {} finally { g.dispose(); }
    }
});

// --- CRIAÇÃO ---
function aplicar() {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer) { notificar("Nenhuma camada de edição ativa.", "error"); return; }

    const ds = layer.data;
    const plano = planejar(ds);
    if (plano.erro) { notificar(plano.erro, "warning"); return; }
    if (jaAplicado(plano)) { notificar("As cópias já estão nessa posição.", "warning"); return; }
    if (plano.copias.length === 0) { notificar("Não há cópias para criar nessa linha.", "warning"); return; }

    const comandos = new ArrayList();
    plano.copias.forEach(function (copia) {
        const nos = new ArrayList();
        posicionar(plano.forma, copia).forEach(function (c) {
            const no = new Node(c);
            comandos.add(new AddCommand(ds, no));
            nos.add(no);
        });
        nos.add(nos.get(0));

        const way = new Way();
        way.setNodes(nos);
        way.setKeys(plano.poligono.getKeys());
        comandos.add(new AddCommand(ds, way));
    });

    const cmd = new SequenceCommand("Repetições nos pontos da linha (" + plano.copias.length + ")", comandos);
    UndoRedoHandler.getInstance().add(cmd);
    aplicados.push({ cmd: cmd, n: plano.copias.length, chave: plano.chave });
    mapView.repaint();
}

// --- JANELA ---
function abrirJanela() {
    dialog = new JDialog(MainApplication.getMainFrame(), "Repetições nos pontos da linha", false);

    const criarBotao = function (texto, icone, dica) {
        const b = new JButton(texto);
        try { b.setIcon(ImageProvider.get(icone, ImageSizes.SMALLICON)); } catch (e) {}
        const d = new Dimension(b.getPreferredSize().width + 10, 30);
        b.setPreferredSize(d);
        b.setMaximumSize(d);
        if (dica) b.setToolTipText(dica);
        return b;
    };
    const fila = function (itens) {
        const p = new JPanel(new FlowLayout(FlowLayout.CENTER, 10, 4));
        itens.forEach(function (i) { p.add(i); });
        p.setAlignmentX(Component.CENTER_ALIGNMENT);
        return p;
    };

    const grupo = new ButtonGroup();
    grupo.add(rbNo);
    grupo.add(rbBase);
    rbNo.setToolTipText("Um nó do polígono fica em cada ponto da linha, sem girar o polígono");
    rbBase.setToolTipText("Uma aresta do polígono acompanha cada trecho da linha");

    const btnGirar = criarBotao("Rotacionar", "dialogs/refresh", "Usa a próxima aresta (ou o próximo nó) do polígono");
    const btnLado  = criarBotao("Trocar lado", "dialogs/reverse", "Passa as cópias para o outro lado da linha");
    const btnAplicar = criarBotao("Aplicar", "apply");
    const btnOk      = criarBotao("OK", "ok");
    const btnCan     = criarBotao("Cancelar", "cancel");

    // Folga na largura: com a tela em escala, o texto pode sair um pouco maior que o calculado
    const criarRotulo = function (texto) {
        const l = new JLabel(texto);
        const d = l.getPreferredSize();
        l.setPreferredSize(new Dimension(d.width + 10, d.height));
        return l;
    };
    const dica = criarRotulo("<html><center>Em laranja, a parte do polígono<br>que fica na linha.</center></html>");
    dica.setHorizontalAlignment(0); // SwingConstants.CENTER

    const painel = new JPanel();
    painel.setLayout(new BoxLayout(painel, BoxLayout.Y_AXIS));
    painel.setBorder(BorderFactory.createEmptyBorder(8, 12, 0, 12));
    painel.add(fila([criarRotulo("Apoiar na linha por:"), rbNo, rbBase]));
    painel.add(fila([btnGirar, btnLado]));
    painel.add(fila([dica]));
    painel.add(Box.createVerticalStrut(4));
    painel.add(fila([btnAplicar]));

    const rodape = new JPanel(new FlowLayout(FlowLayout.CENTER, 15, 8));
    rodape.add(btnOk);
    rodape.add(btnCan);
    dialog.add(painel, BorderLayout.CENTER);
    dialog.add(rodape, BorderLayout.SOUTH);

    // A prévia acompanha tudo o que muda na janela
    const repintar = function () { if (mapView !== null) mapView.repaint(); };
    [rbNo, rbBase].forEach(function (r) {
        r.addActionListener(function (_e) {
            btnLado.setEnabled(rbBase.isSelected());
            repintar();
        });
    });
    btnGirar.addActionListener(function (_e) { indice++; repintar(); });
    btnLado.addActionListener(function (_e) { outroLado = !outroLado; repintar(); });

    btnAplicar.addActionListener(function (_e) {
        try { aplicar(); } catch (e) { notificar("Erro ao criar as cópias:\n" + (e.message || e), "error"); }
    });

    btnOk.addActionListener(function (_e) {
        const total = totalAtivo();
        cleanup();
        if (total > 0) notificar(total + " polígono(s) criado(s).", "information");
        else notificar("Nenhuma cópia foi criada. Use Aplicar antes do OK.", "warning");
    });

    // Cancelar: desfaz as cópias da sessão e fecha
    btnCan.addActionListener(function (_e) {
        const antes = totalAtivo();
        cleanup();
        desfazerCopias();
        const restantes = totalAtivo();
        if (restantes > 0) notificar(restantes + " cópia(s) mantida(s): há edições feitas depois. Use Ctrl+Z.", "warning");
        else if (antes > 0) notificar("Operação cancelada. Cópias desfeitas.", "warning");
    });

    // Fechar no X mantém as cópias já aplicadas
    dialog.addWindowListener(new WindowAdapter({
        windowClosing: function (_e) { cleanup(); }
    }));

    // Remover a última camada descarta o mapa, e a prévia com ele
    layerListener = new LayerChangeListener({
        layerAdded: function (_e) {},
        layerOrderChanged: function (_e) {},
        layerRemoving: function (_e) {
            SwingUtilities.invokeLater(function () {
                if (!isCleanedUp && MainApplication.getMap() === null) cleanup();
            });
        }
    });
    MainApplication.getLayerManager().addLayerChangeListener(layerListener);

    mapView = MainApplication.getMap().mapView;
    mapView.addTemporaryLayer(pintorPrevia);
    mapView.repaint();

    dialog.pack();
    dialog.setResizable(false);
    // Canto superior direito do mapa, para não cobrir a prévia
    const canto = mapView.getLocationOnScreen();
    dialog.setLocation(canto.x + Math.max(0, mapView.getWidth() - dialog.getWidth() - 10), canto.y + 10);
    dialog.setVisible(true);
}

// --- INÍCIO ---
function iniciar() {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer) { notificar("Nenhuma camada de edição ativa.", "error"); return; }
    const sel = lerSelecao(layer.data);
    if (sel.erro) { notificar(sel.erro, "warning"); return; }
    abrirJanela();
}

iniciar();
