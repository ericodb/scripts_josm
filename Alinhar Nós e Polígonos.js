"use strict";

const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification = Java.type("org.openstreetmap.josm.gui.Notification");
const MoveCommand = Java.type("org.openstreetmap.josm.command.MoveCommand");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const Way = Java.type("org.openstreetmap.josm.data.osm.Way");
const EastNorth = Java.type("org.openstreetmap.josm.data.coor.EastNorth");
const ProjectionRegistry = Java.type("org.openstreetmap.josm.data.projection.ProjectionRegistry");

const UIManager = Java.type("javax.swing.UIManager");
const JRadioButton = Java.type("javax.swing.JRadioButton");
const ButtonGroup = Java.type("javax.swing.ButtonGroup");
const JPanel = Java.type("javax.swing.JPanel");
const BorderFactory = Java.type("javax.swing.BorderFactory");
const JButton = Java.type("javax.swing.JButton");
const JDialog = Java.type("javax.swing.JDialog");
const GridLayout = Java.type("java.awt.GridLayout");
const BorderLayout = Java.type("java.awt.BorderLayout");
const ArrayList = Java.type("java.util.ArrayList");
const Dimension = Java.type("java.awt.Dimension");
const WindowConstants = Java.type("javax.swing.WindowConstants");
const ImageProvider = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");

// --- Auxiliares ---

function avisar(texto, icone) {
    new Notification(texto).setIcon(UIManager.getIcon("OptionPane." + icone + "Icon")).show();
}

function pontoAoLongo(a, b, t) {
    return new EastNorth(
        a.east() + (b.east() - a.east()) * t,
        a.north() + (b.north() - a.north()) * t
    );
}

// Nós da way sem repetir o nó que fecha o polígono
function nosUnicos(way) {
    const vistos = new Map();
    const it = way.getNodes().iterator();
    while (it.hasNext()) {
        const n = it.next();
        vistos.set(n.getUniqueId(), n);
    }
    return Array.from(vistos.values());
}

// Centro e peso da way. Em polígonos usa o centro da área, que não depende do
// nó em que o desenho começou nem de um lado ter mais nós do que outro.
function centroEPeso(way) {
    const pts = nosUnicos(way).map(n => n.getEastNorth());
    const ox = pts[0].east(), oy = pts[0].north();
    let area = 0, ax = 0, ay = 0, mx = 0, my = 0;
    pts.forEach((p, i) => {
        const q = pts[(i + 1) % pts.length];
        const x1 = p.east() - ox, y1 = p.north() - oy;
        const x2 = q.east() - ox, y2 = q.north() - oy;
        const c = x1 * y2 - x2 * y1;
        area += c; ax += (x1 + x2) * c; ay += (y1 + y2) * c;
        mx += x1; my += y1;
    });
    if (way.isClosed() && Math.abs(area) > 1e-12) {
        return { x: ox + ax / (3 * area), y: oy + ay / (3 * area), peso: Math.abs(area) / 2 };
    }
    return { x: ox + mx / pts.length, y: oy + my / pts.length, peso: 0 };
}

function centroDasWays(ways) {
    const cs = ways.map(centroEPeso);
    const usarPeso = cs.every(c => c.peso > 0);
    let x = 0, y = 0, total = 0;
    cs.forEach(c => {
        const p = usarPeso ? c.peso : 1;
        x += c.x * p; y += c.y * p; total += p;
    });
    return new EastNorth(x / total, y / total);
}

// Junta as ways que compartilham nós: cada bloco só pode ser movido inteiro,
// senão a parede comum é puxada para dois lados e os polígonos entortam.
function agruparGrudados(ways) {
    const blocos = [];
    ways.forEach(way => {
        const ids = new Set(nosUnicos(way).map(n => n.getUniqueId()));
        const bloco = { ways: [way], ids };
        for (let i = blocos.length - 1; i >= 0; i--) {
            if (Array.from(blocos[i].ids).some(id => ids.has(id))) {
                bloco.ways = blocos[i].ways.concat(bloco.ways);
                blocos[i].ids.forEach(id => ids.add(id));
                blocos.splice(i, 1);
            }
        }
        blocos.push(bloco);
    });
    return blocos.map(b => criarItem(b.ways));
}

function criarItem(ways) {
    const nos = new Map();
    ways.forEach(w => nosUnicos(w).forEach(n => nos.set(n.getUniqueId(), n)));
    return { ways, nodes: Array.from(nos.values()), centro: centroDasWays(ways) };
}

// Ordena ao longo da fila. As pontas são os dois itens mais distantes entre si,
// o que funciona igual em qualquer direção, inclusive em ruas na diagonal.
function ordenar(items) {
    const d = direcaoMaisLonga(items);
    return ordenarPorDirecao(items, d[0], d[1]);
}

function direcaoMaisLonga(items) {
    let melhor = [1, 0], maior = -1;
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const v = diferenca(items[i], items[j]);
            const d = Math.hypot(v[0], v[1]);
            if (d > maior) { maior = d; melhor = v; }
        }
    }
    return melhor;
}

function diferenca(a, b) {
    return [b.centro.east() - a.centro.east(), b.centro.north() - a.centro.north()];
}

function ordenarPorDirecao(items, dx, dy) {
    const pos = i => i.centro.east() * dx + i.centro.north() * dy;
    return items.slice().sort((a, b) => pos(a) - pos(b));
}

// Junta os itens de dois em dois. Testa algumas direções para a fila e fica com
// a que dá os pares mais parecidos entre si (mesma distância e mesma direção).
function formarPares(items, juntar) {
    const n = items.length;
    if (n === 0) return [];
    const mx = items.reduce((s, i) => s + i.centro.east(),  0) / n;
    const my = items.reduce((s, i) => s + i.centro.north(), 0) / n;
    let xx = 0, yy = 0, xy = 0;
    items.forEach(i => {
        const x = i.centro.east() - mx, y = i.centro.north() - my;
        xx += x * x; yy += y * y; xy += x * y;
    });
    const ang = Math.atan2(2 * xy, xx - yy) / 2;
    const eixo = xx >= yy ? [1, 0] : [0, 1];
    const porEixo = ordenarPorDirecao(items, eixo[0], eixo[1]);
    const direcoes = [
        [Math.cos(ang), Math.sin(ang)],
        eixo,
        diferenca(porEixo[0], porEixo[n - 1]),
        direcaoMaisLonga(items)
    ];

    let melhor = null, menor = Infinity;
    direcoes.forEach(d => {
        const ordenados = ordenarPorDirecao(items, d[0], d[1]);
        const pares = [];
        for (let i = 0; i + 1 < n; i += 2) pares.push([ordenados[i], ordenados[i + 1]]);
        const nota = diferencaEntrePares(pares);
        if (nota < menor * 0.999) { menor = nota; melhor = pares; }
    });
    return melhor.map(p => juntar(p[0], p[1]));
}

function diferencaEntrePares(pares) {
    const ref = diferenca(pares[0][0], pares[0][1]);
    const vs = pares.map(p => {
        const v = diferenca(p[0], p[1]);
        return v[0] * ref[0] + v[1] * ref[1] < 0 ? [-v[0], -v[1]] : v;
    });
    const mx = vs.reduce((s, v) => s + v[0], 0) / vs.length;
    const my = vs.reduce((s, v) => s + v[1], 0) / vs.length;
    return vs.reduce((s, v) => s + Math.pow(v[0] - mx, 2) + Math.pow(v[1] - my, 2), 0);
}

// Distribui os itens entre o primeiro e o último, que ficam parados.
// Cada item anda inteiro e cada nó é movido uma única vez.
function distribuir(items) {
    const ordenados = ordenar(items);
    const ultimo = ordenados.length - 1;
    const A = ordenados[0].centro;
    const C = ordenados[ultimo].centro;
    const minimo = 0.001 / ProjectionRegistry.getProjection().getMetersPerUnit(); // 1 mm

    const comandos = new ArrayList();
    const movidos = [];
    for (let i = 1; i < ultimo; i++) {
        const item = ordenados[i];
        const alvo = pontoAoLongo(A, C, i / ultimo);
        const dx = alvo.east()  - item.centro.east();
        const dy = alvo.north() - item.centro.north();
        if (Math.hypot(dx, dy) > minimo) {
            const nos = new ArrayList();
            item.nodes.forEach(n => { nos.add(n); movidos.push(n); });
            comandos.add(new MoveCommand(nos, dx, dy));
        }
    }
    return { comandos, movidos };
}

// Quantas ways fora da seleção estão presas a nós movidos e vão esticar
function contarVizinhosEsticados(movidos) {
    const ids = new Set(movidos.map(n => n.getUniqueId()));
    const esticados = new Set();
    movidos.forEach(node => {
        const it = node.getReferrers().iterator();
        while (it.hasNext()) {
            const ref = it.next();
            if (ref instanceof Way && !nosUnicos(ref).every(n => ids.has(n.getUniqueId()))) {
                esticados.add(ref.getUniqueId());
            }
        }
    });
    return esticados.size;
}

function encontrarPoligonoPai(node) {
    const refs = node.getReferrers();
    for (let i = 0; i < refs.size(); i++) {
        const ref = refs.get(i);
        if (ref instanceof Way && ref.isClosed()) return ref;
    }
    return null;
}

// Agrupa nós por polígono pai — garante que nós do mesmo polígono ficam juntos
function agruparPorPoligono(nodes) {
    const mapa = new Map();
    nodes.forEach(node => {
        const poly = encontrarPoligonoPai(node);
        const key  = poly ? poly.getUniqueId() : node.getUniqueId();
        if (!mapa.has(key)) mapa.set(key, []);
        mapa.get(key).push(node);
    });
    return Array.from(mapa.values()).map(criarGrupoDeNos);
}

function criarGrupoDeNos(nodes) {
    const ens = nodes.map(n => n.getEastNorth());
    return {
        nodes,
        centro: new EastNorth(
            ens.reduce((s, e) => s + e.east(),  0) / ens.length,
            ens.reduce((s, e) => s + e.north(), 0) / ens.length
        )
    };
}

// --- Alinhar Nós ---

function alinharNos(dataset, modoPares) {
    const selectedNodes = [];
    const it = dataset.getSelectedNodes().iterator();
    while (it.hasNext()) selectedNodes.push(it.next());

    let grupos = agruparPorPoligono(selectedNodes);

    if (modoPares) {
        if (grupos.length < 6 || grupos.length % 2 !== 0) {
            avisar("Para o modo 'Pares', selecione nós de um número PAR de polígonos (mínimo de 6).", "warning");
            return;
        }
        grupos = formarPares(grupos, (a, b) => criarGrupoDeNos(a.nodes.concat(b.nodes)));
    } else if (grupos.length < 3) {
        avisar("Selecione nós de pelo menos 3 polígonos.", "information");
        return;
    }

    const { comandos } = distribuir(grupos);
    if (comandos.isEmpty()) {
        avisar("Nenhum nó precisou ser movido.", "information");
        return;
    }
    UndoRedoHandler.getInstance().add(
        new SequenceCommand(modoPares ? "Alinhar nós pares" : "Alinhar nós individual", comandos));
    avisar("Nós alinhados com sucesso.", "information");
}

// --- Alinhar Polígonos ---

function alinharPoligonos(dataset, modoPares) {
    const ways = [];
    const it = dataset.getSelectedWays().iterator();
    while (it.hasNext()) ways.push(it.next());

    if (ways.length < 3) {
        avisar("Selecione pelo menos 3 polígonos fechados.", "information");
        return;
    }
    if (modoPares && (ways.length < 6 || ways.length % 2 !== 0)) {
        avisar("Para o modo 'Pares', selecione um número PAR de polígonos (mínimo de 6).", "warning");
        return;
    }

    let itens = agruparGrudados(ways);

    if (modoPares) {
        // Dois polígonos grudados já são um par
        if (itens.some(i => i.ways.length > 2)) {
            avisar("Há mais de 2 polígonos grudados entre si. Alinhar em pares iria distorcer as paredes em comum.", "warning");
            return;
        }
        itens = itens.filter(i => i.ways.length === 2).concat(
            formarPares(itens.filter(i => i.ways.length === 1), (a, b) => criarItem(a.ways.concat(b.ways))));
    } else if (itens.length < 3) {
        avisar("Polígonos grudados andam juntos, como um bloco. Selecione pelo menos 3 blocos separados.", "warning");
        return;
    }

    const { comandos, movidos } = distribuir(itens);
    if (comandos.isEmpty()) {
        avisar("Nada foi ajustado.", "information");
        return;
    }
    const esticados = contarVizinhosEsticados(movidos);
    UndoRedoHandler.getInstance().add(new SequenceCommand("Distribuir polígonos como escada", comandos));
    if (esticados > 0) {
        avisar("Polígonos reposicionados. Atenção: " + esticados +
            " linha(s) ou polígono(s) fora da seleção, com nós em comum, mudaram de forma.", "warning");
    } else {
        avisar("Polígonos reposicionados corretamente.", "information");
    }
}

// --- Interface ---

function main() {
    const dataset = MainApplication.getLayerManager().getEditDataSet();
    if (!dataset) {
        new Notification("Nenhuma camada ativa.").setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    const parent = MainApplication.getMainFrame();
    const dialog = new JDialog(parent, "Configurações de Alinhamento", true);
    dialog.setDefaultCloseOperation(WindowConstants.DISPOSE_ON_CLOSE);
    dialog.setLayout(new BorderLayout());

    const mainPanel = new JPanel(new GridLayout(0, 1));

    const typePanel = new JPanel();
    typePanel.setBorder(BorderFactory.createTitledBorder("Tipo de Alinhamento"));
    const typeGroup = new ButtonGroup();
    const radioNos  = new JRadioButton("Alinhar Nós", false);
    const radioRets = new JRadioButton("Alinhar Polígonos", true);
    [radioNos, radioRets].forEach(r => { typeGroup.add(r); typePanel.add(r); });

    const modePanel = new JPanel();
    modePanel.setBorder(BorderFactory.createTitledBorder("Modo"));
    const modeGroup       = new ButtonGroup();
    const radioIndividual = new JRadioButton("Individual", true);
    const radioPares      = new JRadioButton("Pares", false);
    [radioIndividual, radioPares].forEach(r => { modeGroup.add(r); modePanel.add(r); });

    mainPanel.add(typePanel);
    mainPanel.add(modePanel);

    const buttonPanel = new JPanel();
    const okBtn     = new JButton("Aceitar",  ImageProvider.get("ok", ImageSizes.SMALLICON));
    const cancelBtn = new JButton("Cancelar", ImageProvider.get("cancel", ImageSizes.SMALLICON));
    [okBtn, cancelBtn].forEach(b => b.setPreferredSize(new Dimension(b.getPreferredSize().width, 30)));
    buttonPanel.add(okBtn);
    buttonPanel.add(cancelBtn);

    dialog.add(mainPanel, BorderLayout.CENTER);
    dialog.add(buttonPanel, BorderLayout.SOUTH);

    okBtn.addActionListener(function(e) {
        const modoPares = radioPares.isSelected();
        if (radioNos.isSelected()) {
            alinharNos(dataset, modoPares);
        } else {
            alinharPoligonos(dataset, modoPares);
        }
        dialog.dispose();
    });

    cancelBtn.addActionListener(function(e) {
        new Notification("Operação cancelada.").setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        dialog.dispose();
    });

    dialog.pack();
    dialog.setLocationRelativeTo(parent);
    dialog.setVisible(true);
}

main();