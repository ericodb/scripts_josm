"use strict";

if (globalThis.scriptCleanup) {
    try { globalThis.scriptCleanup(); } catch(e) {}
}

(function() {
    const MainApplication    = Java.type("org.openstreetmap.josm.gui.MainApplication");
    const Notification       = Java.type("org.openstreetmap.josm.gui.Notification");
    const MapViewPaintable   = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
    const ImageProvider      = Java.type("org.openstreetmap.josm.tools.ImageProvider");
    const ImageSizes         = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
    const Config             = Java.type("org.openstreetmap.josm.spi.preferences.Config");
    const Node               = Java.type("org.openstreetmap.josm.data.osm.Node");
    const Way                = Java.type("org.openstreetmap.josm.data.osm.Way");
    const LatLon             = Java.type("org.openstreetmap.josm.data.coor.LatLon");
    const UndoRedoHandler    = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
    const AddCommand         = Java.type("org.openstreetmap.josm.command.AddCommand");
    const MoveCommand        = Java.type("org.openstreetmap.josm.command.MoveCommand");
    const DeleteCommand      = Java.type("org.openstreetmap.josm.command.DeleteCommand");
    const ChangeNodesCommand = Java.type("org.openstreetmap.josm.command.ChangeNodesCommand");
    const SequenceCommand    = Java.type("org.openstreetmap.josm.command.SequenceCommand");
    const SelectionEventManager = Java.type("org.openstreetmap.josm.data.osm.event.SelectionEventManager");
    const DatasetEventManager   = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager");
    const FireMode           = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager$FireMode");
    const DataSetListenerAdapter = Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter");
    const ArrayList          = Java.type("java.util.ArrayList");
    const JDialog            = Java.type("javax.swing.JDialog");
    const JPanel             = Java.type("javax.swing.JPanel");
    const JLabel             = Java.type("javax.swing.JLabel");
    const JButton            = Java.type("javax.swing.JButton");
    const JToggleButton      = Java.type("javax.swing.JToggleButton");
    const JSpinner           = Java.type("javax.swing.JSpinner");
    const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
    const JComponent         = Java.type("javax.swing.JComponent");
    const KeyStroke          = Java.type("javax.swing.KeyStroke");
    const SwingTimer         = Java.type("javax.swing.Timer");
    const BorderFactory      = Java.type("javax.swing.BorderFactory");
    const UIManager          = Java.type("javax.swing.UIManager");
    const WindowConstants    = Java.type("javax.swing.WindowConstants");
    const BorderLayout       = Java.type("java.awt.BorderLayout");
    const FlowLayout         = Java.type("java.awt.FlowLayout");
    const Dimension          = Java.type("java.awt.Dimension");
    const Color              = Java.type("java.awt.Color");
    const BasicStroke        = Java.type("java.awt.BasicStroke");
    const RenderingHints     = Java.type("java.awt.RenderingHints");
    const Path2D             = Java.type("java.awt.geom.Path2D$Double");
    const ActionListener     = Java.extend(Java.type("java.awt.event.ActionListener"));
    const ChangeListener     = Java.extend(Java.type("javax.swing.event.ChangeListener"));
    const WindowAdapter      = Java.extend(Java.type("java.awt.event.WindowAdapter"));
    const SelectionListener  = Java.extend(Java.type("org.openstreetmap.josm.data.osm.DataSelectionListener"));
    const LayerListener      = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MainLayerManager$ActiveLayerChangeListener"));
    const DadosListener      = Java.extend(Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter$Listener"));

    const PREF_DISTANCIA = "scripts_josm.separa_poligonos.distancia";
    const METROS_GRAU = 6378137 * Math.PI / 180;
    const TOL = 0.05;                       // paredes a menos disso (m) contam como grudadas
    const PAREDE = Math.cos(8 * Math.PI / 180);   // trechos até 8° formam uma só parede
    const QUINA = 30 * Math.PI / 180;       // abaixo disso a dobra não é tratada como canto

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

    function lista(colecao) {
        const saida = [], it = colecao.iterator();
        while (it.hasNext()) saida.push(it.next());
        return saida;
    }

    // ------------------------------------------------------------------
    // Geometria (metros, em torno do centro da seleção)
    // ------------------------------------------------------------------
    const menos = (a, b) => [a[0] - b[0], a[1] - b[1]];
    const anda = (p, d, t) => [p[0] + d[0] * t, p[1] + d[1] * t];
    const esc = (a, b) => a[0] * b[0] + a[1] * b[1];
    const vet = (a, b) => a[0] * b[1] - a[1] * b[0];
    const tam = a => Math.hypot(a[0], a[1]);

    // Distância de p à semirreta (ou ao segmento, com comp) que sai de o na direção d
    function distReta(p, o, d, comp) {
        const v = menos(p, o);
        const t = Math.max(0, Math.min(comp === undefined ? Infinity : comp, esc(v, d)));
        return tam(menos(v, [d[0] * t, d[1] * t]));
    }

    function area2(p) {
        let s = 0;
        for (let i = 0; i < p.length; i++) s += vet(p[i], p[(i + 1) % p.length]);
        return s;
    }

    function dentro(p, pts) {
        let r = false;
        for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
            const a = pts[i], b = pts[j];
            if ((a[1] > p[1]) !== (b[1] > p[1]) &&
                p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) r = !r;
        }
        return r;
    }

    function cruzaASi(p) {
        const n = p.length;
        const lado = (a, b, c) => vet(menos(b, a), menos(c, a));
        for (let i = 0; i < n; i++) {
            const a = p[i], b = p[(i + 1) % n];
            for (let j = i + 2; j < n; j++) {
                if (i === 0 && j === n - 1) continue;
                const c = p[j], d = p[(j + 1) % n];
                if (Math.max(a[0], b[0]) < Math.min(c[0], d[0]) || Math.max(c[0], d[0]) < Math.min(a[0], b[0])) continue;
                if (lado(a, b, c) * lado(a, b, d) < 0 && lado(c, d, a) * lado(c, d, b) < 0) return true;
            }
        }
        return false;
    }

    // Uma rotatória é fechada, mas é linha: nunca se move
    function ehPoligono(w) {
        return w.isClosed() && w.getNodesCount() > 3 && (!w.hasKey("highway") || w.hasTag("area", "yes"));
    }

    function caixaDe(pts) {
        const c = [Infinity, Infinity, -Infinity, -Infinity];
        pts.forEach(p => {
            c[0] = Math.min(c[0], p[0] - TOL); c[1] = Math.min(c[1], p[1] - TOL);
            c[2] = Math.max(c[2], p[0] + TOL); c[3] = Math.max(c[3], p[1] + TOL);
        });
        return c;
    }

    function lerGeometria(w, xy) {
        const fechada = ehPoligono(w);
        let nos = lista(w.getNodes());
        const anel = w.isClosed();
        if (anel) nos.pop();
        nos = nos.filter((n, i) => i === 0 || !n.equals(nos[i - 1]));
        const pts = nos.map(xy);
        const n = pts.length, arestas = [];
        const sinal = area2(pts) >= 0 ? 1 : -1;
        for (let i = 0; i < (anel ? n : n - 1); i++) {
            const a = pts[i], b = pts[(i + 1) % n], comp = tam(menos(b, a)) || 1e-9;
            const d = [(b[0] - a[0]) / comp, (b[1] - a[1]) / comp];
            // n aponta para dentro do polígono
            arestas.push({ a: a, b: b, comp: comp, d: d, n: [-d[1] * sinal, d[0] * sinal], recuo: 0, caixa: caixaDe([a, b]) });
        }
        return {
            way: w, poligono: fechada, anel: anel, nos: nos, pts: pts, arestas: arestas, sinal: sinal,
            area: Math.abs(area2(pts)) / 2, finais: pts.map(p => [p]),
            caixa: caixaDe(pts), contatos: new Map()
        };
    }

    const caixasTocam = (a, b) => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

    // Quanto (m) as duas arestas correm uma sobre a outra; negativo ou zero = não correm
    function emComum(e, f) {
        if (Math.max(Math.abs(vet(e.d, menos(f.a, e.a))), Math.abs(vet(e.d, menos(f.b, e.a)))) > TOL) {
            // f pode ser a maior das duas: mede também ao contrário
            if (Math.max(Math.abs(vet(f.d, menos(e.a, f.a))), Math.abs(vet(f.d, menos(e.b, f.a)))) > TOL) return -1;
        }
        if (Math.abs(esc(e.d, f.d)) < 0.9) return -1;
        const t1 = esc(e.d, menos(f.a, e.a)), t2 = esc(e.d, menos(f.b, e.a));
        return Math.min(e.comp, Math.max(t1, t2)) - Math.max(0, Math.min(t1, t2));
    }

    // Onde g encosta em h. Só depende da geometria original, então é medido uma vez.
    //  arestas: [aresta de g, aresta de h, metros em comum]
    //  nos:     [nó de h, aresta de g]   nó de h no meio de uma parede de g
    //  cantos:  [nó de g, nó de h ou -1, aresta de h]
    function contato(g, h) {
        let c = g.contatos.get(h);
        if (c) return c;
        c = { arestas: [], nos: [], cantos: [] };
        g.contatos.set(h, c);
        const eg = g.arestas.filter(e => caixasTocam(e.caixa, h.caixa));
        const eh = h.arestas.filter(f => caixasTocam(f.caixa, g.caixa));
        const naCaixa = (p, x) => p[0] >= x[0] && p[0] <= x[2] && p[1] >= x[1] && p[1] <= x[3];
        const noMeio = (p, lista) => lista.find(e => naCaixa(p, e.caixa) && distReta(p, e.a, e.d, e.comp) <= TOL);
        eg.forEach(e => eh.forEach(f => {
            if (!caixasTocam(e.caixa, f.caixa)) return;
            const comum = emComum(e, f);
            if (comum >= -TOL) c.arestas.push([e, f, comum]);
        }));
        const casados = new Set();
        const ph = h.pts.map((p, k) => k).filter(k => naCaixa(h.pts[k], g.caixa));
        g.pts.forEach((p, i) => {
            if (!naCaixa(p, h.caixa)) return;
            const k = ph.filter(k => tam(menos(p, h.pts[k])) <= TOL);
            k.forEach(x => casados.add(x));
            if (k.length) { c.cantos.push([i, k[0], null]); return; }
            const f = noMeio(p, eh);
            if (f) c.cantos.push([i, -1, f]);
        });
        ph.forEach(k => {
            if (casados.has(k)) return;
            const e = noMeio(h.pts[k], eg);
            if (e) c.nos.push([k, e]);
        });
        return c;
    }

    // Numera as paredes: trechos seguidos quase alinhados recuam juntos, para continuarem retos
    function marcarParedes(g) {
        const m = g.arestas.length;
        let inicio = 0, pior = 2;
        for (let i = 0; i < m; i++) {
            const c = esc(g.arestas[(i + m - 1) % m].d, g.arestas[i].d);
            if (c < pior) { pior = c; inicio = i; }
        }
        let parede = -1, base = null, anterior = null;
        for (let k = 0; k < m; k++) {
            const e = g.arestas[(inicio + k) % m];
            if (!base || esc(base, e.d) < PAREDE || esc(anterior, e.d) < PAREDE) { parede++; base = e.d; }
            e.parede = parede;
            anterior = e.d;
        }
    }

    function recuar(g, aresta, valor) {
        g.arestas.forEach(e => { if (e.parede === aresta.parede && e.recuo < valor) e.recuo = valor; });
    }

    // Posição do canto em v entre as arestas e e f, já recuadas o1 e o2 (medidos a partir de v).
    // Devolve um ponto, ou dois quando o canto para fora seria uma ponta comprida.
    function canto(v, e, f, o1, o2, sinal) {
        const giro = Math.atan2(vet(e.d, f.d), esc(e.d, f.d)) * sinal;    // > 0: canto convexo
        const maior = Math.max(o1, o2);
        if (Math.abs(o1 - o2) < 1e-6 && Math.abs(giro) < QUINA) {
            const m = [e.n[0] + f.n[0], e.n[1] + f.n[1]], c = tam(m);
            return [anda(v, m, 2 * o1 / (c * c))];
        }
        if (Math.abs(giro) < QUINA) return [anda(v, o1 >= o2 ? e.n : f.n, maior)];
        const den = vet(e.d, f.d);
        if (Math.abs(den) < 1e-3) return [anda(v, o1 >= o2 ? e.n : f.n, maior)];
        const p = anda(v, e.n, o1), q = anda(v, f.n, o2);
        const r = anda(p, e.d, vet(menos(q, p), f.d) / den);
        if (giro < 0 && o1 > 0 && o2 > 0 && tam(menos(r, v)) > 1.6 * maior) {
            const t = maior * Math.tan(-giro / 4);
            return [anda(p, e.d, t), anda(q, f.d, -t)];
        }
        return [r];
    }

    // Folga, perto do canto, entre o polígono (pontos + direções) e o vizinho (ponto + direções)
    function folga(pts, u1, u2, o, raios) {
        const p = pts[0], q = pts[pts.length - 1];
        let m = Math.min(tam(menos(p, o)), distReta(o, p, u1), distReta(o, q, u2));
        if (pts.length > 1) {
            const c = tam(menos(q, p)) || 1e-9;
            m = Math.min(m, distReta(o, p, [(q[0] - p[0]) / c, (q[1] - p[1]) / c], c));
        }
        raios.forEach(r => { m = Math.min(m, distReta(p, o, r), distReta(q, o, r)); });
        return m;
    }

    // Custo de recuar a parede: o comprimento, bem maior se o vizinho dela já recuou por ela
    function peso(g, aresta) {
        let s = 0, fixa = false;
        g.arestas.forEach(e => { if (e.parede === aresta.parede) { s += e.comp; fixa = fixa || e.fixa; } });
        return fixa ? s * 20 : s;
    }

    // Garante a distância num canto encostado no vizinho, recuando o mínimo de parede
    function resolverCanto(g, i, o, raios, dist) {
        const m = g.arestas.length, v = g.pts[i];
        const e = g.arestas[(i + m - 1) % m], f = g.arestas[i];
        const u1 = [-e.d[0], -e.d[1]], u2 = f.d;
        // Uma linha pode entrar no polígono: esse lado dela não conta
        const inicio = Math.atan2(u2[1], u2[0]), volta = a => (a * g.sinal % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI);
        const abertura = volta(Math.atan2(u1[1], u1[0]) - inicio);
        raios = raios.filter(r => {
            const a = volta(Math.atan2(r[1], r[0]) - inicio);
            return !(a > 0.02 && a < abertura - 0.02);
        });
        const mede = (a, b) => folga(canto(v, e, f, a, b, g.sinal), u1, u2, o, raios);
        const alvo = dist * 0.9;
        const o1 = e.recuo, o2 = f.recuo;
        if (mede(o1, o2) >= alvo) return;

        // Menor k (0 a 1) para o qual o par de recuos resolve
        const menor = par => {
            if (mede(...par(1)) < alvo) return null;
            let a = 0, b = 1;
            for (let k = 0; k < 12; k++) { const c = (a + b) / 2; if (mede(...par(c)) >= alvo) b = c; else a = c; }
            return par(b);
        };
        const mesma = e.parede === f.parede;
        const sobe = (x, k) => Math.max(x, x + (2 * dist - x) * k);
        const opcoes = mesma ? [menor(k => { const x = sobe(Math.max(o1, o2), k); return [x, x]; })] : [
            menor(k => [sobe(o1, k), o2]),
            menor(k => [o1, sobe(o2, k)]),
            menor(k => [Math.max(o1, dist * k), Math.max(o2, dist * k)])
        ];
        let melhor = null, custo = Infinity;
        opcoes.forEach(p => {
            if (!p) return;
            const c = (p[0] - o1) * peso(g, e) + (p[1] - o2) * peso(g, f);
            if (c < custo) { custo = c; melhor = p; }
        });
        if (!melhor) melhor = [Math.max(o1, dist), Math.max(o2, dist)];
        // Parede que sai do zero recua a distância inteira, para a folga ficar igual às outras
        recuar(g, e, o1 === 0 && melhor[0] > dist * 0.5 ? Math.max(dist, melhor[0]) : melhor[0]);
        recuar(g, f, o2 === 0 && melhor[1] > dist * 0.5 ? Math.max(dist, melhor[1]) : melhor[1]);
    }

    // Novo contorno: para cada vértice original, os pontos novos ([] = o vértice sumiu)
    function novoContorno(g) {
        const m = g.arestas.length;
        const linhas = g.arestas.map((e, i) => ({ e: e, q: anda(e.a, e.n, e.recuo), de: i }));
        const vertices = g.pts.map((p, i) => ({ p: p, i: i }));    // vértice k: entre linhas k-1 e k
        while (linhas.length >= 3) {
            const n = linhas.length;
            const pontos = vertices.map((v, k) => {
                const a = linhas[(k + n - 1) % n], b = linhas[k];
                const d1 = esc(menos(a.q, v.p), a.e.n), d2 = esc(menos(b.q, v.p), b.e.n);
                if (Math.abs(d1) < 1e-9 && Math.abs(d2) < 1e-9) return [v.p];
                return canto(v.p, a.e, b.e, d1, d2, g.sinal);
            });
            // Trecho curto demais para o recuo fica ao contrário: sai do contorno
            let pior = -1, valor = 1e-6;
            for (let k = 0; k < n; k++) {
                const a = pontos[k][pontos[k].length - 1], b = pontos[(k + 1) % n][0];
                const s = -esc(menos(b, a), linhas[k].e.d);
                if (s > valor) { valor = s; pior = k; }
            }
            if (pior < 0) {
                const saida = g.pts.map(() => []);
                vertices.forEach((v, k) => { saida[v.i] = pontos[k]; });
                return saida;
            }
            const prox = (pior + 1) % n, a = vertices[pior], b = vertices[prox];
            a.p = [(a.p[0] + b.p[0]) / 2, (a.p[1] + b.p[1]) / 2];
            linhas.splice(pior, 1);
            vertices.splice(prox, 1);
            // Ao tirar o vértice 0 os índices andam: a linha k continua saindo do vértice k
            if (prox === 0) vertices.unshift(vertices.pop());
        }
        return null;
    }

    function contornoValido(g, finais) {
        if (!finais) return false;
        const pts = [].concat(...finais);
        // Se sobraria pouco do polígono, é melhor os vizinhos recuarem (na 2ª tentativa aceita menos)
        const minimo = g.area * (g.ordem === 2 ? 0.4 : 0.1);
        if (pts.length < 3 || area2(pts) * g.sinal / 2 < minimo || cruzaASi(pts)) return false;
        return pts.every(p => dentro(p, g.pts) ||
            g.arestas.some(e => distReta(p, e.a, e.d, e.comp) < 0.01));
    }

    // Calcula a separação sem mexer nos dados
    function calcular(ways, dist) {
        const primeiro = ways[0].getNode(0);
        const lat0 = primeiro.lat(), lon0 = primeiro.lon(), kx = METROS_GRAU * Math.cos(lat0 * Math.PI / 180);
        const xy = n => [(n.lon() - lon0) * kx, (n.lat() - lat0) * METROS_GRAU];
        const latlon = p => new LatLon(lat0 + p[1] / METROS_GRAU, lon0 + p[0] / kx);

        const todas = ways.map(w => lerGeometria(w, xy));
        // Vizinhos de cada geometria
        todas.forEach(g => { g.vizinhos = todas.filter(h => h !== g && caixasTocam(g.caixa, h.caixa)); });
        // Polígono encostado por dentro de outro maior: quem recua é o de dentro
        const interno = g => g.vizinhos.some(h => h.poligono && h.area > g.area &&
            contato(g, h).arestas.some(([e, f, comum]) => comum > TOL && esc(e.n, f.n) > 0));
        todas.forEach(g => {
            g.ordem = !g.poligono ? 0 : interno(g) ? 3 : 2;
            if (g.poligono) marcarParedes(g);
        });
        let r = tentar(todas, dist);
        // Polígono estreito demais para recuar passa a ficar parado, e os vizinhos é que recuam
        for (let k = 0; k < 5; k++) {
            const promover = r.falhas.filter(g => g.ordem === 2);
            if (!promover.length) break;
            promover.forEach(g => { g.ordem = 1; });
            r = tentar(todas, dist);
        }
        r.latlon = latlon;
        return r;
    }

    // Escolhe, em cada divisa, o lado que recua. Todas as paredes de um lado da mesma divisa
    // recuam juntas: é isso que deixa a folga igual quando três ou mais polígonos se encontram.
    function escolherLados(ordem) {
        const paredes = new Map(), posicao = new Map(ordem.map((g, i) => [g, i]));
        const chave = (g, e) => posicao.get(g) + ":" + e.parede;
        const pega = (g, e) => {
            const c = chave(g, e);
            if (!paredes.has(c)) paredes.set(c, { g: g, e: e, pos: posicao.get(g), ligas: new Set(), pontas: new Map(), linha: false, cor: 0 });
            return paredes.get(c);
        };
        ordem.forEach((g, pos) => {
            if (!g.poligono) return;
            g.vizinhos.forEach(h => {
                if (h.poligono && posicao.get(h) > pos) return;
                contato(g, h).arestas.forEach(([e, f, comum]) => {
                    const opostas = esc(e.n, f.n) < 0;
                    if (comum <= TOL) {
                        // Só se encontram na ponta, como num cruzamento: seguem a mesma escolha
                        if (!h.poligono) return;
                        const a = pega(g, e), b = pega(h, f);
                        a.pontas.set(b, opostas ? -1 : 1); b.pontas.set(a, opostas ? -1 : 1);
                    } else if (!h.poligono) pega(g, e).linha = true;
                    else if (opostas) {
                        const a = pega(g, e), b = pega(h, f);
                        a.ligas.add(b); b.ligas.add(a);
                    }
                });
            });
        });
        paredes.forEach(inicio => {
            if (inicio.cor) return;
            const grupo = [], pendentes = [[inicio, 1]];
            const entra = (a, cor) => {
                if (a.cor) return;
                a.cor = cor;
                grupo.push(a);
            };
            let i = 0;
            while (pendentes.length) {
                entra(...pendentes.shift());
                for (; i < grupo.length; i++) {
                    const a = grupo[i];
                    a.ligas.forEach(b => entra(b, -a.cor));
                    a.pontas.forEach((s, b) => { if (!b.cor) pendentes.push([b, a.cor * s]); });
                }
            }
            const comLinha = [1, -1].filter(c => grupo.some(a => a.cor === c && a.linha));
            const primeira = grupo.filter(a => a.ligas.size).concat(inicio).reduce((m, a) => a.pos < m.pos ? a : m);
            const recuam = comLinha.length ? comLinha : [-primeira.cor];
            grupo.forEach(a => { a.e.fixa = a.ligas.size > 0 && recuam.indexOf(a.cor) < 0; });
            grupo.forEach(a => {
                if (recuam.indexOf(a.cor) < 0 || !(a.linha || a.ligas.size)) return;
                a.g.arestas.forEach(e => { if (e.parede === a.e.parede) e.lado = true; });
            });
        });
    }

    function tentar(todas, dist) {
        const ordem = [0, 1, 2, 3].reduce((r, k) => r.concat(todas.filter(g => g.ordem === k)
            .sort((a, b) => k === 3 ? b.area - a.area : 0)), []);
        const feitas = new Set();
        const falhas = [];
        let grudados = 0;
        todas.forEach(g => {
            g.arestas.forEach(e => { e.recuo = 0; e.fixa = false; e.lado = false; });
            g.finais = g.pts.map(p => [p]);
            g.mudou = false;
        });
        escolherLados(ordem);

        ordem.forEach(g => {
            const antes = g.vizinhos.filter(h => feitas.has(h));
            feitas.add(g);
            if (!g.poligono || g.arestas.length < 3) return;

            // 1. Paredes encostadas
            let toca = false;
            g.vizinhos.forEach(h => {
                const feita = feitas.has(h);
                contato(g, h).arestas.forEach(([e, f, comum]) => {
                    if (comum <= TOL) return;
                    if (!feita) {
                        if (e.lado && esc(e.n, f.n) < 0) recuar(g, e, dist);
                        return;
                    }
                    toca = true;
                    // O vizinho que já recuou para longe diminui o que falta
                    const mesmoLado = h.poligono && esc(e.n, f.n) > 0;
                    recuar(g, e, Math.max(0, dist + (mesmoLado ? f.recuo : -f.recuo)));
                });
            });

            // 2. Cantos encostados e nós do vizinho no meio de uma parede
            antes.forEach(h => {
                const mh = h.arestas.length, c = contato(g, h);
                const raiosDe = k => {
                    const r = [];
                    if (k < mh) r.push(h.arestas[k].d);
                    const a = h.anel ? h.arestas[(k + mh - 1) % mh] : k > 0 ? h.arestas[k - 1] : null;
                    if (a) r.push([-a.d[0], -a.d[1]]);
                    return r;
                };
                c.nos.forEach(([k, e]) => {
                    toca = true;
                    if (!h.finais[k].length) return;
                    const falta = dist - Math.min(...h.finais[k].map(q => -esc(menos(q, e.a), e.n)));
                    if (falta > dist * 0.1) recuar(g, e, falta);
                });
                c.cantos.forEach(([i, k, f]) => {
                    toca = true;
                    if (k >= 0) {
                        if (h.finais[k].length) h.finais[k].forEach(o => resolverCanto(g, i, o, raiosDe(k), dist));
                        return;
                    }
                    resolverCanto(g, i, anda(g.pts[i], f.n, h.poligono ? f.recuo : 0), [f.d, [-f.d[0], -f.d[1]]], dist);
                });
            });
            if (toca || g.arestas.some(e => e.recuo > 0)) grudados++;
            if (!g.arestas.some(e => e.recuo > 0)) return;

            const finais = novoContorno(g);
            if (contornoValido(g, finais)) {
                g.finais = finais;
                g.mudou = true;
            } else {
                g.arestas.forEach(e => { e.recuo = 0; });
                falhas.push(g);
            }
        });
        return { ordem: ordem, mudadas: ordem.filter(g => g.mudou), falhas: falhas, grudados: grudados };
    }

    // Transforma o cálculo em comandos. O nó original fica com a primeira geometria que o usa.
    function montarComandos(ds, calc) {
        const cmds = new ArrayList(), mover = [], novos = [], trocas = [];
        const selecionadas = new Set(calc.ordem.map(g => g.way.getUniqueId()));
        const parado = (g, i) => g.finais[i].some(p => tam(menos(p, g.pts[i])) < 0.002);
        const presos = new Set(), soltas = new Set(), usados = new Set();
        calc.ordem.forEach(g => g.nos.forEach((n, i) => { if (parado(g, i)) presos.add(n.getUniqueId()); }));

        const livre = new Map();    // nó -> nenhuma geometria fora da seleção depende dele
        const podeMover = n => {
            const id = n.getUniqueId();
            if (!livre.has(id)) {
                const fora = lista(n.getReferrers()).filter(r => r instanceof Way && !r.isDeleted() && !selecionadas.has(r.getUniqueId()));
                fora.forEach(w => soltas.add(w.getUniqueId()));
                livre.set(id, fora.length === 0);
            }
            return livre.get(id) && !presos.has(id);
        };
        calc.mudadas.forEach(g => {
            const lst = new ArrayList();
            g.nos.forEach((n, i) => {
                if (parado(g, i)) { lst.add(n); usados.add(n.getUniqueId()); return; }
                const pode = podeMover(n);
                g.finais[i].forEach(p => {
                    if (pode && !usados.has(n.getUniqueId())) {
                        usados.add(n.getUniqueId());
                        mover.push(new MoveCommand(n, calc.latlon(p)));
                        lst.add(n);
                    } else {
                        const novo = new Node(calc.latlon(p));
                        novos.push(new AddCommand(ds, novo));
                        lst.add(novo);
                    }
                });
            });
            lst.add(lst.get(0));
            if (!lst.equals(g.way.getNodes())) trocas.push(new ChangeNodesCommand(g.way, lst));
        });
        // Nós que sobraram sem uso
        const sobras = new ArrayList();
        const vistos = new Set();
        calc.mudadas.forEach(g => g.nos.forEach(n => {
            const id = n.getUniqueId();
            if (vistos.has(id) || usados.has(id) || presos.has(id)) return;
            vistos.add(id);
            if (n.hasKeys() || lista(n.getReferrers()).some(r => !(r instanceof Way) || !selecionadas.has(r.getUniqueId()))) return;
            sobras.add(n);
        }));
        novos.concat(trocas, mover).forEach(c => cmds.add(c));
        if (!sobras.isEmpty()) cmds.add(new DeleteCommand(ds, sobras));
        return { cmds: cmds, soltas: soltas.size };
    }

    // ------------------------------------------------------------------
    // Janela
    // ------------------------------------------------------------------
    const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);

    function selecao() {
        const camada = MainApplication.getLayerManager().getEditLayer();
        if (!camada) return { erro: ["Nenhuma camada de edição ativa."] };
        const ways = lista(camada.data.getSelectedWays())
            .filter(w => !w.isDeleted() && !w.hasIncompleteNodes() && w.getNodesCount() > 1);
        if (ways.length < 2 || !ways.some(ehPoligono))
            return { erro: ["Selecione um polígono e pelo menos", "mais uma geometria grudada."] };
        return { ds: camada.data, ways: ways };
    }

    function textoFalhas(n) {
        return plural(n, "polígono estreito demais ficou como estava.", "polígonos estreitos demais ficaram como estavam.");
    }

    const dialog = new JDialog(MainApplication.getMainFrame(), "Separar polígonos grudados", false);
    dialog.setDefaultCloseOperation(WindowConstants.DO_NOTHING_ON_CLOSE);

    const distSalva = Math.min(100, Math.max(0.1, Config.getPref().getDouble(PREF_DISTANCIA, 10)));
    const spinner = new JSpinner(new SpinnerNumberModel(distSalva, 0.1, 100.0, 0.5));
    const icone = nome => {
        try { return ImageProvider.get("", nome, ImageSizes.SMALLICON); } catch(e) { return null; }
    };
    const btnPrevia = new JToggleButton("Prévia", icone("eye"));
    const btnSeparar = new JButton("Separar", icone("unglueways"));
    const btnFechar = new JButton("Cancelar", icone("cancel"));
    const estado = new JLabel(" ");
    const DICA = "<html>Linhas nunca se movem: quem recua é o polígono.<br>" +
        "O primeiro polígono da seleção também fica no lugar.</html>";
    estado.setText(DICA);
    // Tamanho fixo, com folga, para a janela não mudar nem cortar o texto
    estado.setPreferredSize(new Dimension(estado.getPreferredSize().width + 24, estado.getPreferredSize().height + 2));
    [btnPrevia, btnSeparar, btnFechar].forEach(b =>
        b.setPreferredSize(new Dimension(b.getPreferredSize().width + 10, Math.max(30, b.getPreferredSize().height + 6))));

    let calculo = null, encerrado = false, mapView = null;

    function distancia() {
        try { spinner.commitEdit(); } catch(e) {}
        return Number(spinner.getValue());
    }

    const pintor = new (Java.extend(MapViewPaintable))({
        paint: function(g0, mv, limites) {
            if (!calculo) return;
            const g = g0.create();
            try {
                g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                const desenha = (geo, linha, fundo) => {
                    const forma = new Path2D(), quinas = [];
                    [].concat(...geo.finais).forEach((p, i) => {
                        const q = mv.getPoint2D(calculo.latlon(p)), x = q.getX(), y = q.getY();
                        if (i) forma.lineTo(x, y); else forma.moveTo(x, y);
                        quinas.push([x, y]);
                    });
                    forma.closePath();
                    g.setColor(fundo); g.fill(forma);
                    g.setColor(linha); g.setStroke(new BasicStroke(2)); g.draw(forma);
                    quinas.forEach(q => g.fillRect(Math.round(q[0]) - 2, Math.round(q[1]) - 2, 5, 5));
                };
                calculo.mudadas.forEach(x => desenha(x, new Color(0, 220, 255), new Color(0, 220, 255, 45)));
                calculo.falhas.forEach(x => desenha(x, new Color(255, 200, 0), new Color(255, 200, 0, 90)));
            } finally { g.dispose(); }
        }
    });

    function redesenhar() {
        if (mapView) mapView.repaint();
    }

    function atualizarPrevia() {
        if (encerrado) return;
        calculo = null;
        let texto = DICA;
        if (btnPrevia.isSelected()) {
            const s = selecao();
            if (s.erro) texto = "<html>" + s.erro.join("<br>") + "</html>";
            else {
                calculo = calcular(s.ways, distancia());
                if (!calculo.grudados) texto = "<html>Nada grudado na seleção.</html>";
                else texto = "<html>" + (calculo.mudadas.length
                    ? plural(calculo.mudadas.length, "polígono será recuado", "polígonos serão recuados") + " (azul)."
                    : "Nenhum polígono pode ser recuado.") +
                    (calculo.falhas.length ? "<br>" + plural(calculo.falhas.length, "estreito demais ficará", "estreitos demais ficarão") +
                        (calculo.falhas.length > 1 ? " como estão" : " como está") + " (amarelo)." : "") + "</html>";
            }
            // O mapa pode ter surgido depois da janela
            const mapa = MainApplication.getMap();
            if (mapa && mapView !== mapa.mapView) {
                mapView = mapa.mapView;
                mapView.addTemporaryLayer(pintor);
            }
        }
        estado.setText(texto);
        redesenhar();
    }

    // Junta os eventos seguidos (seleção, edição, distância) num só recálculo
    const espera = new SwingTimer(120, new ActionListener({ actionPerformed: function() { atualizarPrevia(); } }));
    espera.setRepeats(false);
    const pedir = () => { if (btnPrevia.isSelected() && !encerrado) espera.restart(); };

    const ouveSelecao = new SelectionListener({ selectionChanged: function() { pedir(); } });
    const ouveCamada = new LayerListener({ activeOrEditLayerChanged: function() { pedir(); } });
    const ouveDados = new DataSetListenerAdapter(new DadosListener({ processDatasetEvent: function() { pedir(); } }));

    function encerrar() {
        if (encerrado) return;
        encerrado = true;
        espera.stop();
        calculo = null;
        try { SelectionEventManager.getInstance().removeSelectionListener(ouveSelecao); } catch(e) {}
        try { DatasetEventManager.getInstance().removeDatasetListener(ouveDados); } catch(e) {}
        try { MainApplication.getLayerManager().removeActiveLayerChangeListener(ouveCamada); } catch(e) {}
        if (mapView) {
            try { mapView.removeTemporaryLayer(pintor); } catch(e) {}
            redesenhar();
        }
        // Sem os ouvintes antes do dispose: o "janela fechada" chega depois e, com o contexto
        // do plugin já cancelado, derrubaria o JOSM
        try { [...dialog.getWindowListeners()].forEach(o => dialog.removeWindowListener(o)); } catch(e) {}
        try { dialog.dispose(); } catch(e) {}
        if (globalThis.scriptCleanup === encerrar) globalThis.scriptCleanup = null;
    }

    function separar() {
        const s = selecao();
        if (s.erro) { avisar(s.erro, "warningIcon"); return; }
        const dist = distancia();
        const calc = calcular(s.ways, dist);
        if (!calc.mudadas.length) {
            avisar([calc.falhas.length ? textoFalhas(calc.falhas.length) : "Nada grudado na seleção."], "informationIcon");
            return;
        }
        const r = montarComandos(s.ds, calc);
        UndoRedoHandler.getInstance().add(new SequenceCommand(
            "Separar geometrias (" + plural(calc.mudadas.length, "polígono", "polígonos") + ")", r.cmds));
        Config.getPref().putDouble(PREF_DISTANCIA, dist);
        encerrar();
        const linhas = [plural(calc.mudadas.length, "polígono separado.", "polígonos separados.")];
        if (calc.falhas.length) linhas.push(textoFalhas(calc.falhas.length));
        if (r.soltas) linhas.push("Atenção: também " + (r.soltas === 1 ? "soltou 1 geometria" : "soltou " + r.soltas + " geometrias") + " fora da seleção.");
        avisar(linhas, calc.falhas.length || r.soltas ? "warningIcon" : "informationIcon");
    }

    const linhaDist = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 0));
    linhaDist.add(new JLabel("Distância entre as geometrias (m):"));
    linhaDist.add(spinner);
    const botoes = new JPanel(new FlowLayout(FlowLayout.RIGHT, 6, 0));
    botoes.add(btnPrevia); botoes.add(btnSeparar); botoes.add(btnFechar);
    const painel = new JPanel(new BorderLayout(0, 10));
    painel.setBorder(BorderFactory.createEmptyBorder(12, 12, 12, 12));
    painel.add(linhaDist, BorderLayout.NORTH);
    painel.add(estado, BorderLayout.CENTER);
    painel.add(botoes, BorderLayout.SOUTH);
    dialog.setContentPane(painel);

    btnPrevia.addActionListener(new ActionListener({ actionPerformed: function() { atualizarPrevia(); } }));
    btnSeparar.addActionListener(new ActionListener({ actionPerformed: function() { separar(); } }));
    btnFechar.addActionListener(new ActionListener({ actionPerformed: function() { encerrar(); } }));
    spinner.addChangeListener(new ChangeListener({ stateChanged: function() { pedir(); } }));
    dialog.getRootPane().setDefaultButton(btnSeparar);
    dialog.getRootPane().registerKeyboardAction(
        new ActionListener({ actionPerformed: function() { encerrar(); } }),
        KeyStroke.getKeyStroke("ESCAPE"), JComponent.WHEN_IN_FOCUSED_WINDOW);
    dialog.addWindowListener(new WindowAdapter({ windowClosing: function() { encerrar(); } }));
    SelectionEventManager.getInstance().addSelectionListenerForEdt(ouveSelecao);
    DatasetEventManager.getInstance().addDatasetListener(ouveDados, FireMode.IN_EDT_CONSOLIDATED);
    MainApplication.getLayerManager().addActiveLayerChangeListener(ouveCamada);
    globalThis.scriptCleanup = encerrar;
    // "Reset context" do plugin: fecha a janela e solta os ouvintes antes de o contexto morrer
    if (typeof __josmContextResetHooks__ !== "undefined") {
        __josmContextResetHooks__.register(encerrar);
    }
    if (typeof josmContextResetHooks !== "undefined") {
        josmContextResetHooks.register(encerrar);
    }

    dialog.pack();
    dialog.setResizable(false);
    dialog.setLocationRelativeTo(MainApplication.getMainFrame());
    dialog.setVisible(true);
})();
