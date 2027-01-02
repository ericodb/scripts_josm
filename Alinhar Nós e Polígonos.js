"use strict";

const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification = Java.type("org.openstreetmap.josm.gui.Notification");
const MoveCommand = Java.type("org.openstreetmap.josm.command.MoveCommand");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const Way = Java.type("org.openstreetmap.josm.data.osm.Way");
const Node = Java.type("org.openstreetmap.josm.data.osm.Node");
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

const JLabel = Java.type("javax.swing.JLabel");
const SwingConstants = Java.type("javax.swing.SwingConstants");
const WindowAdapter = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const Color = Java.type("java.awt.Color");
const BasicStroke = Java.type("java.awt.BasicStroke");
const Font = Java.type("java.awt.Font");
const Line2D = Java.type("java.awt.geom.Line2D");
const Path2D = Java.type("java.awt.geom.Path2D$Double");
const Ellipse2D = Java.type("java.awt.geom.Ellipse2D$Double");
const RenderingHints = Java.type("java.awt.RenderingHints");
const MapViewPaintable = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable"));
const MouseAdapter = Java.extend(Java.type("java.awt.event.MouseAdapter"));
const LayerListener = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MainLayerManager$ActiveLayerChangeListener"));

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

// O item é (ou contém) o polígono ou nó clicado no mapa?
function contem(item, p, exato) {
    if (item.ways.some(w => w.equals(p)) || item.nodes.some(n => n.equals(p))) return true;
    if (exato) return false;
    return p instanceof Way
        ? item.nodes.some(n => p.containsNode(n))
        : item.ways.some(w => w.containsNode(p));
}

// Itens das duas pontas clicadas no mapa. Devolve undefined no modo automático
// e null quando os dois cliques caíram no mesmo item.
function acharIndicadas(items, pontas) {
    if (!pontas) return undefined;
    const [a, b] = pontas.map(p => items.find(i => contem(i, p, true)) || items.find(i => contem(i, p, false)));
    if (!a || !b || a === b) {
        avisar("As duas pontas precisam ser de polígonos, blocos ou pares diferentes do grupo. Indique de novo.", "warning");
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

function alinharNos(dataset, modoPares, indicadas) {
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

    const pontas = acharIndicadas(grupos, indicadas);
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

function alinharPoligonos(dataset, modoPares, indicadas) {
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

    const pontas = acharIndicadas(itens, indicadas);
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
    // Fecha a janela de uma execução anterior deste mesmo script
    if (globalThis.alinharCleanup) {
        try { globalThis.alinharCleanup(); } catch(e) {}
    }

    if (!MainApplication.getLayerManager().getEditDataSet()) {
        avisar("Nenhuma camada ativa.", "error");
        return;
    }

    // Grupo guardado enquanto as pontas são clicadas: { dataset, selecao, ways, nodes }
    let grupo = null;
    let pontas = [];
    let encerrado = false;

    const parent = MainApplication.getMainFrame();
    const mapView = MainApplication.getMap().mapView;
    // Janela não modal: o mapa continua livre para indicar as pontas
    const dialog = new JDialog(parent, "Configurações de Alinhamento", false);
    dialog.setDefaultCloseOperation(WindowConstants.DO_NOTHING_ON_CLOSE);
    dialog.setLayout(new BorderLayout());

    const mainPanel = new JPanel(new GridLayout(0, 1));

    const typePanel = new JPanel();
    typePanel.setBorder(BorderFactory.createTitledBorder("Tipo de Alinhamento"));
    const typeGroup = new ButtonGroup();
    const radioNos  = new JRadioButton("Nós", false);
    const radioRets = new JRadioButton("Polígonos", true);
    [radioNos, radioRets].forEach(r => { typeGroup.add(r); typePanel.add(r); });

    const modePanel = new JPanel();
    modePanel.setBorder(BorderFactory.createTitledBorder("Modo"));
    const modeGroup       = new ButtonGroup();
    const radioIndividual = new JRadioButton("Individual", true);
    const radioPares      = new JRadioButton("Pares", false);
    [radioIndividual, radioPares].forEach(r => { modeGroup.add(r); modePanel.add(r); });

    const endsPanel = new JPanel();
    endsPanel.setBorder(BorderFactory.createTitledBorder("Pontas da fila (ficam paradas)"));
    const endsGroup = new ButtonGroup();
    const radioAuto = new JRadioButton("Automático", true);
    const radioMapa = new JRadioButton("Indicar no mapa", false);
    radioMapa.setToolTipText("Com o grupo já selecionado, clique só nas duas pontas da fila");
    [radioAuto, radioMapa].forEach(r => { endsGroup.add(r); endsPanel.add(r); });

    // Linha de instrução: só a altura do texto, com largura para a frase mais longa
    const INSTRUCOES = [
        "Clique na 1ª ponta da fila.",
        "Agora clique na 2ª ponta.",
        "Pontas marcadas. Clique em Aceitar."
    ];
    const estado = new JLabel(INSTRUCOES[2], SwingConstants.CENTER);
    estado.setPreferredSize(new Dimension(estado.getPreferredSize().width + 16, estado.getPreferredSize().height));
    estado.setText(" ");

    mainPanel.add(typePanel);
    mainPanel.add(modePanel);
    mainPanel.add(endsPanel);

    const buttonPanel = new JPanel();
    const southPanel = new JPanel(new BorderLayout());
    const okBtn     = new JButton("Aceitar",  ImageProvider.get("ok", ImageSizes.SMALLICON));
    const cancelBtn = new JButton("Cancelar", ImageProvider.get("cancel", ImageSizes.SMALLICON));
    [okBtn, cancelBtn].forEach(b => b.setPreferredSize(new Dimension(b.getPreferredSize().width, 30)));
    buttonPanel.add(okBtn);
    buttonPanel.add(cancelBtn);

    dialog.add(mainPanel, BorderLayout.CENTER);
    southPanel.add(estado, BorderLayout.NORTH);
    southPanel.add(buttonPanel, BorderLayout.CENTER);
    dialog.add(southPanel, BorderLayout.SOUTH);

    // --- Indicar as pontas no mapa ---

    const vivo = p => !p.isDeleted() && p.getDataSet() !== null;

    function atualizar() {
        estado.setText(grupo ? INSTRUCOES[pontas.length] : " ");
        mapView.repaint();
    }

    function restaurarSelecao() {
        if (!grupo) return;
        const lista = new ArrayList();
        grupo.selecao.filter(vivo).forEach(p => lista.add(p));
        grupo.dataset.setSelected(lista);
    }

    function comecarIndicacao() {
        if (grupo) return;
        const ds = MainApplication.getLayerManager().getEditDataSet();
        const selecao = ds ? Array.from(ds.getSelected()) : [];
        if (selecao.length < 3) {
            avisar("Selecione primeiro o grupo inteiro e depois escolha \"Indicar no mapa\".", "information");
            radioAuto.setSelected(true);
            return;
        }
        grupo = {
            dataset: ds, selecao,
            ways: selecao.filter(p => p instanceof Way),
            nodes: selecao.filter(p => p instanceof Node)
        };
        pontas = [];
        MainApplication.getMap().selectSelectTool(false);
        ds.clearSelection(); // o grupo continua contornado no mapa
        atualizar();
    }

    function pararIndicacao(restaurar) {
        if (!grupo) return;
        if (restaurar) restaurarSelecao();
        grupo = null;
        pontas = [];
        atualizar();
    }

    // Polígono ou nó do grupo no ponto clicado: vale em qualquer parte do polígono
    // (o menor, se houver um dentro do outro) ou a até 12 pixels do nó ou da linha
    function itemEm(x, y) {
        let melhor = null, menor = Infinity;
        grupo.ways.filter(vivo).forEach(w => {
            const forma = formaNaTela(w, mapView);
            if (!w.isClosed() || !forma.contains(x, y)) return;
            const b = forma.getBounds2D(), area = b.getWidth() * b.getHeight();
            if (area < menor) { menor = area; melhor = w; }
        });
        if (melhor) return melhor;
        menor = 12;
        grupo.ways.filter(vivo).forEach(w => {
            const pts = Array.from(w.getNodes()).map(n => mapView.getPoint2D(n));
            for (let i = 0; i + 1 < pts.length; i++) {
                const d = Line2D.ptSegDist(pts[i].getX(), pts[i].getY(), pts[i + 1].getX(), pts[i + 1].getY(), x, y);
                if (d < menor) { menor = d; melhor = w; }
            }
        });
        grupo.nodes.filter(vivo).forEach(n => {
            const d = mapView.getPoint2D(n).distance(x, y);
            if (d < menor) { menor = d; melhor = n; }
        });
        if (melhor || !grupo.nodes.length) return melhor;
        // Grupo de nós: também vale clicar dentro do polígono a que eles pertencem
        menor = Infinity;
        grupo.nodes.filter(vivo).forEach(n => {
            const w = encontrarPoligonoPai(n);
            if (!w) return;
            const forma = formaNaTela(w, mapView);
            if (!forma.contains(x, y)) return;
            const b = forma.getBounds2D(), area = b.getWidth() * b.getHeight();
            if (area < menor) { menor = area; melhor = w; }
        });
        return melhor;
    }

    function formaNaTela(way, mv) {
        const forma = new Path2D();
        Array.from(way.getNodes()).forEach((n, i) => {
            const q = mv.getPoint2D(n);
            if (i === 0) forma.moveTo(q.getX(), q.getY()); else forma.lineTo(q.getX(), q.getY());
        });
        return forma;
    }

    let apertou = null;

    function aoApertar(e) {
        apertou = !encerrado && grupo && e.getButton() === 1 ? [e.getX(), e.getY()] : null;
    }

    function aoSoltar(e) {
        if (encerrado || !grupo || !apertou || e.getButton() !== 1) return;
        const arrastou = Math.hypot(e.getX() - apertou[0], e.getY() - apertou[1]) > 5;
        apertou = null;
        if (arrastou || MainApplication.getLayerManager().getEditDataSet() !== grupo.dataset) return;
        const p = itemEm(e.getX(), e.getY());
        if (!p || e.getClickCount() > 1) return;
        if (pontas.some(q => q.equals(p))) pontas = pontas.filter(q => !q.equals(p)); // clicar de novo desmarca
        else pontas = pontas.slice(0, 1).concat([p]); // com as duas marcadas, troca a segunda
        atualizar();
    }

    function desenhar(g, mv) {
        if (encerrado || !grupo || MainApplication.getLayerManager().getEditDataSet() !== grupo.dataset) return;
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        const contorno = (p, cor, largura) => {
            g.setColor(cor);
            g.setStroke(new BasicStroke(largura));
            if (p instanceof Way) {
                g.draw(formaNaTela(p, mv));
            } else {
                const q = mv.getPoint2D(p);
                g.draw(new Ellipse2D(q.getX() - 6, q.getY() - 6, 12, 12));
            }
        };
        grupo.selecao.filter(vivo).forEach(p => contorno(p, new Color(0, 110, 255), 2));
        g.setFont(new Font("SansSerif", Font.BOLD, 14));
        pontas.forEach((p, i) => {
            if (!vivo(p)) return;
            const cor = new Color(217, 45, 32);
            contorno(p, cor, 4);
            const c = mv.getPoint2D(p instanceof Way ? centroDasWays([p]) : p.getEastNorth());
            g.fill(new Ellipse2D(c.getX() - 11, c.getY() - 11, 22, 22));
            g.setColor(Color.WHITE);
            g.drawString(String(i + 1), Math.round(c.getX()) - 4, Math.round(c.getY()) + 5);
        });
    }

    const pintor = new MapViewPaintable({ paint: function(g, mv, bounds) { desenhar(g.create(), mv); } });
    const ouveMouse = new MouseAdapter({
        mousePressed: function(e) { aoApertar(e); },
        mouseReleased: function(e) { aoSoltar(e); }
    });
    const ouveCamada = new LayerListener({ activeOrEditLayerChanged: function(e) {
        if (encerrado || !grupo || MainApplication.getLayerManager().getEditDataSet() === grupo.dataset) return;
        pararIndicacao(true);
        radioAuto.setSelected(true);
    } });

    function encerrar() {
        if (encerrado) return;
        encerrado = true;
        try { restaurarSelecao(); } catch(e) {}
        grupo = null;
        try { mapView.removeMouseListener(ouveMouse); } catch(e) {}
        try { MainApplication.getLayerManager().removeActiveLayerChangeListener(ouveCamada); } catch(e) {}
        try { mapView.removeTemporaryLayer(pintor); mapView.repaint(); } catch(e) {}
        // Sem os ouvintes antes do dispose: o "janela fechada" chega depois e, com o contexto
        // do plugin já cancelado, derrubaria o JOSM
        try { Array.from(dialog.getWindowListeners()).forEach(o => dialog.removeWindowListener(o)); } catch(e) {}
        try { dialog.dispose(); } catch(e) {}
        if (globalThis.alinharCleanup === encerrar) globalThis.alinharCleanup = null;
    }

    function aceitar() {
        const dataset = grupo ? grupo.dataset : MainApplication.getLayerManager().getEditDataSet();
        if (!dataset) {
            avisar("Nenhuma camada ativa.", "error");
            return;
        }
        let indicadas;
        if (grupo) {
            indicadas = pontas.filter(vivo);
            if (indicadas.length < 2) {
                avisar("Clique nas duas pontas da fila antes de aceitar.", "information");
                return;
            }
        }
        const modoPares = radioPares.isSelected();
        const alinhar = radioNos.isSelected() ? alinharNos : alinharPoligonos;
        encerrar(); // devolve a seleção do grupo
        alinhar(dataset, modoPares, indicadas);
    }

    radioMapa.addActionListener(function(e) { comecarIndicacao(); });
    radioAuto.addActionListener(function(e) { pararIndicacao(true); });
    okBtn.addActionListener(function(e) { aceitar(); });
    cancelBtn.addActionListener(function(e) {
        encerrar();
        avisar("Operação cancelada.", "warning");
    });
    dialog.addWindowListener(new WindowAdapter({ windowClosing: function(e) { encerrar(); } }));

    mapView.addTemporaryLayer(pintor);
    mapView.addMouseListener(ouveMouse);
    MainApplication.getLayerManager().addActiveLayerChangeListener(ouveCamada);
    globalThis.alinharCleanup = encerrar;
    // "Reset context" do plugin: fecha a janela e solta os ouvintes antes de o contexto morrer
    if (typeof __josmContextResetHooks__ !== "undefined") __josmContextResetHooks__.register(encerrar);
    if (typeof josmContextResetHooks !== "undefined") josmContextResetHooks.register(encerrar);

    dialog.pack();
    dialog.setResizable(false);
    // No canto superior direito do mapa, para não cobrir as casas
    const canto = mapView.getLocationOnScreen();
    dialog.setLocation(canto.x + Math.max(0, mapView.getWidth() - dialog.getWidth() - 20), canto.y + 20);
    dialog.setVisible(true);
}

main();
