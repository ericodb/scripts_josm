"use strict";

(function() {
    const MainApplication = org.openstreetmap.josm.gui.MainApplication;

    // --- Importacoes Java ---
    const JDialog              = Java.type("javax.swing.JDialog");
    const JPanel               = Java.type("javax.swing.JPanel");
    const JButton              = Java.type("javax.swing.JButton");
    const JLabel               = Java.type("javax.swing.JLabel");
    const BoxLayout            = Java.type("javax.swing.BoxLayout");
    const JScrollPane          = Java.type("javax.swing.JScrollPane");
    const BorderLayout         = Java.type("java.awt.BorderLayout");
    const Dimension            = Java.type("java.awt.Dimension");
    const Notification         = Java.type("org.openstreetmap.josm.gui.Notification");
    const UIManager            = Java.type("javax.swing.UIManager");
    const Color                = Java.type("java.awt.Color");
    const BasicStroke          = Java.type("java.awt.BasicStroke");
    const AlphaComposite       = Java.type("java.awt.AlphaComposite");
    const Path2D               = Java.type("java.awt.geom.Path2D");
    const Path2DFloat          = Java.type("java.awt.geom.Path2D$Float");
    const SwingUtilities       = Java.type("javax.swing.SwingUtilities");
    const WindowAdapter        = Java.type("java.awt.event.WindowAdapter");
    const JOptionPane          = Java.type("javax.swing.JOptionPane");
    const BorderFactory        = Java.type("javax.swing.BorderFactory");
    const GridBagLayout        = Java.type("java.awt.GridBagLayout");
    const GridBagConstraints   = Java.type("java.awt.GridBagConstraints");
    const Insets               = Java.type("java.awt.Insets");
    const Font                 = Java.type("java.awt.Font");
    const Integer              = Java.type("java.lang.Integer");
    const JCheckBox            = Java.type("javax.swing.JCheckBox");
    const UploadAction         = Java.type("org.openstreetmap.josm.actions.UploadAction");
    const UploadHook           = Java.type("org.openstreetmap.josm.actions.upload.UploadHook");
    const UploadNotesTask      = Java.type("org.openstreetmap.josm.actions.upload.UploadNotesTask");
    const UploadDialog         = Java.type("org.openstreetmap.josm.gui.io.UploadDialog");
    const AsyncUploadTask      = Java.type("org.openstreetmap.josm.gui.io.AsynchronousUploadPrimitivesTask");
    const PleaseWaitProgressMonitor = Java.type("org.openstreetmap.josm.gui.progress.swing.PleaseWaitProgressMonitor");
    const OsmDataLayer         = Java.type("org.openstreetmap.josm.gui.layer.OsmDataLayer");
    const Thread               = Java.type("java.lang.Thread");
    
    // Classes utilitárias thread-safe do Java
    const AtomicBoolean        = Java.type("java.util.concurrent.atomic.AtomicBoolean");

    const MapViewPaintable     = org.openstreetmap.josm.gui.layer.MapViewPaintable;
    const NoteLayer            = org.openstreetmap.josm.gui.layer.NoteLayer;
    const LayerChangeListener  = org.openstreetmap.josm.gui.layer.LayerManager.LayerChangeListener;

    // --- Variáveis de Estado Globais ---
    let dialog = null;
    let windowAdapter = null;
    let isCleanedUp = false;
    let rememberedNotes = []; 
    let currentPainter = null;
    let notesJList = null;
    let rendererOriginal = null;
    let chkInject = null;
    let updateUI = null;
    let listPanel = null;
    let listBorder = null;
    const COR_DESTAQUE = new Color(114, 86, 39); // Laranja

    const MAX_TAG = 255;            // limite de caracteres de uma tag no OSM
    let pendingUpload = null;       // envio confirmado na janela e ainda não concluído
    const resolvedByChangeset = {}; // changeset -> IDs já resolvidos nele (changeset reutilizado)

    // --- Lógica de Destaque no Painel Lateral ---
    const encontrarNotesJList = function() {
        try {
            const map = MainApplication.getMap();
            if (!map) return null;
            const buscarRecursivo = function(comp, classe) {
                if (!comp) return null;
                if (comp.getClass().getSimpleName() === classe) return comp;
                if (comp.getComponents) {
                    let kids = comp.getComponents();
                    for (let i = 0; i < kids.length; i++) {
                        let r = buscarRecursivo(kids[i], classe);
                        if (r) return r;
                    }
                }
                return null;
            };
            // Direto no painel de notas: funciona também quando ele está oculto
            return buscarRecursivo(map.noteDialog, "JList");
        } catch(e) { return null; }
    };

    // Set Java thread-safe para o renderer — evita acesso à closure JS pela EDT
    const capturedNoteIds = new (Java.type("java.util.concurrent.CopyOnWriteArraySet"))();

    const syncCapturedIds = function() {
        capturedNoteIds.clear();
        rememberedNotes.forEach(function(item) {
            capturedNoteIds.add(String(item.note.getId()));
        });
    };

    const instalarRendererDestaque = function() {
        // O painel é recriado quando todas as camadas são removidas: usar sempre a lista atual
        const lista = encontrarNotesJList();
        if (!lista || (notesJList && notesJList.equals(lista))) return;
        notesJList = lista;
        rendererOriginal = notesJList.getCellRenderer();
        const DefaultListCellRenderer = Java.extend(Java.type("javax.swing.DefaultListCellRenderer"));
        const customRenderer = new DefaultListCellRenderer({
            getListCellRendererComponent: function(list, value, index, isSelected, cellHasFocus) {
                const comp = rendererOriginal.getListCellRendererComponent(list, value, index, isSelected, cellHasFocus);
                // Acessa apenas o Set Java thread-safe — sem tocar em closures JS
                if (!isSelected && value !== null) {
                    if (capturedNoteIds.contains(String(value.getId()))) {
                        comp.setBackground(COR_DESTAQUE);
                        comp.setOpaque(true);
                    }
                }
                return comp;
            }
        });
        notesJList.setCellRenderer(customRenderer);
    };

    // --- Acompanhamento do envio ---
    // Tudo aqui roda na thread da interface: o GraalJS não permite duas threads no script ao mesmo tempo.
    const aviso = function(msg) {
        new Notification(msg).setIcon(JOptionPane.WARNING_MESSAGE).show();
    };

    // Junta IDs sem repetir e sem passar do limite da tag
    const juntarIds = function(atual, ids) {
        const todos = String(atual || "").split(";").map(function(v) { return v.trim(); })
            .filter(function(v) { return v; });
        ids.forEach(function(id) { if (todos.indexOf(String(id)) < 0) todos.push(String(id)); });
        let texto = "";
        for (let i = 0; i < todos.length; i++) {
            const novo = texto ? texto + ";" + todos[i] : todos[i];
            if (novo.length > MAX_TAG) break;
            texto = novo;
        }
        return texto;
    };

    // Chamado pelo JOSM quando o usuário confirma a janela de envio, logo antes de enviar
    const uploadHook = new (Java.extend(UploadHook, {
        checkUpload: function(apiData) {
            try {
                // Já há um envio em andamento: o JOSM vai recusar este
                if (AsyncUploadTask.getCurrentAsynchronousUploadTask().isPresent()) return true;
                pendingUpload = null;
                if (rememberedNotes.length === 0) return true;

                const objetos = [];
                const it = apiData.getPrimitives().iterator();
                while (it.hasNext()) {
                    const p = it.next();
                    objetos.push({ p: p, versao: p.getVersion(), changeset: p.getChangesetId() });
                }
                const envio = {
                    notas: rememberedNotes.slice(),
                    objetos: objetos,
                    changesetEscolhido: UploadDialog.getUploadDialog().getChangeset().getId(),
                    fim: null
                };
                pendingUpload = envio;
                // O JOSM enfileira o envio após este gancho. Uma tarefa Java vazia logo atrás dele,
                // na mesma fila, indica o fim sem executar JavaScript em outra thread.
                SwingUtilities.invokeLater(function() {
                    envio.fim = MainApplication.worker.submit(new Thread());
                });
            } catch (e) {
                pendingUpload = null;
                java.lang.System.err.println("Resolver_Notas: erro ao acompanhar o envio: " + e);
            }
            return true;
        },
        modifyChangesetTags: function(tags) {
            try {
                if (!pendingUpload) return;
                const ids = pendingUpload.notas.map(function(n) { return n.note.getId(); })
                    .concat(resolvedByChangeset[pendingUpload.changesetEscolhido] || []);
                tags.put("closed:note", juntarIds(tags.get("closed:note"), ids));
            } catch (e) {
                java.lang.System.err.println("Resolver_Notas: erro em closed:note: " + e);
            }
        }
    }))();

    // Devolve o ID do changeset se TODOS os objetos (nós, linhas e relações) chegaram ao servidor; senão, 0
    const changesetDoEnvio = function(envio) {
        let id = 0;
        for (let i = 0; i < envio.objetos.length; i++) {
            const o = envio.objetos[i];
            const p = o.p;
            const aceito = p.getChangesetId() > 0 && (p.getChangesetId() !== o.changeset
                || p.getVersion() !== o.versao || (p.isDeleted() && !p.isVisible()));
            if (aceito) {
                id = Math.max(id, p.getChangesetId());
            } else if (!(p.isDeleted() && (p.getDataSet() === null || !p.isModified()))) {
                return 0; // ainda pendente: envio falhou, foi cancelado ou ficou incompleto
            }
        }
        return id;
    };

    // Timer leve do Swing para verificar com segurança a conclusão do upload
    const timerVerificacao = new javax.swing.Timer(500, new (Java.extend(Java.type("java.awt.event.ActionListener"), {
        actionPerformed: function(e) {
            // Processa o fim do envio
            if (pendingUpload && pendingUpload.fim && pendingUpload.fim.isDone()) {
                const envio = pendingUpload;
                pendingUpload = null;
                const id = changesetDoEnvio(envio);
                if (id > 0) processarFechamentoNotas(id, envio.notas);
            }
            // Processa remoção de camada de notas
            if (noteLayerRemoved.getAndSet(false)) {
                rememberedNotes = [];
                syncCapturedIds();
                if (updateUI) updateUI();
                refreshMap(); syncTags();
                if (notesJList) notesJList.repaint();
            }
            // Processa adição de camada de notas
            if (noteLayerAdded.getAndSet(false)) instalarRendererDestaque();
            // Camada de dados criada depois da captura também recebe as tags
            if (dataLayerAdded.getAndSet(false) && rememberedNotes.length > 0) syncTags();
        }
    })));
    timerVerificacao.start();

    const processarFechamentoNotas = function(id, notasDoEnvio) {
            const noteLayer = MainApplication.getLayerManager().getNoteLayer();
            if (!noteLayer || rememberedNotes.length === 0) return;
            const nd = noteLayer.getNoteData();

            const notaAtualPorId = {};
            const notasAtuais = nd.getNotes();
            const itN = notasAtuais.iterator();
            
            while (itN.hasNext()) {
                const n = itN.next();
                notaAtualPorId[String(n.getId())] = n;
            }

            const falhas = [];
            const resolvidas = resolvedByChangeset[id] || (resolvedByChangeset[id] = []);
            let alterou = false;
            // Só as notas que estavam capturadas neste envio e não foram removidas da lista depois
            notasDoEnvio.filter(function(item) { return rememberedNotes.indexOf(item) >= 0; }).forEach(function(item) {
                try {
                    const notaIdStr = String(item.note.getId());
                    const notaAtual = notaAtualPorId[notaIdStr] || item.note;
                    
                    if (notaAtual.getState().toString() !== "CLOSED") {
                        let finalComment = (item.comment ? item.comment + "\n" : "") + "Resolvido com https://www.openstreetmap.org/changeset/" + id;
                        nd.closeNote(notaAtual, finalComment);
                        alterou = true;
                    }
                    resolvidas.push(notaIdStr);
                    rememberedNotes.splice(rememberedNotes.indexOf(item), 1);
                } catch (err) {
                    falhas.push("#" + item.note.getId());
                    java.lang.System.err.println("Erro ao fechar nota: " + item.note.getId() + " - " + err);
                }
            });

            syncCapturedIds(); if (updateUI) updateUI(); 
            refreshMap(); 
            syncTags();
            if (notesJList) notesJList.repaint();

            if (falhas.length > 0) {
                aviso("Não foi possível fechar estas notas, que continuam capturadas: " + falhas.join(", "));
            }
            if (!alterou) return;
            try {
                // Como o botão do JOSM: envia também notas criadas, comentadas ou fechadas manualmente
                new UploadNotesTask().uploadNotes(nd, new PleaseWaitProgressMonitor("Enviando notas"));
            } catch (err) { java.lang.System.err.println("Erro Upload: " + err); }
    };

    // --- Lógica de Destaque das Notas no Mapa ---
    const createPainter = function() {
        const PaintClass = Java.extend(MapViewPaintable, {
            paint: function(g, mv, bbox) {
                try {
                    if (rememberedNotes.length === 0) return;
                    g.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, 0.75));
                    g.setStroke(new BasicStroke(2.0));
                    g.setColor(Color.ORANGE);
                    rememberedNotes.forEach(function(item) {
                        const p = mv.getPoint(item.note.getLatLon());
                        const drop = new Path2DFloat();
                        drop.moveTo(p.x, p.y);
                        drop.curveTo(p.x - 5, p.y - 5, p.x - 7, p.y - 15, p.x, p.y - 15);
                        drop.curveTo(p.x + 7, p.y - 15, p.x + 5, p.y - 5, p.x, p.y);
                        drop.closePath();
                        g.fill(drop); g.draw(drop);
                    });
                } catch(e) {}
            }
        });
        return new PaintClass();
    };

    const refreshMap = function() {
        if (!MainApplication.getMap()) return;
        const mv = MainApplication.getMap().mapView;
        if (currentPainter) { try { mv.removeTemporaryLayer(currentPainter); } catch(e) {} }
        currentPainter = createPainter();
        mv.addTemporaryLayer(currentPainter);
        mv.repaint();
    };

    // Mostra closed:note na janela de envio, seja qual for a camada de dados enviada
    let comentarioInserido = null; // último comentário posto pelo script, para não apagar o do usuário
    const syncTags = function() {
        const camadas = MainApplication.getLayerManager().getLayersOfType(OsmDataLayer.class);
        const ids = rememberedNotes.map(function(n) { return n.note.getId().toString(); });
        const usarComentario = chkInject && chkInject.isSelected();
        let comentario = null;
        if (ids.length > 0) {
            comentario = "Resolvendo notas, " + ids.join(", ");
            if (comentario.length > MAX_TAG) comentario = "Resolvendo " + ids.length + " notas";
        }
        for (let i = 0; i < camadas.size(); i++) {
            const ds = camadas.get(i).getDataSet();
            ds.addChangeSetTag("closed:note", ids.length > 0 ? juntarIds("", ids) : null);
            if (usarComentario && comentario) {
                ds.addChangeSetTag("comment", comentario);
            } else if (comentarioInserido && String(ds.getChangeSetTags().get("comment")) === comentarioInserido) {
                ds.addChangeSetTag("comment", null);
            }
        }
        comentarioInserido = usarComentario ? comentario : null;
    };

    // Flags thread-safe para eventos de camada — consumidas pelo timerVerificacao
    const noteLayerRemoved = new AtomicBoolean(false);
    const noteLayerAdded   = new AtomicBoolean(false);
    const dataLayerAdded   = new AtomicBoolean(false);

    const layerHandler = new (Java.extend(LayerChangeListener, {
        layerRemoving: function(e) {
            // Só código Java puro — sem chamar JS
            if (e.getRemovedLayer() instanceof NoteLayer) noteLayerRemoved.set(true);
        },
        layerAdded: function(e) {
            if (e.getAddedLayer() instanceof NoteLayer) noteLayerAdded.set(true);
            else if (e.getAddedLayer() instanceof OsmDataLayer) dataLayerAdded.set(true);
        },
        activeLayerChange: function(e) {}, layerOrderChanged: function(e) {}
    }))();

    // --- Lógica de Cleanup do Contexto / Diálogo ---
    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        // Cada passo é independente: a falha de um não impede os demais
        [
            function() { timerVerificacao.stop(); },
            function() { UploadAction.unregisterUploadHook(uploadHook); },
            function() { MainApplication.getLayerManager().removeLayerChangeListener(layerHandler); },
            function() { if (notesJList && rendererOriginal) notesJList.setCellRenderer(rendererOriginal); },
            // Sem o script, estas notas não serão fechadas: não deixar closed:note para o próximo envio
            function() { rememberedNotes = []; syncTags(); },
            function() {
                const mv = MainApplication.getMap() ? MainApplication.getMap().mapView : null;
                if (currentPainter && mv) mv.removeTemporaryLayer(currentPainter);
            }
        ].forEach(function(passo) {
            try { passo(); } catch(err) { java.lang.System.err.println("Erro Resolver_Notas: " + err); }
        });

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
            dialog = null;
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

    // --- Inicialização Segura da UI ---
    SwingUtilities.invokeLater(function() {
        if (isCleanedUp) return;
        dialog = new JDialog(MainApplication.getMainFrame(), "Resolver_Notas", false);
        dialog.setLayout(new BorderLayout(8, 8));
        dialog.setSize(new Dimension(250, 350));
        dialog.setLocationRelativeTo(MainApplication.getMainFrame());

        const outerPanel = new JPanel(new BorderLayout(6, 6));
        outerPanel.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8));
        dialog.setContentPane(outerPanel);

        const capturePanel = new JPanel();
        capturePanel.setLayout(new BoxLayout(capturePanel, BoxLayout.Y_AXIS));

        const btnAdd = new JButton("Capturar Nota Selecionada");
        btnAdd.setAlignmentX(0.0);
        btnAdd.setMaximumSize(new Dimension(Integer.MAX_VALUE, 30));
        btnAdd.setPreferredSize(new Dimension(btnAdd.getPreferredSize().width, 30));

        chkInject = new JCheckBox("Inserir comentário no changeset 📝", false);
        chkInject.setAlignmentX(0.0); 
        chkInject.setFont(chkInject.getFont().deriveFont(Font.PLAIN, 10.0));
        chkInject.setToolTipText("Preenche automaticamente o campo 'comment' do changeset com os IDs das notas");
        chkInject.addActionListener(function() { syncTags(); });

        const chkCustomComment = new JCheckBox("Inserir comentário na nota 🚩", false);
        chkCustomComment.setAlignmentX(0.0);
        chkCustomComment.setFont(chkCustomComment.getFont().deriveFont(Font.PLAIN, 10.0));
        chkCustomComment.setToolTipText("Abre uma caixa de texto para adicionar um prefixo personalizado ao fechar a nota");

        capturePanel.add(btnAdd);
        capturePanel.add(chkInject);
        capturePanel.add(chkCustomComment);
        outerPanel.add(capturePanel, BorderLayout.NORTH);

        const listWrapper = new JPanel(new BorderLayout());
        listBorder = BorderFactory.createTitledBorder("Notas capturadas (0)");
        listWrapper.setBorder(listBorder);

        listPanel = new JPanel(new GridBagLayout());
        const scrollPane = new JScrollPane(listPanel);
        scrollPane.setBorder(BorderFactory.createEmptyBorder());
        listWrapper.add(scrollPane, BorderLayout.CENTER);
        outerPanel.add(listWrapper, BorderLayout.CENTER);

        updateUI = function() {
            listPanel.removeAll();
            listBorder.setTitle("Notas capturadas (" + rememberedNotes.length + ")");
            const gbc = new GridBagConstraints();
            gbc.fill = GridBagConstraints.HORIZONTAL; gbc.weightx = 1.0; gbc.insets = new Insets(2, 2, 2, 2); gbc.gridx = 0;
            rememberedNotes.forEach(function(item, index) {
                gbc.gridy = index;
                const itemPanel = new JPanel(new BorderLayout(6, 0));
                itemPanel.setBorder(BorderFactory.createCompoundBorder(
                    BorderFactory.createLineBorder(new Color(200, 200, 200)),
                    BorderFactory.createEmptyBorder(3, 6, 3, 6)
                ));
                const btnX = new JButton("x");
                btnX.setPreferredSize(new Dimension(24, 20));
                btnX.addActionListener(function() {
                    rememberedNotes.splice(index, 1);
					syncCapturedIds();																							  
                    updateUI(); refreshMap(); syncTags();
                    if (notesJList) notesJList.repaint();
                });
                const lbl = new JLabel("Nota #" + item.note.getId());
                lbl.setFont(lbl.getFont().deriveFont(Font.PLAIN, 11.0));
                if (item.comment) {
                    const infoLabel = new JLabel("ⓘ");
                    infoLabel.setForeground(new Color(0, 100, 200));
                    infoLabel.setToolTipText(item.comment);
                    itemPanel.add(infoLabel, BorderLayout.EAST);
                }
                itemPanel.add(btnX, BorderLayout.WEST);
                itemPanel.add(lbl, BorderLayout.CENTER);
                listPanel.add(itemPanel, gbc);
            });
            gbc.gridy = rememberedNotes.length; gbc.weighty = 1.0; listPanel.add(new JPanel(), gbc);
            listWrapper.revalidate(); listWrapper.repaint();
        };

        btnAdd.addActionListener(function() {
            const noteLayer = MainApplication.getLayerManager().getNoteLayer();
            if (!noteLayer) return;
            const selected = noteLayer.getNoteData().getSelectedNote();
            if (!selected) return;
            if (selected.getState().toString() === "CLOSED") {
                new Notification("Esta nota já está fechada.").setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
                return; 
            }
            if (selected.getId() <= 0) {
                aviso("Esta nota ainda não foi enviada ao OSM. Envie-a antes de capturar.");
                return;
            }
            if (!rememberedNotes.some(function(n){ return String(n.note.getId()) === String(selected.getId()); })) {
                let userComment = null;
                if (chkCustomComment.isSelected()) {
                    userComment = JOptionPane.showInputDialog(dialog, "Comentário para a nota #" + selected.getId() + ":", "Comentário Personalizado", JOptionPane.PLAIN_MESSAGE);
                    if (userComment === null) return; 
                    chkCustomComment.setSelected(false);
                }
                rememberedNotes.push({ note: selected, comment: userComment ? String(userComment).trim() : null });
                syncCapturedIds(); updateUI(); refreshMap(); syncTags();
                if (notesJList) notesJList.repaint();
            }
        });

        instalarRendererDestaque();
        MainApplication.getLayerManager().addLayerChangeListener(layerHandler);
        UploadAction.registerUploadHook(uploadHook, true);
        windowAdapter = new (Java.extend(WindowAdapter, { windowClosing: function(e) { cleanup(); } }))();
        dialog.addWindowListener(windowAdapter);
        dialog.setVisible(true);
    });
})();