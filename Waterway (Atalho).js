"use strict";

if (globalThis.scriptCleanup) {
    try { globalThis.scriptCleanup(); } catch(e) {}
}

// --- Importações de API ---
const MainApplication    = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification       = Java.type("org.openstreetmap.josm.gui.Notification");
const ImageProvider      = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes         = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const UndoRedoHandler    = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const SequenceCommand    = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const AddCommand         = Java.type("org.openstreetmap.josm.command.AddCommand");
const MoveCommand        = Java.type("org.openstreetmap.josm.command.MoveCommand");
const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
const ChangeMembersCommand = Java.type("org.openstreetmap.josm.command.ChangeMembersCommand");
const Node               = Java.type("org.openstreetmap.josm.data.osm.Node");
const Way                = Java.type("org.openstreetmap.josm.data.osm.Way");
const Relation           = Java.type("org.openstreetmap.josm.data.osm.Relation");
const RelationMember     = Java.type("org.openstreetmap.josm.data.osm.RelationMember");
const LatLon             = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const ArrayList          = Java.type("java.util.ArrayList");
const UIManager          = Java.type("javax.swing.UIManager");
const JDialog            = Java.type("javax.swing.JDialog");
const JButton            = Java.type("javax.swing.JButton");
const JCheckBox          = Java.type("javax.swing.JCheckBox");
const JPanel             = Java.type("javax.swing.JPanel");
const JLabel             = Java.type("javax.swing.JLabel");
const JPopupMenu         = Java.type("javax.swing.JPopupMenu");
const BorderFactory      = Java.type("javax.swing.BorderFactory");
const JTextComponent     = Java.type("javax.swing.text.JTextComponent");
const WindowConstants    = Java.type("javax.swing.WindowConstants");
const BorderLayout       = Java.type("java.awt.BorderLayout");
const FlowLayout         = Java.type("java.awt.FlowLayout");
const Dimension          = Java.type("java.awt.Dimension");
const Color              = Java.type("java.awt.Color");
const KeyboardFocusManager = Java.type("java.awt.KeyboardFocusManager");
const KeyEvent           = Java.type("java.awt.event.KeyEvent");
const SwingTimer         = Java.type("javax.swing.Timer");

// --- Java.extend para listeners ---
const ActionListener     = Java.extend(Java.type("java.awt.event.ActionListener"));
const WindowAdapter      = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const MouseAdapter       = Java.extend(Java.type("java.awt.event.MouseAdapter"));
const KeyEventDispatcher = Java.extend(Java.type("java.awt.KeyEventDispatcher"));

const SwingUtilities     = Java.type("javax.swing.SwingUtilities");

// Notificação em JLabel: a padrão corta textos de várias linhas no Windows
function avisar(linhas, icone) {
    const html = linhas.map(l => l.replace(/ /g, "&nbsp;")).join("<br>");
    const rotulo = new JLabel("<html>" + html + "</html>");
    rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
    rotulo.setForeground(Color.BLACK);
    const aviso = new Notification();
    aviso.setContent(rotulo);
    aviso.setIcon(UIManager.getIcon("OptionPane." + icone)).show();
}

// Coleção Java → array JS, e o inverso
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

// LayerChangeListener no escopo global — padrão GraalVM/JOSM
const LayerChangeListener = Java.extend(
    Java.type("org.openstreetmap.josm.gui.layer.LayerManager$LayerChangeListener"), {
        layerAdded:        function (_e) {},
        layerOrderChanged: function (_e) {},
        layerRemoving:     function (e) {
            try {
                const removed = e.getRemovedLayer();
                // Compara com o sourceDs salvo na abertura do diálogo —
                // não chama getEditDataSet() que pode lançar exceção durante remoção
                const removedDs = (removed && removed.data) ? removed.data : null;
                const sourceDs  = globalThis.culvertToolState.sourceDs;
                if (removedDs !== null && sourceDs !== null && removedDs === sourceDs) {
                    SwingUtilities.invokeLater(function () {
                        culvertCleanUp();
                        avisar(["Camada removida. Diálogo fechado."], "warningIcon");
                    });
                }
            } catch (ex) {}
        }
    }
);

let isCleanedUp = false;
function culvertCleanUp() {
    if (isCleanedUp) return;
    isCleanedUp = true;

    if (globalThis.culvertToolState.dispatcher) {
        try {
            KeyboardFocusManager.getCurrentKeyboardFocusManager()
                .removeKeyEventDispatcher(globalThis.culvertToolState.dispatcher);
        } catch (e) {}
        globalThis.culvertToolState.dispatcher = null;
    }
    if (globalThis.culvertToolState.layerListener) {
        try {
            MainApplication.getLayerManager()
                .removeLayerChangeListener(globalThis.culvertToolState.layerListener);
        } catch (e) {}
        globalThis.culvertToolState.layerListener = null;
    }
    if (globalThis.culvertToolState.dialog) {
        try {
            const listeners = globalThis.culvertToolState.dialog.getWindowListeners();
            for (let i = 0; i < listeners.length; i++) {
                globalThis.culvertToolState.dialog.removeWindowListener(listeners[i]);
            }
        } catch (e) {}
        try { globalThis.culvertToolState.dialog.dispose(); } catch (e) {}
        globalThis.culvertToolState.dialog = null;
    }
    globalThis.culvertToolState.shortcutEnabled = false;
    globalThis.culvertToolState.sourceDs = null;
}

if (typeof __josmContextResetHooks__ !== 'undefined') {
    __josmContextResetHooks__.register(culvertCleanUp);
}
if (typeof josmContextResetHooks !== 'undefined') {
    josmContextResetHooks.register(culvertCleanUp);
}
globalThis.__scriptCleanup__ = culvertCleanUp;
globalThis.scriptCleanup = culvertCleanUp;

// --- Estado Global ---
globalThis.culvertToolState = globalThis.culvertToolState || {
    shortcutEnabled: false,
    dialog: null,
    dispatcher: null,   // referência ao dispatcher para remoção no fechamento
    layerListener: null, // referência ao listener de camada
    sourceDs: null      // DataSet da camada no momento da abertura
};

// --- Lógica Principal ---
const MEIA_GALERIA = 5.0; // distância do cruzamento até cada ponta da galeria (m)
const FOLGA        = 2.0; // distância mínima entre a ponta da galeria e o próximo nó (m)
const ENTRE_NOS    = 1.0; // distância entre nós afastados em sequência (m)

const CulvertLogic = {
    toRad: (deg) => deg * Math.PI / 180,
    toDeg: (rad) => rad * 180 / Math.PI,

    // Distância em metros entre dois pontos [lat,lon]
    distMetros: function(a, b) {
        const R = 6378137.0;
        const dLat = this.toRad(b[0] - a[0]);
        const dLon = this.toRad(b[1] - a[1]);
        const sinLat = Math.sin(dLat / 2);
        const sinLon = Math.sin(dLon / 2);
        const h = sinLat * sinLat +
                  Math.cos(this.toRad(a[0])) * Math.cos(this.toRad(b[0])) * sinLon * sinLon;
        return 2 * R * Math.asin(Math.sqrt(h));
    },

    segIntersection: function(p1, p2, q1, q2) {
        const avgLat = this.toRad((p1[0] + p2[0] + q1[0] + q2[0]) / 4.0);
        const toXY = (p) => [this.toRad(p[1]) * Math.cos(avgLat), this.toRad(p[0])];
        const [p1x, p1y] = toXY(p1); const [p2x, p2y] = toXY(p2);
        const [q1x, q1y] = toXY(q1); const [q2x, q2y] = toXY(q2);
        const denom = (p2x - p1x) * (q2y - q1y) - (p2y - p1y) * (q2x - q1x);
        if (Math.abs(denom) < 1e-20) return null;
        const t = ((q1x - p1x) * (q2y - q1y) - (q1y - p1y) * (q2x - q1x)) / denom;
        const u = ((q1x - p1x) * (p2y - p1y) - (q1y - p1y) * (p2x - p1x)) / denom;
        if (t < 0 || t > 1 || u < 0 || u > 1) return null;
        return [[this.toDeg(p1y + t * (p2y - p1y)), this.toDeg((p1x + t * (p2x - p1x)) / Math.cos(avgLat))], t];
    },

    // Ponto do traçado original a s metros do início (acum = distância acumulada
    // em cada nó). Antes do início ou depois do fim, prolonga o último trecho.
    pontoEm: function(pts, acum, s) {
        let i = 0;
        while (i < pts.length - 2 && acum[i + 1] < s) i++;
        const comp = acum[i + 1] - acum[i];
        const f = comp > 0 ? (s - acum[i]) / comp : 0;
        return [pts[i][0] + f * (pts[i + 1][0] - pts[i][0]),
                pts[i][1] + f * (pts[i + 1][1] - pts[i][1])];
    },

    // Afasta da galeria os nós de um trecho aberto. dist = distância de cada nó ao
    // cruzamento, em ordem crescente; ate = comprimento do trecho (Infinity se livre);
    // fim = "galeria", "fixo" ou "livre". Devolve as novas distâncias e a meia galeria.
    // Só mexe em quem está perto demais: o deslocamento some ao longo da sequência.
    afastar: function(dist, ate, fim) {
        const n = dist.length;
        const alcance = Math.min(30, ate);
        const proximos = Math.max(dist.filter(d => d <= alcance).length,
            fim === "galeria" ? dist.filter(d => d >= ate - alcance).length : 0);
        let passo = Math.min(ENTRE_NOS, alcance / (2 * Math.max(1, proximos)));
        let meia = MEIA_GALERIA, folga = FOLGA, max = Infinity;

        if (fim === "fixo") {
            // Nó que não pode sair do lugar: a galeria encurta se faltar espaço
            meia = Math.min(MEIA_GALERIA, Math.max(ate / 2, ate - FOLGA));
            const escala = Math.min(1, (ate - meia) / (FOLGA + n * passo));
            folga *= escala;
            passo *= escala;
            max = ate - passo;
        } else if (fim === "galeria") {
            max = ate - MEIA_GALERIA - FOLGA;
            if (n > 1) passo = Math.min(passo, (max - meia - folga) / (n - 1));
        }

        const novo = dist.map((d, i) => Math.max(d, meia + folga + i * passo));
        for (let i = 1; i < n; i++) novo[i] = Math.max(novo[i], novo[i - 1] + Math.min(passo, dist[i] - dist[i - 1]));
        if (max !== Infinity)
            for (let i = 0; i < n; i++) {
                const teto = max - (n - 1 - i) * passo;
                novo[i] = Math.min(novo[i], fim === "fixo" ? Math.max(teto, dist[i]) : teto);
            }
        return { novo: novo, meia: meia };
    },

    // Divide um waterway nos cruzamentos. Devolve null se não houver nenhum, ou os
    // pedaços na ordem do traçado: [{ nos: [Node], galeria: bool }].
    // pos(n) dá a posição atual de um nó; mover(n, [lat,lon]) registra a nova.
    dividir: function(waterway, hwSegs, pos, mover) {
        const nos = paraArray(waterway.getNodes());
        const pts = nos.map(pos);
        const acum = [0];
        for (let i = 1; i < pts.length; i++) acum.push(acum[i - 1] + this.distMetros(pts[i - 1], pts[i]));

        // Nós que não podem ser movidos: os de uma highway (a rua sairia do lugar),
        // a ponta que encontra outra via (foz) e os que o traçado visita duas vezes.
        const ids = nos.map(n => n.getUniqueId());
        const fixo = nos.map((n, i) => {
            if (ids.indexOf(ids[i]) !== i || ids.lastIndexOf(ids[i]) !== i) return true;
            const outras = paraArray(n.getReferrers()).filter(r => r instanceof Way && !r.equals(waterway));
            return outras.some(w => w.hasKey("highway")) ||
                   ((i === 0 || i === nos.length - 1) && outras.length > 0);
        });

        // Cruzamentos, pela distância ao longo do waterway
        const cruz = [];
        for (let i = 0; i < nos.length - 1; i++) {
            const p1 = pts[i], p2 = pts[i + 1];
            const minLat = Math.min(p1[0], p2[0]), maxLat = Math.max(p1[0], p2[0]);
            const minLon = Math.min(p1[1], p2[1]), maxLon = Math.max(p1[1], p2[1]);
            hwSegs.forEach(seg => {
                if (Math.max(seg.p[0], seg.q[0]) < minLat || Math.min(seg.p[0], seg.q[0]) > maxLat ||
                    Math.max(seg.p[1], seg.q[1]) < minLon || Math.min(seg.p[1], seg.q[1]) > maxLon) return;
                const r = this.segIntersection(p1, p2, seg.p, seg.q);
                if (!r) return;
                // Nó já compartilhado com a highway (vau, por exemplo): não é galeria
                const compartilhado = k => (nos[k].equals(seg.n1) || nos[k].equals(seg.n2)) &&
                                           this.distMetros(r[0], pts[k]) < 0.5;
                if (compartilhado(i) || compartilhado(i + 1)) return;
                cruz.push(acum[i] + r[1] * (acum[i + 1] - acum[i]));
            });
        }
        if (cruz.length === 0) return null;
        cruz.sort((a, b) => a - b);

        // Cruzamentos tão próximos que as galerias se tocariam (pista dupla, esquina
        // da highway sobre o waterway) viram uma galeria só.
        const minimo = 2 * (MEIA_GALERIA + FOLGA);
        const grupos = [];
        cruz.forEach(s => {
            const g = grupos[grupos.length - 1];
            if (g) {
                const vao = s - g.b;
                const meio = nos.map((_n, i) => i).filter(i => acum[i] > g.b && acum[i] < s);
                const apertado = vao < minimo ||
                    (vao < minimo + 6 && meio.length > 1 && (vao - minimo) / (meio.length - 1) < 0.3);
                if (apertado && !meio.some(i => fixo[i])) { g.b = s; return; }
            }
            grupos.push({ a: s, b: s, dentro: [], meiaA: MEIA_GALERIA, meiaB: MEIA_GALERIA });
        });

        // Distribui os nós: dentro de uma galeria ou no trecho aberto k (antes do grupo k)
        const abertos = grupos.map(() => []);
        abertos.push([]);
        nos.forEach((_n, i) => {
            let k = 0;
            while (k < grupos.length && acum[i] >= grupos[k].a) {
                const g = grupos[k];
                if (acum[i] < g.b && g.b - g.a >= 0.5) { g.dentro.push(i); return; }
                k++;
            }
            abertos[k].push(i);
        });

        const aplicar = (ids, origem, sentido, novas) => ids.forEach((i, j) => {
            const s = origem + sentido * novas[j];
            if (Math.abs(s - acum[i]) > 0.01) mover(nos[i], this.pontoEm(pts, acum, s));
        });
        // Um lado de uma galeria, até o primeiro nó fixo ou o fim do waterway
        const lado = (ids, origem, sentido) => {
            const corte = ids.findIndex(i => fixo[i]);
            const livres = corte < 0 ? ids : ids.slice(0, corte);
            const ate = corte < 0 ? Infinity : Math.abs(acum[ids[corte]] - origem);
            const r = this.afastar(livres.map(i => Math.abs(acum[i] - origem)), ate, corte < 0 ? "livre" : "fixo");
            aplicar(livres, origem, sentido, r.novo);
            return r.meia;
        };

        abertos.forEach((ids, k) => {
            const antes = grupos[k - 1], depois = grupos[k];
            const temFixo = ids.some(i => fixo[i]);
            if (antes && depois && !temFixo) {
                const r = this.afastar(ids.map(i => acum[i] - antes.b), depois.a - antes.b, "galeria");
                aplicar(ids, antes.b, 1, r.novo);
                return;
            }
            if (antes && depois) {
                // Entre dois nós fixos ninguém se move; um fixo só limita os dois lados
                const ultimo = ids.length - 1 - ids.slice().reverse().findIndex(i => fixo[i]);
                const primeiro = ids.findIndex(i => fixo[i]);
                antes.meiaB = lado(ids.slice(0, primeiro + 1), antes.b, 1);
                depois.meiaA = lado(ids.slice(ultimo).reverse(), depois.a, -1);
                return;
            }
            if (antes)  antes.meiaB  = lado(ids, antes.b, 1);
            if (depois) depois.meiaA = lado(ids.slice().reverse(), depois.a, -1);
        });

        const novoNo = s => {
            const c = this.pontoEm(pts, acum, s);
            return new Node(new LatLon(c[0], c[1]));
        };
        const pedacos = [];
        let atual = abertos[0].map(i => nos[i]);
        grupos.forEach((g, k) => {
            const ini = novoNo(g.a - g.meiaA), fim = novoNo(g.b + g.meiaB);
            atual.push(ini);
            pedacos.push({ nos: atual, galeria: false });
            pedacos.push({ nos: [ini].concat(g.dentro.map(i => nos[i]), [fim]), galeria: true });
            atual = [fim].concat(abertos[k + 1].map(i => nos[i]));
        });
        pedacos.push({ nos: atual, galeria: false });
        return pedacos;
    },

    // Põe os pedaços novos nas relações do waterway, na ordem em que a relação o percorre
    atualizarRelacoes: function(waterway, vias, membrosPorRelacao) {
        const primeiro = waterway.firstNode(), ultimo = waterway.lastNode();
        const toca = (membro, no) => membro && membro.isWay() && !membro.getMember().isIncomplete() &&
            (no.equals(membro.getWay().firstNode()) || no.equals(membro.getWay().lastNode()));
        paraArray(waterway.getReferrers()).filter(r => r instanceof Relation).forEach(rel => {
            const membros = (membrosPorRelacao.get(rel.getUniqueId()) || { membros: paraArray(rel.getMembers()) }).membros;
            const novos = [];
            membros.forEach((m, i) => {
                if (!m.getMember().equals(waterway)) { novos.push(m); return; }
                const direto  = toca(membros[i - 1], primeiro) || toca(membros[i + 1], ultimo);
                const inverso = toca(membros[i - 1], ultimo) || toca(membros[i + 1], primeiro);
                const ordem = (inverso && !direto) ? vias.slice().reverse() : vias;
                ordem.forEach(v => novos.push(v.equals(waterway) ? m : new RelationMember(m.getRole(), v)));
            });
            membrosPorRelacao.set(rel.getUniqueId(), { rel: rel, membros: novos });
        });
    },

    run: function() {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer) {
            avisar(["Nenhuma camada de dados ativa encontrada."], "errorIcon");
            return;
        }

        const ds = layer.data;
        const tem = (w, chave) => w.hasKey(chave) && w.get(chave) !== "no";
        const vias = paraArray(ds.getSelectedWays()).filter(w => w.isUsable() && !w.hasIncompleteNodes() && w.getNodesCount() > 1);
        const waterways = vias.filter(w => tem(w, "waterway") && w.get("tunnel") !== "culvert" && !tem(w, "bridge"));
        const highways  = vias.filter(w => tem(w, "highway") && !tem(w, "bridge") && !tem(w, "tunnel"));

        if (waterways.length === 0 || highways.length === 0) {
            avisar(["Selecione ao menos um waterway e uma highway que se cruzem.",
                    "Vias com 'bridge' ou 'tunnel' não geram galeria."], "warningIcon");
            return;
        }

        // Posições novas dos nós afastados: valem já para os próximos waterways
        const movidos = new Map();
        const pos = n => {
            const m = movidos.get(n.getUniqueId());
            return m ? m.p : [n.lat(), n.lon()];
        };
        const mover = (n, p) => movidos.set(n.getUniqueId(), { n: n, p: p });

        const hwSegs = [];
        highways.forEach(hw => {
            const h = paraArray(hw.getNodes());
            for (let j = 0; j < h.length - 1; j++)
                hwSegs.push({ p: pos(h[j]), q: pos(h[j + 1]), n1: h[j], n2: h[j + 1] });
        });

        const cmds = new ArrayList();
        const membrosPorRelacao = new Map();
        let total = 0;

        waterways.forEach(waterway => {
            const pedacos = this.dividir(waterway, hwSegs, pos, mover);
            if (!pedacos) return;

            // O trecho aberto com mais nós continua sendo a via original (histórico)
            let mantido = 0;
            pedacos.forEach((p, i) => {
                if (!p.galeria && p.nos.length > pedacos[mantido].nos.length) mantido = i;
            });

            pedacos.filter(p => p.galeria).forEach(p => {
                cmds.add(new AddCommand(ds, p.nos[0]));
                cmds.add(new AddCommand(ds, p.nos[p.nos.length - 1]));
                total++;
            });
            const novasVias = pedacos.map((p, i) => {
                if (i === mantido) {
                    cmds.add(new ChangeNodesCommand(waterway, paraLista(p.nos)));
                    return waterway;
                }
                const via = new Way();
                via.setNodes(paraLista(p.nos));
                via.setKeys(waterway.getKeys());
                if (p.galeria) {
                    via.put("tunnel", "culvert");
                    via.put("layer", "-1");
                }
                cmds.add(new AddCommand(ds, via));
                return via;
            });
            this.atualizarRelacoes(waterway, novasVias, membrosPorRelacao);
        });

        if (total === 0) {
            avisar(["Nenhum cruzamento sem galeria encontrado na seleção."], "warningIcon");
            return;
        }

        movidos.forEach(m => cmds.add(new MoveCommand(m.n, new LatLon(m.p[0], m.p[1]))));
        membrosPorRelacao.forEach(r => cmds.add(new ChangeMembersCommand(r.rel, paraLista(r.membros))));
        UndoRedoHandler.getInstance().add(new SequenceCommand("Criar galerias em waterway", cmds));

        const linhas = [total === 1 ? "1 galeria criada." : total + " galerias criadas."];
        if (movidos.size > 0)
            linhas.push(movidos.size === 1 ? "1 nó próximo foi afastado." : movidos.size + " nós próximos foram afastados.");
        avisar(linhas, "informationIcon");
    }
};

// --- Diálogo ---
const CulvertDialog = {
    show: function() {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer) {
            avisar(["Nenhuma camada de edição ativa."], "errorIcon");
            return;
        }

        const estado = globalThis.culvertToolState;
        // Salva o DataSet da camada ativa para comparação no layerRemoving
        estado.sourceDs = layer.data;

        const icone = (pasta, nome) => {
            try { return ImageProvider.get(pasta, nome, ImageSizes.SMALLICON); } catch (e) { return null; }
        };
        const botao = (texto, icon, dica, fn) => {
            const b = new JButton(texto, icon);
            b.setToolTipText(dica);
            b.addActionListener(new ActionListener({ actionPerformed: fn }));
            return b;
        };

        const dialog = new JDialog(MainApplication.getMainFrame(), "Galerias em waterway", false);
        dialog.setDefaultCloseOperation(WindowConstants.DISPOSE_ON_CLOSE);

        const instrucao = new JLabel("<html>Selecione o waterway e as highways que o cruzam<br>" +
                                     "e clique em <b>Criar galerias</b>.</html>");
        instrucao.setBorder(BorderFactory.createEmptyBorder(2, 4, 8, 4));

        const chkAtalho = new JCheckBox("Criar também ao pressionar a tecla I", estado.shortcutEnabled);
        chkAtalho.addActionListener(new ActionListener({
            actionPerformed: () => { estado.shortcutEnabled = chkAtalho.isSelected(); }
        }));
        const dica = new JLabel("<html>Com o plugin UtilsPlugin2, a tecla I seleciona as vias<br>" +
                                "que cruzam o waterway, e as galerias são criadas em seguida.</html>");
        dica.setBorder(BorderFactory.createEmptyBorder(0, 24, 4, 4));
        const painelAtalho = new JPanel(new BorderLayout());
        painelAtalho.setBorder(BorderFactory.createTitledBorder("Atalho"));
        painelAtalho.add(chkAtalho, BorderLayout.NORTH);
        painelAtalho.add(dica, BorderLayout.CENTER);

        const btnCriar = botao("Criar galerias", icone("presets/transport/passage", "tunnel_culvert"),
            "Divide o waterway e cria uma galeria em cada cruzamento selecionado", () => CulvertLogic.run());
        const btnFechar = botao("Fechar", icone("", "cancel"),
            "Fecha a janela e desliga o atalho", () => culvertCleanUp());
        // Ícones de alturas diferentes: iguala os dois botões
        const altura = Math.max(btnCriar.getPreferredSize().height, btnFechar.getPreferredSize().height);
        [btnCriar, btnFechar].forEach(b => b.setPreferredSize(new Dimension(b.getPreferredSize().width, altura)));
        const botoes = new JPanel(new FlowLayout(FlowLayout.CENTER, 6, 0));
        botoes.setBorder(BorderFactory.createEmptyBorder(8, 0, 2, 0));
        botoes.add(btnCriar);
        botoes.add(btnFechar);

        const painel = new JPanel(new BorderLayout());
        painel.setBorder(BorderFactory.createEmptyBorder(8, 8, 6, 8));
        // Informação: aparece com o mouse sobre o ícone; o clique a mantém aberta
        // até clicar em outro lugar ou apertar Esc.
        const textoInfo = new JLabel("<html>Onde a divisão não é feita:" +
            "<p style='margin-top:4px'>Caso na interseção a linha com tag waterway=* já tiver<br>" +
            "tunnel=culvert ou bridge=*, a divisão nesse local não será feita.</p>" +
            "<p style='margin-top:4px'>Caso na interseção a linha com tag highway=* já tiver<br>" +
            "bridge=* ou tunnel=*, a divisão nesse local não será feita.</p>" +
            "<p style='margin-top:4px'>Vale com ou sem a tag layer.</p></html>");
        const fonte = textoInfo.getFont();
        textoInfo.setFont(fonte.deriveFont(0, fonte.getSize() - 2)); // 0 = Font.PLAIN
        textoInfo.setBorder(BorderFactory.createEmptyBorder(6, 8, 8, 24));
        const balao = new JPopupMenu();
        balao.setFocusable(false);
        balao.add(textoInfo);
        const iconeInfo = icone("", "info");
        const info = new JLabel(iconeInfo ? "" : "(i)", iconeInfo, 0); // 0 = CENTER
        info.setBorder(BorderFactory.createEmptyBorder(2, 8, 8, 4));
        let fixado = false;
        const mostrarInfo = () => {
            if (!balao.isVisible()) balao.show(info, 0, info.getHeight());
        };
        info.addMouseListener(new MouseAdapter({
            mouseEntered: _e => { if (!balao.isVisible()) fixado = false; mostrarInfo(); },
            mouseExited:  _e => { if (!fixado) balao.setVisible(false); },
            mousePressed: _e => { fixado = true; mostrarInfo(); }
        }));

        const topo = new JPanel(new BorderLayout());
        topo.add(instrucao, BorderLayout.CENTER);
        topo.add(info, BorderLayout.EAST);
        painel.add(topo, BorderLayout.NORTH);
        painel.add(painelAtalho, BorderLayout.CENTER);
        painel.add(botoes, BorderLayout.SOUTH);
        dialog.setContentPane(painel);
        dialog.getRootPane().setDefaultButton(btnCriar);
        dialog.pack();
        dialog.setResizable(false);
        dialog.setLocationRelativeTo(MainApplication.getMainFrame());

        // O atalho só vale para a tecla I sozinha, na janela principal ou neste
        // diálogo, e nunca enquanto se digita em um campo de texto.
        const atalhoValido = e => {
            if (e.getID() !== KeyEvent.KEY_PRESSED || e.getKeyCode() !== KeyEvent.VK_I ||
                e.getModifiersEx() !== 0 || !estado.shortcutEnabled) return false;
            const foco = e.getComponent();
            if (foco === null || foco instanceof JTextComponent) return false;
            const janela = SwingUtilities.getWindowAncestor(foco) || foco;
            return janela.equals(MainApplication.getMainFrame()) || janela.equals(dialog);
        };

        // Espera 300 ms para o UtilsPlugin2 mudar a seleção. KEY_PRESSED se repete
        // com a tecla segurada: `pending` deixa só o primeiro agendar a execução.
        let pending = false;
        const dispatcher = new KeyEventDispatcher({
            dispatchKeyEvent: function(e) {
                if (!pending && atalhoValido(e)) {
                    pending = true;
                    const timer = new SwingTimer(300, new ActionListener({
                        actionPerformed: () => {
                            pending = false;
                            if (!isCleanedUp) CulvertLogic.run();
                        }
                    }));
                    timer.setRepeats(false);
                    timer.start();
                }
                return false; // Não consome o evento, deixa o JOSM processar normalmente
            }
        });

        // Ao fechar pela janela (×): centraliza limpeza em culvertCleanUp
        dialog.addWindowListener(new WindowAdapter({
            windowClosing: () => culvertCleanUp()
        }));

        KeyboardFocusManager.getCurrentKeyboardFocusManager().addKeyEventDispatcher(dispatcher);
        estado.dispatcher = dispatcher;

        // Registra listener de camada para fechar ao excluir a camada ativa
        const ll = new LayerChangeListener();
        estado.layerListener = ll;
        MainApplication.getLayerManager().addLayerChangeListener(ll);

        estado.dialog = dialog;
        dialog.setVisible(true);
    }
};

// --- Início ---
CulvertDialog.show();
