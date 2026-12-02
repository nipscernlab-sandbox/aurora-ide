//! O modo watch: o `flow.watch` do servidor da AURORA, que roda o fluxo do
//! alvo de novo a cada gravação dos arquivos que ele lê, até a interface
//! pedir para parar. Quem percebe a gravação é o servidor, então uma gravação
//! feita em outro editor também conta.
//!
//! Não passa pelas operações (`jobs.rs`), como a placa virtual: o watch fica
//! ligado enquanto o usuário compila e simula, e a vaga única delas ficaria
//! presa. A ordem entre as rodadas e os pedidos do usuário é do servidor: um
//! pedido do mesmo projeto passa na frente da rodada, que roda de novo depois
//! dele. Assim o F8 nunca espera a rodada automática nem volta com
//! `operation_in_progress` por causa dela.
//!
//! As notificações do pedido chegam à interface por um `Channel`, com o
//! `type` igual ao método (`watch`, com o evento do watch em `event`;
//! `events`, com o começo e o fim de cada passo; `output_omitted`), entre
//! `started` (com o id do pedido) e `finished` (o `WatchSummary`) ou
//! `failed`. Parar é o `$/cancel` do pedido.

use camino::Utf8Path;
use serde_json::{Value, json};
use tauri::AppHandle;
use tauri::ipc::Channel;

use crate::error::{IpcError, IpcResult, codes};
use crate::flows::{PROGRAM, STEP_OUTPUT_LIMIT};
use crate::server::AuroraServer;
use crate::settings::Settings;
use crate::state::blocking;

/// Os parâmetros do `flow.watch` para o fluxo `request` (o `FlowRequest` do
/// protocolo) no projeto `spf`. O comando de cada rodada é o do Studio, como
/// nos fluxos (`aurora-ide sim -p soma --fast --watch`); o resto das opções
/// fica com o padrão do servidor: sem relatório, sem a saída ao vivo das
/// ferramentas, sem os valores das portas e 60 s de prazo por simulação. O
/// fim de cada saída vem no resultado de cada rodada, para a etapa que
/// falhar.
pub fn params(
    server: &AuroraServer,
    settings: &Settings,
    spf: &Utf8Path,
    request: Value,
) -> IpcResult<Value> {
    if !request["flow"].is_string() {
        return Err(IpcError::new(
            codes::INVALID_ARGUMENT,
            "The flow request has no flow",
        ));
    }
    let command = server.call(
        settings,
        "flow.command",
        json!({ "request": request, "program": PROGRAM }),
    )?;
    let command = format!("{} --watch", command.as_str().unwrap_or(PROGRAM));
    Ok(json!({
        "project": spf,
        "request": request,
        "options": { "command": command },
        "step_output_limit": STEP_OUTPUT_LIMIT,
    }))
}

/// A mensagem da interface para uma notificação do servidor: os `params`
/// com o `type` igual ao método.
fn message_of(method: &str, mut params: Value) -> Option<Value> {
    let fields = params.as_object_mut()?;
    fields.insert("type".to_owned(), Value::String(method.to_owned()));
    Some(params)
}

/// Liga o watch do fluxo `request` no projeto aberto. Volta logo; o watch
/// segue numa thread até o fim do pedido.
#[tauri::command]
pub async fn watch_start(app: AppHandle, request: Value, channel: Channel<Value>) -> IpcResult<()> {
    blocking(app, move |app, state| {
        let settings = state.settings.get();
        let params = params(&state.server, &settings, &state.spf()?, request)?;
        let app = app.clone();
        std::thread::Builder::new()
            .name("watch".into())
            .spawn(move || {
                use tauri::Manager;
                let state = app.state::<crate::state::AppState>();
                let notifications = channel.clone();
                let started = channel.clone();
                let result = state.server.call_with(
                    &settings,
                    "flow.watch",
                    params,
                    Box::new(move |method, params| {
                        if let Some(message) = message_of(method, params) {
                            let _ = notifications.send(message);
                        }
                    }),
                    move |id| {
                        let _ = started.send(json!({ "type": "started", "run": id }));
                    },
                );
                let _ = channel.send(match result {
                    Ok(result) => json!({ "type": "finished", "result": result }),
                    Err(error) => json!({ "type": "failed", "error": error }),
                });
            })
            .map(drop)
            .map_err(|error| {
                IpcError::new(
                    codes::INTERNAL,
                    format!("Could not start the watch thread: {error}"),
                )
            })
    })
    .await
}

/// Desliga o watch do pedido `run` (`$/cancel`): a rodada em andamento para,
/// e a resposta, com o resumo, chega pelo canal de [`watch_start`].
#[tauri::command]
pub async fn watch_stop(app: AppHandle, run: u64) -> IpcResult<()> {
    blocking(app, move |_, state| {
        state.server.cancel(run);
        Ok(())
    })
    .await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_watch_notification_keeps_the_event_and_gets_the_type() {
        let message = message_of(
            "watch",
            json!({ "event": { "event": "run_started", "run": 2, "trigger": ["/p/soma/soma.cmm"] } }),
        )
        .unwrap();
        assert_eq!(message["type"], "watch");
        assert_eq!(message["event"]["event"], "run_started");
        assert_eq!(message["event"]["run"], 2);
        let message = message_of("events", json!({ "events": [] })).unwrap();
        assert_eq!(message, json!({ "type": "events", "events": [] }));
        // Uma notificação sem objeto nos parâmetros não vai à interface.
        assert_eq!(message_of("watch", Value::Null), None);
    }
}
