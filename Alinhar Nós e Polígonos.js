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

// Quanto a fila pode estar fora da direção das paredes (8 graus)
const TOLERANCIA_PAREDE = 8 * Math.PI / 180;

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

// Ordena ao longo da fila: o primeiro e o último são as pontas, que ficam paradas.
function ordenar(items, pontas) {
    const [a, b] = pontas || acharPontas(items);
    const d = diferenca(a, b);
    const meio = ordenarPorDirecao(items.filter(i => i !== a && i !== b), d[0], d[1]);
    return [a].concat(meio, [b]);
}

// Acha as pontas da fila. Uma casa muito afastada pode ficar mais longe do que a
// ponta verdadeira, então vale primeiro o par de itens que está na direção das
// paredes e tem todos os outros entre eles. Sem um par assim (filas em escada,
// polígonos redondos), as pontas são os dois itens mais distantes entre si.
function acharPontas(items) {
    const parede = direcaoDasParedes(items);
    let distantes = null, maior = -1;
    let alinhados = null, menorAngulo = TOLERANCIA_PAREDE;
    for (let i = 0; i < items.length; i++) {
        for (let j = i + 1; j < items.length; j++) {
            const a = items[i], b = items[j];
            const v = diferenca(a, b);
            const d = Math.hypot(v[0], v[1]);
            if (d > maior) { maior = d; distantes = [a, b]; }
            if (parede === null || d === 0) continue;

            const giro = Math.atan2(v[1], v[0]) - parede;
            const angulo = Math.abs(giro - Math.round(giro / (Math.PI / 2)) * (Math.PI / 2));
            if (angulo >= menorAngulo) continue;
            const todosEntre = items.every(k => {
                const w = diferenca(a, k);
                const t = (w[0] * v[0] + w[1] * v[1]) / (d * d);
                return t > -1e-6 && t < 1 + 1e-6;
            });
            if (todosEntre) { menorAngulo = angulo; alinhados = [a, b]; }
        }
    }
    return alinhados || distantes;
}

// Direção predominante das paredes (radianos, igual a cada 90 graus),
// ou null quando as paredes não seguem uma direção comum
function direcaoDasParedes(items) {
    let c = 0, s = 0, total = 0;
    items.forEach(item => item.ways.forEach(way => {
        const nodes = way.getNodes();
        for (let i = 0; i + 1 < nodes.size(); i++) {
            const a = nodes.get(i).getEastNorth(), b = nodes.get(i + 1).getEastNorth();
            const x = b.east() - a.east(), y = b.north() - a.north();
            const comp = Math.hypot(x, y), ang = 4 * Math.atan2(y, x);
            c += comp * Math.cos(ang); s += comp * Math.sin(ang); total += comp;
        }
    }));
    return total > 0 && Math.hypot(c, s) / total > 0.7 ? Math.atan2(s, c) / 4 : null;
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
// a que dá os pares mais parecidos entre si (mesma distância e mesma direção) e
// com o espaçamento mais regular ao longo da fila.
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
    const parede = direcaoDasParedes(items);
    if (parede !== null) {
        direcoes.push([Math.cos(parede), Math.sin(parede)], [-Math.sin(parede), Math.cos(parede)]);
    }

    let melhor = null, menor = Infinity;
    direcoes.forEach(d => {
        const ordenados = ordenarPorDirecao(items, d[0], d[1]);
        const pares = [];
        for (let i = 0; i + 1 < n; i += 2) pares.push([ordenados[i], ordenados[i + 1]]);
        const nota = diferencaEntrePares(pares) + irregularidade(pares, d);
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

// Quanto os centros dos pares fogem de um espaçamento igual na direção da fila
function irregularidade(pares, d) {
    const comp = Math.hypot(d[0], d[1]) || 1;
    const base = pares[0][0];
    const pos = pares.map(p => {
        const a = diferenca(base, p[0]), b = diferenca(base, p[1]);
        return ((a[0] + b[0]) * d[0] + (a[1] + b[1]) * d[1]) / (2 * comp);
    });
    const n = pos.length - 1;
    return pos.reduce((s, x, i) => s + Math.pow(x - (pos[0] + (pos[n] - pos[0]) * i / n), 2), 0);
}

// Distribui os itens entre o primeiro e o último, que ficam parados.
// Cada item anda inteiro e cada nó é movido uma única vez.
function distribuir(items, pontas) {
    const ordenados = ordenar(items, pontas);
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

// Pontas indicadas pela ordem da seleção: itens com o primeiro e o último selecionado.
// Devolve undefined no modo automático e null quando os dois estão no mesmo item.
function pontasDaSelecao(items, selecionados, usarSelecao, doItem) {
    if (!usarSelecao) return undefined;
    const achar = p => items.find(i => doItem(i).some(x => x.equals(p)));
    const a = achar(selecionados[0]), b = achar(selecionados[selecionados.length - 1]);
    if (a === b) {
        avisar("O primeiro e o último selecionados estão no mesmo polígono, bloco ou par. Selecione de novo, começando por uma ponta e terminando na outra.", "warning");
        return null;
    }
    return [a, b];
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
        if (!mapa.has(key)) mapa.set(key, { nodes: [], ways: poly ? [poly] : [] });
        mapa.get(key).nodes.push(node);
    });
    return Array.from(mapa.values()).map(g => criarGrupoDeNos(g.nodes, g.ways));
}

function criarGrupoDeNos(nodes, ways) {
    const ens = nodes.map(n => n.getEastNorth());
    return {
        nodes,
        ways,
        centro: new EastNorth(
            ens.reduce((s, e) => s + e.east(),  0) / ens.length,
            ens.reduce((s, e) => s + e.north(), 0) / ens.length
        )
    };
}

// --- Alinhar Nós ---

function alinharNos(dataset, modoPares, usarSelecao) {
    const selectedNodes = [];
    const it = dataset.getSelectedNodes().iterator();
    while (it.hasNext()) selectedNodes.push(it.next());

    let grupos = agruparPorPoligono(selectedNodes);

    if (modoPares) {
        if (grupos.length < 6 || grupos.length % 2 !== 0) {
            avisar("Para o modo 'Pares', selecione nós de um número PAR de polígonos (mínimo de 6).", "warning");
            return;
        }
        grupos = formarPares(grupos, (a, b) => criarGrupoDeNos(a.nodes.concat(b.nodes), a.ways.concat(b.ways)));
    } else if (grupos.length < 3) {
        avisar("Selecione nós de pelo menos 3 polígonos.", "information");
        return;
    }

    const pontas = pontasDaSelecao(grupos, selectedNodes, usarSelecao, g => g.nodes);
    if (pontas === null) return;
    const { comandos } = distribuir(grupos, pontas);
    if (comandos.isEmpty()) {
        avisar("Nenhum nó precisou ser movido.", "information");
        return;
    }
    UndoRedoHandler.getInstance().add(
        new SequenceCommand(modoPares ? "Alinhar nós pares" : "Alinhar nós individual", comandos));
    avisar("Nós alinhados com sucesso.", "information");
}

// --- Alinhar Polígonos ---

function alinharPoligonos(dataset, modoPares, usarSelecao) {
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

    const pontas = pontasDaSelecao(itens, ways, usarSelecao, i => i.ways);
    if (pontas === null) return;
    const { comandos, movidos } = distribuir(itens, pontas);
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

    const endsPanel = new JPanel();
    endsPanel.setBorder(BorderFactory.createTitledBorder("Pontas da fila (ficam paradas)"));
    const endsGroup    = new ButtonGroup();
    const radioAuto    = new JRadioButton("Automático", true);
    const radioSelecao = new JRadioButton("1º e último selecionados", false);
    radioSelecao.setToolTipText("Selecione com Ctrl+clique, começando por uma ponta e terminando na outra");
    [radioAuto, radioSelecao].forEach(r => { endsGroup.add(r); endsPanel.add(r); });
    mainPanel.add(endsPanel);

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
            alinharNos(dataset, modoPares, radioSelecao.isSelected());
        } else {
            alinharPoligonos(dataset, modoPares, radioSelecao.isSelected());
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