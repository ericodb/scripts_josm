"use strict";

const MainApplication = Java.type("org.openstreetmap.josm.gui.MainApplication");
const Notification    = Java.type("org.openstreetmap.josm.gui.Notification");
const SplitWayCommand = Java.type("org.openstreetmap.josm.command.SplitWayCommand");
const SplitStrategy   = Java.type("org.openstreetmap.josm.command.SplitWayCommand$Strategy");
const UndoRedoHandler = Java.type("org.openstreetmap.josm.data.UndoRedoHandler");
const UIManager       = Java.type("javax.swing.UIManager");

const JOptionPane        = Java.type("javax.swing.JOptionPane");
const JPanel             = Java.type("javax.swing.JPanel");
const JLabel             = Java.type("javax.swing.JLabel");
const JRadioButton       = Java.type("javax.swing.JRadioButton");
const ButtonGroup        = Java.type("javax.swing.ButtonGroup");
const JSpinner           = Java.type("javax.swing.JSpinner");
const SpinnerNumberModel = Java.type("javax.swing.SpinnerNumberModel");
const GridLayout         = Java.type("java.awt.GridLayout");
const BorderLayout       = Java.type("java.awt.BorderLayout");
const ArrayList          = Java.type("java.util.ArrayList");

function dividirLinhaPorNos() {
    const layer = MainApplication.getLayerManager().getEditLayer();
    if (!layer || !layer.data) {
        new Notification("Nenhuma camada de edição ativa.")
            .setIcon(UIManager.getIcon("OptionPane.errorIcon")).show();
        return;
    }

    const ds = layer.data;
    const selected = ds.getSelectedWays();

    if (selected.size() !== 1) {
        new Notification("Selecione uma linha ou polígono para dividir!")
            .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        return;
    }

    const way = selected.iterator().next();
    const nodes = way.getNodes();
    const totalNodes = nodes.size();
    
    const ehFechado = way.isClosed();
    const nósExibicao = ehFechado ? totalNodes - 1 : totalNodes;

    const totalSegmentos = totalNodes - 1;

    if (totalSegmentos < 2) {
        new Notification("A linha selecionada não tem nós suficientes para ser dividida.")
            .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    // Painel de Configuração
    const radioNos       = new JRadioButton("Dividir a cada X nós:", true);
    const radioPartes    = new JRadioButton("Dividir em X partes:");
    const spinnerNos     = new JSpinner(new SpinnerNumberModel(100, 2, 1900, 100));
    const spinnerPartes  = new JSpinner(new SpinnerNumberModel(2, 2, totalSegmentos, 1));
    spinnerPartes.setEnabled(false);

    const grupo = new ButtonGroup();
    grupo.add(radioNos);
    grupo.add(radioPartes);

    // Só o campo da opção marcada fica habilitado
    const atualizarCampos = () => {
        spinnerNos.setEnabled(radioNos.isSelected());
        spinnerPartes.setEnabled(radioPartes.isSelected());
    };
    radioNos.addActionListener(atualizarCampos);
    radioPartes.addActionListener(atualizarCampos);

    const campos = new JPanel(new GridLayout(2, 2, 6, 4));
    campos.add(radioNos);
    campos.add(spinnerNos);
    campos.add(radioPartes);
    campos.add(spinnerPartes);

    const panel = new JPanel(new BorderLayout(0, 8));
    panel.add(new JLabel("A linha selecionada contém " + nósExibicao + " nós."), BorderLayout.NORTH);
    panel.add(campos, BorderLayout.CENTER);

    const result = JOptionPane.showConfirmDialog(
        MainApplication.getMainFrame(), 
        panel, 
        "Dividir linha ou polígono",
        JOptionPane.OK_CANCEL_OPTION, 
        JOptionPane.PLAIN_MESSAGE
    );

    if (result !== JOptionPane.OK_OPTION) return;

    // Posições (índices dos nós) onde cada trecho começa e termina
    const cortes = [0];
    if (radioPartes.isSelected()) {
        const partes = spinnerPartes.getValue();
        for (let i = 1; i < partes; i++) {
            cortes.push(Math.round(i * totalSegmentos / partes));
        }
    } else {
        const step = spinnerNos.getValue();
        for (let i = step; i < totalSegmentos; i += step) {
            cortes.push(i);
        }
    }
    cortes.push(totalSegmentos);

    if (cortes.length < 3) {
        new Notification("O valor escolhido é maior ou igual ao tamanho da linha. Nada será dividido.")
            .setIcon(UIManager.getIcon("OptionPane.warningIcon")).show();
        return;
    }

    const trechos = new ArrayList();
    for (let i = 0; i < cortes.length - 1; i++) {
        trechos.add(new ArrayList(nodes.subList(cortes[i], cortes[i + 1] + 1)));
    }

    // Usa o mesmo comando do "Dividir linha" do JOSM: o primeiro trecho preserva o ID
    // e os demais entram nas relações com o mesmo papel (role) e na ordem correta.
    // Retorna null se o usuário cancelar a pergunta sobre baixar membros ausentes.
    const comando = SplitWayCommand.splitWay(way, trechos, selected, SplitStrategy.keepFirstChunk());
    if (!comando) {
        new Notification("Divisão cancelada.")
            .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
        return;
    }

    UndoRedoHandler.getInstance().add(comando);

    new Notification("Linha dividida em " + trechos.size() + " segmentos.")
        .setIcon(UIManager.getIcon("OptionPane.informationIcon")).show();
}

dividirLinhaPorNos();