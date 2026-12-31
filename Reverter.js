"use strict"; 
 
import { println } from 'josm/scriptingconsole'; 
 
const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication"); 
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification"); 
const UIManager       = Java.type("javax.swing.UIManager"); 
const OsmApi          = Java.type("org.openstreetmap.josm.io.OsmApi"); 
const Config          = Java.type("org.openstreetmap.josm.spi.preferences.Config"); 
 
const JDialog         = Java.type("javax.swing.JDialog"); 
const JPanel          = Java.type("javax.swing.JPanel"); 
const JLabel          = Java.type("javax.swing.JLabel"); 
const JButton         = Java.type("javax.swing.JButton"); 
const JCheckBox       = Java.type("javax.swing.JCheckBox"); 
const JTextField      = Java.type("javax.swing.JTextField"); 
const JScrollPane     = Java.type("javax.swing.JScrollPane"); 
const JOptionPane     = Java.type("javax.swing.JOptionPane");
const BoxLayout       = Java.type("javax.swing.BoxLayout"); 
const BorderLayout    = Java.type("java.awt.BorderLayout"); 
const BorderFactory   = Java.type("javax.swing.BorderFactory"); 
const GridBagLayout   = Java.type("java.awt.GridBagLayout"); 
const GridBagConstraints = Java.type("java.awt.GridBagConstraints"); 
const Insets          = Java.type("java.awt.Insets"); 
const Dimension       = Java.type("java.awt.Dimension"); 
const Font            = Java.type("java.awt.Font"); 
const Color           = Java.type("java.awt.Color"); 
const Timer           = Java.type("javax.swing.Timer"); 
const SwingUtilities  = Java.type("javax.swing.SwingUtilities"); 
const UploadAction           = Java.type("org.openstreetmap.josm.actions.UploadAction");
const UploadHook             = Java.type("org.openstreetmap.josm.actions.upload.UploadHook");
const AsyncUploadTask        = Java.type("org.openstreetmap.josm.gui.io.AsynchronousUploadPrimitivesTask");
const UndoRedoHandler        = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const I18n                   = Java.type("org.openstreetmap.josm.tools.I18n");
const Thread                 = Java.type("java.lang.Thread");
const IdentityHashMap        = Java.type("java.util.IdentityHashMap");
const OsmDataLayer           = Java.type("org.openstreetmap.josm.gui.layer.OsmDataLayer"); 
const LayerChangeListener    = Java.type("org.openstreetmap.josm.gui.layer.LayerManager.LayerChangeListener"); 
 
const WindowAdapter          = Java.type("java.awt.event.WindowAdapter"); 
const ActionListener         = Java.type("java.awt.event.ActionListener"); 

const MAX_TAG = 255; // limite de caracteres de uma tag no OSM
 
function iniciarScript() { 
    let layer = MainApplication.getLayerManager().getEditLayer(); 
    if (!layer) { 
        new Notification("Nenhuma camada de edição ativa.") 
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show(); 
        return; 
    } 
 
    let listaGrupos = []; 
    let janelaReverterAberta = false; 
    let idsCandidatos        = ""; 
    let ultimoReverterWin    = null;
    let temConflito          = false;  
 
    let pendingUpload        = null;   // envio confirmado na janela e ainda não concluído
    let esperas              = [];     // reversões confirmadas na janela do plugin, à espera do comando no mapa
    let comandosVistos       = new IdentityHashMap();
    let unioes               = [];     // camadas unidas a outra, à espera do fim da união
    const tagsPostas         = [];     // o que o script escreveu em cada camada
 
    const mesmoDs = function(a, b) { return !!a && !!b && a.equals(b); };
    const chaveIds = function(ids) { return ids.slice().sort().join(";"); };

    const avisar = function(texto, icone) {
        new Notification(texto).setIcon(UIManager.getIcon("OptionPane." + icone + "Icon")).show();
    };

    const camadasDeDados = function() {
        const lista = [];
        const it = MainApplication.getLayerManager().getLayersOfType(OsmDataLayer.class).iterator();
        while (it.hasNext()) lista.push(it.next());
        return lista;
    };

    // Nome da camada do grupo, pronto para HTML
    const nomeCamada = function(ds) {
        const camada = camadasDeDados().find(c => mesmoDs(c.getDataSet(), ds));
        return camada ? String(camada.getName()).replace(/&/g, "&amp;").replace(/</g, "&lt;") : "fechada";
    };
 
	// Formata grupo para exibição: 3 IDs por linha 
    function formatarGrupo(ids) { 
        const linhas = []; 
        for (let i = 0; i < ids.length; i += 3) { 
            linhas.push(ids.slice(i, i + 3).join(";")); 
        } 
        return linhas.join("<br>"); 
    } 
 
	// IDs únicos dos grupos da camada cuja reversão ainda não foi enviada
    function idsPendentes(ds) {
        const set = new Set(); 
        listaGrupos.filter(grupo => !grupo.enviadoEm && mesmoDs(grupo.ds, ds))
            .forEach(grupo => grupo.ids.forEach(id => set.add(id)));
        return Array.from(set); 
    } 
 
    // Escreve (ou retira, com texto null) uma tag do changeset na camada.
    // Só mexe se o texto atual ainda for o do script; um texto de outra origem é devolvido na retirada.
    const definirTag = function(registro, chave, texto) {
        const posta = registro[chave];
        if ((posta ? posta.texto : null) === texto) return;
        const valor = registro.ds.getChangeSetTags().get(chave);
        const atual = valor === null || valor === undefined ? null : String(valor);
        const ehDoScript = !!posta && atual === posta.texto;
        if (texto !== null) {
            registro[chave] = { texto: texto, anterior: ehDoScript ? posta.anterior : atual };
            registro.ds.addChangeSetTag(chave, texto);
        } else {
            registro[chave] = null;
            if (ehDoScript) registro.ds.addChangeSetTag(chave, posta.anterior);
        }
    };
 
    const retirarTags = function() {
        tagsPostas.forEach(registro => {
            definirTag(registro, "revert:id", null);
            definirTag(registro, "comment", null);
        });
        tagsPostas.length = 0;
    };
 
	// Sync das tags do changeset em cada camada com reversão
    const syncTags = function() { 
        listaGrupos.forEach(grupo => {
            if (grupo.ds && !tagsPostas.some(registro => mesmoDs(registro.ds, grupo.ds))) {
                tagsPostas.push({ ds: grupo.ds, "revert:id": null, "comment": null });
            }
        });
        tagsPostas.forEach(registro => {
            const ids = idsPendentes(registro.ds);
            let textoIds = null;
            let comentario = null;
            // Usa só os IDs que cabem na tag; acima do limite o JOSM recusa o envio
            if (chkInjectId.isSelected() && ids.length > 0) {
                textoIds = ids[0];
                for (let i = 1; i < ids.length && textoIds.length + 1 + ids[i].length <= MAX_TAG; i++) textoIds += ";" + ids[i];
            }
            if (chkInjectComment.isSelected() && ids.length > 0) {
                comentario = "Revertendo changeset " + ids.join(", ");
                if (comentario.length > MAX_TAG) comentario = "Revertendo " + ids.length + " changesets";
            }
            definirTag(registro, "revert:id", textoIds);
            definirTag(registro, "comment", comentario);
        });
    }; 
 
	// Atualiza lista visual							   
    const updateUI = function() { 
        listPanel.removeAll(); 
        if (listaGrupos.length === 0) temConflito = false;
         
        if (temConflito) { 
            listBorder = BorderFactory.createTitledBorder(null, "⚠ Conflito detetado! Resolva no mapa", 0, 0, null, new Color(200, 0, 0)); 
        } else { 
            listBorder = BorderFactory.createTitledBorder(null, "ID's dos Changesets Revertidos (" + listaGrupos.length + ")", 0, 0, null, null); 
        } 
        listWrapper.setBorder(listBorder); 
 
        const gbc = new GridBagConstraints(); 
        gbc.fill = GridBagConstraints.HORIZONTAL; 
        gbc.weightx = 1.0; 
        gbc.insets = new Insets(2, 2, 2, 2); 
        gbc.gridx = 0; 
 
        listaGrupos.forEach(function(grupo, index) { 
            gbc.gridy = index; 
            gbc.weighty = 0.0; 
 
            const itemPanel = new JPanel(new BorderLayout(6, 0)); 
            itemPanel.setBorder(BorderFactory.createCompoundBorder( 
                BorderFactory.createLineBorder(new Color(200, 200, 200)), 
                BorderFactory.createEmptyBorder(3, 6, 3, 6) 
            )); 
 
            const btnX = new JButton("x"); 
            btnX.setPreferredSize(new Dimension(22, 20)); 
            btnX.setFont(btnX.getFont().deriveFont(Font.BOLD, 10.0)); 
            btnX.setToolTipText("Remover este grupo (" + grupo.ids.length + " ID(s))"); 
            btnX.addActionListener(new (Java.extend(ActionListener, { actionPerformed: function() { 
                listaGrupos.splice(index, 1); 
                esperas = esperas.filter(espera => espera.grupo !== grupo);
                updateUI(); 
                syncTags(); 
            }}))()); 
 
            const lbl = new JLabel("<html>" + formatarGrupo(grupo.ids)
                + (grupo.ds ? "<br>Camada: " + nomeCamada(grupo.ds)
                    : "<br><i>" + (grupo.unindo ? "unindo camadas..." : "camada não identificada: não será comentado") + "</i>")
                + (grupo.enviadoEm ? "<br><i>falta comentar (" + grupo.enviadoEm + ")</i>" : "") + "</html>");
            lbl.setFont(lbl.getFont().deriveFont(Font.PLAIN, 11.0)); 
 
            // Painel lateral para as opções (Parcial e Texto extra)
            const rightPanel = new JPanel();
            rightPanel.setLayout(new BoxLayout(rightPanel, BoxLayout.Y_AXIS));

            // Checkbox para definir Reversão Parcial por grupo 
            const chkParcial = new JCheckBox("Parcial", grupo.parcial); 
            chkParcial.setFont(chkParcial.getFont().deriveFont(10.0)); 
            chkParcial.setToolTipText("Marcar se a reversão deste grupo foi apenas parcial"); 
            chkParcial.addActionListener(new (Java.extend(ActionListener, { actionPerformed: function() { 
                grupo.parcial = chkParcial.isSelected(); 
            }}))()); 

            // Checkbox para texto extra acima do comentário
            const chkTextoExtra = new JCheckBox("Texto extra", grupo.textoExtra ? true : false); 
            chkTextoExtra.setFont(chkTextoExtra.getFont().deriveFont(10.0)); 
            chkTextoExtra.setToolTipText("Adicionar texto extra acima do comentário de reversão"); 
            chkTextoExtra.addActionListener(new (Java.extend(ActionListener, { actionPerformed: function() { 
                if (chkTextoExtra.isSelected()) { 
                    const input = JOptionPane.showInputDialog(dialog, "Digite o texto extra para o comentário:", grupo.textoExtra || ""); 
                    if (input !== null && String(input).trim() !== "") { 
                        grupo.textoExtra = String(input).trim(); 
                    } else { 
                        grupo.textoExtra = ""; 
                        chkTextoExtra.setSelected(false); 
                    } 
                } else { 
                    grupo.textoExtra = ""; 
                } 
            }}))()); 

            rightPanel.add(chkParcial);
            rightPanel.add(chkTextoExtra);
 
            itemPanel.add(btnX, BorderLayout.WEST); 
            itemPanel.add(lbl, BorderLayout.CENTER); 
            itemPanel.add(rightPanel, BorderLayout.EAST); 
            listPanel.add(itemPanel, gbc); 
        }); 
 
		// Filler	   
        gbc.gridy = listaGrupos.length; 
        gbc.weighty = 1.0; 
        listPanel.add(new JPanel(), gbc); 
 
        listWrapper.revalidate(); 
        listWrapper.repaint(); 
    }; 
 
	// Envio de comentários nos IDs que estavam na lista quando o envio foi confirmado
    const dispararComentarios = function(novoUploadId, gruposDoEnvio) {
        gruposDoEnvio.forEach(grupo => { grupo.comentando = false; });
        const grupos = gruposDoEnvio.filter(grupo => listaGrupos.indexOf(grupo) >= 0);
        if (grupos.length === 0 || !novoUploadId) return;
        // Se um comentário falhar, a próxima tentativa ainda cita o changeset certo
        grupos.forEach(grupo => { grupo.enviadoEm = grupo.enviadoEm || novoUploadId; });
        updateUI();
        syncTags();
 
        const prefKey = 'oauth.access-token.object.OAuth20.api.openstreetmap.org'; 
        const prefValue = Config.getPref().get(prefKey); 
        if (!prefValue) { 
            new Notification("Erro: Autenticação OAuth2 não encontrada.") 
                .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show(); 
            return; 
        } 
 
        let oauthToken; 
        try { 
            oauthToken = JSON.parse(prefValue).access_token; 
        } catch (e) { 
            println("❌ Erro ao processar credenciais: " + e); 
            return; 
        } 
 
        const baseUrl = OsmApi.getOsmApi().getBaseUrl(); 
        let successes = 0; 
 
        // Mapeia cada ID para o seu estado de reversão (parcial ou total) e texto extra
        const mapIds = new Map(); 
        const comentados = new Set();
        grupos.forEach(grupo => {
            grupo.ids.forEach(id => { 
                const infoAnterior = mapIds.get(id) || { parcial: false, textoExtra: "" }; 
                mapIds.set(id, {
                    uploadId: infoAnterior.uploadId || grupo.enviadoEm,
                    parcial: infoAnterior.parcial || grupo.parcial,
                    textoExtra: grupo.textoExtra ? grupo.textoExtra : infoAnterior.textoExtra
                }); 
            }); 
        }); 
 
        mapIds.forEach(function(info, idStr) { 
            const cId = parseInt(idStr, 10); 
            if (isNaN(cId)) { comentados.add(idStr); return; }
 
            let comentario = info.parcial 
                ? "Este changeset foi revertido parcialmente com changeset/" + info.uploadId
                : "Este changeset foi revertido com changeset/" + info.uploadId;
 
            if (info.textoExtra) {
                comentario = info.textoExtra + "\n" + comentario;
            }

            try { 
                const url = new java.net.URL(baseUrl + "changeset/" + cId + "/comment"); 
                const conn = url.openConnection(); 
                conn.setRequestMethod("POST"); 
                conn.setRequestProperty("Authorization", "Bearer " + oauthToken); 
                conn.setRequestProperty("Content-Type", "application/x-www-form-urlencoded"); 
                conn.setRequestProperty("User-Agent", "JOSM-Reverter-Automation-Script/1.0"); 
                conn.setDoOutput(true); 
                const params = "text=" + java.net.URLEncoder.encode(comentario, "UTF-8"); 
                const os = conn.getOutputStream(); 
                const writer = new java.io.OutputStreamWriter(os, "UTF-8"); 
                writer.write(params); 
                writer.flush(); 
                writer.close(); 
                os.close(); 
                if (conn.getResponseCode() === 200) { 
                    successes++; 
                    comentados.add(idStr);
                } else { 
                    println("Erro API OSM (Changeset " + cId + "): HTTP " + conn.getResponseCode()); 
                } 
            } catch (err) { 
                println("Falha na conexão com changeset " + cId + ": " + err); 
            } 
        }); 
 
        // Retira da lista só o que foi comentado; o que falhou fica para o próximo envio
        grupos.forEach(grupo => { grupo.ids = grupo.ids.filter(id => !comentados.has(id)); });
        listaGrupos = listaGrupos.filter(grupo => grupo.ids.length > 0);
        temConflito = false;
        updateUI();
        syncTags();

        if (successes > 0) { 
            new Notification(successes + " comentário(s) enviado(s) com sucesso!") 
                .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show(); 
        }
        const falhas = mapIds.size - comentados.size;
        if (falhas > 0) {
            new Notification("Falha em " + falhas + " comentário(s), que continuam na lista. Verifique o Console do JOSM.")
                .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show(); 
        } 
    }; 
 
    // Aguarda o PleaseWaitDialog fechar e aplica 400ms para a UI desenhar a notificação nativa 
    const aguardarFimUploadEDisparar = function(id, grupos) {
        const check = new Timer(150, new (Java.extend(ActionListener, { 
            actionPerformed: function(e) { 
                const windows = java.awt.Window.getWindows(); 
                let uploading = false; 
                for (let i = 0; i < windows.length; i++) { 
                    const w = windows[i]; 
                    if (w && w.isVisible() && w.getClass().getSimpleName() === "PleaseWaitDialog") { 
                        uploading = true; 
                        break; 
                    } 
                } 
                if (!uploading) { 
                    e.getSource().stop(); 
                    const visualDelay = new Timer(400, new (Java.extend(ActionListener, { 
                        actionPerformed: function(evt) { 
                            evt.getSource().stop(); 
                            dispararComentarios(id, grupos);
                        } 
                    }))()); 
                    visualDelay.setRepeats(false); 
                    visualDelay.start(); 
                } 
            } 
        }))()); 
        check.setRepeats(true); 
        check.start(); 
    }; 
 
    // --- Acompanhamento do envio ---
    // Tudo aqui roda na thread da interface: o GraalJS não permite duas threads no script ao mesmo tempo.
    // Chamado pelo JOSM quando o usuário confirma a janela de envio, logo antes de enviar.
    const uploadHook = new (Java.extend(UploadHook, {
        checkUpload: function(apiData) {
            try { 
                // Já há um envio em andamento: o JOSM vai recusar este
                if (AsyncUploadTask.getCurrentAsynchronousUploadTask().isPresent()) return true;
                pendingUpload = null;
 
                verificarComandos();
                const objetos = [];
                const it = apiData.getPrimitives().iterator();
                while (it.hasNext()) {
                    const p = it.next();
                    objetos.push({ p: p, versao: p.getVersion(), changeset: p.getChangesetId() });
                } 
                if (objetos.length === 0) return true;
                // Só os grupos revertidos nesta camada
                const ds = objetos[0].p.getDataSet();
                const grupos = listaGrupos.filter(grupo => mesmoDs(grupo.ds, ds));
                if (grupos.length === 0) return true;
                const envio = { grupos: grupos, objetos: objetos, fim: null };
                pendingUpload = envio;
                // O JOSM enfileira o envio após este gancho. Uma tarefa Java vazia logo atrás dele,
                // na mesma fila, indica o fim sem executar JavaScript em outra thread.
                SwingUtilities.invokeLater(function() {
                    envio.fim = MainApplication.worker.submit(new Thread());
                });
            } catch (e) {
                pendingUpload = null;
                println("Erro Reverter ao acompanhar o envio: " + e);
            }
            return true;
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
 
    // Se o envio acompanhado terminou, comenta nos changesets revertidos por ele
    const verificarEnvio = function() {
        if (!pendingUpload || !pendingUpload.fim || !pendingUpload.fim.isDone()) return;
        const envio = pendingUpload;
        pendingUpload = null;
        const id = changesetDoEnvio(envio);
        if (id > 0) {
            envio.grupos.forEach(grupo => { grupo.comentando = true; });
            txtNovoUpload.setText(String(id));
            avisar("Upload detectado: " + id + ". Enviando comentários...", "information");
            // Usa o poller dinâmico do PleaseWaitDialog 
            aguardarFimUploadEDisparar(id, envio.grupos);
        }
    };
 
    // --- Camada de cada reversão ---
    // O plugin executa a reversão depois que a janela dele fecha, na camada atual ou em uma nova.
    // Ao terminar, põe um RevertChangesetCommand na pilha de desfazer; a camada do comando é a da reversão.
    const ehComandoReverter = function(cmd) { return String(cmd.getClass().getSimpleName()) === "RevertChangesetCommand"; };
 
    // Descrições do comando e, se ele reúne várias reversões, de cada uma delas
    const textoDoComando = function(cmd) {
        let texto = String(cmd.getDescriptionText());
        const filhos = cmd.getChildren();
        if (filhos) {
            const it = filhos.iterator();
            while (it.hasNext()) {
                const filho = it.next();
                if (ehComandoReverter(filho)) texto += " | " + textoDoComando(filho);
            }
        }
        return texto;
    };
 
    const vincularComando = function(cmd) {
        const ds = cmd.getAffectedDataSet();
        if (!ds) return;
        // IDs citados no comando, sem separador de milhar
        const numeros = textoDoComando(cmd).replace(/(\d)[.,\s](?=\d{3}(?!\d))/g, "$1").match(/\d+/g) || [];
        let pos = esperas.findIndex(espera => numeros.length > 0 && numeros.every(n => espera.ids.indexOf(n) >= 0));
        if (pos < 0 && numeros.length === 0 && esperas.length === 1) pos = 0;
        if (pos < 0) return;
 
        const espera = esperas.splice(pos, 1)[0];
        const grupo = espera.grupo;
        if (listaGrupos.indexOf(grupo) >= 0 && !grupo.ds && !grupo.unindo) {
            grupo.ds = ds;
        } else if (!listaGrupos.some(g => !g.enviadoEm && mesmoDs(g.ds, ds) && chaveIds(g.ids) === chaveIds(espera.ids))) {
            // Mesmos IDs revertidos de novo, em outra camada
            listaGrupos.push({ ids: espera.ids, parcial: false, textoExtra: "", ds: ds });
        }
        updateUI();
        syncTags();
    };
 
    const verificarComandos = function() {
        const atuais = new IdentityHashMap();
        const novos = [];
        const handler = UndoRedoHandler.getInstance();
        [handler.getUndoCommands(), handler.getRedoCommands()].forEach(function(lista) {
            const it = lista.iterator();
            while (it.hasNext()) {
                const cmd = it.next();
                if (!ehComandoReverter(cmd)) continue;
                atuais.put(cmd, true);
                if (!comandosVistos.containsKey(cmd)) novos.push(cmd);
            }
        });
        comandosVistos = atuais;
        novos.forEach(vincularComando);
    };
 
    // A união de camadas do JOSM roda em outra thread, que fica parada enquanto a camada de origem é removida
    const estaUnindoCamadas = function() {
        const pilhas = Thread.getAllStackTraces().values().iterator();
        while (pilhas.hasNext()) {
            const pilha = pilhas.next();
            for (let i = 0; i < pilha.length; i++) {
                if (String(pilha[i].getClassName()).startsWith("org.openstreetmap.josm.actions.MergeLayerAction")) return true;
            }
        }
        return false;
    };
 
    // Objetos alterados que já existem no servidor: servem para reconhecer a camada de destino da união
    const idsAlterados = function(ds) {
        const ids = [];
        const it = ds.allModifiedPrimitives().iterator();
        while (it.hasNext()) {
            const p = it.next();
            if (!p.isNew()) ids.push(p.getPrimitiveId());
        }
        return ids;
    };
 
    const verificarUnioes = function() {
        if (!unioes.some(uniao => uniao.fim.isDone())) return;
        const prontas = unioes.filter(uniao => uniao.fim.isDone());
        unioes = unioes.filter(uniao => prontas.indexOf(uniao) < 0);
        prontas.forEach(function(uniao) {
            const grupos = uniao.grupos.filter(grupo => listaGrupos.indexOf(grupo) >= 0);
            if (grupos.length === 0) return;
            const contem = ds => uniao.objetos.every(id => ds.getPrimitiveById(id) !== null);
            // O JOSM ativa a camada de destino ao terminar. Se o usuário já trocou de camada, procura pelo conteúdo.
            const candidatas = camadasDeDados().map(c => c.getDataSet()).filter(contem);
            const ativa = MainApplication.getLayerManager().getEditDataSet();
            let destino = null;
            if (uniao.objetos.length > 0 || candidatas.length === 1) {
                destino = candidatas.find(ds => mesmoDs(ds, ativa)) || (candidatas.length === 1 ? candidatas[0] : null);
            }
            const ids = grupos.map(grupo => grupo.ids.join(";")).join("; ");
            grupos.forEach(grupo => { grupo.ds = destino; grupo.unindo = false; });
            if (destino) {
                avisar("Camadas unidas: a reversão de " + ids + " passou para a camada \"" + nomeCamada(destino) + "\".", "information");
            } else {
                avisar("Camadas unidas, mas não foi possível identificar a camada de destino. A reversão de " + ids + " não será comentada.", "warning");
            }
        });
        updateUI();
        syncTags();
    };
 
    // Ao remover uma camada, mexe só nos grupos dela
    const layerHandler = new (Java.extend(LayerChangeListener, { 
        layerRemoving: function(e) { 
            try {
                if (!(e.getRemovedLayer() instanceof OsmDataLayer)) return;
                const ds = e.getRemovedLayer().getDataSet();
                verificarEnvio();     // um envio recém-concluído ainda precisa ser comentado
                verificarComandos();  // e uma reversão recém-concluída, vinculada
                const grupos = listaGrupos.filter(grupo => mesmoDs(grupo.ds, ds) && !grupo.comentando);
                if (grupos.length === 0) return;
                if (estaUnindoCamadas()) {
                    grupos.forEach(grupo => { grupo.ds = null; grupo.unindo = true; });
                    // Tarefa Java vazia na fila do JOSM: termina logo depois da união
                    unioes.push({ grupos: grupos, objetos: idsAlterados(ds), fim: MainApplication.worker.submit(new Thread()) });
                } else {
                    listaGrupos = listaGrupos.filter(grupo => grupos.indexOf(grupo) < 0);
                    avisar("Camada fechada: a reversão de " + grupos.map(grupo => grupo.ids.join(";")).join("; ") + " saiu da lista.", "information");
                }
                // A lista de camadas só fica pronta depois deste evento
                SwingUtilities.invokeLater(function() { if (!isCleanedUp) { updateUI(); syncTags(); } });
            } catch (erro) {
                println("Erro Reverter ao remover camada: " + erro);
            }
        }, 
        layerAdded: function(e) {}, 
        layerOrderChanged: function(e) {} 
    }))(); 
 
    // Lê os IDs digitados na janela do plugin
    const extrairId = function(comp) { 
        try { 
            if (comp.getClass().getSimpleName() === "ChangesetIdsTextField") { 
                idsCandidatos = String(comp.getText()).trim(); 
            } 
            if (comp.getComponents) { 
                const children = comp.getComponents(); 
                for (let j = 0; j < children.length; j++) extrairId(children[j]); 
            } 
        } catch(e) {} 
    };
 
	// Monitoramento de janelas 
    const monitorarJanelas = function() { 
        const windows = java.awt.Window.getWindows(); 
        let reverterVisivelNesteTick = false; 
        let conflitoVisivelNesteTick = false; 
        let uploadDialogVisivelNesteTick = false; 
 
        for (let i = 0; i < windows.length; i++) { 
            const win = windows[i]; 
            if (!win || !win.isVisible()) continue; 
            const winClass = win.getClass().getSimpleName(); 
             
			// Deteta o diálogo de conflito gerado pelo JOSM (HTTP 409)															 
            if (winClass === "JDialog") { 
                try { 
                    const title = String(win.getTitle() || ""); 
                    if (title === String(I18n.tr("Conflicts detected"))) { 
                        conflitoVisivelNesteTick = true; 
                    } 
                } catch(e) {} 
            } 
 
            if (winClass === "UploadDialog") { 
                uploadDialogVisivelNesteTick = true; 
            } 
 
            if (winClass.match(/HistoryBrowserDialog|NotePopup|OSMObjInfoDialog|ValidatorDialog|Notification/i)) continue; 
 
			// Captura IDs do plugin Reverter								  
            if (winClass === "ChangesetIdQuery") { 
                reverterVisivelNesteTick = true; 
                ultimoReverterWin = win;
                extrairId(win); 
                continue; 
            } 
        } 
 
		// Se ocorreu conflito, bloqueia a limpeza automática e protege os dados																		  
        if (conflitoVisivelNesteTick && !temConflito) { 
            temConflito = true; 
            SwingUtilities.invokeLater(function() { updateUI(); syncTags(); }); 
        } 
 
		// Se estava em conflito, mas o utilizador abriu um novo UploadDialog após corrigir, destrava automaticamente																											   
        if (temConflito && uploadDialogVisivelNesteTick) { 
            temConflito = false; 
            SwingUtilities.invokeLater(function() {  
                updateUI();  
                syncTags(); 
            }); 
        } 
 
		// Processa ao fechar a janela do reverter									 
        if (reverterVisivelNesteTick) { 
            janelaReverterAberta = true; 
        } else if (janelaReverterAberta) { 
            janelaReverterAberta = false; 
            let foiConfirmado = true;
            if (ultimoReverterWin) {
                try {
                    if (typeof ultimoReverterWin.getValue === "function") {
                        foiConfirmado = (ultimoReverterWin.getValue() === 1);
                    }
                } catch(e) {}
                extrairId(ultimoReverterWin); // o texto pode ter mudado desde a última verificação
            }

            if (foiConfirmado && idsCandidatos) {
                const novosIds = idsCandidatos.split(/[;,]/) 
                    .map(function(s) { return s.trim(); }) 
                    .filter(function(s) { return s !== ""; }); 
                if (novosIds.length > 0) { 
                    const chave = chaveIds(novosIds);
                    let grupo = listaGrupos.find(g => !g.enviadoEm && chaveIds(g.ids) === chave);
                    if (!grupo) {
                        grupo = { ids: novosIds, parcial: false, textoExtra: "", ds: null };
                        listaGrupos.push(grupo);
                        updateUI();
                    }
                    if (!esperas.some(espera => chaveIds(espera.ids) === chave)) esperas.push({ ids: novosIds, grupo: grupo });
                } 
            } 
            idsCandidatos = "";
            ultimoReverterWin = null;
        } 
    }; 
 
	// Interface			   
    const parent = MainApplication.getMainFrame(); 
    const dialog = new JDialog(parent, "Complemento do Plugin Reverter", false); 
    dialog.setLayout(new BorderLayout(8, 8)); 
    dialog.setLocationRelativeTo(parent); 
 
    const outerPanel = new JPanel(new BorderLayout(6, 6)); 
    outerPanel.setBorder(BorderFactory.createEmptyBorder(8, 8, 8, 8)); 
    dialog.setContentPane(outerPanel); 
 
	// Checkboxes			    
    const chkInjectId = new JCheckBox("Inserir revert:id no changeset", true); 
    chkInjectId.setFont(chkInjectId.getFont().deriveFont(11.0)); 
    const chkInjectComment = new JCheckBox("Inserir comentário no changeset", true); 
    chkInjectComment.setFont(chkInjectComment.getFont().deriveFont(11.0)); 
 
    chkInjectId.addActionListener(new (Java.extend(ActionListener, { actionPerformed: function() { syncTags(); } }))()); 
    chkInjectComment.addActionListener(new (Java.extend(ActionListener, { actionPerformed: function() { syncTags(); } }))()); 
 
	// Campo novo upload						  
    const uploadPanel = new JPanel(new BorderLayout(4, 4)); 
    uploadPanel.setBorder(BorderFactory.createTitledBorder("ID do Novo Upload (Automático)")); 
    const txtNovoUpload = new JTextField(); 
    txtNovoUpload.setEditable(false); 
    uploadPanel.add(txtNovoUpload, BorderLayout.CENTER); 
    const chkPanel = new JPanel(); 
    chkPanel.setLayout(new BoxLayout(chkPanel, BoxLayout.Y_AXIS)); 
    chkPanel.add(chkInjectId); 
    chkPanel.add(chkInjectComment); 
 
	// Texto de aviso					  
    const lblAviso = new JLabel("<html><font color='red'><b>Reverter no máximo 20 changesets por vez.<br>"+ 
                    "Evita erro no limíte de caracteres (Máx. 255)</b></font></html>"); 
    lblAviso.setFont(lblAviso.getFont().deriveFont(10.5)); 
    lblAviso.setBorder(BorderFactory.createEmptyBorder(4, 2, 2, 0)); 
    chkPanel.add(lblAviso); 
 
    uploadPanel.add(chkPanel, BorderLayout.SOUTH); 
    outerPanel.add(uploadPanel, BorderLayout.NORTH); 
 
	// Lista de grupos					  
    const listWrapper = new JPanel(new BorderLayout()); 
    let listBorder = BorderFactory.createTitledBorder("ID's dos Changesets Revertidos (0)"); 
    listWrapper.setBorder(listBorder); 
 
    const listPanel = new JPanel(new GridBagLayout()); 
    const scrollPane = new JScrollPane(listPanel); 
    scrollPane.setBorder(BorderFactory.createEmptyBorder()); 
    scrollPane.setPreferredSize(new Dimension(280, 140)); 
    listWrapper.add(scrollPane, BorderLayout.CENTER); 
    outerPanel.add(listWrapper, BorderLayout.CENTER); 
 
	// Timer verifica o fim do envio e as janelas do JOSM
    const monitorTimer = new Timer(1000, new (Java.extend(ActionListener, { actionPerformed: function() { 
        if (!dialog.isVisible()) { monitorTimer.stop(); return; } 
 
        verificarEnvio();
        verificarUnioes();
        monitorarJanelas(); 
        verificarComandos();
    }}))()); 
    verificarComandos(); // reversões anteriores ao script não contam
    monitorTimer.start(); 
 
    UploadAction.registerUploadHook(uploadHook, true);
    MainApplication.getLayerManager().addLayerChangeListener(layerHandler); 

    let isCleanedUp = false;
    const cleanup = function() {
        if (isCleanedUp) return;
        isCleanedUp = true;

        try { if (monitorTimer) monitorTimer.stop(); } catch(e) {}
        try { UploadAction.unregisterUploadHook(uploadHook); } catch(e) {}
        try { MainApplication.getLayerManager().removeLayerChangeListener(layerHandler); } catch(e) {}
        try { retirarTags(); } catch(e) {}

        if (dialog) {
            try {
                const listeners = dialog.getWindowListeners();
                for (let i = 0; i < listeners.length; i++) {
                    dialog.removeWindowListener(listeners[i]);
                }
            } catch(e) {}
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

    dialog.addWindowListener(new (Java.extend(WindowAdapter, { windowClosing: function() { 
        cleanup();
    }}))()); 

    updateUI(); 
    dialog.pack(); 
    dialog.setLocationRelativeTo(parent); 
    dialog.setVisible(true); 
} 
 
iniciarScript();
