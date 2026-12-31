"use strict";

// Imports Java
const JDialog        = Java.type("javax.swing.JDialog");
const JPanel         = Java.type("javax.swing.JPanel");
const JButton        = Java.type("javax.swing.JButton");
const UIManager      = Java.type("javax.swing.UIManager");
const JScrollPane    = Java.type("javax.swing.JScrollPane");
const JLabel         = Java.type("javax.swing.JLabel");
const Box            = Java.type("javax.swing.Box");
const BoxLayout      = Java.type("javax.swing.BoxLayout");
const JProgressBar   = Java.type("javax.swing.JProgressBar");
const JRadioButton         = Java.type("javax.swing.JRadioButton");
const ButtonGroup          = Java.type("javax.swing.ButtonGroup");
const JSpinner             = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel   = Java.type("javax.swing.SpinnerNumberModel");
const JTextField     = Java.type("javax.swing.JTextField");
const JComboBox      = Java.type("javax.swing.JComboBox");
const Timer          = Java.type("javax.swing.Timer");
const BorderFactory  = Java.type("javax.swing.BorderFactory");

const BorderLayout = Java.type("java.awt.BorderLayout");
const Dimension    = Java.type("java.awt.Dimension");
const FlowLayout   = Java.type("java.awt.FlowLayout");
const Color        = Java.type("java.awt.Color");
const Point        = Java.type("java.awt.Point");
const MouseAdapter  = Java.type("java.awt.event.MouseAdapter");
const WindowAdapter = Java.type("java.awt.event.WindowAdapter");

const JavaString   = Java.type("java.lang.String");
const URLEncoder   = Java.type("java.net.URLEncoder");
const URI          = Java.type("java.net.URI");
const HttpClient   = Java.type("java.net.http.HttpClient");
const HttpRequest  = Java.type("java.net.http.HttpRequest");
const BodyHandlers = Java.type("java.net.http.HttpResponse$BodyHandlers");
const Duration     = Java.type("java.time.Duration");

const ByteArrayInputStream = Java.type("java.io.ByteArrayInputStream");
const Executors            = Java.type("java.util.concurrent.Executors");
const ArrayList            = Java.type("java.util.ArrayList");

const Normalizer     = Java.type("java.text.Normalizer");
const NormalizerForm = Java.type("java.text.Normalizer$Form");

const NoteReader      = Java.type("org.openstreetmap.josm.io.NoteReader");
const NoteLayer       = Java.type("org.openstreetmap.josm.gui.layer.NoteLayer");
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");

const Coordinate     = Java.type("org.openstreetmap.gui.jmapviewer.Coordinate");
const MapPolygonImpl = Java.type("org.openstreetmap.gui.jmapviewer.MapPolygonImpl");
const JMapViewer     = Java.type("org.openstreetmap.gui.jmapviewer.JMapViewer");

const ImageProvider  = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes     = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const Path2D         = Java.type("java.awt.geom.Path2D$Double");
const PathIterator   = Java.type("java.awt.geom.PathIterator");

function parsearBytes(bytes) {
    if (bytes === null) return null;
    const stream = new ByteArrayInputStream(bytes);
    try   { return new NoteReader(stream).parse(); }
    finally { try { stream.close(); } catch (e) {} }
}

// Normalização

function removeAcentos(txt) {
    return String(Normalizer.normalize(txt, NormalizerForm.NFD))
                     .replace(/[\u0300-\u036f]/g, "");
}

// Utilitários

// Conteúdo próprio (JLabel) porque a Notification padrão corta textos de várias linhas
function avisar(texto, icone) {
    const html = texto.replace(/&/g, "&amp;").replace(/</g, "&lt;")
                      .replace(/ /g, "&nbsp;").replace(/\n/g, "<br>");
    const rotulo = new JLabel("<html>" + html + "</html>");
    rotulo.setBorder(BorderFactory.createEmptyBorder(0, 0, 6, 24));
    rotulo.setForeground(Color.BLACK);
    const aviso = new Notification();
    aviso.setContent(rotulo);
    aviso.setIcon(UIManager.getIcon("OptionPane." + icone + "Icon")).show();
}

function icone(nome) {
    try { return ImageProvider.get("", nome, ImageSizes.SMALLICON); } catch (e) { return null; }
}

function criarBotao(texto, nomeIcone) {
    const b = new JButton(texto, icone(nomeIcone));
    const d = b.getPreferredSize();
    b.setPreferredSize(new Dimension(d.width + 6, Math.max(30, d.height)));
    return b;
}

// Aceita o número da nota ou o link dela (.../note/123)
function validarId(v) {
    if (!v) {
        avisar("ID obrigatório.", "warning");
        return null;
    }
    const m = /^#?(\d+)$/.exec(v) || /\/notes?\/(\d+)/.exec(v);
    if (!m) {
        avisar("ID inválido.", "warning");
        return null;
    }
    return m[1];
}

function adicionarCamadaNotas(notas, nome) {
    const camada = new NoteLayer(notas, nome);
    const lm     = MainApplication.getLayerManager();
    const layers = lm.getLayers().toArray();
    for (let i = 0; i < layers.length; i++) {
        // Camada com comentários ainda não enviados é mantida
        if (layers[i] instanceof NoteLayer && String(layers[i].getName()) === nome &&
                !layers[i].isModified())
            lm.removeLayer(layers[i]);
    }
    lm.addLayer(camada);
}

// Nominatim
// O resultado é JSON com campo "boundingbox": [minlat, maxlat, minlon, maxlon]

function urlNominatim(lugar, featuretype) {
    const lugClean = String(lugar).trim().replace(/\s+/g, " ");
    let url = "https://nominatim.openstreetmap.org/search?q=" +
              codificar(lugClean) +
              "&format=json&limit=5&accept-language=pt&polygon_geojson=1&polygon_threshold=0.0002";
    if (featuretype) url += "&featuretype=" + featuretype;
    return url;
}

// Parseia um item do resultado do Nominatim em { label, bbox, aneis }
function parsearItemNominatim(item) {
    const bb = item.boundingbox;
    if (!bb) return null;
    const minLat = parseFloat(bb[0]), maxLat = parseFloat(bb[1]);
    const minLon = parseFloat(bb[2]), maxLon = parseFloat(bb[3]);
    if (isNaN(minLat) || isNaN(maxLat) || isNaN(minLon) || isNaN(maxLon)) return null;

    const bbox = (maxLon - minLon > 180)
        ? [-180, minLat, 180, maxLat]
        : [minLon, minLat, maxLon, maxLat];

    let aneis = null;
    const geo = item.geojson;
    if (geo) {
        try {
            if (geo.type === "Polygon") {
                aneis = geo.coordinates;
            } else if (geo.type === "MultiPolygon") {
                aneis = [];
                for (let p = 0; p < geo.coordinates.length; p++)
                    for (let r = 0; r < geo.coordinates[p].length; r++)
                        aneis.push(geo.coordinates[p][r]);
            }
        } catch (e) { aneis = null; }
    }

    const tipo        = item.type        || "";
    const classe      = item.class       || "";
    const addresstype = item.addresstype || ""; // "state","city","country","town" etc.
    const adminLevel  = item.admin_level ? Number(item.admin_level) : null;
    const osmType     = item.osm_type    || "";
    const osmId       = osmType + String(item.osm_id || ""); // chave única: osm_type+osm_id

    // Filtra resultados irrelevantes — bairros, vilas e áreas menores que cidades
    const tiposRejeitados = new Set(["suburb","village","hamlet","quarter","neighbourhood",
                                     "residential","industrial","farm","island","islet"]);
    if (tiposRejeitados.has(tipo) || tiposRejeitados.has(addresstype)) return null;

    // Determina o rótulo de tipo em ordem de confiabilidade:
    const addressLegiveis = {
        "state": "estado", "country": "país", "city": "cidade",
        "town": "município", "county": "município", "district": "distrito",
        "region": "região", "province": "província"
    };
    // admin_level no Brasil: 2=país, 4=estado, 8=município
    const adminLegiveis = { 2: "país", 4: "estado", 5: "região", 6: "mesorregião",
                            7: "microrregião", 8: "município" };

    let tipoLabel = addressLegiveis[addresstype]
                 || (adminLevel !== null ? adminLegiveis[adminLevel] : null)
                 || addressLegiveis[tipo]
                 || "";

    const partes   = (item.display_name || "").split(",");
    const nomeBase = partes[0].trim();
    const contexto = partes.slice(1, 3).join(",").trim();
    const label    = nomeBase + (tipoLabel ? " (" + tipoLabel + ")" : "")
                     + (contexto ? " — " + contexto : "");
    return { label: label, tipo: tipo, osmId: osmId, bbox: bbox, aneis: aneis };
}

// Parseia a lista de resultados do Nominatim.
// Retorna array de { label, tipo, bbox, aneis } ou null se vazio.
function parsearNominatim(bytes) {
    if (!bytes) return null;
    try {
        const txt  = String(new (Java.type("java.lang.String"))(bytes, "UTF-8"));
        const lista = JSON.parse(txt);
        if (!Array.isArray(lista) || lista.length === 0) return null;
        const resultados = [];
        for (let i = 0; i < lista.length; i++) {
            const r = parsearItemNominatim(lista[i]);
            if (r) resultados.push(r);
        }
        return resultados.length > 0 ? resultados : null;
    } catch (e) { return null; }
}

// Área selecionada
// Os testes geométricos usam Path2D (Java) porque o polígono de um país tem
// dezenas de milhares de pontos, e percorrê-los em JavaScript trava a janela.

function criarArea(bbox, aneis) {
    const formas = [];
    (aneis || []).forEach(function (anel) {
        if (anel.length < 3) return;
        const p = new Path2D(PathIterator.WIND_EVEN_ODD, anel.length + 1);
        p.moveTo(anel[0][0], anel[0][1]);
        for (let i = 1; i < anel.length; i++) p.lineTo(anel[i][0], anel[i][1]);
        p.closePath();
        const r = p.getBounds2D();
        formas.push({ path: p, x0: r.getMinX(), x1: r.getMaxX(), y0: r.getMinY(), y1: r.getMaxY() });
    });
    return { bbox: bbox, formas: formas };
}

// Par-ímpar entre os anéis: um ponto dentro de um "buraco" do polígono fica fora da área.
function pontoNaArea(lon, lat, area) {
    const b = area.bbox;
    if (lon < b[0] || lon > b[2] || lat < b[1] || lat > b[3]) return false;
    if (area.formas.length === 0) return true;
    let dentro = false;
    area.formas.forEach(function (f) {
        if (lon >= f.x0 && lon <= f.x1 && lat >= f.y0 && lat <= f.y1 && f.path.contains(lon, lat))
            dentro = !dentro;
    });
    return dentro;
}

function blocoTocaArea(bl, area) {
    if (area.formas.length === 0) return true;
    return area.formas.some(function (f) {
        return bl[0] <= f.x1 && bl[2] >= f.x0 && bl[1] <= f.y1 && bl[3] >= f.y0 &&
               f.path.intersects(bl[0], bl[1], bl[2] - bl[0], bl[3] - bl[1]);
    });
}

// Divide a área em blocos de até 5° x 5° (a API aceita no máximo 25 graus²) e
// fica só com os que tocam o polígono. Países que cruzam o antimeridiano têm
// bbox de -180 a 180, e o polígono descarta tudo o que está entre os dois lados.
function gerarBlocos(area) {
    const LADO = 4.99;
    const b  = area.bbox;
    const nx = Math.max(1, Math.ceil((b[2] - b[0]) / LADO));
    const ny = Math.max(1, Math.ceil((b[3] - b[1]) / LADO));
    const dx = (b[2] - b[0]) / nx, dy = (b[3] - b[1]) / ny;
    const blocos = [];
    for (let i = 0; i < nx; i++) {
        for (let j = 0; j < ny; j++) {
            const bl = [b[0] + i * dx, b[1] + j * dy, b[0] + (i + 1) * dx, b[1] + (j + 1) * dy];
            if (blocoTocaArea(bl, area)) blocos.push(bl);
        }
    }
    return blocos;
}

// Tarefas de download
// Cada tarefa é { url, limite, dividir }. Se a resposta vier cheia (limite
// atingido) ou o servidor não der conta, dividir() devolve tarefas menores.

const API_NOTAS  = "https://api.openstreetmap.org/api/0.6/notes";
const LIMITE     = 1000;  // acima disso o servidor costuma estourar o tempo (HTTP 503)
const MAX_BLOCOS = 80;    // por usuário: com mais blocos que isso, compensa buscar por período

function codificar(txt) {
    return String(URLEncoder.encode(txt, "UTF-8")).replace(/\+/g, "%20");
}

// base: URL já com "?" e os filtros; recebe &bbox e &limit
function tarefaBloco(base, bl, area) {
    const minimo = bl[2] - bl[0] < 0.002 || bl[3] - bl[1] < 0.002;
    const limite = minimo ? 10000 : LIMITE;
    return {
        url: base + "&bbox=" + bl.map(function (v) { return v.toFixed(6); }).join(",") + "&limit=" + limite,
        limite: limite,
        dividir: minimo ? null : function () {
            const mx = (bl[0] + bl[2]) / 2, my = (bl[1] + bl[3]) / 2;
            return [[bl[0], bl[1], mx, my], [mx, bl[1], bl[2], my],
                    [bl[0], my, mx, bl[3]], [mx, my, bl[2], bl[3]]]
                .filter(function (q) { return blocoTocaArea(q, area); })
                .map(function (q) { return tarefaBloco(base, q, area); });
        }
    };
}

function tarefasPorArea(base, area) {
    return gerarBlocos(area).map(function (bl) { return tarefaBloco(base, bl, area); });
}

// Período de criação da nota, em milissegundos
function tarefaPeriodo(base, ini, fim) {
    const iso = function (ms) { return new Date(ms).toISOString().substring(0, 19) + "Z"; };
    return {
        url: base + "&from=" + iso(ini) + "&to=" + iso(fim) + "&limit=" + LIMITE,
        limite: LIMITE,
        dividir: fim - ini < 60000 ? null : function () {
            const meio = Math.floor((ini + fim) / 2);
            return [tarefaPeriodo(base, ini, meio), tarefaPeriodo(base, meio, fim)];
        }
    };
}

function tarefasPorPeriodo(base) {
    const tarefas = [];
    const agora = Date.now() + 86400000;
    let ini = Date.UTC(2004, 0, 1);
    for (let ano = 2014; ini < agora; ano++) {
        const fim = Math.min(agora, Date.UTC(ano, 0, 1));
        tarefas.push(tarefaPeriodo(base, ini, fim));
        ini = fim;
    }
    return tarefas;
}

// Primeiro um pedido só; quem tem poucas notas termina aí. Se vier cheio, a
// busca é repartida pela área (quando ela é pequena o bastante) ou por ano.
function tarefasUsuario(usuario, closed, area) {
    const base = API_NOTAS + "/search?display_name=" + codificar(usuario) + "&closed=" + closed;
    const porArea = area ? tarefasPorArea(base, area) : null;
    if (porArea && porArea.length <= 4) return porArea;
    const limite = area ? 200 : LIMITE;
    return [{
        url: base + "&limit=" + limite,
        limite: limite,
        dividir: function () {
            return porArea && porArea.length <= MAX_BLOCOS ? porArea : tarefasPorPeriodo(base);
        }
    }];
}

// Classe principal

const TEXTO_SEM_AREA = "Nenhuma área (refine com Estado, Cidade)";

function NotasFinder() {
    this._setupUi();
    this._setupListeners();
}

NotasFinder.prototype._setupUi = function () {
    // Campo de busca Nominatim
    this.fieldLugar  = new JTextField(25);
    this.fieldLugar.setToolTipText("Ex: São Paulo, Minas Gerais, Brasil... Vazio = mundo todo");
    this.btnBuscarLugar = criarBotao("Buscar", "dialogs/search");

    // Rótulo que mostra o bbox encontrado
    this.labelBbox = new JLabel(TEXTO_SEM_AREA);
    this.labelBbox.setForeground(new Color(125, 125, 125));

    // Filtros
    const GridBagLayout      = Java.type("java.awt.GridBagLayout");
    const GridBagConstraints = Java.type("java.awt.GridBagConstraints");
    const Insets             = Java.type("java.awt.Insets");

    this.comboTipo  = new JComboBox(["Palavra-chave", "Usuário", "ID"]);
    this.fieldValor = new JTextField(16);

    // Dica contextual HTML — atualizada pelo listener do combo
    this.labelDica = new JLabel("");
    this.labelDica.setVerticalAlignment(Java.type("javax.swing.SwingConstants").TOP);

    // Mapa
    this.miniMapa = new JMapViewer();
    this.miniMapa.setPreferredSize(new Dimension(460, 240));
    this.miniMapa.setZoom(1);

    // Radios
    this.radioAbertas         = new JRadioButton("Apenas abertas", true);
    this.radioAbertasFechadas = new JRadioButton("Abertas e fechadas", false);
    const grp = new ButtonGroup();
    grp.add(this.radioAbertas);
    grp.add(this.radioAbertasFechadas);

    const self_r = this;
    // Spinner de dias para notas fechadas: -1=todas, 0=só abertas, N=fechadas há até N dias
    this.spinnerDias = new JSpinner(new SpinnerNumberModel(-1, -1, 30, 1));
    this.spinnerDias.setPreferredSize(new Dimension(64, this.spinnerDias.getPreferredSize().height));
    this.spinnerDias.setToolTipText("<html>Dias desde fechamento:<br>"
        + "<b>-1</b> = todas as notas fechadas<br>"
        + "<b>0</b> = apenas abertas<br>"
        + "<b>N</b> = fechadas há até Max. 30 dias</html>");
    const labelDias  = new JLabel("Dias:");
    const labelDias2 = new JLabel("desde o fechamento (-1 = todas)");
    const habilitarDias = function (sim) { // só vale com "Abertas e fechadas"
        [labelDias, self_r.spinnerDias, labelDias2].forEach(function (c) { c.setEnabled(sim); });
    };

    this._habilitarDias = habilitarDias;
    habilitarDias(false);
    this.radioAbertas.addActionListener(function() {
        habilitarDias(false);
    });
    this.radioAbertasFechadas.addActionListener(function() {
        habilitarDias(true);
    });

    // Uma grade só para toda a janela: rótulos na coluna 0, controles na coluna 1
    // e dica na coluna 2, para tudo ficar alinhado.
    const grade = new JPanel(new GridBagLayout());
    const por = function (comp, x, y, larg, extra) {
        const c = new GridBagConstraints();
        c.gridx = x; c.gridy = y; c.gridwidth = larg;
        c.anchor = GridBagConstraints.WEST;
        c.insets = new Insets(3, x === 0 ? 0 : 6, 3, 0);
        Object.keys(extra || {}).forEach(function (k) { c[k] = extra[k]; });
        grade.add(comp, c);
    };
    const HORIZ = GridBagConstraints.HORIZONTAL;
    const linhaDias = new JPanel(new FlowLayout(FlowLayout.LEFT, 0, 0));
    linhaDias.add(this.spinnerDias);
    linhaDias.add(Box.createHorizontalStrut(6));
    linhaDias.add(labelDias2);

    por(new JLabel("Local:"), 0, 0, 1);
    por(this.fieldLugar,      1, 0, 2, { fill: HORIZ, weightx: 1 });
    por(this.btnBuscarLugar,  3, 0, 1);
    por(this.labelBbox,       1, 1, 3, { fill: HORIZ });
    por(this.miniMapa,        0, 2, 4, { fill: GridBagConstraints.BOTH, weighty: 1 });
    por(new JLabel("Filtro:"), 0, 3, 1);
    por(this.comboTipo,       1, 3, 1, { fill: HORIZ });
    por(new JLabel("Valor:"), 0, 4, 1);
    por(this.fieldValor,      1, 4, 1, { fill: HORIZ });
    por(new JLabel("Notas:"), 0, 5, 1);
    por(this.radioAbertas,    1, 5, 1);
    por(this.radioAbertasFechadas, 1, 6, 1);
    por(labelDias,            0, 7, 1);
    por(linhaDias,            1, 7, 3);
    por(this.labelDica,       2, 3, 2, { gridheight: 4, fill: GridBagConstraints.BOTH });

    // Painel de Progresso Embedded
    this.labelStatus = new JLabel("Aguardando busca...");

    this.barraProgresso = new JProgressBar(0, 100);
    this.barraProgresso.setStringPainted(true);
    this.barraProgresso.setPreferredSize(new Dimension(450, 22));

    this.btnCancelarBusca = criarBotao("Cancelar Busca", "cancel");
    this.btnCancelarBusca.setEnabled(false);

    const painelProgHeader = new JPanel(new BorderLayout(5, 0));
    painelProgHeader.setBorder(BorderFactory.createEmptyBorder(0, 2, 4, 0));
    painelProgHeader.add(this.labelStatus, BorderLayout.CENTER);
    painelProgHeader.add(this.btnCancelarBusca, BorderLayout.EAST);

    this.painelProgresso = new JPanel();
    this.painelProgresso.setLayout(new BoxLayout(this.painelProgresso, BoxLayout.Y_AXIS));
    this.painelProgresso.setBorder(BorderFactory.createTitledBorder("Progresso da Busca"));
    this.painelProgresso.add(painelProgHeader);
    this.painelProgresso.add(this.barraProgresso);

    // Painel principal
    this.panel = new JPanel(new BorderLayout(0, 6));
    this.panel.setBorder(BorderFactory.createEmptyBorder(8, 10, 4, 10));
    this.panel.add(grade, BorderLayout.CENTER);
    this.panel.add(this.painelProgresso, BorderLayout.SOUTH);

    this._area  = null; // área encontrada pelo Nominatim (ver criarArea) — null = nenhuma
    this._lugar = "";   // texto que gerou a área
    this._pararBusca = null; // encerra a busca de notas em andamento
    this._pararLugar = null; // encerra a busca de local em andamento
};

NotasFinder.prototype._atualizarDica = function (tipo) {
    if (tipo === "Usuário") {
        this.labelDica.setText(
            "<html><div style='color:#b36200;font-size:10px;padding:2px 4px;'>" +
            "<b>Usuário</b>: busca global<br>" +
            "ou restrita a um local.<br>" +
            "Nome completo e exato,<br>como aparece no OSM.</div></html>");
    } else if (tipo === "ID") {
        this.labelDica.setText(
            "<html><div style='color:#b36200;font-size:10px;padding:2px 4px;'>" +
            "<b>ID</b> faz busca global direta.<br>" +
            "O campo Local será ignorado.<br>" +
            "Digite o número ou o link<br>" +
            "da nota no campo Valor.</div></html>");
    } else {
        this.labelDica.setText(
            "<html><div style='color:#b36200;font-size:10px;padding:2px 4px;'>" +
            "Sem local: busca global<br>" +
            "em todas as notas do OSM.<br>" +
            "Com local: busca apenas<br>" +
            "na área selecionada.</div></html>");
    }
};

NotasFinder.prototype._setupListeners = function () {
    const self = this;

    // Botão Buscar: consulta Nominatim e atualiza bbox + mapa
    this.btnBuscarLugar.addActionListener(function (_e) {
        self._buscarNominatim();
    });

    // Enter no campo de lugar também dispara a busca
    this.fieldLugar.addActionListener(function (_e) {
        self._buscarNominatim();
    });

    this.btnCancelarBusca.addActionListener(function (_e) {
        if (!self._pararBusca) return;
        self._pararBusca();
        self.labelStatus.setText("Busca cancelada.");
    });

    // Listener do combo: atualiza dica, radios e valida combinações
    this.comboTipo.addActionListener(function (_e) {
        const tipo = String(self.comboTipo.getSelectedItem());
        self.radioAbertas.setEnabled(tipo !== "ID");
        self.radioAbertasFechadas.setEnabled(tipo !== "ID");
        self._habilitarDias(tipo !== "ID" && self.radioAbertasFechadas.isSelected());
        self._atualizarDica(tipo);
    });
    // Inicializa dica com o valor padrão do combo
    self._atualizarDica(String(self.comboTipo.getSelectedItem()));
};

// Consulta Nominatim de forma assíncrona e atualiza bbox + mapa.
NotasFinder.prototype._buscarNominatim = function () {
    const self  = this;
    const lugar = String(this.fieldLugar.getText()).trim();
    if (!lugar) {
        this._definirArea(null);
        avisar("Digite um local para buscar. Sem local, a busca é no mundo todo.", "information");
        return;
    }

    // Sempre busca com state, country e sem filtro em paralelo
    const featuretypes = ["state", "country", null];

    this.btnBuscarLugar.setEnabled(false);
    const textoAnterior = this.labelBbox.getText();
    this.labelBbox.setText("Buscando: " + lugar + "...");

    const client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(10)).build();

    // Dispara uma requisição por featuretype em paralelo
    const futures = featuretypes.map(function(ft) {
        const url = urlNominatim(lugar, ft);
        const req  = HttpRequest.newBuilder()
            .uri(URI.create(url))
            .timeout(Duration.ofSeconds(15))
            .header("User-Agent", "JOSM-Plugin-Notas/1.0")
            .header("Accept-Language", "pt")
            .GET().build();
        return client.sendAsync(req, BodyHandlers.ofByteArray());
    });

    // Timer aguarda todos os futures sem bloquear a EDT
    const timerNom = new Timer(50, null);
    timerNom.setRepeats(true);
    timerNom.addActionListener(function (_e) {
        if (futures.some(function(f) { return !f.isDone(); })) return;
        timerNom.stop();
        self._pararLugar = null;
        self.btnBuscarLugar.setEnabled(true);
        try {
            // Mescla resultados deduplcando por osm_id — evita cidade=estado com mesmo nome
            const todos = [];
            const idsVistos = {};
            let falhas = 0;
            futures.forEach(function(f) {
                try {
                    const resp = f.get();
                    if (resp.statusCode() >= 400) { falhas++; return; }
                    const lista = parsearNominatim(resp.body());
                    if (!lista) return;
                    lista.forEach(function(r) {
                        const chave = r.osmId || r.label;
                        if (!idsVistos[chave]) {
                            idsVistos[chave] = true;
                            todos.push(r);
                        }
                    });
                } catch(e) { falhas++; }
            });

            if (todos.length === 0) {
                self._definirArea(null);
                self.labelBbox.setText(falhas ? "O servidor de busca (Nominatim) não respondeu. Tente de novo."
                                              : "Local não encontrado: " + lugar);
                return;
            }

            // Um único resultado: aplica direto; vários: mostra lista navegável por teclado
            let escolhido;
            if (todos.length === 1) {
                escolhido = todos[0];
            } else {
                const JList        = Java.type("javax.swing.JList");
                const DefaultListModel = Java.type("javax.swing.DefaultListModel");
                const ListSelectionModel = Java.type("javax.swing.ListSelectionModel");

                const model = new DefaultListModel();
                todos.forEach(function(r) { model.addElement(r.label); });

                const lista = new JList(model);
                lista.setSelectionMode(ListSelectionModel.SINGLE_SELECTION);
                lista.setSelectedIndex(0);
                lista.setVisibleRowCount(Math.min(todos.length, 8));

                const scroll = new JScrollPane(lista);
                scroll.setPreferredSize(new Dimension(420, lista.getPreferredScrollableViewportSize().height));

                const dlgSel = new JDialog(MainApplication.getMainFrame(), "Selecione o local", true);
                dlgSel.setLayout(new BorderLayout());
                const lblSel = new JLabel("  Selecione o local:");
                lblSel.setBorder(BorderFactory.createEmptyBorder(6, 4, 4, 4));
                dlgSel.add(lblSel, BorderLayout.NORTH);
                dlgSel.add(scroll, BorderLayout.CENTER);

                const btnOkSel  = criarBotao("OK", "ok");
                const btnCanSel = criarBotao("Cancelar", "cancel");
                const pBtnSel   = new JPanel(new FlowLayout(FlowLayout.CENTER, 8, 6));
                pBtnSel.add(btnOkSel); pBtnSel.add(btnCanSel);
                dlgSel.add(pBtnSel, BorderLayout.SOUTH);

                const selIdx = [- 1]; // -1 = cancelado

                btnOkSel.addActionListener(function() {
                    selIdx[0] = lista.getSelectedIndex();
                    dlgSel.dispose();
                });
                btnCanSel.addActionListener(function() { dlgSel.dispose(); });

                // Enter ou duplo clique na lista confirmam a seleção
                dlgSel.getRootPane().setDefaultButton(btnOkSel);
                lista.addMouseListener(new (Java.extend(MouseAdapter, {
                    mouseClicked: function(e) { if (e.getClickCount() === 2) btnOkSel.doClick(); }
                }))());

                self._dlgSel = dlgSel;
                dlgSel.pack();
                dlgSel.setLocationRelativeTo(MainApplication.getMainFrame());
                dlgSel.setVisible(true); // modal — bloqueia até fechar
                self._dlgSel = null;

                if (selIdx[0] < 0) {
                    self.labelBbox.setText(textoAnterior); // mantém a área que já estava escolhida
                    return;
                }
                escolhido = todos[selIdx[0]];
            }

            self._definirArea(escolhido.bbox, escolhido.aneis, lugar);
        } catch (ex) {
            self.labelBbox.setText("Erro ao buscar: " + ex);
            self._area = null;
        }
    });
    this._pararLugar = function () {
        timerNom.stop();
        futures.forEach(function (f) { try { f.cancel(true); } catch (e) {} });
        self._pararLugar = null;
    };
    timerNom.start();
};

// Guarda a área escolhida e a mostra no mapa; sem bbox, volta para o mundo todo.
NotasFinder.prototype._definirArea = function (bbox, aneis, lugar) {
    if (!bbox) {
        if (this._area) this._atualizarMapa(null);
        this._area  = null;
        this._lugar = "";
        this.labelBbox.setText(TEXTO_SEM_AREA);
        return;
    }
    this._area  = criarArea(bbox, aneis);
    this._lugar = lugar;
    this.labelBbox.setText(
        "Lat " + bbox[1].toFixed(3) + " a " + bbox[3].toFixed(3) +
        "  /  Lon " + bbox[0].toFixed(3) + " a " + bbox[2].toFixed(3) +
        (aneis ? " (polígono)" : " (retângulo)"));
    this._atualizarMapa(bbox, aneis);
};

// bbox = [minLon, minLat, maxLon, maxLat]
// aneis = lista de anéis do polígono real (opcional)
NotasFinder.prototype._atualizarMapa = function (bbox, aneis) {
    try { this.miniMapa.setMapPolygonList(new ArrayList()); } catch (e1) {
        try { this.miniMapa.setMapMarkerList(new ArrayList()); } catch (e2) {}
    }
    if (!bbox) return;
    const [minx, miny, maxx, maxy] = bbox;

    const delta = Math.max(Math.abs(maxy - miny), Math.abs(maxx - minx));
    this.miniMapa.setZoom(delta < 0.5 ? 12 : delta < 1 ? 10 : delta < 5 ? 8
                        : delta < 10 ? 7 : delta < 20 ? 6 : delta > 100 ? 2 : 5);

    try {
        if (aneis && aneis.length > 0) {
            // Desenha o contorno real do polígono — um MapPolygonImpl por anel.
            // Em polígonos grandes pula pontos e ilhas minúsculas: é só ilustração.
            const nPontos = aneis.reduce(function (n, a) { return n + a.length; }, 0);
            const passo   = Math.max(1, Math.ceil(nPontos / 3000));
            aneis.forEach(function(anel) {
                if (anel.length < 3 * passo && aneis.length > 1) return;
                const vList = new ArrayList();
                for (let i = 0; i < anel.length; i += passo) {
                    vList.add(new Coordinate(anel[i][1], anel[i][0])); // lat, lon
                }
                // Fecha o anel se necessário
                if (anel.length > 0) {
                    vList.add(new Coordinate(anel[0][1], anel[0][0]));
                }
                const poly = new MapPolygonImpl(vList);
                poly.setColor(Color.RED);
                poly.setBackColor(new Color(255, 0, 0, 60));
                this.miniMapa.addMapPolygon(poly);
            }.bind(this));
        } else {
            // Sem polígono real: desenha o retângulo do bbox
            const vList = new ArrayList();
            vList.add(new Coordinate(maxy, minx)); vList.add(new Coordinate(maxy, maxx));
            vList.add(new Coordinate(miny, maxx)); vList.add(new Coordinate(miny, minx));
            vList.add(new Coordinate(maxy, minx));
            const poly = new MapPolygonImpl(vList);
            poly.setColor(Color.RED);
            poly.setBackColor(new Color(255, 0, 0, 100));
            this.miniMapa.addMapPolygon(poly);
        }
        this.miniMapa.setDisplayToFitMapElements(false, false, true);
    } catch (ex) {
        const cp = this.miniMapa.getMapPosition((miny + maxy) / 2, (minx + maxx) / 2);
        this.miniMapa.setCenter(cp || new Point(210, 160));
    }
};
// Fluxo principal

NotasFinder.prototype.run = function () {
    const self = this;
    const dlg = new JDialog(MainApplication.getMainFrame(), "Baixar Notas", false);
    dlg.setDefaultCloseOperation(2);

    const btnOk  = criarBotao("Buscar Notas", "note_search");
    const btnCan = criarBotao("Fechar", "cancel");
    this.btnOk = btnOk;

    const painelBotoes = new JPanel(new FlowLayout(FlowLayout.CENTER, 10, 6));
    painelBotoes.add(btnOk);
    painelBotoes.add(btnCan);

    const painelTotal = new JPanel(new BorderLayout());
    painelTotal.add(this.panel, BorderLayout.CENTER);
    painelTotal.add(painelBotoes, BorderLayout.SOUTH);

    dlg.setContentPane(painelTotal);
    dlg.pack();
    dlg.setLocationRelativeTo(MainApplication.getMainFrame());

    let isCleanedUp = false;
    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        // Para timers e downloads antes de fechar a janela
        [self._pararBusca, self._pararLugar].forEach(function (parar) {
            try { if (parar) parar(); } catch(e) {}
        });
        try { if (self._dlgSel) self._dlgSel.dispose(); } catch(e) {}

        if (dlg) {
            try {
                const listeners = dlg.getWindowListeners();
                for (let i = 0; i < listeners.length; i++) {
                    dlg.removeWindowListener(listeners[i]);
                }
            } catch(e) {}
            try { dlg.dispose(); } catch(e) {}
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

    dlg.addWindowListener(new (Java.extend(WindowAdapter, {
        windowClosing: function() { cleanup(); }
    }))());

    btnOk.addActionListener(function (_e) { self._iniciarBusca(); });
    this.fieldValor.addActionListener(function (_e) { if (btnOk.isEnabled()) self._iniciarBusca(); });
    btnCan.addActionListener(function (_e) { cleanup(); });

    dlg.setVisible(true);
};

NotasFinder.prototype._iniciarBusca = function () {
    const tipoFiltro = String(this.comboTipo.getSelectedItem());
    const valor      = String(this.fieldValor.getText()).trim().replace(/\s+/g, " ");
    // closed=0: só abertas | closed=-1: todas sem limite | closed=N: fechadas há até N dias
    const closed     = this.radioAbertas.isSelected() ? 0 : Number(this.spinnerDias.getValue());

    // Busca por ID — ignora o campo Local
    if (tipoFiltro === "ID") {
        const id = validarId(valor);
        if (id !== null)
            this._executarBusca([{ url: API_NOTAS + "/" + id }], function () { return true; });
        return;
    }

    // O texto do campo Local precisa corresponder à área já buscada
    const lugar = String(this.fieldLugar.getText()).trim();
    if (!lugar) {
        this._definirArea(null);
    } else if (!this._area || lugar !== this._lugar) {
        avisar("Clique em 'Buscar' para localizar \"" + lugar + "\" antes,\nou apague o campo Local.", "warning");
        return;
    }
    const area = this._area;
    const naArea = function (note) {
        const ll = note.getLatLon();
        return !area || pontoNaArea(ll.lon(), ll.lat(), area);
    };

    if (tipoFiltro === "Usuário") {
        if (!valor) {
            avisar("Informe o nome do usuário.", "warning");
            return;
        }
        // A API já devolve só as notas em que o usuário participou
        this._executarBusca(tarefasUsuario(valor, closed, area), naArea);
        return;
    }

    // Palavra-chave
    if (!area && !valor) {
        avisar("Informe a Palavra-chave ou busque um local primeiro.", "warning");
        return;
    }
    const valorNorm = removeAcentos(valor.toLowerCase());
    const temTexto = function (note) {
        if (!valorNorm) return true;
        const comments = note.getComments().toArray();
        for (let c = 0; c < comments.length; c++) {
            const txt = removeAcentos(String(comments[c].getText() || "").toLowerCase());
            if (txt.indexOf(valorNorm) !== -1) return true;
        }
        return false;
    };
    const tarefas = area
        ? tarefasPorArea(API_NOTAS + "?closed=" + closed, area)
        : [{ url: API_NOTAS + "/search?q=" + codificar(valor) + "&closed=" + closed + "&limit=" + LIMITE,
             limite: LIMITE }];
    this._executarBusca(tarefas, function (note) { return naArea(note) && temTexto(note); });
};

// Motor central: fila de tarefas + HttpClient.sendAsync, acompanhada por um Timer

const NUM_WORKERS = 20; // máximo de downloads simultâneos (o servidor leva uns 5 s por bloco)

NotasFinder.prototype._executarBusca = function (tarefas, aceita) {
    const self  = this;
    const fila  = tarefas.slice();
    const ativas = [];
    const notas = new ArrayList();
    const vistos = {};
    let total = fila.length, concluidos = 0, falhas = 0, incompletos = 0, pausaAte = 0;

    if (total === 0) {
        avisar("Nenhum bloco dentro da área. Busque o local novamente.", "warning");
        return;
    }

    const executor = Executors.newFixedThreadPool(4);
    const client = HttpClient.newBuilder()
        .connectTimeout(Duration.ofSeconds(15)).executor(executor).build();
    const timer = new Timer(50, null);

    const encerrar = function () {
        timer.stop();
        ativas.forEach(function (a) { try { a.future.cancel(true); } catch (e) {} });
        ativas.length = 0;
        executor.shutdownNow();
        self._pararBusca = null;
        self.btnCancelarBusca.setEnabled(false);
        self.btnOk.setEnabled(true);
    };
    this._pararBusca = encerrar;
    this.btnCancelarBusca.setEnabled(true);
    this.btnOk.setEnabled(false);

    const atualizar = function () {
        self.barraProgresso.setMaximum(total);
        self.barraProgresso.setValue(concluidos);
        self.barraProgresso.setString(concluidos + " de " + total);
        self.labelStatus.setText(notas.size() + " nota(s) até agora...");
    };
    atualizar();

    const repartir = function (tarefa) {
        const partes = tarefa.dividir();
        partes.forEach(function (p) { fila.push(p); });
        total += partes.length;
        concluidos++;
    };

    // Devolve uma mensagem se a busca inteira deve parar
    const processar = function (tarefa, future) {
        let status = 0, corpo = null;
        try {
            const resp = future.get();
            status = resp.statusCode();
            corpo  = resp.body();
        } catch (ex) { /* sem conexão ou tempo esgotado: status 0 */ }

        if (status === 404 || status === 410) { concluidos++; return null; }
        if (status >= 400 && status < 500 && status !== 429) {
            const msg = String(new JavaString(corpo, "UTF-8"));
            if (/^User .* not known/.test(msg))
                return "Usuário não encontrado no OSM.\nO nome precisa ser completo e exato, " +
                       "com maiúsculas, minúsculas e acentos.";
            falhas++; concluidos++;
            return null;
        }
        let lidas = null;
        if (status === 200) {
            try { lidas = parsearBytes(corpo).toArray(); } catch (ex) { lidas = null; }
        }
        if (lidas === null) {
            tarefa.tentativas = (tarefa.tentativas || 0) + 1;
            if (status >= 500 && tarefa.dividir) {
                repartir(tarefa);          // pesado demais para o servidor
            } else if (tarefa.tentativas < 3) {
                pausaAte = Date.now() + (status === 429 ? 5000 : 1000);
                fila.push(tarefa);
            } else {
                falhas++; concluidos++;
            }
            return null;
        }
        for (let j = 0; j < lidas.length; j++) {
            const nid = String(lidas[j].getId());
            if (vistos[nid]) continue;
            vistos[nid] = true;
            if (aceita(lidas[j])) notas.add(lidas[j]);
        }
        if (tarefa.limite && lidas.length >= tarefa.limite) {
            if (tarefa.dividir) { repartir(tarefa); return null; }
            incompletos++;
        }
        concluidos++;
        return null;
    };

    const finalizar = function () {
        encerrar();
        self.labelStatus.setText(notas.size() + " nota(s) encontrada(s)." +
            (falhas ? " Falhas: " + falhas + "." : ""));
        const extra = (falhas ? "\n" + falhas + " pedido(s) falharam; pode haver mais notas." : "") +
            (incompletos ? "\nLimite de notas da API atingido; pode haver mais notas." : "");
        if (notas.size() > 0) {
            adicionarCamadaNotas(notas, "Notas");
            avisar(notas.size() + " nota(s) encontrada(s)." + extra, extra ? "warning" : "information");
        } else if (falhas) {
            avisar("A busca falhou: o servidor do OSM não respondeu. Tente de novo.", "error");
        } else {
            avisar("Nenhuma nota encontrada com os filtros informados." + extra, "warning");
        }
    };

    timer.addActionListener(function (_e) {
        for (let i = 0; i < ativas.length; i++) {
            if (!ativas[i].future.isDone()) continue;
            const a = ativas.splice(i, 1)[0];
            const erro = processar(a.tarefa, a.future);
            if (erro) {
                encerrar();
                self.labelStatus.setText("Usuário não encontrado.");
                avisar(erro, "warning");
                return;
            }
            atualizar();
            break; // uma resposta por vez, para a janela não travar
        }
        while (fila.length > 0 && ativas.length < NUM_WORKERS && Date.now() >= pausaAte) {
            const tarefa = fila.shift();
            const req = HttpRequest.newBuilder()
                .uri(URI.create(tarefa.url))
                .timeout(Duration.ofSeconds(40))
                .header("User-Agent", "JOSM-Plugin-Notas/1.0")
                .GET().build();
            ativas.push({ tarefa: tarefa, future: client.sendAsync(req, BodyHandlers.ofByteArray()) });
        }
        if (fila.length === 0 && ativas.length === 0) finalizar();
    });
    timer.start();
};

// Ponto de entrada
new NotasFinder().run();
