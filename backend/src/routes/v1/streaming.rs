use crate::handlers::streaming;
use axum::Router;
use axum::routing::{get, post};

pub fn router() -> Router {
    Router::new()
        .route("/catalog", get(streaming::catalog))
        .route("/info/{file_id}", get(streaming::stream_info))
        .route("/ws/{file_id}", get(streaming::ws))
        .route("/eval", post(streaming::eval))
        .route("/save_ocpt", post(streaming::save_ocpt))
}
