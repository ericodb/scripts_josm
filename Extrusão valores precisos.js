"use strict";

// --- IMPORTS JAVA ---
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const Node            = Java.type("org.openstreetmap.josm.data.osm.Node");
const Way             = Java.type("org.openstreetmap.josm.data.osm.Way");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const AddCommand      = Java.type("org.openstreetmap.josm.command.AddCommand");
const MoveCommand     = Java.type("org.openstreetmap.josm.command.MoveCommand");
const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
const LatLon          = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");

const JPanel          = Java.type("javax.swing.JPanel");
const JLabel          = Java.type("javax.swing.JLabel");
const JDialog         = Java.type("javax.swing.JDialog");
const JButton         = Java.type("javax.swing.JButton");
const BoxLayout       = Java.type("javax.swing.BoxLayout");
const JSpinner        = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
const UIManager       = Java.type("javax.swing.UIManager");
const JRadioButton    = Java.type("javax.swing.JRadioButton");
const ButtonGroup     = Java.type("javax.swing.ButtonGroup");
const BorderFactory   = Java.type("javax.swing.BorderFactory");
const Component       = Java.type("java.awt.Component");
const FlowLayout      = Java.type("java.awt.FlowLayout");
const ArrayList       = Java.type("java.util.ArrayList");
const HashMap         = Java.type("java.util.HashMap");
const Dimension       = Java.type("java.awt.Dimension");
const ImageProvider   = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const WindowAdapter   = Java.extend(Java.type("java.awt.event.WindowAdapter"));

// --- FUNÇÕES AUXILIARES ---

function resolver_selecao(cur_nodes, cur_ways) {
    if (cur_nodes.length !== 2) return null;
    const n1 = cur_nodes[0], n2 = cur_nodes[1];

    if (cur_ways.length === 1) return { way: cur_ways[0], n1, n2 };

    const ways_n1 = n1.getParentWays();
    const ways_n2 = n2.getParentWays();
    const comuns = [];
    const it = ways_n1.iterator();
    while (it.hasNext()) {
        const w = it.next();
        if (ways_n2.contains(w)) comuns.push(w);
    }

    if (comuns.length === 1) return { way: comuns[0], n1, n2 };
    return null;
}

function avisar(texto, icone) {
    new Notification(texto).setIcon(UIManager.getIcon("OptionPane." + icone + "Icon")).show();
}

// Nós da via; em via fechada, sem repetir o primeiro no fim
function nos_da_via(w) {
    const r = [];
    const total = w.getNodesCount() - (w.isClosed() ? 1 : 0);
    for (let i = 0; i < total; i++) r.push(w.getNode(i));
    return r;
}

// Trecho da via entre n1 e n2, no sentido da via: { ini, fim, meio: [índices] }.
// Em via fechada há dois caminhos: usa o direto, se houver, ou o mais curto.
function achar_trecho(anel, fechada, i1, i2, pos) {
    const caminho = (ini, fim) => {
        const meio = [];
        let comp = 0, i = ini;
        while (i !== fim) {
            const j = (i + 1) % anel.length;
            const a = pos(anel[i]), b = pos(anel[j]);
            comp += Math.hypot(b.x - a.x, b.y - a.y);
            if (j !== fim) meio.push(j);
            i = j;
        }
        return { ini, fim, meio, comp };
    };
    if (!fechada) return caminho(Math.min(i1, i2), Math.max(i1, i2));
    const a = caminho(i1, i2), b = caminho(i2, i1);
    if (a.meio.length === 0) return a;
    if (b.meio.length === 0) return b;
    return a.comp <= b.comp ? a : b;
}

// Segue as outras vias a partir do nó n, na direção da extrusão (u), até a distância dist.
// Devolve os nós dessas vias que ficam no caminho (meio) e onde elas alcançam a distância:
// em um nó que já existe (no) ou no segmento a-b, na posição p.
function seguir_vias(n, u, dist, pos, ignorar) {
    const o = pos(n);
    const frente = (p) => (p.x - o.x) * u.x + (p.y - o.y) * u.y;
    const lado   = (p) => Math.abs((p.x - o.x) * u.y - (p.y - o.y) * u.x);
    const perto  = (p) => lado(p) <= Math.min(1, Math.max(0.05, 0.15 * frente(p)));
    let melhor = { meio: [] };

    const it = n.getParentWays().iterator();
    while (it.hasNext()) {
        const w = it.next();
        if (w === ignorar || !w.isUsable()) continue;
        const nos = nos_da_via(w), k = nos.indexOf(n);
        for (const passo of [1, -1]) {
            const meio = [];
            let a = n, i = k;
            while (true) {
                i += passo;
                if (w.isClosed()) i = (i + nos.length) % nos.length;
                const b = nos[i];
                if (!b || b === n || !b.isLatLonKnown()) break;
                const pa = pos(a), pb = pos(b), fa = frente(pa), fb = frente(pb);
                if (fb <= fa + 1e-6) break;
                if (Math.abs(fb - dist) <= 0.01) {
                    if (perto(pb)) return { meio, no: b };
                    break;
                }
                if (fb > dist) {
                    const t = (dist - fa) / (fb - fa);
                    const p = { x: pa.x + (pb.x - pa.x) * t, y: pa.y + (pb.y - pa.y) * t };
                    if (perto(p)) return { meio, a, b, p };
                    break;
                }
                if (!perto(pb)) break;
                meio.push(b);
                a = b;
            }
            if (meio.length > melhor.meio.length) melhor = { meio };
        }
    }
    return melhor;
}

// Área com sinal: positiva se o contorno foi desenhado no sentido anti-horário
function area_assinada(anel, pos) {
    const pts = anel.map(pos);
    return pts.reduce((t, a, i) => {
        const b = pts[(i + 1) % pts.length];
        return t + (a.x * b.y - b.x * a.y) / 2;
    }, 0);
}

// Verifica se algum lado alterado do contorno cruza outro lado ou ficou sem comprimento,
// ou se o polígono virou do avesso
function contorno_invalido(anel, pos, mudou, area_antes) {
    const q = anel.length;
    if (q < 3 || area_assinada(anel, pos) * area_antes <= 0) return true;
    const pts = anel.map(pos);
    const giro = (a, b, c) => (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
    for (let i = 0; i < q; i++) {
        const i2 = (i + 1) % q;
        if (!mudou(anel[i]) && !mudou(anel[i2])) continue;
        const a = pts[i], b = pts[i2];
        if (Math.hypot(b.x - a.x, b.y - a.y) < 0.005) return true;
        for (let j = 0; j < q; j++) {
            const j2 = (j + 1) % q;
            if (j === i || j2 === i || j === i2) continue;
            const c = pts[j], d = pts[j2];
            if (giro(a, b, c) * giro(a, b, d) < 0 && giro(c, d, a) * giro(c, d, b) < 0) return true;
        }
    }
    return false;
}

// --- FUNÇÃO PRINCIPAL ---

function extrusao_precisa() {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer || !layer.data) {
        new Notification("Nenhuma camada ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    // ── INTERFACE 
    const main_panel = new JPanel();
    main_panel.setLayout(new BoxLayout(main_panel, 1)); // Y_AXIS = 1
    main_panel.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));

    // Painel: Distância
    const dist_panel = new JPanel(new FlowLayout(0, 6, 2));
    dist_panel.setBorder(BorderFactory.createTitledBorder("Medida"));
    dist_panel.setAlignmentX(Component.LEFT_ALIGNMENT);
    dist_panel.add(new JLabel("Distância (m):"));
    const spinner = new JSpinner(new SpinnerNumberModel(1.0, 0.01, 500.0, 0.5));
    dist_panel.add(spinner);
    main_panel.add(dist_panel);

    // Painel: Direção
    const dir_panel = new JPanel(new FlowLayout(0, 6, 2));
    dir_panel.setBorder(BorderFactory.createTitledBorder("Direção"));
    dir_panel.setAlignmentX(Component.LEFT_ALIGNMENT);
    const rb_fora   = new JRadioButton("Para Fora", true);
    const rb_dentro = new JRadioButton("Para Dentro", false);
    const bg_dir = new ButtonGroup();
    bg_dir.add(rb_fora); bg_dir.add(rb_dentro);
    dir_panel.add(rb_fora);
    dir_panel.add(rb_dentro);
    main_panel.add(dir_panel);

    // Painel: Modo
    const modo_panel = new JPanel(new FlowLayout(0, 6, 2));
    modo_panel.setBorder(BorderFactory.createTitledBorder("Método de Construção"));
    modo_panel.setAlignmentX(Component.LEFT_ALIGNMENT);
    const rb_novo    = new JRadioButton("Novo Polígono", true);
    const rb_mesclar = new JRadioButton("Mesclar à Área", false);
    const bg_modo = new ButtonGroup();
    bg_modo.add(rb_novo); bg_modo.add(rb_mesclar);
    modo_panel.add(rb_novo);
    modo_panel.add(rb_mesclar);
    main_panel.add(modo_panel);

    // Aviso informativo
    const lbl_info = new JLabel(
        "<html><div style='color:#ffff00; padding:2px 0;'>" +
        "Se os nós não forem consecutivos,<br>" +
        "o trecho entre eles também é extrudado</div></html>"
    );
    lbl_info.setAlignmentX(Component.LEFT_ALIGNMENT);
    lbl_info.setBorder(BorderFactory.createEmptyBorder(4, 4, 2, 4));
    main_panel.add(lbl_info);

    // Botão Aplicar
    const btn_at_panel = new JPanel(new FlowLayout(2, 8, 4)); // CENTER = 2
    btn_at_panel.setAlignmentX(Component.LEFT_ALIGNMENT);
    const btn_at = new JButton("Aplicar", ImageProvider.getIfAvailable("apply"));
    btn_at_panel.add(btn_at);
    main_panel.add(btn_at_panel);

    // Botões OK / Cancelar
    const btn_panel = new JPanel(new FlowLayout(2, 8, 4));
    btn_panel.setAlignmentX(Component.LEFT_ALIGNMENT);
    const btn_ok  = new JButton("OK",       ImageProvider.getIfAvailable("ok"));
    const btn_can = new JButton("Cancelar", ImageProvider.getIfAvailable("cancel"));
    btn_panel.add(btn_ok);
    btn_panel.add(btn_can);
    main_panel.add(btn_panel);

    [[btn_at, 110], [btn_ok, 90], [btn_can, 110]].forEach(([b, larg]) =>
        b.setPreferredSize(new Dimension(Math.max(larg, b.getPreferredSize().width), 30)));

    // Diálogo não-modal
    const dialog = new JDialog(MainApplication.getMainFrame(), "Extrusão Precisa", false);
    dialog.setContentPane(main_panel);
    dialog.setDefaultCloseOperation(2); // DISPOSE_ON_CLOSE
    dialog.pack();
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());

    const aplicados = []; // comandos desta sessão, para o Cancelar

    // ── LÓGICA DE EXTRUSÃO 
    function executar_extrusao() {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer) {
            avisar("Nenhuma camada ativa.", "error");
            return false;
        }
        const ds = layer.data;
        const sel = ds.getSelected();
        const cur_nodes = [], cur_ways = [];
        const it = sel.iterator();
        while (it.hasNext()) {
            const o = it.next();
            if (o instanceof Node) cur_nodes.push(o);
            else if (o instanceof Way) cur_ways.push(o);
        }

        const res = resolver_selecao(cur_nodes, cur_ways);
        if (!res) {
            new Notification("Selecione 2 nós da mesma via (e a via, se eles tiverem mais de uma em comum).")
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
            return false;
        }

        const { way, n1, n2 } = res;

        // Validação: se uma via foi explicitamente selecionada, os nós devem pertencer a ela
        if (cur_ways.length === 1) {
            const via_nodes = [];
            for (let i = 0; i < way.getNodesCount(); i++) via_nodes.push(way.getNode(i));
            if (via_nodes.indexOf(n1) === -1 || via_nodes.indexOf(n2) === -1) {
                new Notification("Os nós selecionados não pertencem à via selecionada.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                return false;
            }
        }

        // Coordenadas locais em metros, com origem em n1
        const c1 = n1.getCoor();
        const m_lat = 111319.492;
        const m_lon = m_lat * Math.cos((Math.PI / 180) * c1.lat());
        const novas_pos = new HashMap(); // nó criado ou movido → posição nova
        const pos_atual = (n) => ({ x: (n.lon() - c1.lon()) * m_lon, y: (n.lat() - c1.lat()) * m_lat });
        const pos = (n) => novas_pos.get(n) || pos_atual(n);
        const latlon = (p) => new LatLon(c1.lat() + p.y / m_lat, c1.lon() + p.x / m_lon);

        const fechada = way.isClosed();
        const anel = nos_da_via(way);
        const trecho = achar_trecho(anel, fechada, anel.indexOf(n1), anel.indexOf(n2), pos);
        const ini = anel[trecho.ini], fim = anel[trecho.fim];
        const p_ini = pos(ini), p_fim = pos(fim);
        const dx = p_fim.x - p_ini.x, dy = p_fim.y - p_ini.y;
        const comp = Math.hypot(dx, dy);
        if (comp === 0) return false;

        // Direção "para fora"
        let u = { x: dy / comp, y: -dx / comp };
        const area = fechada ? area_assinada(anel, pos) : 0;
        let inverter;
        if (fechada) {
            // O sentido de desenho do polígono diz de que lado do trecho fica o lado de fora
            inverter = area < 0;
        } else {
            // Linha aberta: fora é o lado oposto ao centro dos nós
            const cx = anel.reduce((t, n) => t + pos(n).x, 0) / anel.length;
            const cy = anel.reduce((t, n) => t + pos(n).y, 0) / anel.length;
            inverter = ((p_ini.x + p_fim.x) / 2 - cx) * u.x + ((p_ini.y + p_fim.y) / 2 - cy) * u.y < 0;
        }
        if (rb_dentro.isSelected()) inverter = !inverter;
        if (inverter) u = { x: -u.x, y: -u.y };

        const dist = Number(spinner.getValue());
        const mesclar = rb_mesclar.isSelected();
        const compartilhado = (n) => n.getParentWays().size() > 1;

        if (mesclar && compartilhado(n1) && compartilhado(n2)) {
            avisar("Ambos os nós são compartilhados. Extrusão apenas no modo Novo Polígono.", "error");
            return false;
        }

        const comandos = new ArrayList();
        const outras_vias = new HashMap(); // via vizinha → nova lista de nós

        const deslocada = (n) => { const p = pos_atual(n); return { x: p.x + u.x * dist, y: p.y + u.y * dist }; };

        const mover = (n) => {
            const p = deslocada(n);
            comandos.add(new MoveCommand(n, latlon(p)));
            novas_pos.put(n, p);
            return n;
        };

        // Nó extrudado a partir de n, sem mexer em n. Se outra via ligada a n segue na mesma
        // direção, o nó novo entra nela, para não ficar apenas sobreposto.
        // Devolve [nós dessa via que ficam no caminho..., nó extrudado].
        const criar = (n) => {
            const s = seguir_vias(n, u, dist, pos_atual, mesclar ? way : null);
            if (s.no) return [...s.meio, s.no];

            const p = s.p || deslocada(n);
            const novo = new Node(latlon(p));
            comandos.add(new AddCommand(ds, novo));
            novas_pos.put(novo, p);

            if (s.p) {
                const it_w = s.a.getParentWays().iterator();
                while (it_w.hasNext()) {
                    const w = it_w.next();
                    if ((mesclar && w === way) || !w.isUsable()) continue;
                    const lista = outras_vias.get(w) || new ArrayList(w.getNodes());
                    for (let i = lista.size() - 2; i >= 0; i--) {
                        const a = lista.get(i), b = lista.get(i + 1);
                        if ((a === s.a && b === s.b) || (a === s.b && b === s.a)) {
                            lista.add(i + 1, novo);
                            outras_vias.put(w, lista);
                        }
                    }
                }
            }
            return [...s.meio, novo];
        };

        if (mesclar) {
            // O lado n→viz acompanha a direção da extrusão (90° com a linha entre os dois nós)?
            const perpendicular = (n, viz) => {
                if (!viz) return false;
                const a = pos_atual(n), b = pos_atual(viz);
                const vx = b.x - a.x, vy = b.y - a.y, mag = Math.hypot(vx, vy);
                return mag > 0 && Math.abs((vx * dx + vy * dy) / (mag * comp)) < 0.15;
            };
            const avanca = (n, viz) => { // viz está à frente de n, no sentido da extrusão?
                const a = pos_atual(n), b = pos_atual(viz);
                return (b.x - a.x) * u.x + (b.y - a.y) * u.y > 0;
            };
            const vizinho = (i) => fechada ? anel[(i + anel.length) % anel.length] : anel[i];

            const troca = anel.map(n => [n]); // por qual sequência de nós cada nó é trocado
            const meio = trecho.meio;
            const crescem = []; // nós do meio cujo lado até a ponta do trecho só aumenta

            // Pontas do trecho
            [[trecho.ini, -1], [trecho.fim, 1]].forEach(([i, lado]) => {
                const n = anel[i], fora = vizinho(i + lado);
                if (meio.length > 0) {
                    const k = lado < 0 ? meio[0] : meio[meio.length - 1];
                    if (perpendicular(n, anel[k])) { // a ponta fica: o lado seguinte estica ou encolhe
                        if (avanca(n, anel[k])) crescem.push([k, lado]);
                        return;
                    }
                }
                const reto = perpendicular(n, fora);
                if (reto && !compartilhado(n)) { mover(n); return; }
                // Nó compartilhado ou intermediário: o original fica e um novo é criado.
                // Recuando sobre o próprio lado, o original sai desta via e fica só nas outras.
                let nos = criar(n);
                if (reto && avanca(n, fora)) nos = nos.slice(-1);
                else nos.unshift(n);
                troca[i] = lado < 0 ? nos : nos.reverse();
            });

            // Nós entre as pontas acompanham a extrusão
            meio.forEach(i => {
                const n = anel[i];
                if (!compartilhado(n)) { mover(n); return; }
                const c = crescem.find(x => x[0] === i);
                let nos = criar(n);
                if (c) { nos.unshift(n); if (c[1] > 0) nos.reverse(); }
                else nos = nos.slice(-1);
                troca[i] = nos;
            });

            const novo_anel = [].concat(...troca);
            if (fechada && contorno_invalido(novo_anel, pos, n => novas_pos.containsKey(n), area)) {
                avisar("Com essa distância o polígono cruzaria ele mesmo. Nada foi alterado.", "warning");
                return false;
            }
            if (novo_anel.length !== anel.length || novo_anel.some((n, i) => n !== anel[i])) {
                const lista = new ArrayList();
                novo_anel.forEach(n => lista.add(n));
                if (fechada) lista.add(novo_anel[0]);
                comandos.add(new ChangeNodesCommand(way, lista));
            }
        } else {
            // Nós que já existem na parede entre os dois também entram no novo polígono
            const desvio = (n) => { const p = pos(n); return Math.abs((p.x - p_ini.x) * u.x + (p.y - p_ini.y) * u.y); };
            const parede = trecho.meio.map(i => anel[i]);
            const base = parede.every(n => desvio(n) < 0.1) ? [ini, ...parede, fim] : [ini, fim];
            const contorno = [...base, ...criar(fim), ...criar(ini).reverse(), ini];
            const rect_nodes = new ArrayList();
            contorno.forEach(n => rect_nodes.add(n));
            const w1 = new Way();
            w1.setNodes(rect_nodes);
            w1.setKeys(way.getKeys());
            comandos.add(new AddCommand(ds, w1));
        }

        const it_v = outras_vias.entrySet().iterator();
        while (it_v.hasNext()) {
            const e = it_v.next();
            comandos.add(new ChangeNodesCommand(e.getKey(), e.getValue()));
        }

        const comando = new SequenceCommand("Extrusão Precisa", comandos);
        UndoRedoHandler.getInstance().add(comando);
        layer.invalidate();
        aplicados.push(comando);
        return true;
    }

    // ── CLEANUP E HOOKS

    let isCleanedUp = false;

    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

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

    if (globalThis.__scriptCleanup__) {
        try { globalThis.__scriptCleanup__(); } catch(e) {}
    }
    if (globalThis.scriptCleanup) {
        try { globalThis.scriptCleanup(); } catch(e) {}
    }
    globalThis.__scriptCleanup__ = cleanup;
    globalThis.scriptCleanup = cleanup;

    // ── LISTENERS

    // Aplicar: executa sem fechar
    btn_at.addActionListener(function(_e) {
        executar_extrusao();
    });

    // OK: apenas fecha e notifica
    btn_ok.addActionListener(function(_e) {
        cleanup();
        if (aplicados.length > 0) {
            new Notification("Extrusão concluída. Total aplicado: " + aplicados.length + "×")
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        } else {
            new Notification("Nenhuma extrusão foi aplicada.")
                .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        }
    });

    // Cancelar: desfaz todas as extrusões da sessão e fecha
    btn_can.addActionListener(function(_e) {
        cleanup();
        // Desfaz só o que é desta janela: para se o último comando for outra edição
        const historico = UndoRedoHandler.getInstance();
        let desfeitas = 0;
        while (aplicados.length > 0 && historico.hasUndoCommands()) {
            const ultimo = historico.getLastCommand();
            if (!aplicados.some(c => c === ultimo)) break;
            historico.undo();
            desfeitas++;
        }
        const restam = aplicados.filter(c => historico.getUndoCommands().contains(c)).length;
        avisar("Operação cancelada. " + desfeitas + " extrusão(ões) desfeita(s)." +
            (restam > 0 ? " " + restam + " mantida(s), pois há edições feitas depois." : ""), "warning");
    });

    dialog.addWindowListener(new WindowAdapter({
        windowClosing: function(_e) {
            cleanup();
        }
    }));

    dialog.setVisible(true);
}

extrusao_precisa();