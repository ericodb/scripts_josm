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

// Imports para a Interface Gráfica (Swing)
const JDialog          = Java.type("javax.swing.JDialog");
const JPanel           = Java.type("javax.swing.JPanel");
const JLabel           = Java.type("javax.swing.JLabel");
const JTextField       = Java.type("javax.swing.JTextField");
const JCheckBox        = Java.type("javax.swing.JCheckBox");
const JButton          = Java.type("javax.swing.JButton");
const BoxLayout        = Java.type("javax.swing.BoxLayout");
const BorderFactory    = Java.type("javax.swing.BorderFactory");
const FlowLayout       = Java.type("java.awt.FlowLayout");
const Box              = Java.type("javax.swing.Box");
const ActionListener   = Java.extend(Java.type("java.awt.event.ActionListener"));
const WindowAdapter    = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const JToggleButton    = Java.type("javax.swing.JToggleButton");

// Imports para o traço livre
const MapMode          = Java.type("org.openstreetmap.josm.actions.mapmode.MapMode");
const MapViewPaintable = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const BBox             = Java.type("org.openstreetmap.josm.data.osm.BBox");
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
    function garantirSentidoHorario(poly) {
        let area = 0;
        for (let i = 0; i < poly.length; i++) {
            const j = (i + 1) % poly.length;
            area += (poly[i].lon * poly[j].lat) - (poly[j].lon * poly[i].lat);
        }
        if (area > 0) poly.reverse();
        return poly;
    }

    function segIntersect(a1, a2, b1, b2) {
        const dax = a2.lon - a1.lon, day = a2.lat - a1.lat;
        const dbx = b2.lon - b1.lon, dby = b2.lat - b1.lat;
        const den = dax * dby - day * dbx;
        if (Math.abs(den) < 1e-12) return null;
        const dx = b1.lon - a1.lon, dy = b1.lat - a1.lat;
        const t  = (dx * dby - dy * dbx) / den;
        const s  = (dx * day - dy * dax) / den;
        const E = 1e-9;
        if (t < -E || t > 1 + E || s < -E || s > 1 + E) return null;
        const tClamped = Math.max(0, Math.min(1, t));
        return { lat: a1.lat + tClamped * day, lon: a1.lon + tClamped * dax };
    }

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

    function getDistanceSq(p1, p2) {
        const dx = p1.lon - p2.lon, dy = p1.lat - p2.lat;
        return dx * dx + dy * dy;
    }

    function computeDifference(pA_raw, pB_raw) {
        const pA = garantirSentidoHorario(pA_raw);
        const pB = garantirSentidoHorario(pB_raw);
        const intersectionPoints = [];

        for (let i = 0; i < pA.length; i++) {
            const a1 = pA[i], a2 = pA[(i + 1) % pA.length];
            for (let j = 0; j < pB.length; j++) {
                const b1 = pB[j], b2 = pB[(j + 1) % pB.length];
                const inter = segIntersect(a1, a2, b1, b2);
                if (inter) {
                    if (!intersectionPoints.some(p => getDistanceSq(p, inter) < 1e-18)) {
                        intersectionPoints.push(inter);
                    }
                }
            }
        }

        function injectIntersections(poly) {
            const result = [];
            for (let i = 0; i < poly.length; i++) {
                const p1 = poly[i], p2 = poly[(i + 1) % poly.length];
                const onSegment = [p1];
                intersectionPoints.forEach(inter => {
                    const d12 = Math.sqrt(getDistanceSq(p1, p2));
                    const d1i = Math.sqrt(getDistanceSq(p1, inter));
                    const di2 = Math.sqrt(getDistanceSq(inter, p2));
                    if (Math.abs((d1i + di2) - d12) < 1e-8) {
                        if (getDistanceSq(p1, inter) > 1e-18 && getDistanceSq(p2, inter) > 1e-18) {
                            onSegment.push(inter);
                        }
                    }
                });
                onSegment.sort((x, y) => getDistanceSq(p1, x) - getDistanceSq(p1, y));
                onSegment.forEach(pt => result.push(pt));
            }
            return result;
        }

        const refinedA = injectIntersections(pA);
        const refinedB = injectIntersections(pB);
        const validSegments = [];

        for (let i = 0; i < refinedA.length; i++) {
            const p1 = refinedA[i], p2 = refinedA[(i + 1) % refinedA.length];
            const mid = { lat: (p1.lat + p2.lat) / 2, lon: (p1.lon + p2.lon) / 2 };
            if (!isPointInside(mid, pB) && getDistanceSq(p1, p2) > 1e-18) {
                validSegments.push({ from: p1, to: p2 });
            }
        }

        for (let i = 0; i < refinedB.length; i++) {
            const p1 = refinedB[i], p2 = refinedB[(i + 1) % refinedB.length];
            const mid = { lat: (p1.lat + p2.lat) / 2, lon: (p1.lon + p2.lon) / 2 };
            if (isPointInside(mid, pA) && getDistanceSq(p1, p2) > 1e-18) {
                validSegments.push({ from: p2, to: p1 });
            }
        }

        const loops = [];
        const used = new Array(validSegments.length).fill(false);

        for (let i = 0; i < validSegments.length; i++) {
            if (used[i]) continue;
            const currentLoop = [validSegments[i].from];
            let currentPt = validSegments[i].to;
            used[i] = true;
            let searching = true;

            while (searching) {
                let foundNext = false;
                let bestIdx = -1;
                let minD = 1e-12;
                for (let j = 0; j < validSegments.length; j++) {
                    if (used[j]) continue;
                    const d = getDistanceSq(validSegments[j].from, currentPt);
                    if (d < minD) { minD = d; bestIdx = j; foundNext = true; }
                }
                if (foundNext) {
                    currentLoop.push(validSegments[bestIdx].from);
                    currentPt = validSegments[bestIdx].to;
                    used[bestIdx] = true;
                } else {
                    searching = false;
                }
                if (getDistanceSq(currentPt, currentLoop[0]) < 1e-12) searching = false;
            }
            if (currentLoop.length >= 3) loops.push(currentLoop);
        }
        return loops;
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

    function executarSubtracao(tagCorte, tagAlvo, apagarOrfaosAlvo) {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer || !layer.data) return false;
        const ds = layer.data;

        const polys = [];
        const wi = ds.getSelectedWays().iterator();
        while (wi.hasNext()) {
            const w = wi.next();
            if (w.isClosed()) polys.push(w);
        }
        if (polys.length < 2) return false;

        const alvos = [], cortadores = [];
        polys.forEach(function(w) {
            if (tagCorte === "" && Object.keys(w.getKeys() || {}).length === 0) {
                cortadores.push(w);
            } else if (tagCorte !== "" && w.hasKey(tagCorte)) {
                cortadores.push(w);
            } else if (tagAlvo === "" || w.hasKey(tagAlvo)) {
                alvos.push(w);
            }
        });

        if (cortadores.length === 0 || alvos.length === 0) {
            const sorted = polys.slice().sort(function(a, b) {
                return Object.keys(a.getKeys() || {}).length - Object.keys(b.getKeys() || {}).length;
            });
            cortadores.length = 0; alvos.length = 0;
            cortadores.push(sorted[0]);
            for (let i = 1; i < sorted.length; i++) alvos.push(sorted[i]);
        }

        return aplicarSubtracao(ds, alvos, cortadores, apagarOrfaosAlvo, function (pA) {
            let geoms = [pA];
            cortadores.forEach(function (cut) {
                const { coords: pB } = wayToCoords(cut);
                const nextGeoms = [];
                geoms.forEach(g => {
                    computeDifference(g, pB).forEach(d => nextGeoms.push(d));
                });
                geoms = nextGeoms;
            });
            return geoms;
        });
    }

    // Aplica o corte aos alvos. calcularGeoms(coords) devolve os contornos que sobram do alvo
    // ([] = nada sobrou, o alvo é apagado) ou null para deixar o alvo como está.
    function aplicarSubtracao(ds, alvos, cortadores, apagarOrfaosAlvo, calcularGeoms, partesNovas) {
        const cmds = new ArrayList();
        let parcialCortado = 0;
        const nodeCache = new Map();
        
        // Armazena referências dos nós originais dos alvos e os novos nós gerados
        const nosAntigosAlvo = [];
        const nosNovosUtilizados = new Set();

        alvos.forEach(function (poly) {
            const { coords: pA } = wayToCoords(poly);
            const currentGeoms = calcularGeoms(pA);
            if (currentGeoms === null) return;

            for (let ni = 0; ni < poly.getNodesCount(); ni++) {
                const n = poly.getNode(ni);
                if (!nosAntigosAlvo.some(x => x === n)) nosAntigosAlvo.push(n);
            }

            pA.forEach(c => {
                if (c.nodeA) {
                    nodeCache.set(c.lat.toFixed(9) + ',' + c.lon.toFixed(9), c.nodeA);
                }
            });

            if (currentGeoms.length === 0) {
                cmds.add(new DeleteCommand(ds, poly));
                parcialCortado++;
                return;
            }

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
                    if (partesNovas) partesNovas.push(wNew);
                }
            });
            parcialCortado++;
        });

        // Coleta e deleta os cortadores
        const nosCortadores = [];
        cortadores.forEach(function (cut) {
            for (let ni = 0; ni < cut.getNodesCount(); ni++) {
                const n = cut.getNode(ni);
                if (!nosCortadores.some(x => x === n)) nosCortadores.push(n);
            }
            cmds.add(new DeleteCommand(ds, cut));
        });

        // Limpeza dos nós exclusivos do cortador
        nosCortadores.forEach(function (n) {
            if (n.getDataSet() === null) return;
            const refs = n.getReferrers();
            let soCorte = true;
            for (let ri = 0; ri < refs.size(); ri++) {
                const ref = refs.get(ri);
                if (!cortadores.some(c => c === ref)) { soCorte = false; break; }
            }
            if (soCorte) cmds.add(new DeleteCommand(ds, n));
        });

        // Verifica se o nó antigo foi descartado
        if (apagarOrfaosAlvo) {
            nosAntigosAlvo.forEach(function (n) {
                if (n.getDataSet() === null) return;
                
                if (nosNovosUtilizados.has(n)) return;

                const refs = n.getReferrers();
                let exclusivoDoAlvoAlterado = true;

                for (let ri = 0; ri < refs.size(); ri++) {
                    const ref = refs.get(ri);
                    if (!alvos.some(a => a === ref) && !cortadores.some(c => c === ref)) {
                        exclusivoDoAlvoAlterado = false;
                        break;
                    }
                }

                if (exclusivoDoAlvoAlterado) {
                    cmds.add(new DeleteCommand(ds, n));
                }
            });
        }

        if (!cmds.isEmpty() && parcialCortado > 0) {
            UndoRedoHandler.getInstance().add(new SequenceCommand("Subtração de Polígono", cmds));
            totalPoligonosCortados += parcialCortado;
            return true;
        }
        return false;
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

    function avisar(texto) {
        // JLabel próprio: a Notification padrão corta textos de várias linhas no Windows
        const rotulo = new JLabel("<html>" + texto.replace(/ /g, "&nbsp;").replace(/\n/g, "<br>") + "</html>");
        rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
        rotulo.setForeground(Color.BLACK);
        const aviso = new Notification();
        aviso.setContent(rotulo);
        aviso.setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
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
    // da linha atual, faz um canto ali e continua na outra direção.
    function criarEscada(pts, degrau) {
        const cantos = [pts[0]];
        let h = null; // direção do trecho atual (null = ainda indefinida)
        let ponta = null;
        for (let i = 1; i < pts.length; i++) {
            const p = pts[i], c = cantos[cantos.length - 1];
            const dx = Math.abs(p.x - c.x), dy = Math.abs(p.y - c.y);
            if (h === null) {
                if (Math.max(dx, dy) < degrau) continue;
                h = dx >= dy;
            } else if ((h ? dy : dx) >= degrau) {
                cantos.push(h ? { x: p.x, y: c.y } : { x: c.x, y: p.y });
                h = !h;
            }
            const ult = cantos[cantos.length - 1];
            ponta = h ? { x: p.x, y: ult.y } : { x: ult.x, y: p.y };
        }
        return ponta ? cantos.concat([ponta]) : cantos;
    }

    // Traço (lista de {lat, lon}) → { plano, pts, linhas }, com linhas null se não formar uma área.
    // Com escada = true os degraus do mouse são mantidos; senão o traço é simplificado.
    function tracoParaCorte(traco, alvos, mPorPx, escada) {
        if (traco.length < 2) return null;
        const base = criarPlano(traco[0], 0);

        // Alinha com o alvo mais coberto pelo traço. Se ele for redondo, com o próprio traço
        // ou, na escada, com o norte (o traço em andamento faria os degraus girarem).
        let ref = null, maisDentro = -1;
        alvos.forEach(function (w) {
            const { coords } = wayToCoords(w);
            const dentro = traco.filter(p => isPointInside(p, coords)).length;
            if (dentro > maisDentro) { maisDentro = dentro; ref = coords; }
        });
        let dir = ref ? direcaoDominante(ref.map(base.paraXY), true) : { forca: 0 };
        if (dir.forca < 0.35) {
            dir = escada ? { angulo: 0 }
                : direcaoDominante(simplificar(traco.map(base.paraXY), TRACO.SIMPLIFICA_PX * mPorPx), false);
        }

        const plano = criarPlano(traco[0], dir.angulo);
        const xy = traco.map(plano.paraXY);
        const pts = escada ? criarEscada(xy, TRACO.DEGRAU_PX * mPorPx) : simplificar(xy, TRACO.SIMPLIFICA_PX * mPorPx);
        const ini = pts[0], fim = pts[pts.length - 1];

        // Traço aberto: fecha com um canto reto. Entre os dois cantos possíveis, prefere o que fica
        // fora do alvo e, no empate, o que retira a menor parte dele.
        const alvoXY = ref ? ref.map(plano.paraXY) : [];
        const opcoes = [];
        [{ x: ini.x, y: fim.y }, { x: fim.x, y: ini.y }].forEach(function (canto) {
            const linhas = ortogonalizar(pts.concat([canto]), TRACO.LADO_MINIMO_PX * mPorPx);
            if (!linhas) return;
            const cantos = linhasParaCantos(linhas);
            const dentro = ref !== null && isPointInside(plano.paraGeo(canto), ref);
            opcoes.push({ linhas: linhas, cantos: cantos, dentro: dentro, area: Math.abs(areaAssinada(cantos)) });
        });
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

    function alvosSelecionados(ds) {
        const lista = [];
        for (const it = ds.getSelectedWays().iterator(); it.hasNext();) {
            const w = it.next();
            if (w.isClosed() && w.isUsable() && !w.hasIncompleteNodes()) lista.push(w);
        }
        return lista;
    }

    function subtrairTraco(traco, mPorPx, escada) {
        const ds = MainApplication.getLayerManager().getEditDataSet();
        if (!ds) return;
        const alvos = alvosSelecionados(ds);
        if (alvos.length === 0) {
            avisar("Selecione o polígono antes de traçar.\nCom o traço livre ligado, basta clicar nele.");
            return;
        }
        const corte = tracoParaCorte(traco, alvos, mPorPx, escada);
        if (!corte || !corte.linhas) {
            avisar("O traço não formou uma área.\nContorne a parte que deve sair, sem cruzar o traço.");
            return;
        }

        const motivos = new Set(), pontosNovos = [], partesNovas = [];
        const cortou = aplicarSubtracao(ds, alvos, [], chkOrfaos.isSelected(), function (coords) {
            const r = subtrairCorte(coords, corte, mPorPx, pontosNovos);
            if (r.geoms) return r.geoms;
            motivos.add(r.motivo);
            return null;
        }, partesNovas);

        if (cortou) {
            atualizarTitulo();
            partesNovas.forEach(w => ds.addSelected(w)); // permite continuar cortando
        }
        if (motivos.has("furo")) {
            avisar("O traço ficou todo dentro do polígono e abriria um furo.\nComece ou termine o traço fora dele.");
        } else if (motivos.has("tudo")) {
            avisar("O traço cobre o polígono inteiro; ele não foi alterado.");
        } else if (!cortou) {
            avisar("O traço não atinge o polígono selecionado.");
        }
    }

    // Seleciona o polígono pela borda ou, na falta dela, pelo interior. Shift soma à seleção.
    function selecionarNoClique(e, mv) {
        const ds = MainApplication.getLayerManager().getEditDataSet();
        if (!ds) return;
        let alvo = mv.getNearestWay(e.getPoint(), p => p.isSelectable() && p.isClosed());
        if (!alvo) {
            const ll = mv.getLatLon(e.getX(), e.getY());
            const pt = { lat: ll.lat(), lon: ll.lon() };
            let menor = Infinity;
            for (const it = ds.searchWays(new BBox(pt.lon, pt.lat, pt.lon, pt.lat)).iterator(); it.hasNext();) {
                const w = it.next();
                if (!w.isClosed() || !w.isSelectable() || w.hasIncompleteNodes()) continue;
                const { coords } = wayToCoords(w);
                const a = Math.abs(areaAssinada(coords.map(criarPlano(pt, 0).paraXY)));
                if (a < menor && isPointInside(pt, coords)) { menor = a; alvo = w; }
            }
        }
        const somar = e.isShiftDown();
        if (alvo && somar) ds.toggleSelected(alvo);
        else if (alvo) ds.setSelected(alvo);
        else if (!somar) ds.clearSelection();
    }

    // Modo de mapa próprio: enquanto ativo, arrastar desenha em vez de mover ou selecionar
    let modoTraco = null, modoAnterior = null, pintor = null;
    let tracoAtual = null, corteAtual = null, inicioPx = null, ultimoPx = null, arrastou = false;
    let escadaEscala = 0; // metros por pixel no clique inicial da escada (0 = não está desenhando escada)

    function metrosPorPixel(mv) { return mv.getDist100Pixel() / 100; }

    function descartarTraco() {
        tracoAtual = null; corteAtual = null; inicioPx = null; ultimoPx = null; arrastou = false;
        escadaEscala = 0;
        const map = MainApplication.getMap();
        if (map) map.mapView.repaint();
    }

    function registrarPonto(e, mv) {
        const ll = mv.getLatLon(e.getX(), e.getY());
        tracoAtual.push({ lat: ll.lat(), lon: ll.lon() });
        ultimoPx = e.getPoint();
    }

    function continuarTraco(e) {
        if (ultimoPx.distance(e.getPoint()) < TRACO.PASSO_PX) return;
        const mv = MainApplication.getMap().mapView;
        registrarPonto(e, mv);
        if (inicioPx.distance(e.getPoint()) > TRACO.CLIQUE_PX) arrastou = true;
        const ds = MainApplication.getLayerManager().getEditDataSet();
        if (arrastou && ds) {
            corteAtual = tracoParaCorte(tracoAtual, alvosSelecionados(ds),
                escadaEscala || metrosPorPixel(mv), escadaEscala > 0);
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
                g.draw(desenhar(escadaEscala && corteAtual ? corteAtual.pts.map(corteAtual.plano.paraGeo) : tracoAtual, false));
            }
        });
    }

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
                btnTraco.setSelected(true);
            },
            exitMode: function () {
                Java.super(modo).exitMode();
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
                return "Clique, contorne em degraus e clique para cortar, ou arraste à mão livre. Ctrl+clique troca o polígono; botão direito cancela.";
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
                    const traco = tracoAtual, escala = escadaEscala;
                    descartarTraco();
                    subtrairTraco(traco, escala, true);
                    return;
                }
                mv.requestFocus();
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
                    const traco = tracoAtual;
                    descartarTraco();
                    subtrairTraco(traco, metrosPorPixel(mv), false);
                    return;
                }
                const ds = MainApplication.getLayerManager().getEditDataSet();
                if (ds && !e.isShiftDown() && !e.isControlDown() && alvosSelecionados(ds).length > 0) {
                    escadaEscala = metrosPorPixel(mv);
                } else {
                    descartarTraco();
                    selecionarNoClique(e, mv);
                }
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
        modoAnterior = map.mapMode;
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

    const rowCorte = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 0));
    rowCorte.add(new JLabel("Tag do Corte:"));
    const txtCorte = new JTextField("building", 12);
    rowCorte.add(txtCorte);
    mainPanel.add(rowCorte);
    mainPanel.add(Box.createVerticalStrut(6));

    const rowAlvo = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 0));
    rowAlvo.add(new JLabel("Tag do Alvo: "));
    const txtAlvo = new JTextField("power", 12);
    rowAlvo.add(txtAlvo);
    mainPanel.add(rowAlvo);
    mainPanel.add(Box.createVerticalStrut(6));

    const rowCheck = new JPanel(new FlowLayout(FlowLayout.LEFT, 5, 0));
    const chkOrfaos = new JCheckBox("Apagar nós órfãos do alvo", true);
    rowCheck.add(chkOrfaos);
    mainPanel.add(rowCheck);
    mainPanel.add(Box.createVerticalStrut(10));

    // Instanciação dos botões
    const btnCortar = new JButton("Cortar", ImageProvider.getIfAvailable("apply"));
    const btnOk     = new JButton("OK", UIManager.getIcon("OptionPane.yesIcon"));
    const btnCan    = new JButton("Cancelar", UIManager.getIcon("OptionPane.noIcon"));

    // Botão Cortar
    const rowBtnCortar = new JPanel(new FlowLayout(FlowLayout.CENTER, 0, 0));
    rowBtnCortar.add(btnCortar);
    mainPanel.add(rowBtnCortar);
    mainPanel.add(Box.createVerticalStrut(6));

    // Botão Traço livre
    const btnTraco = new JToggleButton("Traço livre", ImageProvider.getIfAvailable("mapmode", "rope"));
    btnTraco.setToolTipText("<html>Clique no polígono para selecioná-lo e desenhe a parte a subtrair:<br>" +
        "• Escada: clique, mova o mouse e clique de novo para cortar<br>" +
        "• Mão livre: arraste e solte<br>" +
        "Ctrl+clique troca o polígono, Shift+clique soma, botão direito cancela.<br>" +
        "As tags acima não são usadas neste modo.</html>");
    const rowBtnTraco = new JPanel(new FlowLayout(FlowLayout.CENTER, 0, 0));
    rowBtnTraco.add(btnTraco);
    mainPanel.add(rowBtnTraco);
    mainPanel.add(Box.createVerticalStrut(6));

    // Botões OK e Cancelar
    const rowBtnControle = new JPanel(new FlowLayout(FlowLayout.RIGHT, 6, 0));
    rowBtnControle.add(btnOk);
    rowBtnControle.add(btnCan);
    mainPanel.add(rowBtnControle);

    // Configuração dos Eventos dos Botões
    btnCortar.addActionListener(new ActionListener({
        actionPerformed: function() {
            const tagC = String(txtCorte.getText()).trim();
            const tagA = String(txtAlvo.getText()).trim();
            const apagarOrfaos = chkOrfaos.isSelected();
            
            const sucesso = executarSubtracao(tagC, tagA, apagarOrfaos);
            
            if (!sucesso) {
                new Notification("Nenhum polígono válido encontrado ou modificado na seleção atual.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
            } else {
                atualizarTitulo();
            }
        }
    }));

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

    if (globalThis.__scriptCleanup__) {
        try { globalThis.__scriptCleanup__(); } catch(e) {}
    }
    if (globalThis.scriptCleanup) {
        try { globalThis.scriptCleanup(); } catch(e) {}
    }
    globalThis.__scriptCleanup__ = cleanup;
    globalThis.scriptCleanup = cleanup;

    btnOk.addActionListener(new ActionListener({
        actionPerformed: function() {
            cleanup();
            if (totalPoligonosCortados > 0) {
                new Notification("Sessão finalizada.\nTotal de " + totalPoligonosCortados + " polígono(s) processado(s) com sucesso!")
                    .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
            } else {
                new Notification("Sessão encerrada. Nenhuma alteração foi realizada.")
                    .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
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
})();