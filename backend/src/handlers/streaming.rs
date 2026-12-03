//! Online algorithms on replayed OCELs: catalog, live replay over a WebSocket, and evaluation.
//!
//! WebSocket protocol (`/ws/{file_id}`): the client sends one
//! [`SessionRequest`](crate::core::streaming::engine::SessionRequest), then any number of
//! [`Command`]s (`{"command": "pause" | "resume" | "stop"}`). The server sends engine
//! [`Message`]s (`{"type": "started" | "update" | "paused" | "resumed" | "finished", ...}`) and
//! `{"type": "error", "message": ...}` if the request is invalid.

use axum::{
    Json,
    extract::{
        Path,
        ws::{Message as WsMessage, WebSocket, WebSocketUpgrade},
    },
    http::StatusCode,
    response::IntoResponse,
};
use chrono::{DateTime, FixedOffset};
use serde::{Deserialize, Serialize};
use serde_json::json;
use tokio::sync::mpsc;

use crate::core::streaming::engine::{Command, Engine, Message, SessionRequest};
use crate::core::streaming::eval::{EvalOptions, Report, evaluate};
use crate::core::streaming::framework::RunConfig;
use crate::core::streaming::{algorithms, heuristics};
use crate::models::ocel::OCEL;
use crate::models::ocpt::OcptFE;
use crate::traits::import_export::{ExportableToPath, ImportableFromPath};

type ApiError = (StatusCode, String);

/// The registered algorithms (with their buffers and defaults) and heuristics.
pub async fn catalog() -> impl IntoResponse {
    Json(json!({
        "algorithms": algorithms::catalog(),
        "heuristics": heuristics::catalog(),
    }))
}

#[derive(Serialize)]
pub struct StreamInfo {
    pub first_event: Option<DateTime<FixedOffset>>,
    pub last_event: Option<DateTime<FixedOffset>>,
    pub event_count: usize,
}

/// The time range and size of an OCEL replayed as a stream.
pub async fn stream_info(Path(file_id): Path<String>) -> Result<Json<StreamInfo>, ApiError> {
    let ocel = load(&file_id).await?;
    let first_event = ocel.events.iter().map(|e| e.time).min();
    let last_event = ocel.events.iter().map(|e| e.time).max();
    Ok(Json(StreamInfo {
        first_event,
        last_event,
        event_count: ocel.events.len(),
    }))
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct EvalRequest {
    pub file_id: String,
    pub config: RunConfig,
    #[serde(default)]
    pub options: EvalOptions,
}

/// Replays an OCEL as fast as possible through a run (and its unbounded reference run) and
/// reports checkpoints.
pub async fn eval(Json(request): Json<EvalRequest>) -> Result<Json<Report>, ApiError> {
    let ocel = load(&request.file_id).await?;
    tokio::task::spawn_blocking(move || evaluate(&ocel, &request.config, request.options))
        .await
        .map_err(|e| (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()))?
        .map(Json)
        .map_err(|e| (StatusCode::BAD_REQUEST, e.0))
}

/// Stores an OCPT emitted during a replay as a file.
pub async fn save_ocpt(Json(ocpt): Json<OcptFE>) -> Result<impl IntoResponse, ApiError> {
    let file_id = ocpt.export_to_path().await?;
    Ok(Json(json!({ "file_id": file_id })))
}

pub async fn ws(ws: WebSocketUpgrade, Path(file_id): Path<String>) -> impl IntoResponse {
    ws.on_upgrade(move |socket| session(socket, file_id))
}

async fn load(file_id: &str) -> Result<OCEL, ApiError> {
    OCEL::import_from_path(file_id)
        .await
        .map_err(|(status, message)| (status, format!("cannot load OCEL {file_id}: {message}")))
}

async fn send_error(socket: &mut WebSocket, message: String) {
    let text = json!({ "type": "error", "message": message }).to_string();
    let _ = socket.send(WsMessage::Text(text.into())).await;
}

async fn session(mut socket: WebSocket, file_id: String) {
    let request: SessionRequest = loop {
        match socket.recv().await {
            Some(Ok(WsMessage::Text(text))) => match serde_json::from_str(&text) {
                Ok(request) => break request,
                Err(e) => return send_error(&mut socket, format!("invalid request: {e}")).await,
            },
            Some(Ok(_)) => continue,
            _ => return,
        }
    };
    let ocel = match load(&file_id).await {
        Ok(ocel) => ocel,
        Err((_, message)) => return send_error(&mut socket, message).await,
    };
    let engine = match Engine::new(&ocel, request) {
        Ok(engine) => engine,
        Err(e) => return send_error(&mut socket, e.0).await,
    };
    drop(ocel);

    let (command_tx, command_rx) = std::sync::mpsc::channel::<Command>();
    let (message_tx, mut message_rx) = mpsc::channel::<Message>(16);
    let replay = tokio::task::spawn_blocking(move || {
        engine.run(command_rx, |message| {
            message_tx.blocking_send(message).is_ok()
        });
    });

    loop {
        tokio::select! {
            message = message_rx.recv() => {
                let Some(message) = message else { break };
                let text = serde_json::to_string(&message).expect("messages serialize");
                if socket.send(WsMessage::Text(text.into())).await.is_err() {
                    break;
                }
            }
            incoming = socket.recv() => match incoming {
                Some(Ok(WsMessage::Text(text))) => match serde_json::from_str::<Command>(&text) {
                    Ok(command) => {
                        let _ = command_tx.send(command);
                    }
                    Err(e) => send_error(&mut socket, format!("invalid command: {e}")).await,
                },
                Some(Ok(_)) => {}
                _ => break,
            },
        }
    }
    // Stops the engine if the client left early; its next send fails as well.
    let _ = command_tx.send(Command::Stop);
    drop(message_rx);
    let _ = replay.await;
}
