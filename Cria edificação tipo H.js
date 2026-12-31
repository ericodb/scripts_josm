"use strict";

// IMPORTS
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const Node            = Java.type("org.openstreetmap.josm.data.osm.Node");
const Way             = Java.type("org.openstreetmap.josm.data.osm.Way");
const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const AddCommand      = Java.type("org.openstreetmap.josm.command.AddCommand");
const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
const DeleteCommand   = Java.type("org.openstreetmap.josm.command.DeleteCommand");
const LatLon          = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");

const ImageProvider   = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes      = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");

const JDialog         = Java.type("javax.swing.JDialog");
const JPanel          = Java.type("javax.swing.JPanel");
const JLabel          = Java.type("javax.swing.JLabel");
const JButton         = Java.type("javax.swing.JButton");
const BoxLayout       = Java.type("javax.swing.BoxLayout");
const Box             = Java.type("javax.swing.Box");
const UIManager       = Java.type("javax.swing.UIManager");
const SwingUtilities  = Java.type("javax.swing.SwingUtilities");
const JRadioButton    = Java.type("javax.swing.JRadioButton");
const JCheckBox       = Java.type("javax.swing.JCheckBox");
const JComboBox       = Java.type("javax.swing.JComboBox");
const JSpinner        = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
const ButtonGroup     = Java.type("javax.swing.ButtonGroup");
const BorderFactory   = Java.type("javax.swing.BorderFactory");
const TitledBorder    = Java.type("javax.swing.border.TitledBorder");
const WindowAdapter   = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const ActionListener  = Java.extend(Java.type("java.awt.event.ActionListener"));
const ChangeListener  = Java.extend(Java.type("javax.swing.event.ChangeListener"));
const MouseAdapter    = Java.extend(Java.type("java.awt.event.MouseAdapter"));
const MapViewPaintable = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable"));
const Path2D          = Java.type("java.awt.geom.Path2D$Double");
const BasicStroke     = Java.type("java.awt.BasicStroke");
const RenderingHints  = Java.type("java.awt.RenderingHints");
const Dimension       = Java.type("java.awt.Dimension");
const Insets          = Java.type("java.awt.Insets");
const FlowLayout      = Java.type("java.awt.FlowLayout");
const BorderLayout    = Java.type("java.awt.BorderLayout");
const ArrayList       = Java.type("java.util.ArrayList");
const Color           = Java.type("java.awt.Color");

// FAXINA PRÉVIA DE INSTÂNCIAS ANTERIORES
if (globalThis.__scriptCleanup__) {
    try { globalThis.__scriptCleanup__(); } catch(e) {}
}
if (globalThis.scriptCleanup) {
    try { globalThis.scriptCleanup(); } catch(e) {}
}

// ESTADO GLOBAL
var state = {
    polyWidth: 0, polyHeight: 0,
    cavityXWidth: 0, cavityYWidth: 0,
    // Profundidades: direita e cima; as com 2, esquerda e baixo (iguais, se não separadas)
    cavityXDepth: 0, cavityYDepth: 0,
    cavityXDepth2: 0, cavityYDepth2: 0,
    separarX: false, separarY: false,
    dirXOut: false, dirYOut: false,
    cavityMode: 0,
    // Espelho: blocos em fila, encostados e com os nós da junção compartilhados
    blocos: 1, lado: 0, cavidadeJuncao: true, dividir: false,
    layer: null, poly: null, nosOriginais: [], ways: [],
    destaque: null, mapView: null,
    previewCmd: null, centerLatLon: null, anglePoly: 0,
    labels: {}, btns: {}, defaults: {},
    m_per_deg_lat: 111319.492, m_per_deg_lon: 0
};

const MEDIDAS    = ["polyWidth", "polyHeight", "cavityXWidth", "cavityYWidth", "cavityXDepth", "cavityYDepth", "cavityXDepth2", "cavityYDepth2"];
const OPCOES     = ["cavityMode", "dirXOut", "dirYOut", "blocos", "lado", "cavidadeJuncao", "dividir", "separarX", "separarY"];
const MEDIDA_MIN = 0.1;    // m
const FOLGA      = 0.1;    // m, sobra mínima de parede ao ajustar as cavidades
const TOL_NO     = 0.05;   // m, distância para reaproveitar um nó original
const LADOS      = ["Direita", "Esquerda", "Cima", "Baixo"];

// Identificam um único objeto: não são copiadas para os blocos espelhados
const TAGS_UNICAS = ["name", "ref", "addr:housename", "wikidata", "wikipedia"];

// FUNÇÕES AUXILIARES
function avisar(linhas, icone) {
    var html = linhas.map(function(l) { return l.replace(/ /g, "&nbsp;"); }).join("<br>");
    var rotulo = new JLabel("<html>" + html + "</html>");
    rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
    rotulo.setForeground(Color.BLACK);
    var aviso = new Notification();
    aviso.setContent(rotulo);
    aviso.setIcon(UIManager.getIcon("OptionPane." + icone)).show();
}

function temCavidadeX(mode) { return mode === 0 || mode === 1; }   // direita/esquerda
function temCavidadeY(mode) { return mode === 0 || mode === 2; }   // cima/baixo
function espelhoHorizontal() { return state.lado < 2; }

function getMetricConversion(lat) {
    var lat_rad = (Math.PI / 180) * lat;
    return state.m_per_deg_lat * Math.cos(lat_rad);
}

function rotatePoint(x, y, angle) {
    return {
        x: x * Math.cos(angle) - y * Math.sin(angle),
        y: x * Math.sin(angle) + y * Math.cos(angle)
    };
}

// As cavidades de dentro se cruzariam no canto do polígono?
function cavidadesSeCruzam(m) {
    return state.cavityMode === 0 && !state.dirXOut && !state.dirYOut &&
        m.cavityXWidth / 2 - (m.polyWidth  / 2 - Math.max(m.cavityXDepth, m.cavityXDepth2)) > -0.02 &&
        m.cavityYWidth / 2 - (m.polyHeight / 2 - Math.max(m.cavityYDepth, m.cavityYDepth2)) > -0.02;
}

function validarGeometria(m) {
    var erros = [];
    var f = function(v) { return v.toFixed(2) + " m"; };
    if (MEDIDAS.some(function(k) { return !(m[k] >= MEDIDA_MIN - 1e-9); })) {
        erros.push("Medida menor que " + f(MEDIDA_MIN) + ".");
    }
    if (temCavidadeY(state.cavityMode)) {
        if (m.cavityXWidth >= m.polyWidth) erros.push("Largura da cavidade X (" + f(m.cavityXWidth) + ") não cabe na largura total (" + f(m.polyWidth) + ").");
        if (!state.dirYOut && m.cavityYDepth + m.cavityYDepth2 >= m.polyHeight) erros.push("As profundidades de cima e de baixo somam " + f(m.cavityYDepth + m.cavityYDepth2) + " e a altura é " + f(m.polyHeight) + ".");
    }
    if (temCavidadeX(state.cavityMode)) {
        if (m.cavityYWidth >= m.polyHeight) erros.push("Largura da cavidade Y (" + f(m.cavityYWidth) + ") não cabe na altura total (" + f(m.polyHeight) + ").");
        if (!state.dirXOut && m.cavityXDepth + m.cavityXDepth2 >= m.polyWidth) erros.push("As profundidades da direita e da esquerda somam " + f(m.cavityXDepth + m.cavityXDepth2) + " e a largura é " + f(m.polyWidth) + ".");
    }
    if (erros.length === 0 && cavidadesSeCruzam(m)) erros.push("As cavidades se cruzariam nos cantos.");
    return erros;
}

// Reduz por igual as duas profundidades opostas, se juntas não couberem
function caberProfundidades(k, total) {
    var fator = (total - 2 * FOLGA) / (state[k] + state[k + "2"]);
    if (fator < 1) { state[k] *= fator; state[k + "2"] *= fator; }
}

// Sem profundidades separadas, os dois lados opostos têm a mesma medida
function igualarProfundidades() {
    if (!state.separarX) state.cavityXDepth2 = state.cavityXDepth;
    if (!state.separarY) state.cavityYDepth2 = state.cavityYDepth;
}

// Reduz as cavidades que deixaram de caber (troca de modo, direção ou nº de blocos)
function ajustarCavidades() {
    if (temCavidadeY(state.cavityMode)) {
        state.cavityXWidth = Math.min(state.cavityXWidth, state.polyWidth - FOLGA);
        if (!state.dirYOut) caberProfundidades("cavityYDepth", state.polyHeight);
    }
    if (temCavidadeX(state.cavityMode)) {
        state.cavityYWidth = Math.min(state.cavityYWidth, state.polyHeight - FOLGA);
        if (!state.dirXOut) caberProfundidades("cavityXDepth", state.polyWidth);
    }
    if (cavidadesSeCruzam(state)) {
        var largura = state.polyWidth - 2 * Math.max(state.cavityXDepth, state.cavityXDepth2) - FOLGA;
        if (largura >= MEDIDA_MIN) {
            state.cavityXWidth = largura;
        } else {
            // Cavidade lateral passa do meio: quem recua são as de cima e de baixo
            var fundo = (state.polyHeight - state.cavityYWidth - FOLGA) / 2;
            state.cavityYDepth  = Math.min(state.cavityYDepth,  fundo);
            state.cavityYDepth2 = Math.min(state.cavityYDepth2, fundo);
        }
    }
}

// Mede de novo o bloco a partir do polígono desenhado, mantendo a proporção das cavidades
function redividir() {
    var n = state.dividir ? state.blocos : 1;
    var w = state.defaults.polyWidth  / (espelhoHorizontal() ? n : 1);
    var h = state.defaults.polyHeight / (espelhoHorizontal() ? 1 : n);
    var fx = w / state.polyWidth, fy = h / state.polyHeight;
    state.polyWidth  = w; state.cavityXWidth *= fx; state.cavityXDepth *= fx; state.cavityXDepth2 *= fx;
    state.polyHeight = h; state.cavityYWidth *= fy; state.cavityYDepth *= fy; state.cavityYDepth2 *= fy;
}

// fundos: profundidade em cada lado (0 cima, 1 esquerda, 2 baixo, 3 direita)
function generateGeometry(W, H, CW_X, CW_Y, fundos, mode, outX, outY, semCavidade) {
    var hw = W / 2, hh = H / 2, h_cw_x = CW_X / 2, h_cw_y = CW_Y / 2;
    var basePoints = [{x: hw, y: hh}, {x: -hw, y: hh}, {x: -hw, y: -hh}, {x: hw, y: -hh}];
    var finalPoints = [];

    for (var i = 0; i < 4; i++) {
        var p1 = basePoints[i], p2 = basePoints[(i + 1) % 4];
        finalPoints.push({x: p1.x, y: p1.y, canto: true});
        if (mode === 1 && (i === 0 || i === 2)) continue;
        if (mode === 2 && (i === 1 || i === 3)) continue;
        if (semCavidade[i]) continue;

        if (Math.abs(p1.y - p2.y) < 1e-4) {
            var yEdge = p1.y, xMid = (p1.x + p2.x) / 2;
            var inwardDir = (yEdge > 0) ? -1 : 1;
            if (outY) inwardDir *= -1;
            var yD = yEdge + (fundos[i] * inwardDir);
            if (i === 0) {
                finalPoints.push({x: xMid + h_cw_x, y: yEdge}, {x: xMid + h_cw_x, y: yD}, {x: xMid - h_cw_x, y: yD}, {x: xMid - h_cw_x, y: yEdge});
            } else {
                finalPoints.push({x: xMid - h_cw_x, y: yEdge}, {x: xMid - h_cw_x, y: yD}, {x: xMid + h_cw_x, y: yD}, {x: xMid + h_cw_x, y: yEdge});
            }
        } else {
            var xEdge = p1.x, yMid = (p1.y + p2.y) / 2;
            var inwardDir = (xEdge > 0) ? -1 : 1;
            if (outX) inwardDir *= -1;
            var xD = xEdge + (fundos[i] * inwardDir);
            if (i === 1) {
                finalPoints.push({x: xEdge, y: yMid + h_cw_y}, {x: xD, y: yMid + h_cw_y}, {x: xD, y: yMid - h_cw_y}, {x: xEdge, y: yMid - h_cw_y});
            } else {
                finalPoints.push({x: xEdge, y: yMid - h_cw_y}, {x: xD, y: yMid - h_cw_y}, {x: xD, y: yMid + h_cw_y}, {x: xEdge, y: yMid + h_cw_y});
            }
        }
    }
    return finalPoints;
}

// Lado do bloco que encosta no seguinte, na ordem de generateGeometry:
// 0 cima, 1 esquerda, 2 baixo, 3 direita
function ladoDaJuncao() { return [3, 1, 0, 2][state.lado]; }

function paraLatLon(p) {
    var rot = rotatePoint(p.x, p.y, state.anglePoly);
    return new LatLon(
        state.centerLatLon.lat() + rot.y / state.m_per_deg_lat,
        state.centerLatLon.lon() + rot.x / state.m_per_deg_lon);
}

// Lado do primeiro bloco que corresponde ao lado i do bloco b: um sim, um não é espelhado
function ladoOriginal(b, i) {
    var troca = b % 2 === 1 && (i % 2 === 1) === espelhoHorizontal();
    return troca ? (i + 2) % 4 : i;
}

// Contorno de cada bloco, em metros a partir do centro do polígono original.
// Cada bloco é o espelho do anterior pela parede comum.
function gerarBlocos() {
    var horizontal = espelhoHorizontal();
    var sentido = (state.lado === 0 || state.lado === 2) ? 1 : -1;
    var frente = ladoDaJuncao();
    var medidas = [state.cavityYDepth, state.cavityXDepth2, state.cavityYDepth2, state.cavityXDepth];
    // Cavidade para fora: os blocos se encostam pelas saliências
    var saliente = state.cavidadeJuncao && (horizontal
        ? temCavidadeX(state.cavityMode) && state.dirXOut
        : temCavidadeY(state.cavityMode) && state.dirYOut);

    var posicoes = [0];
    for (var b = 1; b < state.blocos; b++) {
        posicoes.push(posicoes[b - 1] + (horizontal ? state.polyWidth : state.polyHeight) +
            (saliente ? 2 * medidas[ladoOriginal(b - 1, frente)] : 0));
    }
    var inicio = state.dividir ? posicoes[state.blocos - 1] / 2 : 0;

    return posicoes.map(function(pos, b) {
        var semCavidade = [false, false, false, false];
        if (!state.cavidadeJuncao) {
            if (b < state.blocos - 1) semCavidade[frente] = true;
            if (b > 0) semCavidade[(frente + 2) % 4] = true;
        }
        var fundos = [0, 1, 2, 3].map(function(i) { return medidas[ladoOriginal(b, i)]; });
        var desloc = (pos - inicio) * sentido;
        return generateGeometry(
            state.polyWidth, state.polyHeight,
            state.cavityXWidth, state.cavityYWidth, fundos,
            state.cavityMode, state.dirXOut, state.dirYOut, semCavidade
        ).map(function(p) {
            return { x: p.x + (horizontal ? desloc : 0), y: p.y + (horizontal ? 0 : desloc), canto: p.canto === true };
        });
    });
}

// Desfaz a prévia só quando ela é o último comando, para nunca desfazer uma edição do usuário
function retirarPreview() {
    if (!state.previewCmd) return true;
    var cmds = UndoRedoHandler.getInstance().getUndoCommands();
    if (!cmds.contains(state.previewCmd)) {
        state.previewCmd = null;   // o usuário já desfez com Ctrl+Z
        return true;
    }
    if (!cmds.get(cmds.size() - 1).equals(state.previewCmd)) return false;
    UndoRedoHandler.getInstance().undo();
    state.previewCmd = null;
    return true;
}

function desenharPreview() {
    if (!MainApplication.getLayerManager().containsLayer(state.layer)) {
        avisar(["A camada do polígono foi fechada."], "warningIcon");
        return false;
    }
    if (!retirarPreview()) {
        avisar(["Há edições feitas depois da edificação.", "Desfaça-as (Ctrl+Z) para continuar ajustando."], "warningIcon");
        return false;
    }
    if (!state.poly.isUsable()) {
        avisar(["O polígono original não existe mais."], "warningIcon");
        return false;
    }

    try {
        var ds = state.layer.data;
        var cmds = new ArrayList(), pontos = [], usados = [];

        // Pontos iguais viram um único nó: é o que liga os blocos vizinhos
        var obterNo = function(p) {
            for (var i = 0; i < pontos.length; i++) {
                if (Math.hypot(pontos[i].x - p.x, pontos[i].y - p.y) < 1e-4) return pontos[i].no;
            }
            var pos = paraLatLon(p), lon = pos.lon(), lat = pos.lat();
            if (isNaN(lat) || isNaN(lon)) throw "Coordenada inválida";

            // Canto que não saiu do lugar: mantém o nó original (e a ligação com os vizinhos)
            var no = state.nosOriginais.find(function(n) {
                return usados.indexOf(n) < 0 && Math.hypot(
                    (n.lon() - lon) * state.m_per_deg_lon,
                    (n.lat() - lat) * state.m_per_deg_lat) < TOL_NO;
            });
            if (no) {
                usados.push(no);
            } else {
                no = new Node(pos);
                cmds.add(new AddCommand(ds, no));
            }
            pontos.push({ x: p.x, y: p.y, no: no });
            return no;
        };

        var ways = [];
        gerarBlocos().forEach(function(contorno, b) {
            var nodes = new ArrayList();
            contorno.forEach(function(p) { nodes.add(obterNo(p)); });
            nodes.add(nodes.get(0));
            if (b === 0) {
                // O primeiro bloco é o próprio polígono: mantém histórico, etiquetas e relações
                cmds.add(new ChangeNodesCommand(state.poly, nodes));
                ways.push(state.poly);
                return;
            }
            var way = new Way();
            way.setNodes(nodes);
            var it = state.poly.getKeys().entrySet().iterator();
            while (it.hasNext()) {
                var e = it.next();
                if (TAGS_UNICAS.indexOf(String(e.getKey())) < 0) way.put(e.getKey(), e.getValue());
            }
            cmds.add(new AddCommand(ds, way));
            ways.push(way);
        });

        // Sobras: só nós sem etiquetas e que ninguém mais usa
        var sobras = new ArrayList();
        state.nosOriginais.forEach(function(n) {
            if (usados.indexOf(n) < 0 && !n.isTagged() && n.getReferrers().size() === 1) sobras.add(n);
        });
        if (!sobras.isEmpty()) cmds.add(new DeleteCommand(sobras));

        var cmd = new SequenceCommand("Edificação tipo H", cmds);
        UndoRedoHandler.getInstance().add(cmd);
        state.previewCmd = cmd;
        state.ways = ways;
        state.layer.invalidate();
        return true;
    } catch (e) {
        java.lang.System.err.println("Erro no preview: " + e);
        avisar(["Erro na geometria."], "errorIcon");
        return false;
    }
}

// Muda uma opção e adapta as medidas a ela
function mudarOpcao(prop, valor) {
    state[prop] = valor;
    igualarProfundidades();
    if (prop === "dividir" || (state.dividir && (prop === "blocos" || prop === "lado"))) redividir();
    ajustarCavidades();
}

// ── Destaque no mapa: o que o controle sob o mouse altera ──

// Linhas do contorno atual que o destaque "tipo" acende
function linhasDoDestaque(tipo) {
    var linhas = [], blocos = gerarBlocos(), frente = ladoDaJuncao();
    blocos.forEach(function(contorno, b) {
        if (tipo === "ultimoBloco" && b < blocos.length - 1) return;
        var lado = -1, lados = [];
        contorno.forEach(function(p) {
            if (p.canto) lados[++lado] = [];
            lados[lado].push(p);
        });
        lados.forEach(function(pts, i) {
            var parede = pts.concat([lados[(i + 1) % 4][0]]);
            var cav = pts.slice(1);              // vazio quando o lado não tem cavidade
            var lateral = i % 2 === 1;           // esquerda ou direita
            var temCav = cav.length === 4;
            switch (tipo) {
                case "ultimoBloco":
                case "contorno":     linhas.push(parede); break;
                case "polyWidth":    if (lateral)  linhas.push(parede); break;
                case "polyHeight":   if (!lateral) linhas.push(parede); break;
                case "juncao":
                    if ((i === frente && b < blocos.length - 1) || (i === (frente + 2) % 4 && b > 0)) linhas.push(parede);
                    break;
                case "cavidades":    if (temCav) linhas.push(cav); break;
                case "cavidadesX":   if (temCav && lateral)  linhas.push(cav); break;
                case "cavidadesY":   if (temCav && !lateral) linhas.push(cav); break;
                case "cavityYWidth": if (temCav && lateral)  linhas.push([cav[0], cav[1]], [cav[2], cav[3]]); break;
                case "cavityXWidth": if (temCav && !lateral) linhas.push([cav[0], cav[1]], [cav[2], cav[3]]); break;
                case "cavityXDepth":
                case "cavityXDepth2":
                    if (temCav && lateral && (!state.separarX || ladoOriginal(b, i) === (tipo === "cavityXDepth" ? 3 : 1))) linhas.push([cav[1], cav[2]]);
                    break;
                case "cavityYDepth":
                case "cavityYDepth2":
                    if (temCav && !lateral && (!state.separarY || ladoOriginal(b, i) === (tipo === "cavityYDepth" ? 0 : 2))) linhas.push([cav[1], cav[2]]);
                    break;
            }
        });
    });
    return linhas;
}

// Como ficaria depois do clique: calcula com a mudança e devolve o estado como estava
function linhasDepois(previa) {
    var antes = {};
    MEDIDAS.concat(OPCOES).forEach(function(k) { antes[k] = state[k]; });
    try {
        if (previa.mudanca() === false) return [];
        return validarGeometria(state).length > 0 ? [] : linhasDoDestaque(previa.tipo);
    } finally {
        Object.assign(state, antes);
    }
}

function pintarDestaque(g0, mv) {
    if (!state.destaque) return;
    var g = g0.create();
    try {
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        var caminho = function(linhas) {
            var path = new Path2D();
            linhas.forEach(function(pts) {
                pts.forEach(function(p, i) {
                    var t = mv.getPoint2D(paraLatLon(p));
                    if (i === 0) path.moveTo(t.getX(), t.getY()); else path.lineTo(t.getX(), t.getY());
                });
            });
            return path;
        };
        var tracar = function(path, cor, largura, tracejado) {
            g.setColor(cor);
            g.setStroke(tracejado
                ? new BasicStroke(largura, BasicStroke.CAP_BUTT, BasicStroke.JOIN_ROUND, 10, [8, 5], 0)
                : new BasicStroke(largura, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            g.draw(path);
        };

        var tipo = state.destaque.tipo, previa = state.destaque.previa;
        var agora = linhasDoDestaque(tipo);
        var brilho = caminho(agora);
        if (tipo.indexOf("cavidades") === 0) {
            g.setColor(new Color(0, 230, 255, 70));
            g.fill(brilho);
        }
        [[16, 45], [11, 70], [7, 110]].forEach(function(c) {
            tracar(brilho, new Color(0, 230, 255, c[1]), c[0], false);
        });
        tracar(brilho, new Color(225, 255, 255), 2.5, false);

        // Tracejado: a nova posição, se o clique mudar alguma coisa
        var depois = previa ? linhasDepois(previa) : [];
        if (JSON.stringify(depois) !== JSON.stringify(agora)) {
            var futuro = caminho(depois);
            tracar(futuro, new Color(0, 0, 0, 150), 4.5, false);
            tracar(futuro, new Color(255, 200, 0), 2.5, true);
        }
    } catch (e) {
        java.lang.System.err.println("Erro no destaque: " + e);
    } finally {
        g.dispose();
    }
}

function destacar(destaque) {
    if (state.destaque === destaque) return;
    state.destaque = destaque;
    if (state.mapView) state.mapView.repaint();
}

function girar90(sinal) {
    state.anglePoly += sinal * Math.PI / 2;
    var w = state.polyWidth;
    state.polyWidth = state.polyHeight;
    state.polyHeight = w;
}

// FUNÇÃO PRINCIPAL
function main() {
    var layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer) {
        new Notification("Nenhuma camada de edição ativa.").setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    var sel = layer.data.getSelectedWays().iterator();
    if (!sel.hasNext()) {
        new Notification("Selecione um polígono.").setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    var poly = sel.next();
    if (!poly.isClosed() || poly.getNodesCount() < 5) {
        new Notification("Selecione um polígono fechado com 4 nós ou mais.").setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    var ns = poly.getNodes();

    var c1 = ns.get(0).getCoor();
    var c2 = ns.get(1).getCoor();
    var c3 = ns.get(2).getCoor();

    state.m_per_deg_lon = getMetricConversion((c1.lat() + c2.lat()) / 2.0);

    var dx1 = (c2.lon() - c1.lon()) * state.m_per_deg_lon;
    var dy1 = (c2.lat() - c1.lat()) * state.m_per_deg_lat;
    state.polyWidth = Math.hypot(dx1, dy1);

    var dx2 = (c3.lon() - c2.lon()) * state.m_per_deg_lon;
    var dy2 = (c3.lat() - c2.lat()) * state.m_per_deg_lat;
    state.polyHeight = Math.hypot(dx2, dy2);

    var sumLat = 0, sumLon = 0, count = ns.size() - 1;
    for (var i = 0; i < count; i++) {
        sumLat += ns.get(i).getCoor().lat();
        sumLon += ns.get(i).getCoor().lon();
        state.nosOriginais.push(ns.get(i));
    }
    state.centerLatLon = new LatLon(sumLat / count, sumLon / count);
    state.anglePoly = Math.atan2(dy1, dx1);

    // Mais de 4 nós: usa o retângulo envolvente, alinhado ao lado mais longo
    if (count > 4) {
        var pts = state.nosOriginais.map(function(n) {
            return { x: (n.lon() - state.centerLatLon.lon()) * state.m_per_deg_lon,
                     y: (n.lat() - state.centerLatLon.lat()) * state.m_per_deg_lat };
        });
        var maior = 0;
        pts.forEach(function(p, i) {
            var q = pts[(i + 1) % count], d = Math.hypot(q.x - p.x, q.y - p.y);
            if (d > maior) { maior = d; state.anglePoly = Math.atan2(q.y - p.y, q.x - p.x); }
        });
        var giradas = pts.map(function(p) { return rotatePoint(p.x, p.y, -state.anglePoly); });
        var xs = giradas.map(function(p) { return p.x; }), ys = giradas.map(function(p) { return p.y; });
        var x0 = Math.min.apply(null, xs), x1 = Math.max.apply(null, xs);
        var y0 = Math.min.apply(null, ys), y1 = Math.max.apply(null, ys);
        state.polyWidth = x1 - x0;
        state.polyHeight = y1 - y0;
        var meio = rotatePoint((x0 + x1) / 2, (y0 + y1) / 2, state.anglePoly);
        state.centerLatLon = new LatLon(
            state.centerLatLon.lat() + meio.y / state.m_per_deg_lat,
            state.centerLatLon.lon() + meio.x / state.m_per_deg_lon);
    }

    if (state.polyWidth < 0.5 || state.polyHeight < 0.5) {
        avisar(["Polígono muito pequeno."], "warningIcon");
        return;
    }

    // "Largura" é sempre o lado mais horizontal na tela, para direita/esquerda/cima/baixo
    // valerem seja qual for o primeiro nó do polígono
    while (state.anglePoly >   Math.PI / 4 + 1e-6) girar90(-1);
    while (state.anglePoly <= -Math.PI / 4 - 1e-6) girar90(1);

    state.defaults = {
        polyWidth:    state.polyWidth,
        polyHeight:   state.polyHeight,
        cavityXWidth: state.polyWidth  / 3,
        cavityYWidth: state.polyHeight / 3,
        cavityXDepth: state.polyWidth  / 10,
        cavityYDepth: state.polyHeight / 10,
        cavityXDepth2: state.polyWidth  / 10,
        cavityYDepth2: state.polyHeight / 10
    };
    Object.assign(state, state.defaults);

    state.layer = layer;
    state.poly = poly;
    if (!desenharPreview()) return;
    layer.data.clearSelection(poly);   // sem o destaque da seleção sobre a prévia

    // ── UI ───────────────────────────────────────
    var dialog = new JDialog(MainApplication.getMainFrame(), "Modulador de Edifício Tipo H", false);
    var mainPanel = new JPanel();
    mainPanel.setLayout(new BoxLayout(mainPanel, BoxLayout.Y_AXIS));
    mainPanel.setBorder(BorderFactory.createEmptyBorder(10, 15, 10, 15));

    var fmt = function(v) { return Number(v).toFixed(2); };

    var updateLabels = function() {
        state.labels.w.setText(  "Largura Total: "       + fmt(state.polyWidth)    + " m  ");
        state.labels.h.setText(  "Altura Total: "        + fmt(state.polyHeight)   + " m  ");
        state.labels.cwx.setText("Largura Cavidade X: "  + fmt(state.cavityXWidth) + " m  ");
        state.labels.cwy.setText("Largura Cavidade Y: "  + fmt(state.cavityYWidth) + " m  ");
        state.labels.dx.setText( (state.separarX ? "Profundidade Direita: " : "Profundidade X: ") + fmt(state.cavityXDepth) + " m  ");
        state.labels.dy.setText( (state.separarY ? "Profundidade Cima: "    : "Profundidade Y: ") + fmt(state.cavityYDepth) + " m  ");
        state.labels.dx2.setText("Profundidade Esquerda: " + fmt(state.cavityXDepth2) + " m  ");
        state.labels.dy2.setText("Profundidade Baixo: "    + fmt(state.cavityYDepth2) + " m  ");
    };

    // Aplica uma mudança; se a geometria ficar inválida, volta tudo como estava
    var aplicar = function(mudanca) {
        var antes = {};
        MEDIDAS.forEach(function(k) { antes[k] = state[k]; });
        mudanca();
        var erros = validarGeometria(state);
        if (erros.length > 0) {
            Object.assign(state, antes);
            avisar(["Limite atingido:"].concat(erros), "warningIcon");
            return;
        }
        updateLabels();
        desenharPreview();
    };

    // Mudança de opção (modo, direção, blocos): as cavidades se adaptam
    var aplicarOpcao = function(prop, valor) {
        var anterior = state[prop];
        if (anterior === valor) return true;
        var antes = {};
        MEDIDAS.forEach(function(k) { antes[k] = state[k]; });
        mudarOpcao(prop, valor);
        var erros = validarGeometria(state);
        if (erros.length > 0) {
            Object.assign(state, antes);
            state[prop] = anterior;
            avisar(["Não cabe neste polígono:"].concat(erros), "warningIcon");
        }
        updateLabels();
        updateEnableStates();
        if (erros.length === 0) desenharPreview();
        return erros.length === 0;
    };

    var icone = function(nome) {
        try { return ImageProvider.get("", nome, ImageSizes.SMALLICON); } catch(e) { return null; }
    };
    var ajustarBotao = function(b) {
        var d = b.getPreferredSize();
        b.setPreferredSize(new Dimension(d.width + 6, Math.max(30, d.height)));
    };

    // Cada controle registra o que acende no mapa; os filhos herdam do painel
    var realces = [];
    var realcar = function(comp, tipo, tipoPrevia, mudanca) {
        realces.push({ comp: comp, destaque: {
            tipo: tipo, previa: mudanca ? { tipo: tipoPrevia, mudanca: mudanca } : null } });
    };
    var ouvintesMouse = [];
    var ligarRealces = function(comp, herdado) {
        var proprio = realces.find(function(r) { return r.comp === comp; });
        var destaque = proprio ? proprio.destaque : herdado;
        if (destaque) {
            var ouvinte = new MouseAdapter({
                mouseEntered: function(_e) { destacar(destaque); },
                mouseExited:  function(_e) { destacar(null); }
            });
            comp.addMouseListener(ouvinte);
            ouvintesMouse.push([comp, ouvinte]);
        }
        var filhos = comp.getComponents ? comp.getComponents() : [];
        for (var i = 0; i < filhos.length; i++) ligarRealces(filhos[i], destaque);
    };

    state.step = 0.5;
    var allStepButtons = [];

    var createControlRow = function(labelKey, stateKey) {
        var somar = function(passo) {
            var novo = state[stateKey] + passo;
            if (passo < 0) novo = Math.min(state[stateKey], Math.max(MEDIDA_MIN, novo));
            state[stateKey] = novo;
            igualarProfundidades();
        };
        var p = new JPanel(new BorderLayout());
        state.labels[labelKey] = new JLabel();
        var bPanel = new JPanel(new FlowLayout(FlowLayout.RIGHT, 4, 0));

        var btnMinus = new JButton("-" + state.step.toFixed(1));
        btnMinus.setMargin(new Insets(2, 4, 2, 4));
        btnMinus.setPreferredSize(new Dimension(58, 26));
        btnMinus.addActionListener(new ActionListener({
            actionPerformed: function() {
                if (state[stateKey] > MEDIDA_MIN) aplicar(function() { somar(-state.step); });
            }
        }));

        var btnPlus = new JButton("+" + state.step.toFixed(1));
        btnPlus.setMargin(new Insets(2, 4, 2, 4));
        btnPlus.setPreferredSize(new Dimension(58, 26));
        btnPlus.addActionListener(new ActionListener({
            actionPerformed: function() {
                aplicar(function() { somar(state.step); });
            }
        }));

        realcar(p, stateKey);
        realcar(btnMinus, stateKey, stateKey, function() { somar(-state.step); });
        realcar(btnPlus, stateKey, stateKey, function() { somar(state.step); });

        bPanel.add(btnMinus);
        bPanel.add(btnPlus);
        allStepButtons.push({ minus: btnMinus, plus: btnPlus });

        p.add(state.labels[labelKey], BorderLayout.WEST);
        p.add(Box.createHorizontalStrut(30), BorderLayout.CENTER);
        p.add(bPanel, BorderLayout.EAST);
        p.setBorder(BorderFactory.createEmptyBorder(2, 0, 2, 0));
        return p;
    };

    var updateStepButtons = function() {
        allStepButtons.forEach(function(pair) {
            pair.minus.setText("-" + state.step.toFixed(1));
            pair.plus.setText( "+" + state.step.toFixed(1));
        });
    };

    var pStep = new JPanel();
    pStep.setLayout(new BoxLayout(pStep, BoxLayout.Y_AXIS));
    pStep.setBorder(BorderFactory.createTitledBorder("Passo"));
    var groupStep = new ButtonGroup();
    [{ label: "0,1 m", val: 0.1 }, { label: "0,5 m", val: 0.5 }, { label: "1,0 m", val: 1.0 }].forEach(function(opt, i) {
        var rb = new JRadioButton(opt.label, i === 1);
        rb.addActionListener(new ActionListener({
            actionPerformed: function() {
                state.step = opt.val;
                updateStepButtons();
            }
        }));
        groupStep.add(rb);
        pStep.add(rb);
    });

    var pCount = new JPanel();
    pCount.setLayout(new BoxLayout(pCount, BoxLayout.Y_AXIS));
    pCount.setBorder(BorderFactory.createTitledBorder("Configuração de Cavidades"));
    var groupCount = new ButtonGroup();
    var rbModos = [];
    ["4 Cavidades", "Lados (Direita/Esquerda)", "Topo/Fundo"].forEach(function(m, i) {
        var rb = new JRadioButton(m, i === 0);
        rb.addActionListener(new ActionListener({
            actionPerformed: function() {
                if (!aplicarOpcao("cavityMode", i)) rbModos[state.cavityMode].setSelected(true);
            }
        }));
        rbModos.push(rb);
        realcar(rb, "cavidades", "cavidades", function() { mudarOpcao("cavityMode", i); });
        groupCount.add(rb);
        pCount.add(rb);
    });

    var pTopRow = new JPanel(new BorderLayout(10, 0));
    pTopRow.add(pStep,  BorderLayout.WEST);
    pTopRow.add(pCount, BorderLayout.CENTER);
    mainPanel.add(pTopRow);

    // ── Espelho ──
    var pEsp = new JPanel();
    pEsp.setLayout(new BoxLayout(pEsp, BoxLayout.Y_AXIS));
    pEsp.setBorder(BorderFactory.createTitledBorder("Espelhar (nós compartilhados)"));

    var spBlocos = new JSpinner(new SpinnerNumberModel(1, 1, 20, 1));
    var cbLado = new JComboBox();
    LADOS.forEach(function(l) { cbLado.addItem(l); });
    var ckJuncao = new JCheckBox("Cavidade entre os blocos  ", true);
    ckJuncao.setToolTipText("Desmarcado, a parede compartilhada fica reta, sem cavidade");
    var ckDividir = new JCheckBox("Dividir o polígono desenhado  ", false);
    ckDividir.setToolTipText("Marcado, o polígono desenhado é o conjunto inteiro; desmarcado, é um bloco só");
    var lbLado = new JLabel("  Lado:");

    spBlocos.addChangeListener(new ChangeListener({
        stateChanged: function() {
            if (!aplicarOpcao("blocos", Number(spBlocos.getValue()))) spBlocos.setValue(state.blocos);
        }
    }));
    cbLado.addActionListener(new ActionListener({
        actionPerformed: function() {
            if (!aplicarOpcao("lado", cbLado.getSelectedIndex())) cbLado.setSelectedIndex(state.lado);
        }
    }));
    ckJuncao.addActionListener(new ActionListener({
        actionPerformed: function() {
            if (!aplicarOpcao("cavidadeJuncao", ckJuncao.isSelected())) ckJuncao.setSelected(state.cavidadeJuncao);
        }
    }));
    ckDividir.addActionListener(new ActionListener({
        actionPerformed: function() {
            if (!aplicarOpcao("dividir", ckDividir.isSelected())) ckDividir.setSelected(state.dividir);
        }
    }));

    [[new JLabel("Blocos:"), spBlocos, lbLado, cbLado], [ckJuncao], [ckDividir]].forEach(function(linha) {
        var p = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 1));
        linha.forEach(function(c) { p.add(c); });
        pEsp.add(p);
    });
    mainPanel.add(pEsp);
    // Com um bloco só, mostra onde entraria o espelho
    realcar(pEsp, "juncao", "ultimoBloco", function() {
        if (state.blocos > 1) return false;
        mudarOpcao("blocos", 2);
    });
    realcar(ckJuncao, "juncao", "juncao", function() {
        if (!ckJuncao.isEnabled()) return false;
        mudarOpcao("cavidadeJuncao", !state.cavidadeJuncao);
    });
    realcar(ckDividir, "juncao", "contorno", function() {
        if (state.blocos < 2) return false;
        mudarOpcao("dividir", !state.dividir);
    });

    var pDim = new JPanel();
    pDim.setLayout(new BoxLayout(pDim, BoxLayout.Y_AXIS));
    pDim.setBorder(BorderFactory.createTitledBorder("Dimensões Totais"));
    pDim.add(createControlRow("w", "polyWidth"));
    pDim.add(createControlRow("h", "polyHeight"));
    mainPanel.add(pDim);
    realcar(pDim, "contorno");

    var getDirPanel = function(stateProp, tipo) {
        var p = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 0));
        var g = new ButtonGroup();
        var r1 = new JRadioButton("Dentro", true);
        var r2 = new JRadioButton("Fora", false);
        [r1, r2].forEach(function(r, i) {
            realcar(r, tipo, tipo, function() { mudarOpcao(stateProp, i === 1); });
            r.addActionListener(new ActionListener({
                actionPerformed: function() {
                    if (!aplicarOpcao(stateProp, i === 1)) (state[stateProp] ? r2 : r1).setSelected(true);
                }
            }));
        });
        g.add(r1); g.add(r2);
        p.add(new JLabel("Direção: "));
        p.add(r1); p.add(r2);
        return { panel: p, radios: [r1, r2] };
    };

    // Caixa que mostra a segunda linha de profundidade, para os lados opostos diferentes
    var criarSeparar = function(prop, linha2, dica) {
        var ck = new JCheckBox("Separar profundidades  ", false);
        ck.setToolTipText(dica);
        linha2.setVisible(false);
        ck.addActionListener(new ActionListener({
            actionPerformed: function() {
                if (!aplicarOpcao(prop, ck.isSelected())) ck.setSelected(state[prop]);
                linha2.setVisible(state[prop]);
                ajustarJanela();
            }
        }));
        return ck;
    };
    var ajustarJanela = function() {
        dialog.pack();
        dialog.setSize(new Dimension(Math.max(375, dialog.getPreferredSize().width), dialog.getPreferredSize().height + 20));
    };

    var pSide = new JPanel();
    pSide.setLayout(new BoxLayout(pSide, BoxLayout.Y_AXIS));
    pSide.setBorder(BorderFactory.createTitledBorder("Lados: Direito / Esquerdo"));
    var resX = getDirPanel("dirXOut", "cavidadesX");
    state.btns.dirX = resX.radios;
    pSide.add(resX.panel);
    pSide.add(createControlRow("cwy", "cavityYWidth"));
    pSide.add(createControlRow("dx",  "cavityXDepth"));
    var linhaX2 = createControlRow("dx2", "cavityXDepth2");
    pSide.add(linhaX2);
    resX.panel.add(criarSeparar("separarX", linhaX2, "Ajusta a cavidade da direita e a da esquerda cada uma com sua profundidade"));
    mainPanel.add(pSide);
    realcar(pSide, "cavidadesX");

    var pTop = new JPanel();
    pTop.setLayout(new BoxLayout(pTop, BoxLayout.Y_AXIS));
    pTop.setBorder(BorderFactory.createTitledBorder("Lados: Cima / Baixo"));
    var resY = getDirPanel("dirYOut", "cavidadesY");
    state.btns.dirY = resY.radios;
    pTop.add(resY.panel);
    pTop.add(createControlRow("cwx", "cavityXWidth"));
    pTop.add(createControlRow("dy",  "cavityYDepth"));
    var linhaY2 = createControlRow("dy2", "cavityYDepth2");
    pTop.add(linhaY2);
    resY.panel.add(criarSeparar("separarY", linhaY2, "Ajusta a cavidade de cima e a de baixo cada uma com sua profundidade"));
    mainPanel.add(pTop);
    realcar(pTop, "cavidadesY");

    function setPanelEnabled(panel, isEnabled) {
        panel.setEnabled(isEnabled);
        var border = panel.getBorder();
        if (border instanceof TitledBorder) {
            border.setTitleColor(isEnabled ? UIManager.getColor("TitledBorder.titleColor") : Color.GRAY);
        }
        var comps = panel.getComponents();
        for (var i = 0; i < comps.length; i++) {
            var c = comps[i];
            if (c instanceof JPanel) setPanelEnabled(c, isEnabled);
            else c.setEnabled(isEnabled);
        }
    }

    function updateEnableStates() {
        setPanelEnabled(pSide, temCavidadeX(state.cavityMode));
        setPanelEnabled(pTop,  temCavidadeY(state.cavityMode));
        var varios = state.blocos > 1;
        lbLado.setEnabled(varios);
        cbLado.setEnabled(varios);
        ckDividir.setEnabled(varios);
        ckJuncao.setEnabled(varios && (espelhoHorizontal() ? temCavidadeX : temCavidadeY)(state.cavityMode));
        pDim.getBorder().setTitle(varios ? "Dimensões de cada bloco" : "Dimensões Totais");
        pDim.repaint();
    }

    var pBottom = new JPanel();
    pBottom.setLayout(new BoxLayout(pBottom, BoxLayout.Y_AXIS));

    // Arredonda para o múltiplo de 0,5 mais próximo (nunca zero)
    var arredondar05 = function(v) { return Math.max(0.5, Math.round(v * 2) / 2); };

    var arredondarTudo = function() {
        MEDIDAS.forEach(function(k) { state[k] = arredondar05(state[k]); });
    };
    var resetarTudo = function() {
        Object.assign(state, state.defaults);
        redividir();
        ajustarCavidades();
    };

    var pReset = new JPanel(new FlowLayout(FlowLayout.CENTER, 8, 4));

    var btnArredondar = new JButton("Arredondar para 0,5");
    btnArredondar.setIcon(icone("dialogs/refresh"));
    btnArredondar.addActionListener(new ActionListener({
        actionPerformed: function() {
            aplicar(arredondarTudo);
        }
    }));

    var btnReset = new JButton("Resetar Configurações");
    btnReset.setIcon(icone("undo"));
    btnReset.addActionListener(new ActionListener({
        actionPerformed: function() {
            aplicar(resetarTudo);
        }
    }));
    realcar(btnArredondar, "contorno", "contorno", arredondarTudo);
    realcar(btnReset, "contorno", "contorno", resetarTudo);
    pReset.add(btnArredondar);
    pReset.add(btnReset);

    var pFinal = new JPanel(new FlowLayout(FlowLayout.CENTER, 15, 10));

    var pintor = new MapViewPaintable({
        paint: function(g, mv, _limites) { pintarDestaque(g, mv); }
    });
    var isCleanedUp = false;
    var confirmed = false;
    var windowAdapter = null;

    var cancelar = function() {
        if (retirarPreview()) {
            if (MainApplication.getLayerManager().containsLayer(state.layer) && state.poly.isUsable()) {
                state.layer.data.setSelected(state.poly);
            }
            avisar(["Cancelado."], "warningIcon");
        } else {
            avisar(["A edificação foi mantida: há edições feitas depois dela.", "Use Ctrl+Z para desfazer."], "warningIcon");
        }
    };

    var cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        ouvintesMouse.forEach(function(o) {
            try { o[0].removeMouseListener(o[1]); } catch(e) {}
        });
        state.destaque = null;
        if (state.mapView) {
            try { state.mapView.removeTemporaryLayer(pintor); state.mapView.repaint(); } catch(e) {}
            state.mapView = null;
        }

        if (!confirmed) {
            try { cancelar(); } catch(e) {}
        }

        if (dialog) {
            try {
                var listeners = dialog.getWindowListeners();
                for (var i = 0; i < listeners.length; i++) {
                    dialog.removeWindowListener(listeners[i]);
                }
            } catch(e) {}
            if (windowAdapter) {
                try { dialog.removeWindowListener(windowAdapter); } catch(e) {}
                windowAdapter = null;
            }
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

    var btnOk = new JButton("Confirmar");
    btnOk.setIcon(icone("ok"));
    btnOk.addActionListener(new ActionListener({
        actionPerformed: function() {
            confirmed = true;
            var existe = state.previewCmd && UndoRedoHandler.getInstance().getUndoCommands().contains(state.previewCmd);
            if (existe) {
                var lista = new ArrayList();
                state.ways.forEach(function(w) { if (w.isUsable()) lista.add(w); });
                state.layer.data.setSelected(lista);
                avisar([state.blocos > 1 ? state.blocos + " blocos criados com nós compartilhados." : "Polígono criado com sucesso."], "informationIcon");
            } else {
                avisar(["Nada foi criado: a edificação foi desfeita."], "warningIcon");
            }
            cleanup();
        }
    }));

    var btnCancel = new JButton("Cancelar");
    btnCancel.setIcon(icone("cancel"));
    btnCancel.addActionListener(new ActionListener({
        actionPerformed: function() {
            cleanup();
        }
    }));

    windowAdapter = new WindowAdapter({
        windowClosing: function(_e) {
            SwingUtilities.invokeLater(function() {
                cleanup();
            });
        },
        windowClosed: function(_e) {}
    });
    dialog.addWindowListener(windowAdapter);

    pFinal.add(btnOk);
    pFinal.add(btnCancel);
    pBottom.add(pReset);
    pBottom.add(pFinal);

    [btnArredondar, btnReset, btnOk, btnCancel].forEach(ajustarBotao);

    updateLabels();
    updateEnableStates();

    dialog.add(mainPanel, BorderLayout.CENTER);
    dialog.add(pBottom, BorderLayout.SOUTH);

    ligarRealces(mainPanel, null);
    ligarRealces(pBottom, null);
    state.mapView = MainApplication.getMap().mapView;
    state.mapView.addTemporaryLayer(pintor);

    ajustarJanela();
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());
    dialog.setVisible(true);
}

main();
