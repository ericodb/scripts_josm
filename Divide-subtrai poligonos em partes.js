"use strict";

const MainApplication  = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification     = Java.type("org.openstreetmap.josm.gui.Notification");
const Way              = Java.type("org.openstreetmap.josm.data.osm.Way");
const Node             = Java.type("org.openstreetmap.josm.data.osm.Node");
const LatLon           = Java.type("org.openstreetmap.josm.data.coor.LatLon");
const AddCommand       = Java.type("org.openstreetmap.josm.command.AddCommand");
const ChangeCommand    = Java.type("org.openstreetmap.josm.command.ChangeCommand");
const DeleteCommand    = Java.type("org.openstreetmap.josm.command.DeleteCommand");
const SequenceCommand  = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const UndoRedoHandler  = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const UIManager        = Java.type("javax.swing.UIManager");
const ArrayList        = Java.type("java.util.ArrayList");
const ImageProvider    = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes       = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const Dimension        = Java.type("java.awt.Dimension");

// Imports para a Interface Gráfica (Swing)
const JDialog          = Java.type("javax.swing.JDialog");
const JPanel           = Java.type("javax.swing.JPanel");
const JLabel           = Java.type("javax.swing.JLabel");
const JButton          = Java.type("javax.swing.JButton");
const BoxLayout        = Java.type("javax.swing.BoxLayout");
const BorderFactory    = Java.type("javax.swing.BorderFactory");
const FlowLayout       = Java.type("java.awt.FlowLayout");
const Box              = Java.type("javax.swing.Box");
const ActionListener   = Java.extend(Java.type("java.awt.event.ActionListener"));
const WindowAdapter    = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const JCheckBox        = Java.type("javax.swing.JCheckBox");
const JToggleButton    = Java.type("javax.swing.JToggleButton");

// Imports para o traço livre
const MapMode          = Java.type("org.openstreetmap.josm.actions.mapmode.MapMode");
const MapViewPaintable = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const BBox             = Java.type("org.openstreetmap.josm.data.osm.BBox");
const KeyEvent         = Java.type("java.awt.event.KeyEvent");
const KeyEventDispatcher = Java.extend(Java.type("java.awt.KeyEventDispatcher"));
const KeyboardFocusManager = Java.type("java.awt.KeyboardFocusManager");
const Cursor           = Java.type("java.awt.Cursor");
const Color            = Java.type("java.awt.Color");
const BasicStroke      = Java.type("java.awt.BasicStroke");
const RenderingHints   = Java.type("java.awt.RenderingHints");
const Path2D           = Java.type("java.awt.geom.Path2D$Double");
const Area             = Java.type("java.awt.geom.Area");
const DoubleArray      = Java.type("double[]");

(function () {
    let totalPoligonosCortados = 0;

    // ── MOTOR GEOMÉTRICO ──
    // Algoritmo de Ray-Casting
    function isPointInside(pt, poly) {
        let inside = false;
        for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
            const xi = poly[i].lon, yi = poly[i].lat;
            const xj = poly[j].lon, yj = poly[j].lat;
            if (((yi > pt.lat) !== (yj > pt.lat)) &&
                pt.lon < (xj - xi) * (pt.lat - yi) / (yj - yi) + xi)
                inside = !inside;
        }
        return inside;
    }

    function wayToCoords(way) {
        const coords = [];
        for (let i = 0; i < way.getNodesCount() - 1; i++) {
            const n = way.getNode(i);
            const c = n.getCoor();
            coords.push({ lat: c.lat(), lon: c.lon(), nodeA: n });
        }
        return { coords };
    }

    // Aplica o corte aos alvos. calcularGeoms(coords) devolve os contornos que sobram do alvo
    // ou null para deixar o alvo como está.
    function aplicarSubtracao(ds, alvos, calcularGeoms) {
        const cmds = new ArrayList();
        const modificados = [];
        const nodeCache = new Map();

        // Armazena referências dos nós originais dos alvos e os novos nós gerados
        const nosAntigosAlvo = [];
        const nosNovosUtilizados = new Set();

        alvos.forEach(function (poly) {
            const { coords: pA } = wayToCoords(poly);
            const currentGeoms = calcularGeoms(pA);
            if (currentGeoms === null) return;
            modificados.push(poly);

            for (let ni = 0; ni < poly.getNodesCount(); ni++) {
                const n = poly.getNode(ni);
                if (!nosAntigosAlvo.some(x => x === n)) nosAntigosAlvo.push(n);
            }

            pA.forEach(c => {
                if (c.nodeA) {
                    nodeCache.set(c.lat.toFixed(9) + ',' + c.lon.toFixed(9), c.nodeA);
                }
            });

            function getOrCreateNode(v) {
                const key = Number(v.lat).toFixed(9) + ',' + Number(v.lon).toFixed(9);
                if (nodeCache.has(key)) {
                    const existingNode = nodeCache.get(key);
                    nosNovosUtilizados.add(existingNode);
                    return existingNode;
                }
                const n = new Node(new LatLon(v.lat, v.lon));
                cmds.add(new AddCommand(ds, n));
                nodeCache.set(key, n);
                nosNovosUtilizados.add(n);
                return n;
            }

            currentGeoms.forEach(function (verts, ri) {
                const nodeList = new ArrayList();
                verts.forEach(function (v) { nodeList.add(getOrCreateNode(v)); });
                if (nodeList.size() < 3) return;
                nodeList.add(nodeList.get(0));

                if (ri === 0) {
                    const wEdit = new Way(poly);
                    wEdit.setNodes(nodeList);
                    cmds.add(new ChangeCommand(poly, wEdit));
                } else {
                    const wNew = new Way();
                    wNew.setNodes(nodeList);
                    wNew.setKeys(poly.getKeys());
                    cmds.add(new AddCommand(ds, wNew));
                }
            });
        });

        // Apaga os nós descartados. Ficam os que têm tags e os usados por outro objeto,
        // inclusive por um alvo que não mudou.
        nosAntigosAlvo.forEach(function (n) {
            if (nosNovosUtilizados.has(n) || n.isTagged()) return;
            for (const it = n.getReferrers().iterator(); it.hasNext();) {
                const ref = it.next();
                if (!modificados.some(m => m === ref)) return;
            }
            cmds.add(new DeleteCommand(ds, n));
        });

        if (modificados.length === 0) return false;
        UndoRedoHandler.getInstance().add(new SequenceCommand("Subtração de Polígono", cmds));
        totalPoligonosCortados += modificados.length;
        return true;
    }

    // ── TRAÇO LIVRE ──
    // Trabalha em metros, num plano local girado para alinhar com as paredes do alvo.
    const TRACO = {
        CLIQUE_PX: 5,         // movimento menor que isso é clique, não traço
        SIMPLIFICA_PX: 6,     // tremor da mão ignorado
        LADO_MINIMO_PX: 10,   // degraus menores que isso são eliminados
        DEGRAU_PX: 12,        // na escada, desvio do mouse que cria um degrau (maior que LADO_MINIMO_PX)
        PASSO_PX: 2,          // distância mínima entre pontos registrados
        ENCAIXE_PX: 8,        // distância para encaixar numa parede do alvo...
        ENCAIXE_MAX_M: 1,     // ...limitada a 1 metro
        VERTICE_M: 0.25,      // vértice do alvo a até 25 cm da linha de corte é tratado como sobre ela
        SOBRA_MIN_M2: 0.3     // lascas menores que isso são descartadas
    };

    function avisar(texto, icone) {
        // JLabel próprio: a Notification padrão corta textos de várias linhas no Windows
        const rotulo = new JLabel("<html>" + texto.replace(/ /g, "&nbsp;").replace(/\n/g, "<br>") + "</html>");
        rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
        rotulo.setForeground(Color.BLACK);
        const aviso = new Notification();
        aviso.setContent(rotulo);
        aviso.setIcon(UIManager.getIcon("OptionPane." + (icone || "warningIcon"))).show();
    }

    function criarPlano(origem, angulo) {
        const mLat = 111320, mLon = 111320 * Math.cos(origem.lat * Math.PI / 180);
        const c = Math.cos(angulo), s = Math.sin(angulo);
        return {
            paraXY: function (p) {
                const x = (p.lon - origem.lon) * mLon, y = (p.lat - origem.lat) * mLat;
                return { x: x * c + y * s, y: -x * s + y * c };
            },
            paraGeo: function (p) {
                return {
                    lat: origem.lat + (p.x * s + p.y * c) / mLat,
                    lon: origem.lon + (p.x * c - p.y * s) / mLon
                };
            }
        };
    }

    function areaAssinada(pts) {
        let a = 0;
        for (let i = 0; i < pts.length; i++) {
            const p = pts[i], q = pts[(i + 1) % pts.length];
            a += p.x * q.y - q.x * p.y;
        }
        return a / 2;
    }

    // Direção predominante dos lados, módulo 90°. forca vai de 0 (redondo) a 1 (todo em ângulo reto).
    function direcaoDominante(pts, fechado) {
        let sx = 0, sy = 0, total = 0;
        for (let i = 0; i < pts.length - (fechado ? 0 : 1); i++) {
            const p = pts[i], q = pts[(i + 1) % pts.length];
            const dx = q.x - p.x, dy = q.y - p.y, len = Math.hypot(dx, dy);
            const a = 4 * Math.atan2(dy, dx);
            sx += len * Math.cos(a); sy += len * Math.sin(a); total += len;
        }
        return { angulo: Math.atan2(sy, sx) / 4, forca: total > 0 ? Math.hypot(sx, sy) / total : 0 };
    }

    // Douglas-Peucker
    function simplificar(pts, tol) {
        if (pts.length < 3) return pts.slice();
        const a = pts[0], b = pts[pts.length - 1];
        const dx = b.x - a.x, dy = b.y - a.y, len2 = dx * dx + dy * dy;
        let maior = -1, idx = 0;
        for (let i = 1; i < pts.length - 1; i++) {
            const t = len2 > 0 ? Math.max(0, Math.min(1, ((pts[i].x - a.x) * dx + (pts[i].y - a.y) * dy) / len2)) : 0;
            const d = Math.hypot(pts[i].x - a.x - t * dx, pts[i].y - a.y - t * dy);
            if (d > maior) { maior = d; idx = i; }
        }
        if (maior <= tol) return [a, b];
        return simplificar(pts.slice(0, idx + 1), tol).slice(0, -1).concat(simplificar(pts.slice(idx), tol));
    }

    // Um contorno em ângulos retos é uma lista cíclica de linhas alternadas:
    // horizontais (h: true, pos = y) e verticais (h: false, pos = x).
    function linhasParaCantos(linhas) {
        return linhas.map(function (l, i) {
            const prox = linhas[(i + 1) % linhas.length];
            return l.h ? { x: prox.pos, y: l.pos } : { x: l.pos, y: prox.pos };
        });
    }

    function seCruza(cantos) {
        const n = cantos.length;
        const faixa = (i) => {
            const p = cantos[i], q = cantos[(i + 1) % n];
            return [Math.min(p.x, q.x), Math.max(p.x, q.x), Math.min(p.y, q.y), Math.max(p.y, q.y)];
        };
        for (let i = 0; i < n; i++) {
            for (let j = i + 2; j < n; j++) {
                if (i === 0 && j === n - 1) continue;
                const a = faixa(i), b = faixa(j);
                if (a[0] <= b[1] && b[0] <= a[1] && a[2] <= b[3] && b[2] <= a[3]) return true;
            }
        }
        return false;
    }

    // Anel fechado (já no plano girado) → linhas em ângulo reto, ou null se não formar uma área
    function ortogonalizar(anel, ladoMinimo) {
        const linhas = [];
        const juntar = (a, b) => {
            const peso = a.peso + b.peso;
            return { h: a.h, pos: (a.pos * a.peso + b.pos * b.peso) / peso, peso: peso };
        };
        for (let i = 0; i < anel.length; i++) {
            const p = anel[i], q = anel[(i + 1) % anel.length];
            const dx = Math.abs(q.x - p.x), dy = Math.abs(q.y - p.y);
            if (dx + dy < 1e-9) continue;
            const h = dx >= dy;
            // Trechos na diagonal (cantos arredondados) quase não pesam na posição da linha
            const nova = { h: h, pos: h ? (p.y + q.y) / 2 : (p.x + q.x) / 2, peso: Math.abs(dx - dy) + 1e-6 };
            const ult = linhas[linhas.length - 1];
            if (ult && ult.h === h) linhas[linhas.length - 1] = juntar(ult, nova);
            else linhas.push(nova);
        }
        if (linhas.length > 1 && linhas[0].h === linhas[linhas.length - 1].h) {
            linhas[0] = juntar(linhas[0], linhas.pop());
        }

        while (linhas.length >= 4) {
            const n = linhas.length;
            let menor = Infinity, k = -1;
            for (let i = 0; i < n; i++) {
                const lado = Math.abs(linhas[(i + 1) % n].pos - linhas[(i + n - 1) % n].pos);
                if (lado < menor) { menor = lado; k = i; }
            }
            if (menor >= ladoMinimo) return seCruza(linhasParaCantos(linhas)) ? null : linhas;
            // Remove o degrau: as duas linhas paralelas vizinhas viram uma só
            const ant = (k + n - 1) % n, seg = (k + 1) % n;
            linhas[ant] = juntar(linhas[ant], linhas[seg]);
            const manter = linhas.filter((_, i) => i !== k && i !== seg);
            linhas.length = 0;
            manter.forEach(l => linhas.push(l));
        }
        return null;
    }

    // Segue o mouse só com trechos horizontais e verticais: quando ele se afasta um degrau
    // da linha atual, faz um canto ali e continua na outra direção. Se bloqueado(ponto) for
    // informado, não faz canto com o mouse ou o próprio canto em ponto bloqueado: segue reto.
    // Pontos com travado = true (Shift) também seguem reto. Voltar com o mouse até o último
    // canto desfaz esse canto.
    function criarEscada(pts, degrau, bloqueado) {
        const cantos = [pts[0]];
        let h = null;      // direção do trecho atual (null = ainda indefinida)
        let ponta = null;
        let solto = null;  // posição do mouse, fora da linha, quando o Shift foi solto
        for (let i = 1; i < pts.length; i++) {
            const p = pts[i], c = cantos[cantos.length - 1];
            const dx = Math.abs(p.x - c.x), dy = Math.abs(p.y - c.y);
            if (h === null) {
                if (Math.max(dx, dy) < degrau) continue;
                h = dx >= dy;
            } else if (p.travado) {
                solto = p;
            } else if (cantos.length > 1 && (h ? dx : dy) < degrau / 2) {
                cantos.pop();
                h = !h;
                solto = null;
            } else if ((h ? dy : dx) < degrau) {
                solto = null; // o mouse está de volta à linha
            } else if (!solto || Math.abs(h ? p.y - solto.y : p.x - solto.x) >= degrau) {
                // Ao soltar o Shift, o desvio acumulado não vira degrau: só um novo movimento vira
                const canto = h ? { x: p.x, y: c.y } : { x: c.x, y: p.y };
                if (!bloqueado || (!bloqueado(p) && !bloqueado(canto))) {
                    cantos.push(canto);
                    h = !h;
                    solto = null;
                }
            }
            const ult = cantos[cantos.length - 1];
            ponta = h ? { x: p.x, y: ult.y } : { x: ult.x, y: p.y };
        }
        return ponta ? cantos.concat([ponta]) : cantos;
    }

    // Prolonga a ponta (vinda de "antes") em linha reta até sair dos polígonos que a contêm
    function prolongarPonta(ponta, antes, poligonos, folga) {
        const h = Math.abs(ponta.x - antes.x) >= Math.abs(ponta.y - antes.y);
        const eixo = h ? "x" : "y";
        const sentido = ponta[eixo] >= antes[eixo] ? 1 : -1;
        const nova = { x: ponta.x, y: ponta.y };
        for (let i = 0; i <= poligonos.length; i++) {
            const dentro = poligonos.find(l => isPointInside({ lat: nova.y, lon: nova.x }, l.map(v => ({ lat: v.y, lon: v.x }))));
            if (!dentro) break;
            const saidas = dentro.map(v => v[eixo] * sentido);
            nova[eixo] = (Math.max.apply(null, saidas) + folga) * sentido;
        }
        return nova;
    }

    // Traço (lista de {lat, lon}) → { plano, pts, linhas }, com linhas null se não formar uma área.
    // O rastro indica o polígono que dá o alinhamento. Com reto = true não há cantos dentro
    // dos polígonos, também no traço à mão livre.
    // Com escada = true os degraus do mouse são mantidos; senão o traço é simplificado.
    function tracoParaCorte(traco, rastro, mPorPx, escada, reto) {
        if (traco.length < 2) return null;
        const ref = rastro.referencia();
        const barreiras = reto ? rastro.barreiras() : [];
        const naBarreira = geo => barreiras.some(c => isPointInside(geo, c));
        const base = criarPlano(traco[0], 0);

        // Alinha com o polígono de referência. Se ele for redondo, com o próprio traço
        // ou, na escada, com o norte (o traço em andamento faria os degraus girarem).
        let dir = ref ? direcaoDominante(ref.map(base.paraXY), true) : { forca: 0 };
        if (dir.forca < 0.35) {
            dir = escada ? { angulo: 0 }
                : direcaoDominante(simplificar(traco.map(base.paraXY), TRACO.SIMPLIFICA_PX * mPorPx), false);
        }

        const plano = criarPlano(traco[0], dir.angulo);
        const xy = traco.map(p => Object.assign(plano.paraXY(p), { travado: p.travado }));
        const pts = escada || reto
            ? criarEscada(xy, TRACO.DEGRAU_PX * mPorPx, reto ? p => naBarreira(plano.paraGeo(p)) : null)
            : simplificar(xy, TRACO.SIMPLIFICA_PX * mPorPx);

        // Traço aberto: fecha com um canto reto. Entre os dois cantos possíveis, prefere o que fica
        // fora do alvo e, no empate, o que retira a menor parte dele.
        const alvoXY = ref ? ref.map(plano.paraXY) : [];
        const fechar = function (lista) {
            const ini = lista[0], fim = lista[lista.length - 1], opcoes = [];
            [{ x: ini.x, y: fim.y }, { x: fim.x, y: ini.y }].forEach(function (canto) {
                const linhas = ortogonalizar(lista.concat([canto]), TRACO.LADO_MINIMO_PX * mPorPx);
                if (!linhas) return;
                const cantos = linhasParaCantos(linhas);
                const geo = plano.paraGeo(canto);
                const dentro = naBarreira(geo) || (ref !== null && isPointInside(geo, ref));
                opcoes.push({ linhas: linhas, cantos: cantos, dentro: dentro, area: Math.abs(areaAssinada(cantos)) });
            });
            return opcoes;
        };
        let opcoes = [];
        if (reto && pts.length > 2) {
            // Começo ou fim dentro de um polígono também faria um canto ali: leva até a saída
            const contornos = barreiras.map(c => c.map(plano.paraXY)), folga = 2 * mPorPx, n = pts.length;
            opcoes = fechar([prolongarPonta(pts[0], pts[1], contornos, folga)]
                .concat(pts.slice(1, -1), [prolongarPonta(pts[n - 1], pts[n - 2], contornos, folga)]));
        }
        if (opcoes.length === 0) opcoes = fechar(pts);
        const maiorArea = Math.max.apply(null, opcoes.map(o => o.area));
        const boas = opcoes.filter(o => o.area >= maiorArea / 2); // descarta sobras do fechamento
        let melhor = boas.length > 0 ? boas[0] : null;
        if (boas.length === 2) {
            if (boas[0].dentro !== boas[1].dentro) {
                melhor = boas[0].dentro ? boas[1] : boas[0];
            } else if (alvoXY.length > 0) {
                const retira = boas.map(function (o) {
                    const comum = criarArea(alvoXY);
                    comum.intersect(criarArea(o.cantos));
                    return lerContornos(comum).reduce((t, l) => t + Math.abs(areaAssinada(l)), 0) || Infinity;
                });
                melhor = retira[1] < retira[0] ? boas[1] : boas[0];
            }
        }
        return { plano: plano, pts: pts, linhas: melhor ? melhor.linhas : null };
    }

    // Encaixa as linhas de corte nas paredes quase coincidentes do alvo, para não sobrar lasca
    function encaixarNasParedes(linhas, alvo, tol) {
        const n = linhas.length;
        const novas = linhas.map(function (l, i) {
            const a = linhas[(i + n - 1) % n].pos, b = linhas[(i + 1) % n].pos;
            const de = Math.min(a, b), ate = Math.max(a, b);
            let pos = l.pos, menor = tol;
            for (let k = 0; k < alvo.length; k++) {
                const p = alvo[k], q = alvo[(k + 1) % alvo.length];
                const longo  = l.h ? [p.x, q.x] : [p.y, q.y];
                const altura = l.h ? [p.y, q.y] : [p.x, q.x];
                const comp = Math.abs(longo[1] - longo[0]);
                if (comp < tol || Math.abs(altura[1] - altura[0]) > comp * 0.09) continue; // ~5°
                if (Math.min(longo[0], longo[1]) > ate + tol || Math.max(longo[0], longo[1]) < de - tol) continue;
                altura.forEach(function (h) {
                    const d = Math.abs(h - l.pos);
                    if (d < menor) { menor = d; pos = h; }
                });
            }
            return { h: l.h, pos: pos };
        });
        // Se o encaixe inverteu ou zerou algum lado, fica com o corte original
        const estragou = novas.some(function (_, i) {
            const ant = (i + n - 1) % n, seg = (i + 1) % n;
            return (novas[seg].pos - novas[ant].pos) * (linhas[seg].pos - linhas[ant].pos) <= 0;
        });
        return estragou ? linhas : novas;
    }

    function criarArea(pts) {
        const path = new Path2D();
        pts.forEach(function (p, i) { if (i === 0) path.moveTo(p.x, p.y); else path.lineTo(p.x, p.y); });
        path.closePath();
        return new Area(path);
    }

    function lerContornos(area) {
        const contornos = [], c = new DoubleArray(6);
        for (const it = area.getPathIterator(null); !it.isDone(); it.next()) {
            const tipo = it.currentSegment(c);
            if (tipo === 0) contornos.push([]);
            if (tipo === 0 || tipo === 1) contornos[contornos.length - 1].push({ x: c[0], y: c[1] });
        }
        return contornos.filter(l => l.length >= 3);
    }

    // Limpa artefatos de Area: pontas de largura zero e vértices novos no meio de um lado reto
    function limparContorno(pts, ehDoAlvo) {
        const l = pts.slice();
        for (let i = 0; i < l.length && l.length > 3;) {
            const a = l[(i + l.length - 1) % l.length], p = l[i], b = l[(i + 1) % l.length];
            const ux = p.x - a.x, uy = p.y - a.y, vx = b.x - p.x, vy = b.y - p.y;
            const lu = Math.hypot(ux, uy), lv = Math.hypot(vx, vy);
            const desvio = Math.abs(ux * vy - uy * vx) / Math.max(lu, lv, 1e-9); // distância até o lado maior
            const volta = ux * vx + uy * vy < 0;
            if (Math.min(lu, lv) < 1e-3 || (volta ? desvio < 0.02 : desvio < 1e-3 && !ehDoAlvo(p))) {
                l.splice(i, 1);
                i = Math.max(0, i - 2);
            } else {
                i++;
            }
        }
        return l;
    }

    // Subtrai o corte de um alvo. Devolve { geoms } ou { motivo: "fora" | "tudo" | "furo" }
    function subtrairCorte(coords, corte, mPorPx, pontosNovos) {
        const plano = corte.plano;
        const original = coords.map(plano.paraXY);
        const linhas = encaixarNasParedes(corte.linhas, original,
            Math.min(TRACO.ENCAIXE_PX * mPorPx, TRACO.ENCAIXE_MAX_M));

        // Vértices praticamente sobre uma linha de corte passam a ficar exatamente nela
        const n = linhas.length;
        const alvo = original.map(function (p, i) {
            const v = { x: p.x, y: p.y, geo: coords[i] };
            linhas.forEach(function (l, k) {
                const a = linhas[(k + n - 1) % n].pos, b = linhas[(k + 1) % n].pos;
                const ao = l.h ? p.x : p.y, dist = Math.abs((l.h ? p.y : p.x) - l.pos);
                if (dist > TRACO.VERTICE_M || ao < Math.min(a, b) - 1 || ao > Math.max(a, b) + 1) return;
                if (l.h) v.y = l.pos; else v.x = l.pos;
            });
            return v;
        });

        const resto = criarArea(alvo);
        resto.subtract(criarArea(linhasParaCantos(linhas)));
        const noDoAlvo = p => alvo.find(v => Math.hypot(v.x - p.x, v.y - p.y) < 2e-3);
        const contornos = lerContornos(resto)
            .map(l => limparContorno(l, noDoAlvo))
            .map(l => ({ pts: l, area: areaAssinada(l) }))
            .filter(l => Math.abs(l.area) >= TRACO.SOBRA_MIN_M2)
            .sort((a, b) => Math.abs(b.area) - Math.abs(a.area)); // o maior pedaço mantém o ID
        if (contornos.length === 0) return { motivo: "tudo" };
        if (contornos.some(l => l.area * contornos[0].area < 0)) return { motivo: "furo" };
        const soma = contornos.reduce((t, l) => t + Math.abs(l.area), 0);
        if (Math.abs(areaAssinada(alvo)) - soma < 0.05) return { motivo: "fora" };

        const geoms = contornos.map(function (l) {
            const saida = [];
            l.pts.forEach(function (p, i) {
                const q = l.pts[(i + 1) % l.pts.length];
                const len = Math.hypot(q.x - p.x, q.y - p.y);
                const noIgual = noDoAlvo(p);
                if (noIgual) {
                    saida.push(noIgual.geo);
                } else {
                    // Reaproveita o ponto se o alvo vizinho já criou um no mesmo lugar
                    let novo = pontosNovos.find(v => Math.hypot(v.x - p.x, v.y - p.y) < 0.02);
                    if (!novo) {
                        novo = { x: p.x, y: p.y, geo: plano.paraGeo(p) };
                        pontosNovos.push(novo);
                    }
                    saida.push(novo.geo);
                }
                // Devolve os nós do alvo no meio de um lado reto (Area os descarta)
                alvo.map(v => ({ v: v, t: ((v.x - p.x) * (q.x - p.x) + (v.y - p.y) * (q.y - p.y)) / len }))
                    .filter(o => o.t > 2e-3 && o.t < len - 2e-3 &&
                        Math.abs((o.v.x - p.x) * (q.y - p.y) - (o.v.y - p.y) * (q.x - p.x)) / len < 1e-3)
                    .sort((a, b) => a.t - b.t)
                    .forEach(o => saida.push(o.v.geo));
            });
            return saida.filter((g, i) => g !== saida[(i + 1) % saida.length]);
        });
        return { geoms: geoms };
    }

    // Vias, cercas e limites fechados são linhas, não áreas a cortar
    const TAGS_LINEARES = ["highway", "railway", "barrier", "boundary"];

    // Áreas que costumam envolver outras: só seguram a linha reta se o traço não tocar mais nada
    const TAGS_DE_FUNDO = ["landuse", "natural", "leisure", "place", "amenity", "tourism", "military", "aeroway"];

    function podeCortar(w) {
        return w.isClosed() && w.isSelectable() && w.isDrawable() && !w.hasIncompleteNodes() &&
            (w.hasTag("area", "yes") || !TAGS_LINEARES.some(k => w.hasKey(k)));
    }

    function buscarPoligonos(ds, a, b, folga) {
        const area = new BBox(Math.min(a.lon, b.lon) - folga, Math.min(a.lat, b.lat) - folga,
            Math.max(a.lon, b.lon) + folga, Math.max(a.lat, b.lat) + folga);
        const lista = [];
        for (const it = ds.searchWays(area).iterator(); it.hasNext();) {
            const w = it.next();
            if (podeCortar(w)) lista.push(w);
        }
        return lista;
    }

    function segmentosCruzam(a, b, c, d) {
        const lado = (p, q, r) => (q.lon - p.lon) * (r.lat - p.lat) - (q.lat - p.lat) * (r.lon - p.lon);
        return lado(a, b, c) * lado(a, b, d) <= 0 && lado(c, d, a) * lado(c, d, b) <= 0;
    }

    // Acumula, ponto a ponto, os polígonos por onde o traço passa.
    // tocados: id → { way, coords, area, dentro (quantos pontos do traço estão dentro dele) }
    function criarRastro(ds, primeiro) {
        const tocados = new Map();
        const plano = criarPlano(primeiro, 0);
        let total = 0, anterior = primeiro;

        // Antes de entrar em algum polígono, o desenho se alinha com o mais próximo do início
        let vizinho = null, menorDist = Infinity;
        buscarPoligonos(ds, primeiro, primeiro, 0.0003).forEach(function (w) {
            const { coords } = wayToCoords(w);
            const xy = coords.map(plano.paraXY);
            xy.forEach(function (p, i) {
                const q = xy[(i + 1) % xy.length];
                const dx = q.x - p.x, dy = q.y - p.y, len2 = dx * dx + dy * dy;
                const t = len2 > 0 ? Math.max(0, Math.min(1, -(p.x * dx + p.y * dy) / len2)) : 0;
                const d = Math.hypot(p.x + t * dx, p.y + t * dy);
                if (d < menorDist) { menorDist = d; vizinho = coords; }
            });
        });

        const rastro = {
            adicionar: function (p) {
                total++;
                buscarPoligonos(ds, anterior, p, 0).forEach(function (w) {
                    const id = String(w.getUniqueId());
                    let t = tocados.get(id);
                    const coords = t ? t.coords : wayToCoords(w).coords;
                    const dentro = isPointInside(p, coords);
                    if (!t) {
                        const cruza = dentro || coords.some((c, i) =>
                            segmentosCruzam(anterior, p, c, coords[(i + 1) % coords.length]));
                        if (!cruza) return;
                        t = { way: w, coords: coords, dentro: 0,
                            area: Math.abs(areaAssinada(coords.map(plano.paraXY))) };
                        tocados.set(id, t);
                    }
                    if (dentro) t.dentro++;
                });
                anterior = p;
            },
            // Os que contêm o traço inteiro (um landuse em volta, por exemplo) só abririam furo
            atingidos: function () {
                return Array.from(tocados.values()).filter(t => t.dentro < total);
            },
            // Polígonos em que a opção "reto" impede novos ângulos
            barreiras: function () {
                const ehFundo = w => !w.hasKey("building") && TAGS_DE_FUNDO.some(k => w.hasKey(k));
                const frente = Array.from(tocados.values()).filter(t => !ehFundo(t.way));
                return (frente.length > 0 ? frente : rastro.atingidos()).map(t => t.coords);
            },
            todos: function () {
                return Array.from(tocados.values()).map(t => t.way);
            },
            // Polígono que dá o alinhamento: bem percorrido pelo traço e não grande demais
            referencia: function () {
                let ref = null, melhor = -1;
                rastro.atingidos().forEach(function (t) {
                    const nota = t.dentro / Math.sqrt(t.area + 1);
                    if (nota > melhor) { melhor = nota; ref = t.coords; }
                });
                return ref || vizinho;
            }
        };
        rastro.adicionar(primeiro);
        return rastro;
    }

    function subtrairTraco(traco, rastro, mPorPx, escada) {
        const ds = MainApplication.getLayerManager().getEditDataSet();
        if (!ds) return;
        const alvos = rastro.todos().filter(w => w.isUsable() && w.getDataSet() === ds);
        if (alvos.length === 0) {
            avisar("O traço não passa por nenhum polígono.");
            return;
        }
        const corte = tracoParaCorte(traco, rastro, mPorPx, escada, chkReto.isSelected());
        if (!corte || !corte.linhas) {
            avisar("O traço não formou uma área.\nContorne a parte que deve sair, sem cruzar o traço.");
            return;
        }

        const motivos = new Set(), pontosNovos = [];
        const cortou = aplicarSubtracao(ds, alvos, function (coords) {
            const r = subtrairCorte(coords, corte, mPorPx, pontosNovos);
            if (r.geoms) return r.geoms;
            motivos.add(r.motivo);
            return null;
        });

        if (cortou) atualizarTitulo();
        if (motivos.has("tudo")) {
            avisar("O traço cobre um polígono inteiro; esse não foi alterado.");
        } else if (!cortou && motivos.has("furo")) {
            avisar("O traço ficou todo dentro do polígono e abriria um furo.\nComece ou termine o traço fora dele.");
        } else if (!cortou) {
            avisar("O traço não retira nada dos polígonos por onde passa.");
        }
    }

    // Modo de mapa próprio: enquanto ativo, arrastar desenha em vez de mover ou selecionar
    let modoTraco = null, modoAnterior = null, pintor = null;
    let tracoAtual = null, rastroAtual = null, corteAtual = null, inicioPx = null, ultimoPx = null, arrastou = false;
    let escadaEscala = 0; // metros por pixel no clique inicial da escada (0 = não está desenhando escada)

    function metrosPorPixel(mv) { return mv.getDist100Pixel() / 100; }

    function descartarTraco() {
        tracoAtual = null; rastroAtual = null; corteAtual = null; inicioPx = null; ultimoPx = null; arrastou = false;
        escadaEscala = 0;
        const map = MainApplication.getMap();
        if (map) map.mapView.repaint();
    }

    function registrarPonto(e, mv) {
        const ll = mv.getLatLon(e.getX(), e.getY());
        const p = { lat: ll.lat(), lon: ll.lon(), travado: e.isShiftDown() };
        tracoAtual.push(p);
        if (rastroAtual) rastroAtual.adicionar(p);
        else rastroAtual = criarRastro(MainApplication.getLayerManager().getEditDataSet(), p);
        ultimoPx = e.getPoint();
    }

    function continuarTraco(e) {
        if (ultimoPx.distance(e.getPoint()) < TRACO.PASSO_PX) return;
        const mv = MainApplication.getMap().mapView;
        registrarPonto(e, mv);
        if (inicioPx.distance(e.getPoint()) > TRACO.CLIQUE_PX) arrastou = true;
        if (arrastou) {
            corteAtual = tracoParaCorte(tracoAtual, rastroAtual,
                escadaEscala || metrosPorPixel(mv), escadaEscala > 0, chkReto.isSelected());
        }
        mv.repaint();
    }

    function criarPintor() {
        return new (Java.extend(MapViewPaintable))({
            paint: function (g, mv, bbox) {
                if (!tracoAtual || !arrastou) return;
                const desenhar = function (pts, fechar) {
                    const path = new Path2D();
                    pts.forEach(function (p, i) {
                        const s = mv.getPoint2D(new LatLon(p.lat, p.lon));
                        if (i === 0) path.moveTo(s.getX(), s.getY()); else path.lineTo(s.getX(), s.getY());
                    });
                    if (fechar) path.closePath();
                    return path;
                };
                g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                // Contorno dos polígonos que serão cortados
                g.setColor(new Color(255, 150, 0));
                g.setStroke(new BasicStroke(3));
                rastroAtual.atingidos().forEach(t => g.draw(desenhar(t.coords, true)));
                if (corteAtual && corteAtual.linhas) {
                    const forma = desenhar(linhasParaCantos(corteAtual.linhas).map(corteAtual.plano.paraGeo), true);
                    g.setColor(new Color(255, 60, 60, 80));
                    g.fill(forma);
                    g.setColor(new Color(255, 60, 60));
                    g.setStroke(new BasicStroke(2));
                    g.draw(forma);
                }
                g.setColor(new Color(255, 220, 0, 200));
                g.setStroke(new BasicStroke(1.5));
                g.draw(desenhar((escadaEscala || chkReto.isSelected()) && corteAtual ? corteAtual.pts.map(corteAtual.plano.paraGeo) : tracoAtual, false));
            }
        });
    }

    // Esc cancela só o desenho em andamento; sem desenho, a tecla segue para o JOSM
    const teclaEsc = new KeyEventDispatcher({
        dispatchKeyEvent: function (e) {
            if (!tracoAtual || e.getID() !== KeyEvent.KEY_PRESSED || e.getKeyCode() !== KeyEvent.VK_ESCAPE) return false;
            descartarTraco();
            return true;
        }
    });

    function criarModoTraco() {
        const modo = new (Java.extend(MapMode))("Traço livre", "rope",
            "Desenhe a parte a subtrair", Cursor.getPredefinedCursor(Cursor.CROSSHAIR_CURSOR), {
            enterMode: function () {
                Java.super(modo).enterMode();
                const mv = MainApplication.getMap().mapView;
                pintor = criarPintor();
                mv.addMouseListener(modo);
                mv.addMouseMotionListener(modo);
                mv.addTemporaryLayer(pintor);
                KeyboardFocusManager.getCurrentKeyboardFocusManager().addKeyEventDispatcher(teclaEsc);
                btnTraco.setSelected(true);
            },
            exitMode: function () {
                Java.super(modo).exitMode();
                KeyboardFocusManager.getCurrentKeyboardFocusManager().removeKeyEventDispatcher(teclaEsc);
                const map = MainApplication.getMap();
                if (map) {
                    map.mapView.removeMouseListener(modo);
                    map.mapView.removeMouseMotionListener(modo);
                    map.mapView.removeTemporaryLayer(pintor);
                }
                descartarTraco();
                btnTraco.setSelected(false);
            },
            getModeHelpText: function () {
                return "Clique, contorne em degraus e clique para cortar (Shift mantém a linha reta), ou arraste à mão livre. Esc ou botão direito cancela.";
            },
            // Duas formas de desenhar: arrastar e soltar (mão livre) ou
            // clicar, mover sem segurar e clicar de novo (escada)
            mousePressed: function (e) {
                if (e.getButton() !== 1) {
                    // Na escada, o botão direito só cancela no clique: arrastar com ele move o mapa
                    if (!escadaEscala) descartarTraco();
                    return;
                }
                const mv = MainApplication.getMap().mapView;
                if (escadaEscala) {
                    if (!arrastou) return; // duplo clique acidental no início
                    registrarPonto(e, mv);
                    const traco = tracoAtual, rastro = rastroAtual, escala = escadaEscala;
                    descartarTraco();
                    subtrairTraco(traco, rastro, escala, true);
                    return;
                }
                mv.requestFocus();
                descartarTraco();
                if (!MainApplication.getLayerManager().getEditDataSet()) return;
                tracoAtual = [];
                inicioPx = e.getPoint();
                registrarPonto(e, mv);
            },
            mouseMoved: function (e) {
                if (escadaEscala) continuarTraco(e);
            },
            mouseDragged: function (e) {
                if (tracoAtual && !escadaEscala) continuarTraco(e);
            },
            mouseClicked: function (e) {
                if (e.getButton() !== 1 && escadaEscala) descartarTraco();
            },
            mouseReleased: function (e) {
                if (e.getButton() !== 1 || !tracoAtual || escadaEscala) return;
                const mv = MainApplication.getMap().mapView;
                if (arrastou) {
                    const traco = tracoAtual, rastro = rastroAtual;
                    descartarTraco();
                    subtrairTraco(traco, rastro, metrosPorPixel(mv), false);
                    return;
                }
                escadaEscala = metrosPorPixel(mv); // clique simples: começa a escada
            }
        });
        return modo;
    }

    function ligarTraco() {
        const map = MainApplication.getMap();
        if (!map || !MainApplication.getLayerManager().getEditLayer()) {
            btnTraco.setSelected(false);
            avisar("Abra uma camada de dados antes de usar o traço livre.");
            return;
        }
        if (!modoTraco) modoTraco = criarModoTraco();
        // Só volta depois para um modo do próprio JOSM: o de outro script pode já ter sido fechado
        modoAnterior = map.mapMode;
        if (modoAnterior && !String(modoAnterior.getClass().getName()).startsWith("org.openstreetmap.")) modoAnterior = null;
        if (!map.selectMapMode(modoTraco)) btnTraco.setSelected(false);
    }

    function desligarTraco() {
        const map = MainApplication.getMap();
        if (!modoTraco || !map || !modoTraco.equals(map.mapMode)) return;
        if (!modoAnterior || !map.selectMapMode(modoAnterior)) map.selectMapMode(map.mapModeSelect);
    }

    function atualizarTitulo() {
        dialog.setTitle("Subtração de Áreas (" + totalPoligonosCortados + " cortes)");
    }

    // ── MONTAGEM DO DIÁLOGO ──
    const dialog = new JDialog(MainApplication.getMainFrame(), "Subtração de Áreas", false);
    dialog.setDefaultCloseOperation(2); 

    const mainPanel = new JPanel();
    mainPanel.setLayout(new BoxLayout(mainPanel, BoxLayout.Y_AXIS));
    mainPanel.setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));

    // Instanciação dos botões
    const icone = function (nome) {
        try { return ImageProvider.get("", nome, ImageSizes.SMALLICON); } catch(e) { return null; }
    };
    const btnOk     = new JButton("OK", icone("ok"));
    const btnCan    = new JButton("Cancelar", icone("cancel"));

    // Botão Traço livre
    const btnTraco = new JToggleButton("Traço livre", ImageProvider.getIfAvailable("mapmode", "rope"));
    btnTraco.setToolTipText("<html>Desenhe a parte a subtrair. O corte vale para todos os polígonos<br>" +
        "por onde o traço passa, destacados em laranja.<br>" +
        "• Escada: clique, mova o mouse e clique de novo para cortar.<br>" +
        "&nbsp;&nbsp;Segure Shift para manter a linha reta; volte com o mouse para desfazer um degrau.<br>" +
        "• Mão livre: arraste e solte<br>" +
        "Esc ou botão direito cancela o desenho e permite recomeçar.</html>");
    const rowBtnTraco = new JPanel(new FlowLayout(FlowLayout.CENTER, 0, 0));
    rowBtnTraco.add(btnTraco);
    mainPanel.add(rowBtnTraco);
    mainPanel.add(Box.createVerticalStrut(6));

    // Opção: linha reta dentro dos polígonos
    const chkReto = new JCheckBox("Sem ângulos dentro dos polígonos");
    chkReto.setToolTipText("<html>Enquanto o ponteiro está dentro de um polígono, o traço segue reto.<br>" +
        "Assim um retângulo cortado continua retângulo, em vez de virar um L.</html>");
    // Folga para o tema (FlatLaf) não cortar o fim do texto
    chkReto.setPreferredSize(new Dimension(chkReto.getPreferredSize().width + 12, chkReto.getPreferredSize().height));
    const rowReto = new JPanel(new FlowLayout(FlowLayout.CENTER, 0, 0));
    rowReto.add(chkReto);
    mainPanel.add(rowReto);
    mainPanel.add(Box.createVerticalStrut(6));

    // Dica
    const lblDica = new JLabel("<html><center>Shift: mantém a linha reta<br>Voltar o mouse: desfaz o degrau</center></html>");
    lblDica.setPreferredSize(new Dimension(lblDica.getPreferredSize().width + 12, lblDica.getPreferredSize().height));
    lblDica.setHorizontalAlignment(0); // SwingConstants.CENTER
    const rowDica = new JPanel(new FlowLayout(FlowLayout.CENTER, 0, 0));
    rowDica.add(lblDica);
    mainPanel.add(rowDica);
    mainPanel.add(Box.createVerticalStrut(10));

    // Botões OK e Cancelar
    const rowBtnControle = new JPanel(new FlowLayout(FlowLayout.RIGHT, 6, 0));
    rowBtnControle.add(btnOk);
    rowBtnControle.add(btnCan);
    mainPanel.add(rowBtnControle);

    [btnOk, btnCan, btnTraco].forEach(function (b) {
        b.setPreferredSize(new Dimension(b.getPreferredSize().width + 6, Math.max(30, b.getPreferredSize().height)));
    });

    // Configuração dos Eventos dos Botões
    btnTraco.addActionListener(new ActionListener({
        actionPerformed: function() {
            if (btnTraco.isSelected()) ligarTraco(); else desligarTraco();
        }
    }));

    let isCleanedUp = false;
    let windowAdapter = null;

    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;
        try { desligarTraco(); } catch(e) {}
        // Todo MapMode ouve camadas e seleção desde que é criado. Sem o destroy, o "Reset context"
        // deixaria esses ouvintes chamando um script já encerrado, o que derruba o JOSM.
        if (modoTraco) {
            try { modoTraco.destroy(); } catch(e) {}
            modoTraco = null;
        }

        if (dialog) {
            try {
                const listeners = dialog.getWindowListeners();
                for (let i = 0; i < listeners.length; i++) {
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

    // Nome só deste script: a janela convive com as dos outros, que usam "scriptCleanup"
    // para se fecharem entre si. Rodar este mesmo script de novo troca a janela anterior.
    if (globalThis.subtracaoAreasCleanup) {
        try { globalThis.subtracaoAreasCleanup(); } catch(e) {}
    }
    globalThis.subtracaoAreasCleanup = cleanup;

    btnOk.addActionListener(new ActionListener({
        actionPerformed: function() {
            cleanup();
            if (totalPoligonosCortados > 0) {
                avisar("Sessão finalizada.\nTotal de " + totalPoligonosCortados + " polígono(s) processado(s) com sucesso!",
                    "informationIcon");
            } else {
                avisar("Sessão encerrada. Nenhuma alteração foi realizada.");
            }
        }
    }));

    btnCan.addActionListener(new ActionListener({
        actionPerformed: function() {
            cleanup();
        }
    }));

    windowAdapter = new WindowAdapter({
        windowClosing: function() {
            cleanup();
        }
    });
    dialog.addWindowListener(windowAdapter);

    dialog.add(mainPanel);
    dialog.pack();
    dialog.setResizable(false);
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());

    dialog.setVisible(true);
    ligarTraco(); // já abre pronto para desenhar
})();