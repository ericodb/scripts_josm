"use strict";

// --- IMPORTS JAVA ---
const Way = Java.type("org.openstreetmap.josm.data.osm.Way");
const Node = Java.type("org.openstreetmap.josm.data.osm.Node");
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification = Java.type("org.openstreetmap.josm.gui.Notification");
const LatLon = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const AddCommand = Java.type("org.openstreetmap.josm.command.AddCommand");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const ImageProvider = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const MapViewPaintable = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const SwingUtilities = Java.type("javax.swing.SwingUtilities");
const Color = Java.type("java.awt.Color");
const BasicStroke = Java.type("java.awt.BasicStroke");
const RenderingHints = Java.type("java.awt.RenderingHints");
const Path2D = Java.type("java.awt.geom.Path2D$Double");

const {
    JPanel, UIManager, JButton, JTextField, JLabel, JRadioButton, 
    ButtonGroup, JSpinner, SpinnerNumberModel, JDialog, BorderFactory,
    JCheckBox
} = typeof javax !== 'undefined' ? javax.swing : {};
const { GridBagLayout, GridBagConstraints, Insets, BorderLayout, Dimension } = typeof java !== 'undefined' ? java.awt : {};
const ArrayList = Java.type("java.util.ArrayList");
const WindowAdapter = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const DocumentListener = Java.extend(Java.type("javax.swing.event.DocumentListener"));
const LayerChangeListener = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.LayerManager$LayerChangeListener"));

// --- ESTADO GLOBAL ---
var state = {
    off_p: 5.0, off_a: 5.0,
    rep_p: 1, rep_a: 1,
    step_p: 0.5, step_a: 0.5,
    aplicados: [],   // { cmd, n, origem, chave } de cada aplicação da sessão
    sobrepor_mesmo_lado: false
};

// --- FUNÇÃO PARA CALCULAR DESLOCAMENTO ---
function calcular_deslocamento(larg, off, rep, sobrepor_mesmo_lado) {
    if (sobrepor_mesmo_lado) {
        return (larg + off) * rep;
    } else {
        if (off >= 0) {
            return (larg + off) * rep;
        } else {
            return (-larg + off) * rep;
        }
    }
}

// --- TAMANHO DO GRUPO NA DIREÇÃO DA CÓPIA ---
// Menor deslocamento em que a cópia deixa de encostar no grupo. Somando a distância
// digitada, sobra exatamente esse espaço entre o original e a cópia. Em grupos
// alinhados é o tamanho da caixa do grupo; em escada é menor, porque cada polígono
// só esbarra nos que estão no seu caminho, e não na caixa inteira.
//
// contornos: listas de [t, v], v na direção da cópia e t no eixo transversal.
// passos: deslocamentos em t de outras cópias que se movem junto (modo Ambos).
function tamanho_no_eixo(contornos, passos) {
    const EPS = 0.01;
    const formas = contornos.map(function(pts) {
        const f = { pts: pts, t1: Infinity, t2: -Infinity, v1: Infinity, v2: -Infinity };
        pts.forEach(function(p) {
            f.t1 = Math.min(f.t1, p[0]); f.t2 = Math.max(f.t2, p[0]);
            f.v1 = Math.min(f.v1, p[1]); f.v2 = Math.max(f.v2, p[1]);
        });
        return f;
    });

    // Menor (lado = -1) ou maior (lado = 1) v do contorno na posição t
    function borda(f, t, lado) {
        let m = -Infinity;
        for (let i = 0; i < f.pts.length - 1; i++) {
            const a = f.pts[i], b = f.pts[i + 1];
            if (t < Math.min(a[0], b[0]) || t > Math.max(a[0], b[0])) continue;
            if (a[0] === b[0]) m = Math.max(m, lado * a[1], lado * b[1]);
            else m = Math.max(m, lado * (a[1] + (b[1] - a[1]) * (t - a[0]) / (b[0] - a[0])));
        }
        return lado * m;
    }

    const por_cima = formas.slice().sort(function(a, b) { return b.v2 - a.v2; });
    const por_baixo = formas.slice().sort(function(a, b) { return a.v1 - b.v1; });
    let maior = 0;
    for (let i = 0; i < por_cima.length; i++) {
        const a = por_cima[i];
        if (a.v2 - por_baixo[0].v1 <= maior) break;
        for (let j = 0; j < por_baixo.length; j++) {
            const b = por_baixo[j];
            if (a.v2 - b.v1 <= maior) break;
            for (let k = 0; k < passos.length; k++) {
                const d = passos[k];
                const ini = Math.max(a.t1 + d, b.t1), fim = Math.min(a.t2 + d, b.t2);
                // Vizinhos que só encostam, ou quase, não estão no caminho um do outro
                const mesma = a === b && d === 0;
                const folga = mesma ? 0 : Math.min(0.5, 0.05 * Math.min(a.t2 - a.t1, b.t2 - b.t1));
                if (fim - ini < folga || (!mesma && folga > 0 && fim - ini <= EPS)) continue;

                const medir = function(t) {
                    const alto = borda(a, t - d, 1), baixo = borda(b, t, -1);
                    if (isFinite(alto) && isFinite(baixo)) maior = Math.max(maior, alto - baixo);
                };
                if (fim - ini <= 2 * EPS) { medir((ini + fim) / 2); continue; }
                // A diferença é linear entre vértices: basta medir junto de cada um
                const em_volta = function(t) {
                    [t - EPS, t + EPS].forEach(function(x) {
                        if (x >= ini && x <= fim) medir(x);
                    });
                };
                em_volta(ini); em_volta(fim);
                a.pts.forEach(function(p) { em_volta(p[0] + d); });
                b.pts.forEach(function(p) { em_volta(p[0]); });
            }
        }
    }
    return maior;
}

// A medida só é refeita quando os polígonos ou os valores mudam, não a cada pintura
let medida_guardada = { chave: null };

// --- PLANO DAS CÓPIAS ---
// Calcula onde cada cópia vai ficar, sem alterar nada. A prévia e a criação usam
// este mesmo plano, então as cópias saem exatamente onde a prévia mostrou.
// par: { modo, off_p, off_a, rep_p, rep_a, sobrepor }
function planejar(dataset, par) {
    let nodes_ref = [], ways = [];
    let it = dataset.getSelected().iterator();
    while (it.hasNext()) {
        let item = it.next();
        if (item instanceof Node) nodes_ref.push(item);
        else if (item instanceof Way) ways.push(item);
    }
    if (nodes_ref.length < 2 || ways.length === 0) {
        return { erro: "Selecione 2 nós de referência e ao menos um polígono." };
    }

    // Nós únicos de todas as ways selecionadas
    const vistos = {}, nos = [];
    for (let k = 0; k < ways.length; k++) {
        let wn = ways[k].getNodes();
        for (let i = 0; i < wn.size(); i++) {
            let n = wn.get(i), id = n.getUniqueId();
            if (vistos[id]) continue;
            vistos[id] = true;
            if (n.getCoor() === null) return { erro: "Há nós não baixados nos polígonos selecionados." };
            nos.push(n);
        }
    }

    const n1 = nodes_ref[0], n2 = nodes_ref[1];
    if (n1.getCoor() === null || n2.getCoor() === null) {
        return { erro: "Há nós de referência não baixados." };
    }
    const l1 = n1.getCoor().lat(), o1 = n1.getCoor().lon();
    const l2 = n2.getCoor().lat(), o2 = n2.getCoor().lon();

    const m_lat = 111320.0;
    const m_lon = m_lat * Math.cos((l1 + l2) / 2.0 * Math.PI / 180.0);
    const dx = (o2 - o1) * m_lon, dy = (l2 - l1) * m_lat;
    const dist = Math.hypot(dx, dy);
    if (dist === 0) return { erro: "Os 2 nós de referência estão no mesmo lugar." };

    const ux = dx/dist, uy = dy/dist;
    const nx = -uy, ny = ux;

    // Contornos em metros: p na perpendicular aos 2 nós, a na direção deles
    const posicoes = [], metros = {};
    nos.forEach(function(n) {
        let coor = n.getCoor();
        let dxn = (coor.lon() - o1) * m_lon;
        let dyn = (coor.lat() - l1) * m_lat;
        metros[n.getUniqueId()] = { p: dxn * nx + dyn * ny, a: dxn * ux + dyn * uy };
        posicoes.push(coor.lat(), coor.lon());
    });

    const r_p_max = (par.modo === "Ambos" || par.modo === "Perp") ? par.rep_p : 0;
    const r_a_max = (par.modo === "Ambos" || par.modo === "Para") ? par.rep_a : 0;

    const ids = ways.map(function(w) { return w.getUniqueId(); });
    const chave_medida = [l1, o1, l2, o2, r_p_max, r_a_max, par.off_p, par.sobrepor].concat(ids, posicoes).join(",");
    if (medida_guardada.chave !== chave_medida) {
        const contornos = ways.map(function(w) {
            const pts = [], wn = w.getNodes();
            for (let i = 0; i < wn.size(); i++) pts.push(metros[wn.get(i).getUniqueId()]);
            return pts;
        });
        let larg = 0, comp = 0;
        if (r_p_max > 0) {
            larg = tamanho_no_eixo(contornos.map(function(c) {
                return c.map(function(m) { return [m.a, m.p]; });
            }), [0]);
        }
        if (r_a_max > 0) {
            // No modo Ambos, o bloco já repetido na perpendicular é que avança
            const passos = [0];
            for (let k = 1; k <= r_p_max; k++) {
                const d = calcular_deslocamento(larg, par.off_p, k, par.sobrepor);
                passos.push(d, -d);
            }
            comp = tamanho_no_eixo(contornos.map(function(c) {
                return c.map(function(m) { return [m.p, m.a]; });
            }), passos);
        }
        medida_guardada = { chave: chave_medida, larg: larg, comp: comp };
    }
    const larg = medida_guardada.larg, comp = medida_guardada.comp;

    const copias = [];
    for (let rp = 0; rp <= r_p_max; rp++) {
        for (let ra = 0; ra <= r_a_max; ra++) {
            if (rp === 0 && ra === 0) continue;
            let cp = calcular_deslocamento(larg, par.off_p, rp, par.sobrepor);
            let ca = calcular_deslocamento(comp, par.off_a, ra, par.sobrepor);
            if (Math.abs(cp) < 1e-4 && Math.abs(ca) < 1e-4) continue;
            copias.push({ d_lat: (ny * cp + uy * ca) / m_lat, d_lon: (nx * cp + ux * ca) / m_lon });
        }
    }
    if (copias.length === 0) {
        return { erro: "Com esses valores as cópias ficariam em cima do original." };
    }

    return {
        ways: ways, nos: nos, copias: copias,
        // Mesma origem: uma nova aplicação substitui a anterior
        origem: [n1, n2].concat(ways).map(function(p) { return p.getUniqueId(); }).join(","),
        // Mesma chave: as cópias já estão onde o plano manda
        chave: posicoes.concat(copias.map(function(k) { return k.d_lat + "|" + k.d_lon; })).join(",")
    };
}

function esta_ativo(aplicado) {
    return UndoRedoHandler.getInstance().getUndoCommands().contains(aplicado.cmd);
}

function ja_aplicado(plano) {
    return state.aplicados.some(function(a) {
        return a.origem === plano.origem && a.chave === plano.chave && esta_ativo(a);
    });
}

// O último comando da pilha de desfazer, se for uma aplicação desta sessão
function aplicado_no_topo() {
    const lista = UndoRedoHandler.getInstance().getUndoCommands();
    if (lista.isEmpty()) return null;
    const ultimo = lista.get(lista.size() - 1);
    const achados = state.aplicados.filter(function(a) { return a.cmd.equals(ultimo); });
    return achados.length ? achados[0] : null;
}

// Cópias da sessão que ainda valem (o usuário pode ter usado Ctrl+Z)
function copias_ativas() {
    return state.aplicados.reduce(function(t, a) { return t + (esta_ativo(a) ? a.n : 0); }, 0);
}

function avisar(texto) {
    new Notification(texto).setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
}

// --- PRÉVIA NO MAPA ---
// Recalculada a cada pintura, então acompanha a seleção, as edições e o zoom.
function desenhar_previa(g, mv, par) {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer || !par) return;
    const plano = planejar(layer.data, par);
    if (plano.erro || ja_aplicado(plano)) return;

    const formas = plano.ways.map(function(w) {
        const forma = new Path2D(), wn = w.getNodes();
        for (let i = 0; i < wn.size(); i++) {
            let q = mv.getPoint2D(wn.get(i).getCoor());
            if (i === 0) forma.moveTo(q.getX(), q.getY()); else forma.lineTo(q.getX(), q.getY());
        }
        return { forma: forma, fechada: w.isClosed() };
    });

    // Caixa do grupo em pixels, para não desenhar cópias fora da tela
    let x1 = Infinity, x2 = -Infinity, y1 = Infinity, y2 = -Infinity;
    formas.forEach(function(f) {
        const b = f.forma.getBounds2D();
        x1 = Math.min(x1, b.getMinX()); x2 = Math.max(x2, b.getMaxX());
        y1 = Math.min(y1, b.getMinY()); y2 = Math.max(y2, b.getMaxY());
    });
    const larg_tela = mv.getWidth(), alt_tela = mv.getHeight();

    const ref = plano.nos[0].getCoor(), p0 = mv.getPoint2D(ref);
    const linha = new Color(0, 220, 255), fundo = new Color(0, 220, 255, 60);
    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
    g.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
    g.setStroke(new BasicStroke(2));
    plano.copias.forEach(function(k) {
        const p1 = mv.getPoint2D(new LatLon(ref.lat() + k.d_lat, ref.lon() + k.d_lon));
        const px = p1.getX() - p0.getX(), py = p1.getY() - p0.getY();
        if (x2 + px < -2 || x1 + px > larg_tela + 2 || y2 + py < -2 || y1 + py > alt_tela + 2) return;
        g.translate(px, py);
        formas.forEach(function(f) {
            if (f.fechada) { g.setColor(fundo); g.fill(f.forma); }
            g.setColor(linha);
            g.draw(f.forma);
        });
        g.translate(-px, -py);
    });
}

// --- LÓGICA DE CRIAÇÃO ---
function executar_criacao(par) {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer) { avisar("Nenhuma camada de edição ativa."); return; }

    const dataset = layer.data;
    const plano = planejar(dataset, par);
    if (plano.erro) { avisar(plano.erro); return; }

    // Substitui as cópias anteriores da mesma seleção. Só desfaz se elas forem a
    // última ação: depois de outra edição, undo() desfaria a edição do usuário.
    const topo = aplicado_no_topo();
    if (topo && topo.origem === plano.origem) {
        UndoRedoHandler.getInstance().undo();
    } else if (ja_aplicado(plano)) {
        avisar("As cópias já estão nessa posição.");
        return;
    }

    let cmds = new ArrayList();
    // Cache de nós por posição usando Map JS (evita confusão com null do Java)
    let nodeByPos = {};

    function makeKey(lat, lon) {
        return (Math.round(lat * 1e7) / 1e7).toFixed(7) + "|" +
               (Math.round(lon * 1e7) / 1e7).toFixed(7);
    }

    // Popula cache com nós existentes não deletados
    let allNodes = dataset.getNodes();
    let itAll = allNodes.iterator();
    while (itAll.hasNext()) {
        let n = itAll.next();
        if (n.isDeleted()) continue;
        let coor = n.getCoor();
        if (coor === null) continue;
        let key = makeKey(coor.lat(), coor.lon());
        nodeByPos[key] = n;
    }

    // Obtém nó existente ou cria novo — usa objeto JS puro (sem HashMap Java)
    // "usados": nós que já fazem parte desta cópia
    function getOrCreateNode(lat, lon, usados) {
        let key = makeKey(lat, lon);
        let existing = nodeByPos[key];
        if (existing !== undefined) return existing;
        // O arredondamento pode cair na casa vizinha (cerca de 1 cm). Sem olhar ao redor,
        // cópias encostadas em grupos girados ficariam com nós duplicados.
        for (let i = -1; i <= 1; i++) {
            for (let j = -1; j <= 1; j++) {
                let vizinho = nodeByPos[makeKey(lat + i * 1e-7, lon + j * 1e-7)];
                if (vizinho !== undefined && !usados[vizinho.getUniqueId()]) return vizinho;
            }
        }
        let nn = new Node(new LatLon(lat, lon));
        cmds.add(new AddCommand(dataset, nn));
        nodeByPos[key] = nn;
        return nn;
    }

    let count = 0;
    plano.copias.forEach(function(k) {
        // Mapeia nós originais → nós deslocados usando Map JS
        let mapN = {}, usados = {};
        plano.nos.forEach(function(n) {
            let coor = n.getCoor();
            let nn = getOrCreateNode(coor.lat() + k.d_lat, coor.lon() + k.d_lon, usados);
            usados[nn.getUniqueId()] = true;
            mapN[n.getUniqueId()] = nn;
        });

        plano.ways.forEach(function(w) {
            let nw = new Way();
            let nList = new ArrayList();
            let wn = w.getNodes();
            for (let i = 0; i < wn.size(); i++) nList.add(mapN[wn.get(i).getUniqueId()]);
            nw.setNodes(nList);
            nw.setKeys(w.getKeys());
            cmds.add(new AddCommand(dataset, nw));
            count++;
        });
    });

    const cmd = new SequenceCommand("Cópia Dinâmica de Grade", cmds);
    UndoRedoHandler.getInstance().add(cmd);
    state.aplicados.push({ cmd: cmd, n: count, origem: plano.origem, chave: plano.chave });
}

// --- INTERFACE ---
function mostrar_ui() {
    const dialog = new JDialog(MainApplication.getMainFrame(), "Cópia Dinâmica Unificada", false);

    let isCleanedUp = false;
    let mapView = null, layerListener = null, pintor = null;
    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        if (layerListener !== null) {
            try { MainApplication.getLayerManager().removeLayerChangeListener(layerListener); } catch(e) {}
            layerListener = null;
        }
        if (mapView !== null) {
            try { mapView.removeTemporaryLayer(pintor); mapView.repaint(); } catch(e) {}
            mapView = null;
        }

        if (dialog) {
            try {
                const listeners = dialog.getWindowListeners();
                for (let i = 0; i < listeners.length; i++) {
                    dialog.removeWindowListener(listeners[i]);
                }
            } catch(e) {}
            try { dialog.dispose(); } catch(e) {}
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
    if (globalThis.repeticoesDistanciaCleanup) {
        try { globalThis.repeticoesDistanciaCleanup(); } catch(e) {}
    }
    globalThis.repeticoesDistanciaCleanup = cleanup;

    const main_panel = new JPanel(new GridBagLayout());
    const c = new GridBagConstraints();
    c.insets = new Insets(5, 5, 5, 5);
    c.fill = GridBagConstraints.HORIZONTAL;

    // Modo
    const modo_panel = new JPanel();
    const rb_perp = new JRadioButton("Perpendicular", true);
    const rb_para = new JRadioButton("Paralelo");
    const rb_ambos = new JRadioButton("Ambos");
    const group = new ButtonGroup();
    [rb_perp, rb_para, rb_ambos].forEach(function(r) { group.add(r); modo_panel.add(r); });

    c.gridx = 0; c.gridy = 0; c.gridwidth = 2;
    main_panel.add(modo_panel, c);

    // Painel Lateral (Perpendicular)
    const p_lat = new JPanel(new GridBagLayout());
    p_lat.setBorder(BorderFactory.createTitledBorder("Função Lateral (Perpendicular)"));
    let gc = new GridBagConstraints();
    gc.insets = new Insets(2, 5, 2, 5);
    gc.fill = GridBagConstraints.HORIZONTAL;
    gc.gridx = 0; gc.gridy = 0;
    
    p_lat.add(new JLabel("Desloca Lateral:"), gc);
    const txt_p = new JTextField(state.off_p.toString(), 8);
    gc.gridx = 1; p_lat.add(txt_p, gc);
    gc.gridx = 0; gc.gridy = 1;

    p_lat.add(new JLabel("Repetições:"), gc);
    const spn_rp = new JSpinner(new SpinnerNumberModel(state.rep_p, 1, 50, 1));
    gc.gridx = 1; p_lat.add(spn_rp, gc);
    gc.gridx = 0; gc.gridy = 2;
    
    const ps_p = new JPanel();
    const btn_pm = new JButton("-");
    const btn_pp = new JButton("+");
    [btn_pm, btn_pp].forEach(function(b) { b.setPreferredSize(new Dimension(40, 30)); ps_p.add(b); });
    p_lat.add(ps_p, gc);
    
    const sp_st_p = new JSpinner(new SpinnerNumberModel(state.step_p, 0.1, 10.0, 0.1));
    sp_st_p.setBorder(BorderFactory.createTitledBorder("Passo L"));
    gc.gridx = 1; p_lat.add(sp_st_p, gc);
    c.gridy = 1; c.gridwidth = 2;
    main_panel.add(p_lat, c);

    // Painel Frontal (Paralelo)
    const p_fro = new JPanel(new GridBagLayout());
    p_fro.setBorder(BorderFactory.createTitledBorder("Função Frontal (Paralelo)"));
    gc.gridx = 0; gc.gridy = 0;
    
    p_fro.add(new JLabel("Desloca Frontal:"), gc);
    const txt_a = new JTextField(state.off_a.toString(), 8);
    gc.gridx = 1; p_fro.add(txt_a, gc);
    gc.gridx = 0; gc.gridy = 1;
    
    p_fro.add(new JLabel("Repetições:"), gc);
    const spn_ra = new JSpinner(new SpinnerNumberModel(state.rep_a, 1, 50, 1));
    gc.gridx = 1; p_fro.add(spn_ra, gc);
    gc.gridx = 0; gc.gridy = 2;

    const ps_a = new JPanel();
    const btn_am = new JButton("-");
    const btn_ap = new JButton("+");
    [btn_am, btn_ap].forEach(function(b) { b.setPreferredSize(new Dimension(40, 30)); ps_a.add(b); });
    p_fro.add(ps_a, gc);
    const sp_st_a = new JSpinner(new SpinnerNumberModel(state.step_a, 0.1, 10.0, 0.1));
    sp_st_a.setBorder(BorderFactory.createTitledBorder("Passo F"));
    gc.gridx = 1; p_fro.add(sp_st_a, gc);
    c.gridy = 2;
    main_panel.add(p_fro, c);

    // Checkbox
    const chk_mesmo_lado = new JCheckBox("Sobrepor cópias (não inverter ao negativar)", state.sobrepor_mesmo_lado);
    c.gridy = 3; c.gridwidth = 2; c.insets = new Insets(8, 5, 8, 5);
    main_panel.add(chk_mesmo_lado, c);

    // Botão Aplicar
    const criar_botao = function(texto, icone) {
        const b = new JButton(texto);
        try { b.setIcon(ImageProvider.get("", icone, ImageSizes.SMALLICON)); } catch(e) {}
        b.setPreferredSize(new Dimension(b.getPreferredSize().width + 10, 30));
        return b;
    };
    const btn_at = criar_botao("Aplicar", "apply");
    c.gridy = 4; c.insets = new Insets(5, 5, 2, 5);
    main_panel.add(btn_at, c);
    
    const lbl_hint = new JLabel("<html><div style='font-size: 10px; color: gray;'><i>* A distância é o espaço livre entre o original e a cópia<br>* A prévia no mapa mostra onde as cópias vão ficar<br>* As cópias só são criadas ao clicar em Aplicar<br>* Valores negativos invertem o lado das cópias</i></div></html>");
    c.gridy = 5; c.insets = new Insets(0, 5, 10, 5);
    main_panel.add(lbl_hint, c);

    // Rodapé
    const bp = new JPanel();
    const btn_ok = criar_botao("OK", "ok");
    const btn_can = criar_botao("Cancelar", "cancel");
    bp.add(btn_ok); bp.add(btn_can);

    // Eventos
    const atualizar_ui = function() {
        let is_p = rb_perp.isSelected() || rb_ambos.isSelected();
        let is_a = rb_para.isSelected() || rb_ambos.isSelected();
        [txt_p, spn_rp, btn_pm, btn_pp, sp_st_p].forEach(function(comp) { comp.setEnabled(is_p); });
        [txt_a, spn_ra, btn_am, btn_ap, sp_st_a].forEach(function(comp) { comp.setEnabled(is_a); });
    };
    [rb_perp, rb_para, rb_ambos].forEach(function(r) { r.addActionListener(atualizar_ui); });
    atualizar_ui();

    // Número digitado, com vírgula ou ponto; null se não for um número
    const ler_numero = function(campo) {
        const t = String(campo.getText()).trim().replace(",", ".");
        return /^[+-]?(\d+\.?\d*|\.\d+)$/.test(t) ? parseFloat(t) : null;
    };

    // Valores da janela, ou null se um campo em uso não tiver um número válido
    const ler_parametros = function() {
        const modo = rb_perp.isSelected() ? "Perp" : (rb_para.isSelected() ? "Para" : "Ambos");
        const off_p = modo === "Para" ? 0 : ler_numero(txt_p);
        const off_a = modo === "Perp" ? 0 : ler_numero(txt_a);
        if (off_p === null || off_a === null) return null;
        return {
            modo: modo, off_p: off_p, off_a: off_a,
            rep_p: spn_rp.getValue(), rep_a: spn_ra.getValue(),
            sobrepor: chk_mesmo_lado.isSelected()
        };
    };

    // + e - só mudam o valor: a prévia acompanha e as cópias são criadas no Aplicar
    const somar = function(campo, passo, sinal) {
        const valor = ler_numero(campo);
        if (valor !== null) campo.setText((valor + sinal * passo.getValue()).toFixed(2));
    };

    const aplicar = function() {
        try {
            const par = ler_parametros();
            if (par === null) {
                new Notification("Valor inválido nos campos.\nDigite um número válido.").setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
                return;
            }
            executar_criacao(par);

        } catch(e) {
            java.lang.System.err.println("Erro em aplicar(): " + e);
            new Notification("Erro ao processar:\n" + (e.message || "Verifique os valores")).setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        }
    };

    // A prévia acompanha tudo o que muda na janela
    const repintar = function() { if (mapView !== null) mapView.repaint(); };
    const ao_digitar = new DocumentListener({
        insertUpdate: repintar, removeUpdate: repintar, changedUpdate: function() {}
    });
    [txt_p, txt_a].forEach(function(t) { t.getDocument().addDocumentListener(ao_digitar); });
    [spn_rp, spn_ra].forEach(function(s) { s.addChangeListener(repintar); });
    [rb_perp, rb_para, rb_ambos, chk_mesmo_lado].forEach(function(b) { b.addActionListener(repintar); });

    btn_pp.addActionListener(function() { somar(txt_p, sp_st_p, 1); });
    btn_pm.addActionListener(function() { somar(txt_p, sp_st_p, -1); });
    btn_ap.addActionListener(function() { somar(txt_a, sp_st_a, 1); });
    btn_am.addActionListener(function() { somar(txt_a, sp_st_a, -1); });
    btn_at.addActionListener(function() { aplicar(); });
    
    btn_ok.addActionListener(function() {
        const total = copias_ativas();
        if (total > 0) {
            new Notification(total + " cópia(s) criada(s) com sucesso.")
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        } else {
            avisar("Nenhuma cópia foi criada. Use Aplicar antes do OK.");
        }
        cleanup();
    });
    
    btn_can.addActionListener(function() {
        // Desfaz só as cópias da sessão, parando em qualquer edição feita depois delas
        while (aplicado_no_topo() !== null) UndoRedoHandler.getInstance().undo();
        const restantes = copias_ativas();
        avisar(restantes > 0
            ? restantes + " cópia(s) mantida(s): há edições feitas depois. Use Ctrl+Z."
            : "Operação cancelada.");
        cleanup();
    });

    dialog.addWindowListener(new WindowAdapter({
        windowClosing: function() {
            cleanup();
        }
    }));

    dialog.add(main_panel, BorderLayout.CENTER);
    dialog.add(bp, BorderLayout.SOUTH);
    dialog.pack();
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());

    pintor = new (Java.extend(MapViewPaintable))({
        paint: function(g0, mv, _limites) {
            if (isCleanedUp) return;
            const g = g0.create();
            try { desenhar_previa(g, mv, ler_parametros()); } catch(e) {} finally { g.dispose(); }
        }
    });
    mapView = MainApplication.getMap().mapView;
    mapView.addTemporaryLayer(pintor);
    mapView.repaint();

    // Remover a última camada descarta o mapa, e a prévia com ele
    layerListener = new LayerChangeListener({
        layerAdded: function(_e) {},
        layerOrderChanged: function(_e) {},
        layerRemoving: function(_e) {
            SwingUtilities.invokeLater(function() {
                if (!isCleanedUp && MainApplication.getMap() === null) cleanup();
            });
        }
    });
    MainApplication.getLayerManager().addLayerChangeListener(layerListener);

    dialog.setVisible(true);
}

// --- START ---
try {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (layer) {
        const sel = layer.data.getSelected();
        let n = 0, w = 0;
        let it = sel.iterator();
        while(it.hasNext()){
            let item = it.next();
            if (item instanceof Node) n++;
            if (item instanceof Way) w++;
        }

        if (n >= 2 && w >= 1) {
            mostrar_ui();
        } else {
            new Notification("Selecione 2 nós de referência e ao menos um polígono.")
                .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        }
    } else {
        new Notification("Nenhuma camada de edição ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
    }
} catch(e) { 
    print(e); 
}