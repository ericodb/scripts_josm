"use strict";

const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const MoveCommand     = Java.type("org.openstreetmap.josm.command.MoveCommand");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const UIManager       = Java.type("javax.swing.UIManager");
const JDialog         = Java.type("javax.swing.JDialog");
const JPanel          = Java.type("javax.swing.JPanel");
const JLabel          = Java.type("javax.swing.JLabel");
const JButton         = Java.type("javax.swing.JButton");
const JSpinner        = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
const Timer           = Java.type("javax.swing.Timer");
const BoxLayout       = Java.type("javax.swing.BoxLayout");
const BorderFactory   = Java.type("javax.swing.BorderFactory");
const SwingUtilities  = Java.type("javax.swing.SwingUtilities");
const Box             = Java.type("javax.swing.Box");
const ArrayList       = Java.type("java.util.ArrayList");
const BorderLayout    = Java.type("java.awt.BorderLayout");
const Color           = Java.type("java.awt.Color");
const BasicStroke     = Java.type("java.awt.BasicStroke");
const RenderingHints  = Java.type("java.awt.RenderingHints");
const WindowListener  = Java.type("java.awt.event.WindowListener");
const MouseAdapter    = Java.type("java.awt.event.MouseAdapter");
const MouseEvent      = Java.type("java.awt.event.MouseEvent");
const GradientPaint   = Java.type("java.awt.GradientPaint");
const Rectangle2D     = Java.type("java.awt.geom.Rectangle2D$Double");
const Ellipse2D       = Java.type("java.awt.geom.Ellipse2D$Double");
const Arc2D           = Java.type("java.awt.geom.Arc2D$Double");
const Path2D          = Java.type("java.awt.geom.Path2D$Double");
const Area            = Java.type("java.awt.geom.Area");
const Dimension       = Java.type("java.awt.Dimension");
const LatLon          = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const ProjectionRegistry = Java.type("org.openstreetmap.josm.data.projection.ProjectionRegistry");
const DataSelectionListener = Java.type("org.openstreetmap.josm.data.osm.DataSelectionListener");
const SelectionEventManager = Java.type("org.openstreetmap.josm.data.osm.event.SelectionEventManager");

(function() {
    const currentLayer = MainApplication.getLayerManager().getEditLayer();
    if (!currentLayer) {
        new Notification("Nenhuma camada de edição ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    let dialog = null;
    let isCleanedUp = false;
    let ouvinteSelecao = null;

    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        if (ouvinteSelecao) {
            try { SelectionEventManager.getInstance().removeSelectionListener(ouvinteSelecao); } catch(e) {}
            ouvinteSelecao = null;
        }
        if (dialog) {
            try {
                const listeners = dialog.getWindowListeners();
                for (let i = 0; i < listeners.length; i++) {
                    dialog.removeWindowListener(listeners[i]);
                }
            } catch(e) {}
            try { dialog.dispose(); } catch(e) {}
            dialog = null;
        }
    };

    if (typeof __josmContextResetHooks__ !== 'undefined') {
        __josmContextResetHooks__.register(cleanup);
    }
    if (typeof josmContextResetHooks !== 'undefined') {
        josmContextResetHooks.register(cleanup);
    }

    if (globalThis.__scriptCleanup__) {
        try { globalThis.__scriptCleanup__(); } catch(e) {}
    }
    if (globalThis.scriptCleanup) {
        try { globalThis.scriptCleanup(); } catch(e) {}
    }
    globalThis.__scriptCleanup__ = cleanup;
    globalThis.scriptCleanup = cleanup;

    const comandos = [];   // comandos criados por este diálogo
    let anguloAtualRad = 0.0;
    let setaPressionada = -1;
    let setaSobMouse = -1;
    let lblAnguloTexto;

    // Dimensões do D-pad
    const ARM_LEN  = 66;   // distância do centro até a ponta do botão
    const HALF_W   = 15;   // meia largura do botão
    const R_CENTER = 18;   // raio do botão central
    const GAP      = 5;    // espaço entre o botão central e as setas
    const ARC      = 6;    // raio dos cantos
    const CENTRO   = 99;   // id do botão central

    // Ângulo de cada botão em relação ao segmento (sentido horário na tela)
    const DIRS = [
        { id: 3, angle: 0 },
        { id: 0, angle: Math.PI / 2 },
        { id: 2, angle: Math.PI },
        { id: 1, angle: -Math.PI / 2 }
    ];

    const formaSeta   = criarFormaSeta();
    const formaCentro = new Ellipse2D(-R_CENTER, -R_CENTER, R_CENTER * 2, R_CENTER * 2);

    // [base, ponta, borda, símbolo] de cada estado
    const CORES = {
        normal:      [new Color(45, 48, 50),   new Color(75, 78, 82),    new Color(30, 30, 30),   new Color(225, 225, 225)],
        sobre:       [new Color(66, 71, 76),   new Color(102, 108, 115), new Color(30, 30, 30),   Color.WHITE],
        pressionado: [new Color(110, 165, 255), new Color(70, 130, 245), new Color(35, 85, 185),  Color.WHITE]
    };

    function atualizarLabelAngulo() {
        if (!lblAnguloTexto) return;
        let graus = Math.round(anguloAtualRad * (180.0 / Math.PI));
        graus = -graus; 
        if (graus < 0) graus += 360;
        lblAnguloTexto.setText(
            "<html><div style='text-align:center;color:#888;font-size:10px;'>" +
            "Ângulo: <b style='color:#e65100;font-size:11px;'>" + graus + "°</b></div></html>");
    }

    function recalcularAnguloSelecao() {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer || !layer.data) return false;
        const nodes = layer.data.getSelectedNodes();
        if (nodes && nodes.size() >= 2) {
            const it = nodes.iterator();
            const n1 = it.next(), n2 = it.next();
            const c1 = n1.getCoor(), c2 = n2.getCoor();
            if (!c1 || !c2) return false;
            const latRad = ((c1.lat() + c2.lat()) / 2.0) * (Math.PI / 180.0);
            const mPerDegLat = 111319.492;
            const mPerDegLon = mPerDegLat * Math.cos(latRad);
            const dxM = (c2.lon() - c1.lon()) * mPerDegLon;
            const dyM = (c2.lat() - c1.lat()) * mPerDegLat;
            const comp = Math.sqrt(dxM * dxM + dyM * dyM);
            if (comp > 1e-6) {
                anguloAtualRad = Math.atan2(-dyM, dxM);
                atualizarLabelAngulo();
                return true;
            }
        }
        return false;
    }

    function getValorSpinner() {
        try { spinner.commitEdit(); } catch(e) {}
        return model.getValue();
    }

    const moverNósSelecao = function(distancia, alpha) {
        try {
            const layer = MainApplication.getLayerManager().getEditLayer();
            if (!layer) return;
            const nodes = layer.data.getSelectedNodes();
            if (!recalcularAnguloSelecao() || nodes.isEmpty()) {
                new Notification("Selecione pelo menos 2 nós no mapa.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                return;
            }
            if (!(distancia > 0)) {
                new Notification("O passo precisa ser maior que zero.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                return;
            }
            // Converte o passo em metros para unidades da projeção em uso no JOSM
            const ref = nodes.iterator().next();
            const c = ref.getCoor(), en = ref.getEastNorth();
            const mPerDeg = 111319.492;
            const destino = new LatLon(
                c.lat() - Math.sin(alpha) * distancia / mPerDeg,
                c.lon() + Math.cos(alpha) * distancia / (mPerDeg * Math.cos(c.lat() * Math.PI / 180.0))
            ).getEastNorth(ProjectionRegistry.getProjection());
            const dE = destino.east() - en.east();
            const dN = destino.north() - en.north();

            const cmds = new ArrayList();
            const itAll = nodes.iterator();
            while (itAll.hasNext()) cmds.add(new MoveCommand(itAll.next(), dE, dN));
            const cmd = new SequenceCommand("Ajuste Fino Direcional", cmds);
            UndoRedoHandler.getInstance().add(cmd);
            comandos.push(cmd);
        } catch (e) {
            new Notification("Erro: " + e).setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        }
    };

    // Quantos ajustes deste diálogo ainda valem (o usuário pode ter usado Ctrl+Z)
    function ajustesAtivos() {
        const it = UndoRedoHandler.getInstance().getUndoCommands().iterator();
        let total = 0;
        while (it.hasNext()) if (comandos.includes(it.next())) total++;
        return total;
    }

    // Desfaz só os ajustes deste diálogo, parando em qualquer edição feita depois deles
    function desfazerAjustes() {
        const handler = UndoRedoHandler.getInstance();
        while (true) {
            const lista = handler.getUndoCommands();
            if (lista.isEmpty() || !comandos.includes(lista.get(lista.size() - 1))) return;
            handler.undo();
        }
    }

    // Botão solto do centro: cantos arredondados e base côncava, paralela ao botão central
    function criarFormaSeta() {
        const nucleo = new Area(new Rectangle2D(0, -(HALF_W - ARC), ARM_LEN - ARC, 2 * (HALF_W - ARC)));
        const r = R_CENTER + GAP + ARC;
        nucleo.subtract(new Area(new Ellipse2D(-r, -r, 2 * r, 2 * r)));
        const forma = new Area(new BasicStroke(2 * ARC, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND)
            .createStrokedShape(nucleo));
        forma.add(nucleo);
        return forma;
    }

    // Retorna o id do botão na posição do mouse, ou -1
    function botaoEm(e) {
        const dx = e.getX() - controlePanel.getWidth() / 2;
        const dy = e.getY() - controlePanel.getHeight() / 2;
        if (Math.sqrt(dx * dx + dy * dy) <= R_CENTER + 2) return CENTRO;
        for (let i = 0; i < DIRS.length; i++) {
            const a = -(anguloAtualRad + DIRS[i].angle);
            const bx = dx * Math.cos(a) - dy * Math.sin(a);
            const by = dx * Math.sin(a) + dy * Math.cos(a);
            if (formaSeta.intersects(bx - 1.5, by - 1.5, 3, 3)) return DIRS[i].id;
        }
        return -1;
    }

    function coresDe(id) {
        if (setaPressionada === id) return CORES.pressionado;
        return setaPressionada === -1 && setaSobMouse === id ? CORES.sobre : CORES.normal;
    }

    function desenharBotao(g2d, forma, x1, y1, x2, y2, cores) {
        g2d.setPaint(new GradientPaint(x1, y1, cores[0], x2, y2, cores[1]));
        g2d.fill(forma);
        g2d.setColor(cores[2]);
        g2d.setStroke(new BasicStroke(1.25));
        g2d.draw(forma);
    }

    // Seta com haste: a direção continua clara em qualquer ângulo
    function desenharSeta(g2d, cor) {
        const p = new Path2D();
        p.moveTo(37, 0);  p.lineTo(55, 0);
        p.moveTo(48, -7); p.lineTo(55, 0); p.lineTo(48, 7);
        g2d.setColor(cor);
        g2d.setStroke(new BasicStroke(3, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
        g2d.draw(p);
    }

    // Duas setas em círculo (sincronizar ângulo), sem depender da fonte do sistema
    function desenharSincronizar(g2d, cor) {
        g2d.setColor(cor);
        g2d.setStroke(new BasicStroke(2, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND));
        for (let i = 0; i < 2; i++) {
            g2d.draw(new Arc2D(-8, -8, 16, 16, 15, 125, 0));
            const p = new Path2D();   // ponta no fim do arco, no sentido horário
            p.moveTo(3.5, -2.5); p.lineTo(12, -2.5); p.lineTo(7.75, 3); p.closePath();
            g2d.fill(p);
            g2d.rotate(Math.PI);
        }
    }

    const JPanelExtended = Java.extend(JPanel);
    const controlePanel = new JPanelExtended({
        getPreferredSize: function() { return new Dimension(140, 140); },
        getMinimumSize:   function() { return new Dimension(140, 140); },
        paintComponent: function(g) {
            Java.super(controlePanel).paintComponent(g);
            const g2d = g.create();
            try {
                g2d.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                // Sem isto o Java "encaixa" as curvas nos pixels e entorta os cantos girados
                g2d.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
                g2d.translate(controlePanel.getWidth() / 2, controlePanel.getHeight() / 2);

                DIRS.forEach(function(dir) {
                    const gb = g2d.create();
                    gb.rotate(anguloAtualRad + dir.angle);
                    const cores = coresDe(dir.id);
                    desenharBotao(gb, formaSeta, R_CENTER + GAP, 0, ARM_LEN, 0, cores);
                    desenharSeta(gb, cores[3]);
                    gb.dispose();
                });

                const coresC = coresDe(CENTRO);
                desenharBotao(g2d, formaCentro, -R_CENTER, -R_CENTER, R_CENTER, R_CENTER, coresC);
                desenharSincronizar(g2d, coresC[3]);
            } finally {
                g2d.dispose();
            }
        }
    });

    controlePanel.setOpaque(false);

    function acionar(id) {
        if (id === CENTRO) {
            if (!recalcularAnguloSelecao()) {
                new Notification("Nenhum segmento válido para sincronia.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
            }
            return;
        }
        const dir = DIRS.find(function(d) { return d.id === id; });
        moverNósSelecao(getValorSpinner(), anguloAtualRad + dir.angle);
    }

    const soltarSeta = new Timer(150, function() { setaPressionada = -1; controlePanel.repaint(); });
    soltarSeta.setRepeats(false);

    function atualizarSobMouse(id) {
        if (id === setaSobMouse) return;
        setaSobMouse = id;
        controlePanel.repaint();
    }

    // Usa pressionar/soltar em vez de mouseClicked, que o Java descarta se o mouse
    // se mexer um pouco entre os dois (cliques rápidos se perdiam)
    const MouseAdapterExtended = Java.extend(MouseAdapter);
    const ouvinteMouse = new MouseAdapterExtended({
        mousePressed: function(e) {
            if (e.getButton() !== MouseEvent.BUTTON1) return;
            soltarSeta.stop();
            setaPressionada = botaoEm(e);
            controlePanel.repaint();
        },
        mouseReleased: function(e) {
            if (e.getButton() !== MouseEvent.BUTTON1 || setaPressionada === -1) return;
            const id = setaPressionada;
            soltarSeta.restart();
            if (botaoEm(e) === id) acionar(id);
            atualizarSobMouse(botaoEm(e));
            controlePanel.repaint();
        },
        mouseMoved:  function(e) { atualizarSobMouse(botaoEm(e)); },
        mouseExited: function(e) { atualizarSobMouse(-1); }
    });
    controlePanel.addMouseListener(ouvinteMouse);
    controlePanel.addMouseMotionListener(ouvinteMouse);

    // Interface
    dialog = new JDialog(MainApplication.getMainFrame(), "Mover Nós Selecionados", false);
    const mainPanel = new JPanel();
    mainPanel.setLayout(new BoxLayout(mainPanel, BoxLayout.Y_AXIS));
    mainPanel.setBorder(BorderFactory.createEmptyBorder(8, 8, 4, 8));

    const model = new SpinnerNumberModel(1.0, 0.0, 100.0, 0.5);
    const spinner = new JSpinner(model);
    spinner.setPreferredSize(new Dimension(70, 24));

    const sP = new JPanel();
    sP.setOpaque(false);
    sP.add(new JLabel("Passo (m):"));
    sP.add(spinner);
    mainPanel.add(sP);
    mainPanel.add(Box.createVerticalStrut(2));

    const centerContainer = new JPanel(new BorderLayout());
    centerContainer.setOpaque(false);
    centerContainer.add(controlePanel, BorderLayout.CENTER);
    mainPanel.add(centerContainer);
    mainPanel.add(Box.createVerticalStrut(2));

    recalcularAnguloSelecao();

    // Gira os botões assim que a seleção muda no mapa
    ouvinteSelecao = new (Java.extend(DataSelectionListener))({
        selectionChanged: function(e) {
            if (!isCleanedUp && recalcularAnguloSelecao()) controlePanel.repaint();
        }
    });
    SelectionEventManager.getInstance().addSelectionListenerForEdt(ouvinteSelecao);

    const WindowListenerExtended = Java.extend(WindowListener);
    dialog.addWindowListener(new WindowListenerExtended({
        windowActivated: function(e) {
            SwingUtilities.invokeLater(function() {
                if (recalcularAnguloSelecao()) mainPanel.repaint();
            });
        },
        windowClosed: function(e) { cleanup(); }, windowClosing: function(e) { cleanup(); },
        windowDeactivated: function(e) {}, windowIconified: function(e) {},
        windowDeiconified: function(e) {}, windowOpened: function(e) {}
    }));

    const anguloPanel = new JPanel();
    anguloPanel.setOpaque(false);
    lblAnguloTexto = new JLabel();
    atualizarLabelAngulo(); 
    anguloPanel.add(lblAnguloTexto);

    const footer = new JPanel();
    footer.setOpaque(false);
    const btnOk = new JButton("Concluir", UIManager.getIcon("OptionPane.okIcon"));
    const btnCc = new JButton("Cancelar", UIManager.getIcon("OptionPane.noIcon"));

    btnOk.addActionListener(function() {
        const total = ajustesAtivos();
        new Notification(total > 0
            ? total + " ajuste(s) aplicado(s)."
            : "Nenhuma alteração realizada."
        ).setIcon(UIManager.getIcon(total > 0
            ? "OptionPane.informationIcon" : "OptionPane.warningIcon")).show();
        cleanup();
    });

    btnCc.addActionListener(function() {
        const antes = ajustesAtivos();
        desfazerAjustes();
        const restantes = ajustesAtivos();
        if (restantes > 0) {
            new Notification(restantes + " ajuste(s) mantido(s): há edições feitas depois. Use Ctrl+Z.")
                .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        } else if (antes > 0) {
            new Notification("Cancelado: alterações revertidas.")
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        } else {
            new Notification("Operação cancelada.")
                .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        }
        cleanup();
    });

    footer.add(btnOk);
    footer.add(btnCc);

    const painelInf = new JPanel();
    painelInf.setLayout(new BoxLayout(painelInf, BoxLayout.Y_AXIS));
    painelInf.setOpaque(false);
    painelInf.add(anguloPanel);
    painelInf.add(footer);

    const content = new JPanel(new BorderLayout());
    content.add(mainPanel, BorderLayout.CENTER);
    content.add(painelInf,  BorderLayout.SOUTH);

    dialog.setContentPane(content);
    dialog.pack();
    dialog.setResizable(false);
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());
    dialog.setVisible(true);
})();