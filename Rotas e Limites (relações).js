"use strict";

// Edita várias rotas ou vários limites ao mesmo tempo, em três blocos na ordem do trabalho:
//   1. Relações: lista das rotas ou dos limites (tiradas das vias selecionadas no mapa); as linhas marcadas são o alvo.
//   2. Membros: adiciona/remove as vias selecionadas em todas as relações marcadas.
//   3. Rotas: setas de direção no mapa e correção dos roles forward/backward.
//      Limites: verificação do contorno, com as pontas soltas.

// --- Importações de API ---
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const MapViewPaintable = Java.type("org.openstreetmap.josm.gui.layer.MapViewPaintable");
const AutoScaleAction = Java.type("org.openstreetmap.josm.actions.AutoScaleAction");
const RelationEditor  = Java.type("org.openstreetmap.josm.gui.dialogs.relation.RelationEditor");
const WindowGeometry  = Java.type("org.openstreetmap.josm.gui.util.WindowGeometry");
const ImageProvider   = Java.type("org.openstreetmap.josm.tools.ImageProvider");
const ImageSizes      = Java.type("org.openstreetmap.josm.tools.ImageProvider$ImageSizes");
const AlphanumComparator = Java.type("org.openstreetmap.josm.tools.AlphanumComparator");
const SwingUtilities  = Java.type("javax.swing.SwingUtilities");
const JOptionPane     = Java.type("javax.swing.JOptionPane");
const JDialog         = Java.type("javax.swing.JDialog");
const JButton         = Java.type("javax.swing.JButton");
const JRadioButton    = Java.type("javax.swing.JRadioButton");
const ButtonGroup     = Java.type("javax.swing.ButtonGroup");
const JComboBox       = Java.type("javax.swing.JComboBox");
const RowFilter       = Java.type("javax.swing.RowFilter");
const JCheckBox       = Java.type("javax.swing.JCheckBox");
const JPanel          = Java.type("javax.swing.JPanel");
const JLabel          = Java.type("javax.swing.JLabel");
const JTable          = Java.type("javax.swing.JTable");
const JScrollPane     = Java.type("javax.swing.JScrollPane");
const DefaultTableModel = Java.type("javax.swing.table.DefaultTableModel");
const TableRowSorter  = Java.type("javax.swing.table.TableRowSorter");
const RowSorterSortKey = Java.type("javax.swing.RowSorter$SortKey");
const SortOrder       = Java.type("javax.swing.SortOrder");
const ListSelectionModel = Java.type("javax.swing.ListSelectionModel");
const BoxLayout       = Java.type("javax.swing.BoxLayout");
const BorderFactory   = Java.type("javax.swing.BorderFactory");
const Color           = Java.type("java.awt.Color");
const BasicStroke     = Java.type("java.awt.BasicStroke");
const RenderingHints  = Java.type("java.awt.RenderingHints");
const BorderLayout    = Java.type("java.awt.BorderLayout");
const CardLayout      = Java.type("java.awt.CardLayout");
const FlowLayout      = Java.type("java.awt.FlowLayout");
const GridLayout      = Java.type("java.awt.GridLayout");
const AlphaComposite  = Java.type("java.awt.AlphaComposite");
const Dimension       = Java.type("java.awt.Dimension");
const Path2D          = Java.type("java.awt.geom.Path2D");
const ArrayList       = Java.type("java.util.ArrayList");
const WindowAdapter   = Java.extend(Java.type("java.awt.event.WindowAdapter"));
const MouseAdapter    = Java.extend(Java.type("java.awt.event.MouseAdapter"));
const ActionListener  = Java.extend(Java.type("java.awt.event.ActionListener"));
const ListSelectionListener = Java.extend(Java.type("javax.swing.event.ListSelectionListener"));

const SequenceCommand = Java.type("org.openstreetmap.josm.command.SequenceCommand");
const ChangeRelationMemberRoleCommand = Java.type("org.openstreetmap.josm.command.ChangeRelationMemberRoleCommand");
const ChangeMembersCommand = Java.type("org.openstreetmap.josm.command.ChangeMembersCommand");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const Relation        = Java.type("org.openstreetmap.josm.data.osm.Relation");
const RelationMember  = Java.type("org.openstreetmap.josm.data.osm.RelationMember");
const SelectionEventManager = Java.type("org.openstreetmap.josm.data.osm.event.SelectionEventManager");
const DatasetEventManager   = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager");
const FireMode              = Java.type("org.openstreetmap.josm.data.osm.event.DatasetEventManager$FireMode");
const DataSetListenerAdapter = Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter");
const DataSelectionListener = Java.extend(Java.type("org.openstreetmap.josm.data.osm.DataSelectionListener"));
const DataSetChanged        = Java.extend(Java.type("org.openstreetmap.josm.data.osm.event.DataSetListenerAdapter$Listener"));
const ActiveLayerChangeListener = Java.extend(Java.type("org.openstreetmap.josm.gui.layer.MainLayerManager$ActiveLayerChangeListener"));

// --- Faxina prévia de instâncias anteriores ---
if (globalThis.__scriptCleanup__) {
    try { globalThis.__scriptCleanup__(); } catch(e) {}
}
if (globalThis.scriptCleanup) {
    try { globalThis.scriptCleanup(); } catch(e) {}
}
if (globalThis.busRouteTool) {
    try { globalThis.busRouteTool.removeArrows(); } catch(e) {}
}

// --- Constantes e utilitários ---
const TIPOS_ROTA = ["route", "route_master", "superroute"];
const COL_REF = 0, COL_NOME = 1, COL_VIAS = 2, COL_TIPO = 3, COL_ID = 4, COL_REL = 5;
const PREF_JANELA = "scripts_josm.rotas_onibus.janela";
const COR_COM_DIRECAO = new Color(0, 100, 255);
const COR_SEM_DIRECAO = Color.YELLOW;
const COR_AVISO = new Color(190, 80, 0);

const plural = (n, um, varios) => n + " " + (n === 1 ? um : varios);
const nVias = n => plural(n, "via", "vias");
const nRels = n => plural(n, "relação", "relações");
const contem = (lista, x) => lista.some(y => y.equals(x));
const usavel = rel => rel.getDataSet() !== null && rel.isUsable();
const ehLimite = rel => rel.get("type") === "boundary" ||
    (rel.get("type") === "multipolygon" && !!rel.get("boundary"));
const ehRota = rel => TIPOS_ROTA.includes(rel.get("type"));
// "route: bus", "route: road", "route_master: bus", "boundary: administrative"
const nomeTipo = rel => {
    const tipo = rel.get("type");
    const valor = tipo && rel.get(ehLimite(rel) ? "boundary" : tipo);
    return tipo ? (valor ? tipo + ": " + valor : tipo) : "?";
};
const nomeRel = rel => {
    if (ehLimite(rel)) return rel.get("name") || "sem nome";
    const ref = rel.get("ref"), nome = rel.get("name") || "sem nome";
    return ref ? ref + " - " + nome : nome;
};
const comparaTexto = (a, b) => AlphanumComparator.getInstance().compare(String(a), String(b));
const comparaNumero = (a, b) => Math.sign((parseInt(a, 10) || 0) - (parseInt(b, 10) || 0));

// Paradas e plataformas não têm direção, mesmo quando a plataforma é uma via
function ehParada(membro) {
    if (/^(platform|stop)/.test(membro.getRole())) return true;
    const p = membro.getMember();
    return p.get("public_transport") === "platform" || p.get("highway") === "platform"
        || p.get("railway") === "platform";
}

// Sentido de cada via pela ordem dos membros: "forward", "backward" ou null se não dá para saber.
// Em cada trecho contínuo, escolhe os sentidos em que o fim de uma via encosta no começo da próxima.
function descobrirSentidos(membros) {
    const sentidos = membros.map(() => null);
    const trechos = [];
    let trecho = null;
    membros.forEach((m, i) => {
        if (!m.isWay() || ehParada(m)) return;
        const via = m.getWay();
        if (!via.isUsable() || via.getNodesCount() < 2) { trecho = null; return; }
        const nos = Array.from(via.getNodes().toArray()).map(n => n.getUniqueId());
        const fechada = via.isClosed(); // rotatória: entra e sai por qualquer nó
        const v = { i: i, via: via, role: m.getRole(), fechada: fechada,
            pontas: new Set(fechada ? nos : [nos[0], nos[nos.length - 1]]),
            // estado 0 = forward, 1 = backward
            entrada: fechada ? null : [nos[0], nos[nos.length - 1]],
            saida: fechada ? null : [nos[nos.length - 1], nos[0]] };
        const anterior = trecho && trecho[trecho.length - 1];
        if (!anterior || !Array.from(v.pontas).some(n => anterior.pontas.has(n))) trechos.push(trecho = []);
        trecho.push(v);
    });

    // 0 se a via a (no sentido sa) termina onde b (no sentido sb) começa
    const salto = (a, sa, b, sb) => {
        if (a.fechada && b.fechada) return 0;
        if (a.fechada) return a.pontas.has(b.entrada[sb]) ? 0 : 1;
        if (b.fechada) return b.pontas.has(a.saida[sa]) ? 0 : 1;
        return a.saida[sa] === b.entrada[sb] ? 0 : 1;
    };
    // Menor custo do trecho com cada via em cada sentido; peso = custo de contrariar um role existente
    const resolver = (vias, peso) => {
        const proprio = (v, s) => (v.role === "forward" && s === 1) || (v.role === "backward" && s === 0) ? peso : 0;
        const ida = [], volta = [];
        const passo = (custos, k, k2, custoSalto) => [0, 1].map(s => proprio(vias[k], s) + (vias[k2]
            ? Math.min(custos[k2][0] + custoSalto(0, s), custos[k2][1] + custoSalto(1, s)) : 0));
        for (let k = 0; k < vias.length; k++)
            ida[k] = passo(ida, k, k - 1, (s2, s) => salto(vias[k - 1], s2, vias[k], s));
        for (let k = vias.length - 1; k >= 0; k--)
            volta[k] = passo(volta, k, k + 1, (s2, s) => salto(vias[k], s, vias[k + 1], s2));
        return vias.map((v, k) => {
            const dif = (ida[k][0] + volta[k][0] - proprio(v, 0)) - (ida[k][1] + volta[k][1] - proprio(v, 1));
            return v.fechada || Math.abs(dif) < 1e-9 ? null : dif < 0 ? "forward" : "backward";
        });
    };

    trechos.forEach(vias => {
        // Se os roles já existentes indicam a ordem contrária, percorre o trecho de trás para a frente
        let saldo = 0;
        resolver(vias, 0).forEach((s, k) => {
            const role = vias[k].role;
            if (s && (role === "forward" || role === "backward")) saldo += s === role ? 1 : -1;
        });
        if (saldo < 0) vias.reverse();
        resolver(vias, 1e-6).forEach((s, k) => {
            const via = vias[k].via;
            // Sem resposta pela sequência, vale a mão única
            if (!s && (/^(yes|true|1)$/.test(via.get("oneway")) || /^(roundabout|circular)$/.test(via.get("junction"))))
                s = "forward";
            else if (!s && /^(-1|reverse)$/.test(via.get("oneway"))) s = "backward";
            sentidos[vias[k].i] = s;
        });
    });
    return sentidos;
}

// Contorno de um limite. Cada ponta de via precisa encontrar outra via do mesmo role; as que sobram
// são pontas soltas. Sem role conta como outer.
function verContorno(rel) {
    const grupos = { outer: new Map(), inner: new Map() };
    let vias = 0, incompletas = 0;
    const membros = rel.getMembers();
    for (let i = 0; i < membros.size(); i++) {
        const m = membros.get(i);
        if (!m.isWay()) continue;
        const grupo = grupos[{ "": "outer", exclave: "outer", enclave: "inner" }[m.getRole()] || m.getRole()];
        if (!grupo) continue;
        const via = m.getWay();
        if (!via.isUsable() || via.getNodesCount() === 0) { incompletas++; continue; }
        vias++;
        if (via.isClosed()) continue;
        [via.firstNode(), via.lastNode()].forEach(no => {
            const id = no.getUniqueId();
            if (grupo.has(id)) grupo.delete(id); else grupo.set(id, no); // encontrou par
        });
    }
    return { vias: vias, incompletas: incompletas,
        pontas: Array.from(grupos.outer.values()).concat(Array.from(grupos.inner.values())) };
}

globalThis.busRouteTool = {
    dialog: null,
    tabela: null,
    modelo: null,
    sorter: null,
    ui: {},                 // botões, rótulos e caixas de seleção
    dsAtual: null,          // dataset mostrado na lista
    listas: [],             // listas guardadas das outras camadas: {ds, rels}
    vias: [],               // vias selecionadas no mapa
    contagem: new Map(),    // id da relação → {rel, n: quantas das vias selecionadas estão nela}
    limites: false,         // false = trabalhando com rotas, true = com limites
    currentArrows: null,    // camada temporária das setas
    activeRelation: null,   // rota com as setas
    travadas: [],           // relações mantidas na seleção do mapa
    marcando: false,        // true enquanto o próprio script muda as linhas marcadas

    // ───────────── Estado ─────────────

    dataSet: function() {
        return MainApplication.getLayerManager().getEditDataSet();
    },

    // Resultado das ações: fica no rodapé da janela, sem abrir notificação sobre o mapa
    informar: function(texto, aviso) {
        this.ui.rodape.setText(texto);
        this.ui.rodape.setToolTipText(texto);
        this.ui.rodape.setForeground(aviso ? COR_AVISO : this.ui.corTexto);
    },

    relacoesDaLista: function() {
        const r = [];
        for (let i = 0; i < this.modelo.getRowCount(); i++) r.push(this.modelo.getValueAt(i, COL_REL));
        return r;
    },

    // Rotas e limites ficam na mesma lista, mas só o modo atual aparece e pode ser marcado
    doModo: function(rel) {
        return ehLimite(rel) === this.limites;
    },

    relacoesMarcadas: function() {
        return Array.from(this.tabela.getSelectedRows())
            .map(v => this.modelo.getValueAt(this.tabela.convertRowIndexToModel(v), COL_REL));
    },

    marcar: function(rels) {
        this.marcando = true;
        try {
            this.tabela.clearSelection();
            let primeira = -1;
            for (let v = 0; v < this.tabela.getRowCount(); v++) {
                if (!contem(rels, this.modelo.getValueAt(this.tabela.convertRowIndexToModel(v), COL_REL))) continue;
                this.tabela.addRowSelectionInterval(v, v);
                if (primeira < 0) primeira = v;
            }
            if (primeira >= 0) this.tabela.scrollRectToVisible(this.tabela.getCellRect(primeira, 0, true));
        } finally {
            this.marcando = false;
        }
    },

    // Relê do mapa as vias selecionadas e conta em quais relações elas estão
    lerSelecao: function() {
        const ds = this.dataSet();
        this.vias = ds ? Array.from(ds.getSelectedWays().toArray()) : [];
        this.contagem = new Map();
        this.vias.forEach(via => {
            Array.from(via.getReferrers().toArray()).forEach(ref => {
                if (!(ref instanceof Relation) || !ref.isUsable()) return;
                if (!ehRota(ref) && !ehLimite(ref)) return;
                const id = ref.getUniqueId();
                const c = this.contagem.get(id);
                if (c) c.n++; else this.contagem.set(id, { rel: ref, n: 1 });
            });
        });
    },

    // Relações que "Incluir na lista" traria: as das vias e as selecionadas no próprio JOSM
    candidatas: function() {
        const rels = Array.from(this.contagem.values()).map(c => c.rel);
        const ds = this.dataSet();
        if (ds) Array.from(ds.getSelectedRelations().toArray()).forEach(r => {
            if (usavel(r) && !contem(rels, r)) rels.push(r);
        });
        return rels.filter(r => this.doModo(r));
    },

    valores: function(rel) {
        const c = this.contagem.get(rel.getUniqueId());
        return [(ehLimite(rel) ? rel.get("admin_level") : rel.get("ref")) || "", rel.get("name") || "sem nome",
            c ? c.n + " de " + this.vias.length : "", nomeTipo(rel), String(rel.getUniqueId()), rel];
    },

    // ───────────── Atualização da tela ─────────────

    // Camada ativa mudou: guarda a lista da anterior e mostra a da nova
    trocarCamada: function() {
        const ds = this.dataSet();
        if (ds === this.dsAtual) return;
        this.removeArrows();
        this.travadas = [];
        const abertas = Array.from(MainApplication.getLayerManager().getLayers().toArray())
            .filter(l => l.getDataSet).map(l => l.getDataSet());
        this.listas = this.listas.filter(l => l.ds !== this.dsAtual);
        if (this.dsAtual) this.listas.push({ ds: this.dsAtual, rels: this.relacoesDaLista() });
        this.listas = this.listas.filter(l => abertas.some(d => d === l.ds));
        this.dsAtual = ds;
        const guardada = this.listas.find(l => l.ds === ds);
        this.marcando = true;
        try {
            this.modelo.setRowCount(0);
            this.lerSelecao();
            if (guardada) guardada.rels.filter(usavel).forEach(r => this.incluirLinha(r));
        } finally {
            this.marcando = false;
        }
        this.informar(" ");
        this.atualizar();
    },

    incluirLinha: function(rel) {
        this.modelo.addRow(Java.to(this.valores(rel), "java.lang.Object[]"));
    },

    // Dados mudaram (edição, desfazer, download): atualiza textos e tira relações apagadas
    atualizar: function() {
        this.lerSelecao();
        this.marcando = true;
        try {
            for (let i = this.modelo.getRowCount() - 1; i >= 0; i--) {
                const rel = this.modelo.getValueAt(i, COL_REL);
                if (!usavel(rel)) { this.modelo.removeRow(i); continue; }
                this.valores(rel).slice(0, COL_REL).forEach((v, c) => {
                    if (String(this.modelo.getValueAt(i, c)) !== v) this.modelo.setValueAt(v, i, c);
                });
            }
        } finally {
            this.marcando = false;
        }
        if (this.activeRelation && !usavel(this.activeRelation)) this.removeArrows();
        this.sorter.sort();
        this.atualizarControles();
    },

    // Seleção no mapa mudou
    selecaoMudou: function() {
        const antes = this.vias;
        this.atualizar();
        // O resultado no rodapé vale até a próxima seleção de vias
        if (antes.length !== this.vias.length || this.vias.some(w => !contem(antes, w))) this.informar(" ");
        if (this.ui.chkMarcar.isSelected() && this.vias.length > 0) this.marcarDasVias();
        this.manterSelecao();
    },

    // Marca na lista as relações das vias selecionadas. Se nenhuma está na lista, mantém as marcadas.
    marcarDasVias: function() {
        const rels = this.relacoesDaLista().filter(r => this.doModo(r) && this.contagem.has(r.getUniqueId()));
        if (rels.length === 0) return;
        this.marcar(rels);
        this.atualizarControles();
    },

    // Alterna entre rotas e limites
    trocarModo: function(limites) {
        const ui = this.ui;
        this.limites = limites;
        (limites ? ui.radLimites : ui.radRotas).setSelected(true);
        if (limites) this.removeArrows();
        this.marcando = true;
        try {
            this.tabela.clearSelection();
            this.sorter.sort(); // reaplica o filtro da lista
        } finally {
            this.marcando = false;
        }
        const coluna = this.tabela.getColumnModel().getColumn(this.tabela.convertColumnIndexToView(COL_REF));
        coluna.setHeaderValue(limites ? "Nível" : "Linha");
        this.tabela.getTableHeader().repaint();
        ui.painelRole.setVisible(limites);
        ui.painelModo.getBorder().setTitle(limites ? "3. Contorno dos limites" : "3. Direção da rota");
        ui.painelModo.getLayout().show(ui.painelModo, limites ? "limites" : "rotas");
        ui.painelModo.repaint();
        this.informar(" ");
        if (ui.chkMarcar.isSelected()) this.marcarDasVias();
        this.atualizarControles();
        this.manterSelecao();
    },

    linhasMudaram: function() {
        if (this.marcando) return;
        // As setas seguem a linha clicada; com várias marcadas, continuam na rota atual
        if (this.currentArrows) {
            const marcadas = this.relacoesMarcadas();
            if (marcadas.length > 0 && !contem(marcadas, this.activeRelation)) {
                this.activeRelation = marcadas[0];
                this.repintar();
            }
        }
        this.atualizarControles();
        this.manterSelecao();
    },

    // Rota do bloco Direção: a das setas ou, com elas desligadas, a primeira marcada
    rotaDirecao: function() {
        return this.activeRelation || this.relacoesMarcadas()[0] || null;
    },

    atualizarControles: function() {
        const ui = this.ui, v = this.vias.length;
        const lista = this.relacoesDaLista().filter(r => this.doModo(r)), marcadas = this.relacoesMarcadas();
        const novas = this.candidatas().filter(r => !contem(lista, r)).length;

        ui.painelLista.getBorder().setTitle("1. Relações (" + lista.length +
            (marcadas.length ? ", " + plural(marcadas.length, "marcada", "marcadas") : "") + ")");
        ui.painelLista.repaint();
        ui.btnIncluir.setText(novas ? "Incluir na lista (" + novas + ")" : "Incluir na lista");
        ui.btnIncluir.setEnabled(this.candidatas().length > 0);
        [ui.btnTirar, ui.btnEditar, ui.btnZoom].forEach(b => b.setEnabled(marcadas.length > 0));

        const nRotas = n => plural(n, "rota", "rotas"), nLimites = n => plural(n, "limite", "limites");
        const um = this.limites ? nLimites : nRotas, outro = this.limites ? nRotas : nLimites;
        const noModo = Array.from(this.contagem.values()).filter(c => this.doModo(c.rel)).length;
        const outras = this.contagem.size - noModo;
        let info;
        if (v === 0) info = "Selecione vias no mapa.";
        else {
            info = nVias(v) + (v === 1 ? " selecionada, " : " selecionadas, ") +
                (noModo ? "em " + um(noModo) : "em " + (this.limites ? "nenhum limite" : "nenhuma rota")) +
                (outras ? " (e em " + outro(outras) + ")" : "") + ".";
            if (marcadas.length === 0) info += " Marque relações na lista.";
        }
        ui.lblVias.setText(info);

        const pronto = v > 0 && marcadas.length > 0;
        const presentes = marcadas.filter(r => this.contagem.has(r.getUniqueId()) ||
            this.vias.some(w => r.getMemberPrimitives().contains(w)));
        ui.btnAdicionar.setText(pronto ? "Adicionar " + nVias(v) + " a " + nRels(marcadas.length) : "Adicionar vias");
        ui.btnAdicionar.setEnabled(pronto);
        ui.btnRemover.setText(presentes.length && pronto
            ? "Remover " + nVias(v) + " de " + nRels(presentes.length) : "Remover vias");
        ui.btnRemover.setEnabled(pronto && presentes.length > 0);

        if (this.limites) { this.atualizarContorno(marcadas); return; }
        const rota = this.rotaDirecao(), ligado = !!this.currentArrows;
        ui.lblRota.setText(rota ? nomeRel(rota) : "Marque uma relação na lista.");
        ui.lblRota.setToolTipText(rota ? nomeRel(rota) : null);
        ui.btnSetas.setText(ligado ? "Ocultar setas" : "Mostrar setas");
        ui.btnSetas.setEnabled(!!rota);
        const membros = ligado ? Array.from(rota.getMembers().toArray()) : [];
        const vazios = membros.filter(m => this.semRole(m)).length;
        ui.btnCorrigir.setText(vazios ? "Corrigir roles (" + vazios + ")" : "Corrigir roles");
        ui.btnCorrigir.setEnabled(vazios > 0);
        const invertivel = m => m.getRole() === "forward" || m.getRole() === "backward";
        ui.btnInverterTodos.setEnabled(membros.some(invertivel));
        ui.btnInverterSel.setEnabled(membros.some(m => invertivel(m) && contem(this.vias, m.getMember())));
    },

    // Situação do contorno dos limites marcados
    atualizarContorno: function(marcados) {
        const ui = this.ui;
        const contornos = marcados.map(verContorno);
        const abertos = contornos.filter(c => c.pontas.length > 0 && c.incompletas === 0).length;
        const faltando = contornos.filter(c => c.incompletas > 0).length;
        const c = contornos[0];
        let texto, aviso = abertos > 0;
        if (marcados.length === 0) texto = "Marque um limite na lista.";
        else if (marcados.length > 1) {
            texto = (abertos ? abertos + " de " + marcados.length + " com contorno aberto" : "Nenhum contorno aberto") +
                (faltando ? ", " + faltando + " sem baixar por completo" : "") + ".";
        }
        else if (c.incompletas) texto = "Não dá para conferir: " + (c.incompletas === 1 ? "falta" : "faltam") +
            " baixar " + nVias(c.incompletas) + ".";
        else if (c.vias === 0) { texto = "O limite não tem vias de contorno."; aviso = true; }
        else if (c.pontas.length) texto = "Contorno aberto: " + plural(c.pontas.length, "ponta solta", "pontas soltas") + ".";
        else texto = "Contorno fechado.";
        ui.lblContorno.setText(texto);
        ui.lblContorno.setForeground(aviso ? COR_AVISO : ui.corTexto);
        ui.btnPontas.setEnabled(abertos > 0);
    },

    // ───────────── 1. Relações ─────────────

    incluirNaLista: function() {
        const rels = this.candidatas(), lista = this.relacoesDaLista();
        const novas = rels.filter(r => !contem(lista, r));
        this.marcando = true;
        try { novas.forEach(r => this.incluirLinha(r)); } finally { this.marcando = false; }
        this.marcar(rels);
        this.linhasMudaram();
        this.informar(novas.length ? nRels(novas.length) + (novas.length === 1 ? " incluída" : " incluídas") + " na lista."
            : "As relações já estavam na lista e foram marcadas.");
    },

    tirarDaLista: function() {
        const linhas = Array.from(this.tabela.getSelectedRows())
            .map(v => this.tabela.convertRowIndexToModel(v)).sort((a, b) => b - a);
        const saindo = linhas.map(l => this.modelo.getValueAt(l, COL_REL));
        if (this.activeRelation && contem(saindo, this.activeRelation)) this.removeArrows();
        this.marcando = true;
        try { linhas.forEach(l => this.modelo.removeRow(l)); } finally { this.marcando = false; }
        this.linhasMudaram();
        this.informar(nRels(linhas.length) + " fora da lista. Os dados não mudaram.");
    },

    editarRelacoes: function() {
        const layer = MainApplication.getLayerManager().getEditLayer();
        if (!layer) return;
        this.relacoesMarcadas().forEach(rel => {
            try {
                RelationEditor.getEditor(layer, rel, null).setVisible(true);
            } catch(e) {
                this.informar("Erro ao abrir o editor: " + e, true);
            }
        });
    },

    verNoMapa: function() {
        const col = new ArrayList();
        this.relacoesMarcadas().forEach(r => col.add(r));
        AutoScaleAction.zoomTo(col);
    },

    // Mantém as relações marcadas dentro da seleção do JOSM, sem tirar as vias selecionadas
    manterSelecao: function() {
        const ds = this.dataSet();
        if (!ds || !this.ui.chkManter.isSelected()) return;
        const marcadas = this.relacoesMarcadas(), atual = ds.getAllSelected();
        const sairam = this.travadas.filter(r => !contem(marcadas, r) && atual.contains(r));
        const faltam = marcadas.filter(r => !atual.contains(r));
        this.travadas = marcadas;
        if (sairam.length === 0 && faltam.length === 0) return;
        const nova = new ArrayList(atual);
        sairam.forEach(r => nova.remove(r));
        faltam.forEach(r => nova.add(r));
        ds.setSelected(nova);
    },

    // ───────────── 2. Membros ─────────────

    executar: function(nome, cmds) {
        const lista = new ArrayList();
        cmds.forEach(c => lista.add(c));
        UndoRedoHandler.getInstance().add(new SequenceCommand(nome, lista));
        this.atualizar();
        this.repintar();
    },

    adicionarMembros: function() {
        this.lerSelecao();
        const cmds = [];
        const role = this.limites ? String(this.ui.cmbRole.getSelectedItem()) : "";
        let novos = 0, jaExistiam = 0, mestres = 0;
        this.relacoesMarcadas().forEach(rel => {
            if (rel.get("type") === "route_master") { mestres++; return; } // só aceita rotas, não vias
            const presentes = rel.getMemberPrimitives();
            const faltam = this.vias.filter(w => !presentes.contains(w));
            jaExistiam += this.vias.length - faltam.length;
            novos += faltam.length;
            if (faltam.length === 0) return;
            const membros = new ArrayList(rel.getMembers());
            faltam.forEach(w => membros.add(new RelationMember(role, w)));
            cmds.push(new ChangeMembersCommand(rel, membros));
        });
        if (cmds.length) this.executar("Adicionar membros a relações", cmds);
        let msg = cmds.length ? plural(novos, "membro adicionado", "membros adicionados") + " em " + nRels(cmds.length) + "."
            : "Nada foi adicionado.";
        if (jaExistiam) msg += " " + plural(jaExistiam, "já existia", "já existiam") + ".";
        if (mestres) msg += " route_master não recebe vias.";
        this.informar(msg, cmds.length === 0);
    },

    removerMembros: function() {
        this.lerSelecao();
        const cmds = [];
        let removidos = 0;
        this.relacoesMarcadas().forEach(rel => {
            const membros = Array.from(rel.getMembers().toArray());
            const ficam = membros.filter(m => !contem(this.vias, m.getMember()));
            if (ficam.length === membros.length) return;
            removidos += membros.length - ficam.length;
            const lista = new ArrayList();
            ficam.forEach(m => lista.add(m));
            cmds.push(new ChangeMembersCommand(rel, lista));
        });
        if (cmds.length === 0) {
            this.informar("As vias selecionadas não estão nas relações marcadas.", true);
            return;
        }
        this.executar("Remover membros de relações", cmds);
        this.informar(plural(removidos, "membro removido", "membros removidos") + " de " + nRels(cmds.length) + ".");
    },

    // ───────────── 3. Contorno dos limites ─────────────

    // Seleciona no mapa e aproxima as pontas soltas dos limites marcados
    verPontas: function() {
        const nos = new ArrayList();
        this.relacoesMarcadas().map(verContorno).filter(c => c.incompletas === 0)
            .forEach(c => c.pontas.forEach(n => { if (!nos.contains(n)) nos.add(n); }));
        if (nos.isEmpty()) return;
        this.dataSet().setSelected(nos);
        AutoScaleAction.zoomTo(nos);
        this.informar(plural(nos.size(), "ponta solta selecionada", "pontas soltas selecionadas") + " no mapa.");
    },

    // ───────────── 3. Direção das rotas ─────────────

    semRole: function(m) {
        return m.isWay() && m.getWay().isUsable() && !m.getRole() && !ehParada(m);
    },

    repintar: function() {
        const mapa = MainApplication.getMap();
        if (mapa && mapa.mapView) mapa.mapView.repaint();
    },

    toggleArrows: function() {
        if (this.currentArrows) {
            this.removeArrows();
        } else {
            const rota = this.rotaDirecao();
            if (!rota || !MainApplication.isDisplayingMapView()) return;
            this.activeRelation = rota;
            this.currentArrows = this.createPaintable();
            MainApplication.getMap().mapView.addTemporaryLayer(this.currentArrows);
            this.repintar();
        }
        this.atualizarControles();
    },

    removeArrows: function() {
        if (!this.currentArrows) return;
        try {
            const mapa = MainApplication.getMap();
            if (mapa && mapa.mapView) {
                mapa.mapView.removeTemporaryLayer(this.currentArrows);
                mapa.mapView.repaint();
            }
        } catch(e) {}
        this.currentArrows = null;
        this.activeRelation = null;
    },

    // Troca os roles dos membros da rota com setas; novoRole devolve null para não mexer
    trocarRoles: function(nome, novoRole) {
        const cmds = [];
        Array.from(this.activeRelation.getMembers().toArray()).forEach((m, i) => {
            const role = novoRole(m, i);
            if (role) cmds.push(new ChangeRelationMemberRoleCommand(this.activeRelation, i, role));
        });
        if (cmds.length) this.executar(nome, cmds);
        return cmds.length;
    },

    roleInvertido: function(m) {
        return m.getRole() === "forward" ? "backward" : m.getRole() === "backward" ? "forward" : null;
    },

    fixRoles: function() {
        const sentidos = descobrirSentidos(Array.from(this.activeRelation.getMembers().toArray()));
        const duvidosas = new ArrayList();
        const n = this.trocarRoles("Corrigir roles da rota", (m, i) => {
            if (!this.semRole(m)) return null;
            if (!sentidos[i]) duvidosas.add(m.getWay());
            return sentidos[i] || "forward";
        });
        // As que ficaram no palpite saem selecionadas, prontas para "Inverter seleção"
        if (!duvidosas.isEmpty()) this.dataSet().setSelected(duvidosas);
        const d = duvidosas.size();
        this.informar(plural(n, "role corrigido", "roles corrigidos") + (d === 0 ? " pela sequência das vias."
            : ". Confira " + nVias(d) + " sem sentido claro, como forward (" +
              (d === 1 ? "selecionada" : "selecionadas") + ")."), d > 0);
    },

    invertAllRoles: function() {
        const n = this.trocarRoles("Inverter todos os roles da rota", m => this.roleInvertido(m));
        this.informar(plural(n, "role invertido.", "roles invertidos."));
    },

    invertSelectedWayRole: function() {
        this.lerSelecao();
        const n = this.trocarRoles("Inverter roles das vias selecionadas",
            m => contem(this.vias, m.getMember()) ? this.roleInvertido(m) : null);
        this.informar(plural(n, "role invertido.", "roles invertidos."), n === 0);
    },

    createPaintable: function() {
        const self = this;
        const PaintClass = Java.extend(MapViewPaintable, {
            paint: function(g0, mv, bounds) {
                const rel = self.activeRelation;
                if (!rel || !usavel(rel)) return;
                const g = g0.create();
                try {
                    g.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
                    g.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, 0.75));
                    g.setStroke(new BasicStroke(4, BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
                    const area = mv.getRealBounds().toBBox(); // o 'bounds' recebido pode vir vazio
                    const membros = rel.getMembers();
                    for (let i = 0; i < membros.size(); i++) {
                        const m = membros.get(i);
                        if (!m.isWay() || !m.getWay().isUsable() || ehParada(m)) continue;
                        if (m.getWay().getBBox().intersects(area)) self.desenharVia(g, mv, m);
                    }
                } finally {
                    g.dispose();
                }
            }
        });
        return new PaintClass();
    },

    // Linha da via com setas espaçadas, para não virar borrão com o zoom afastado
    desenharVia: function(g, mv, m) {
        const role = m.getRole();
        const pts = [];
        const nos = m.getWay().getNodes();
        for (let i = 0; i < nos.size(); i++) {
            const en = nos.get(i).getEastNorth();
            if (en) pts.push(mv.getPoint(en));
        }
        if (pts.length < 2) return;
        if (role === "backward") pts.reverse();

        const linha = new Path2D.Double();
        linha.moveTo(pts[0].x, pts[0].y);
        const trechos = [];
        for (let i = 1; i < pts.length; i++) {
            linha.lineTo(pts[i].x, pts[i].y);
            trechos.push(Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y));
        }
        const comprimento = trechos.reduce((a, b) => a + b, 0);
        const setas = new Path2D.Double();
        const quantas = Math.min(200, Math.max(1, Math.round(comprimento / 90)));
        let t = 0, antes = 0; // antes = distância até o início do trecho t
        for (let k = 0; k < quantas; k++) {
            const alvo = comprimento * (k + 0.5) / quantas;
            while (t < trechos.length - 1 && antes + trechos[t] < alvo) antes += trechos[t++];
            const a = pts[t], b = pts[t + 1], f = trechos[t] ? (alvo - antes) / trechos[t] : 0;
            const ang = Math.atan2(b.y - a.y, b.x - a.x), c = Math.cos(ang), s = Math.sin(ang);
            const x = a.x + (b.x - a.x) * f, y = a.y + (b.y - a.y) * f;
            setas.moveTo(x - 7 * c + 8 * s, y - 7 * s - 8 * c);
            setas.lineTo(x + 8 * c, y + 8 * s);
            setas.lineTo(x - 7 * c - 8 * s, y - 7 * s + 8 * c);
        }
        g.setColor(role === "forward" || role === "backward" ? COR_COM_DIRECAO : COR_SEM_DIRECAO);
        g.draw(linha);
        g.draw(setas);
    },

    // ───────────── Janela ─────────────

    criarTabela: function() {
        const Modelo = Java.extend(DefaultTableModel, { isCellEditable: () => false });
        this.modelo = new Modelo(
            Java.to(["Linha", "Nome", "Vias sel.", "Tipo", "ID", "rel"], "java.lang.Object[]"), 0);
        this.tabela = new JTable(this.modelo);
        this.tabela.setSelectionMode(ListSelectionModel.MULTIPLE_INTERVAL_SELECTION);
        this.tabela.setRowHeight(22);
        this.tabela.setFillsViewportHeight(true);
        this.tabela.setShowVerticalLines(false);
        this.sorter = new TableRowSorter(this.modelo);
        [COL_REF, COL_NOME, COL_TIPO].forEach(c => this.sorter.setComparator(c, comparaTexto));
        [COL_VIAS, COL_ID].forEach(c => this.sorter.setComparator(c, comparaNumero));
        const Filtro = Java.extend(RowFilter, { include: e => this.doModo(e.getValue(COL_REL)) });
        this.sorter.setRowFilter(new Filtro());
        this.tabela.setRowSorter(this.sorter);
        const colunas = this.tabela.getColumnModel();
        colunas.removeColumn(colunas.getColumn(COL_REL)); // o objeto fica só no modelo
        [50, 195, 60, 165, 75].forEach((w, c) => colunas.getColumn(c).setPreferredWidth(w));
        this.tabela.getSelectionModel().addListSelectionListener(new ListSelectionListener({
            valueChanged: e => { if (!e.getValueIsAdjusting()) this.linhasMudaram(); }
        }));
        this.tabela.addMouseListener(new MouseAdapter({
            mouseClicked: e => {
                if (e.getClickCount() === 2 && this.tabela.rowAtPoint(e.getPoint()) >= 0) this.editarRelacoes();
            }
        }));
    },

    showWindow: function() {
        const ui = this.ui;
        const acao = (c, fn) => { c.addActionListener(new ActionListener({ actionPerformed: () => fn() })); return c; };
        const botao = (texto, dica, fn, icone) => {
            const b = acao(new JButton(texto), fn);
            b.setToolTipText(dica);
            if (icone) try { b.setIcon(ImageProvider.get("dialogs", icone, ImageSizes.SMALLICON)); } catch(e) {}
            return b;
        };
        const linha = (...comps) => {
            const p = new JPanel(new GridLayout(1, comps.length, 4, 0));
            comps.forEach(c => p.add(c));
            return p;
        };
        const bloco = (titulo, layout) => {
            const p = new JPanel(layout);
            p.setBorder(BorderFactory.createTitledBorder(titulo));
            return p;
        };

        // ── Rotas ou limites ──
        ui.radRotas = acao(new JRadioButton("Rotas", true), () => this.trocarModo(false));
        ui.radLimites = acao(new JRadioButton("Limites"), () => this.trocarModo(true));
        const grupo = new ButtonGroup();
        const escolha = new JPanel(new FlowLayout(FlowLayout.LEFT, 6, 0));
        escolha.add(new JLabel("Trabalhar com:"));
        [ui.radRotas, ui.radLimites].forEach(b => { grupo.add(b); escolha.add(b); });

        // ── 1. Relações ──
        this.criarTabela();
        ui.btnIncluir = botao("Incluir na lista",
            "Lista e marca as relações das vias selecionadas no mapa (e as relações selecionadas no JOSM)",
            () => this.incluirNaLista(), "add");
        ui.btnTirar = botao("Tirar da lista", "Tira as marcadas desta lista, sem mexer nos dados",
            () => this.tirarDaLista(), "delete");
        ui.btnEditar = botao("Editar", "Abre o editor do JOSM para cada relação marcada (ou duplo clique na linha)",
            () => this.editarRelacoes(), "edit");
        ui.btnZoom = botao("Ver no mapa", "Aproxima o mapa das relações marcadas",
            () => this.verNoMapa(), "search");
        const barra = new JPanel();
        barra.setLayout(new BoxLayout(barra, BoxLayout.X_AXIS));
        [ui.btnIncluir, ui.btnTirar, ui.btnEditar, ui.btnZoom].forEach(b => barra.add(b));

        ui.chkMarcar = acao(new JCheckBox("Marcar e pôr no topo as relações das vias selecionadas"), () => {
            const chaves = new ArrayList();
            if (ui.chkMarcar.isSelected()) chaves.add(new RowSorterSortKey(COL_VIAS, SortOrder.DESCENDING));
            this.sorter.setSortKeys(chaves);
            if (ui.chkMarcar.isSelected()) this.marcarDasVias();
            this.manterSelecao();
        });
        ui.chkMarcar.setToolTipText("A cada seleção no mapa, a lista marca sozinha as relações que contêm as vias");
        ui.chkManter = acao(new JCheckBox("Manter as relações marcadas selecionadas no mapa"), () => {
            this.travadas = [];
            this.manterSelecao();
        });
        ui.chkManter.setToolTipText("As relações continuam selecionadas mesmo ao clicar em outros objetos do mapa");
        const opcoes = new JPanel(new GridLayout(2, 1));
        opcoes.add(ui.chkMarcar);
        opcoes.add(ui.chkManter);

        const rolagem = new JScrollPane(this.tabela);
        rolagem.setPreferredSize(new Dimension(530, 210));
        ui.painelLista = bloco("1. Relações", new BorderLayout(0, 4));
        ui.painelLista.add(barra, BorderLayout.NORTH);
        ui.painelLista.add(rolagem, BorderLayout.CENTER);
        ui.painelLista.add(opcoes, BorderLayout.SOUTH);

        // ── 2. Membros ──
        ui.lblVias = new JLabel(" ");
        ui.btnAdicionar = botao("Adicionar vias", "Põe as vias selecionadas no fim de cada relação marcada",
            () => this.adicionarMembros());
        ui.btnRemover = botao("Remover vias", "Tira as vias selecionadas de cada relação marcada",
            () => this.removerMembros());
        const painelMembros = bloco("2. Vias selecionadas no mapa", new GridLayout(2, 1, 0, 4));
        ui.cmbRole = new JComboBox(Java.to(["outer", "inner"], "java.lang.String[]"));
        ui.cmbRole.setToolTipText("outer: contorno externo. inner: buraco dentro do limite.");
        ui.painelRole = new JPanel(new BorderLayout(4, 0));
        ui.painelRole.add(new JLabel("Adicionar como: "), BorderLayout.CENTER);
        ui.painelRole.add(ui.cmbRole, BorderLayout.EAST);
        const topoMembros = new JPanel(new BorderLayout(6, 0));
        topoMembros.add(ui.lblVias, BorderLayout.CENTER);
        topoMembros.add(ui.painelRole, BorderLayout.EAST);
        painelMembros.add(topoMembros);
        painelMembros.add(linha(ui.btnAdicionar, ui.btnRemover));

        // ── 3. Direção ──
        ui.lblRota = new JLabel(" ");
        ui.lblRota.setPreferredSize(new Dimension(300, ui.lblRota.getPreferredSize().height));
        ui.btnSetas = botao("Mostrar setas", "Azul: via com forward/backward. Amarelo: via sem direção.",
            () => this.toggleArrows());
        ui.btnCorrigir = botao("Corrigir roles", "Dá forward ou backward às vias sem role (amarelas), pela ordem das vias na relação",
            () => this.fixRoles());
        ui.btnInverterSel = botao("Inverter seleção", "Inverte forward/backward das vias selecionadas, só nesta rota",
            () => this.invertSelectedWayRole());
        ui.btnInverterTodos = botao("Inverter todos", "Inverte forward/backward de todas as vias desta rota",
            () => this.invertAllRoles());
        const topoDirecao = new JPanel(new BorderLayout(6, 0));
        topoDirecao.add(ui.lblRota, BorderLayout.CENTER);
        topoDirecao.add(ui.btnSetas, BorderLayout.EAST);
        const painelDirecao = new JPanel(new GridLayout(2, 1, 0, 4));
        painelDirecao.add(topoDirecao);
        painelDirecao.add(linha(ui.btnCorrigir, ui.btnInverterSel, ui.btnInverterTodos));

        // ── 3. Contorno (no lugar da direção, quando trabalha com limites) ──
        ui.lblContorno = new JLabel(" ");
        ui.btnPontas = botao("Ver pontas soltas", "Seleciona e aproxima no mapa os nós onde o contorno está aberto",
            () => this.verPontas());
        const linhaContorno = new JPanel(new BorderLayout(6, 0));
        linhaContorno.add(ui.lblContorno, BorderLayout.CENTER);
        linhaContorno.add(ui.btnPontas, BorderLayout.EAST);
        const painelContorno = new JPanel(new BorderLayout());
        painelContorno.add(linhaContorno, BorderLayout.NORTH);
        ui.painelModo = bloco("3. Direção da rota", new CardLayout());
        ui.painelModo.add(painelDirecao, "rotas");
        ui.painelModo.add(painelContorno, "limites");

        // ── Rodapé com o resultado da última ação ──
        ui.rodape = new JLabel(" ");
        ui.corTexto = ui.rodape.getForeground();
        ui.rodape.setBorder(BorderFactory.createEmptyBorder(4, 6, 2, 6));

        const sul = new JPanel();
        sul.setLayout(new BoxLayout(sul, BoxLayout.Y_AXIS));
        const linhaRodape = new JPanel(new BorderLayout());
        linhaRodape.add(ui.rodape, BorderLayout.CENTER);
        [painelMembros, ui.painelModo, linhaRodape].forEach(p => sul.add(p));

        const raiz = new JPanel(new BorderLayout(0, 2));
        raiz.setBorder(BorderFactory.createEmptyBorder(6, 6, 4, 6));
        raiz.add(escolha, BorderLayout.NORTH);
        raiz.add(ui.painelLista, BorderLayout.CENTER);
        raiz.add(sul, BorderLayout.SOUTH);

        const janela = new JDialog(MainApplication.getMainFrame(), "Rotas e Limites", false);
        this.dialog = janela;
        janela.setContentPane(raiz);
        janela.pack();
        janela.setMinimumSize(new Dimension(janela.getWidth(), 420));

        // ── Ouvintes do JOSM (valem para qualquer camada) ──
        const seguro = fn => () => { if (this.dialog === janela) fn(); };
        const ouveSelecao = new DataSelectionListener({ selectionChanged: seguro(() => this.selecaoMudou()) });
        const ouveDados = new DataSetListenerAdapter(new DataSetChanged({
            processDatasetEvent: seguro(() => this.atualizar())
        }));
        const ouveCamada = new ActiveLayerChangeListener({
            activeOrEditLayerChanged: seguro(() => this.trocarCamada())
        });
        const camadas = MainApplication.getLayerManager();
        SelectionEventManager.getInstance().addSelectionListenerForEdt(ouveSelecao);
        DatasetEventManager.getInstance().addDatasetListener(ouveDados, FireMode.IN_EDT_CONSOLIDATED);
        camadas.addActiveLayerChangeListener(ouveCamada);

        let isCleanedUp = false;
        const cleanup = () => {
            if (isCleanedUp) return;
            isCleanedUp = true;
            this.removeArrows();
            try { SelectionEventManager.getInstance().removeSelectionListener(ouveSelecao); } catch(e) {}
            try { DatasetEventManager.getInstance().removeDatasetListener(ouveDados); } catch(e) {}
            try { camadas.removeActiveLayerChangeListener(ouveCamada); } catch(e) {}
            try { new WindowGeometry(janela).remember(PREF_JANELA); } catch(e) {}
            this.dialog = null;
            this.listas = [];
            try { janela.dispose(); } catch(e) {}
        };
        if (typeof __josmContextResetHooks__ !== 'undefined') __josmContextResetHooks__.register(cleanup);
        if (typeof josmContextResetHooks !== 'undefined') josmContextResetHooks.register(cleanup);
        globalThis.__scriptCleanup__ = cleanup;
        globalThis.scriptCleanup = cleanup;
        janela.addWindowListener(new WindowAdapter({
            windowClosing: () => SwingUtilities.invokeLater(() => cleanup())
        }));

        // Já abre com a lista das relações da seleção atual
        this.dsAtual = this.dataSet();
        this.atualizar();
        // Sem rotas na seleção, mas com limites: já abre em Limites
        this.limites = true;
        const soLimites = this.candidatas().length > 0;
        this.limites = false;
        this.trocarModo(soLimites && this.candidatas().length === 0);
        if (this.candidatas().length > 0) this.incluirNaLista();

        new WindowGeometry(PREF_JANELA,
            WindowGeometry.centerInWindow(MainApplication.getMainFrame(), janela.getSize())).applySafe(janela);
        janela.setVisible(true);
    }
};

// --- Início ---
if (!MainApplication.isDisplayingMapView()) {
    new Notification("Nenhuma camada ativa.").setIcon(JOptionPane.ERROR_MESSAGE).show();
} else {
    busRouteTool.showWindow();
}
