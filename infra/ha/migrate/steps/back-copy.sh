# shellcheck shell=bash disable=SC2034
STEP_TITLE='Копия данных с узлов'
STEP_WHAT='Снимается база узлов со всем, что появилось после переезда, и собираются новые файлы. Всё остаётся на узле, пульт покажет, где лежит.'
STEP_UNDO='Отменять нечего: данные узлов только читают.'

# Узел с ночной копией, а если он выключен — первый из работающих
source_node() { local all; all=" $(work_nodes) "; if [[ "$all" == *" $COPY_NODE "* ]]; then printf '%s' "$COPY_NODE"; else all="${all# }"; printf '%s' "${all%% *}"; fi; }
step_check() { off_nodes; on_all 'Проверить, что узел стоит' check-stopped; }
step_run() {
    jobs_on "$(source_node)" 'Снять базу узлов и собрать новые файлы' 60 back-export
    dry || set_fact back_node "$(source_node)"
}
step_verify() { on_nodes "$(source_node)" 'Проверить копию' check-back-copy; }
step_summary() { printf 'лежит на узле %s: %s' "${NODE_NAME[$(source_node)]}" "$(node_val "$(source_node)" back_dir)"; }
