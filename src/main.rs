extern crate core;

mod ai;
mod config;
mod i18n;
mod jobs;
mod logging;
mod middleware;
mod routes;
mod tests;
mod types;
mod utils;

use crate::types::{BudgetLedger, GatewayCache, GatewayLimiter, JobState};
use crate::utils::login_limit::LoginRateLimiter;
use axum::body::Body;
use axum::extract::ConnectInfo;
use axum::http::Request;
use axum::{Router, extract::DefaultBodyLimit};
use hyper_util::rt::{TokioExecutor, TokioIo};
use hyper_util::server::conn::auto::Builder;
use hyper_util::server::graceful::GracefulShutdown;
use sqlx::postgres::PgPoolOptions;
use std::io::ErrorKind;
use std::net::SocketAddr;
use std::sync::Arc;
use tokio::net::{TcpListener, TcpStream};
use tower::ServiceExt;

#[global_allocator]
static GLOBAL: mimalloc::MiMalloc = mimalloc::MiMalloc;

fn main() {
	let mut args = std::env::args().skip(1);
	match args.next().as_deref() {
		Some(utils::extract::SUBCOMMAND) => {
			let kind = args.next();
			std::process::exit(utils::extract::child_main(kind.as_deref(), args.next().as_deref()));
		}
		Some(types::config_file::SUBCOMMAND) => std::process::exit(types::config_file::command(&args.collect::<Vec<_>>())),
		_ => {}
	}
	match tokio::runtime::Builder::new_multi_thread().enable_all().build() {
		Ok(runtime) => runtime.block_on(serve()),
		Err(error) => {
			eprintln!("[SERVER] Failed to start the Tokio runtime: {error}");
			std::process::exit(1);
		}
	}
}

fn load_env_and_init_logging() {
	let env_file = dotenvy::dotenv();

	let log_filter = tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| tracing_subscriber::EnvFilter::new("info"));
	tracing_subscriber::fmt().with_env_filter(log_filter).with_target(true).init();
	if env_file.is_err_and(|error| !error.not_found()) {
		tracing::error!("the .env file could not be read completely; settings from the first faulty line on are ignored");
	}
}

/// Closes image runs and goes on watching provider jobs that the last shutdown interrupted, before new ones can start.
async fn recover_interrupted_work(state: &Arc<JobState>) {
	types::ImageRun::fail_interrupted(&state.db, &i18n::I18n::get().translate("images.error.interrupted", &None)).await;
	types::resume_jobs(state).await;
}

/// Applies the configuration file, if there is one, and loads the settings. Exits when either fails.
async fn load_configuration(pool: &sqlx::PgPool) -> Option<types::config_file::LoadedConfigFile> {
	let path = std::env::var(types::config_file::PATH_VARIABLE).ok();
	let config_file = match types::config_file::load(pool, path.as_deref(), &|name| std::env::var(name).ok()).await {
		Ok(config_file) => config_file,
		Err(error) => {
			eprintln!("[CONFIG] {error}");
			std::process::exit(1);
		}
	};
	if let Err(error) = config::Config::init(pool).await {
		eprintln!("[CONFIG] Failed to load configuration: {error}");
		std::process::exit(1);
	}
	println!("[CONFIG] Configuration loaded");
	config_file
}

async fn serve() {
	load_env_and_init_logging();

	let db_host = std::env::var("POSTGRES_HOST").unwrap_or_else(|_| "localhost".to_string());
	let db_port = std::env::var("POSTGRES_PORT").unwrap_or_else(|_| "5432".to_string());
	let db_name = std::env::var("POSTGRES_DB").expect("POSTGRES_DB must be set");
	let db_user = std::env::var("POSTGRES_USER").expect("POSTGRES_USER must be set");
	let db_pass = std::env::var("POSTGRES_PASSWORD").expect("POSTGRES_PASSWORD must be set");

	let database_url = format!("postgresql://{}:{}@{}:{}/{}?application_name=OxideChat", db_user, db_pass, db_host, db_port, db_name);

	println!("[DATABASE] Connecting to PostgreSQL at {}:{}...", db_host, db_port);

	let max_connections = std::env::var("DB_MAX_CONNECTIONS")
		.ok()
		.and_then(|value| value.parse::<u32>().ok())
		.filter(|&value| value > 0)
		.unwrap_or(50);

	let pool = PgPoolOptions::new()
		.max_connections(max_connections)
		.min_connections(4.min(max_connections))
		.test_before_acquire(false)
		.acquire_timeout(std::time::Duration::from_secs(10))
		.idle_timeout(std::time::Duration::from_secs(300))
		.max_lifetime(std::time::Duration::from_secs(1800))
		.connect(&database_url)
		.await
		.expect("Failed to connect to database. Ensure the database exists and credentials are correct.");

	println!("[DATABASE] Connected to '{}'", db_name);

	println!("[DATABASE] Running migrations...");
	match tokio::time::timeout(std::time::Duration::from_secs(30), sqlx::migrate!("./migrations").run(&pool)).await {
		Ok(Ok(_)) => println!("[DATABASE] Migrations completed"),
		Ok(Err(e)) => {
			eprintln!("[DATABASE] Migration failed: {}", e);
			std::process::exit(1);
		}
		Err(_) => {
			eprintln!("[DATABASE] Migration timed out after 30s");
			std::process::exit(1);
		}
	}

	match utils::encryption::init() {
		Ok(source) => println!("[ENCRYPTION] Credential encryption enabled using {}", source.as_str()),
		Err(error) => {
			eprintln!("[ENCRYPTION] Failed to initialize credential encryption: {error}");
			std::process::exit(1);
		}
	}
	let config_file = load_configuration(&pool).await;

	i18n::I18n::init(&pool).await;
	println!("[I18N] Translations loaded");

	utils::auth::warm_dummy_password_hash().await;

	let app_state = Arc::new(JobState {
		gateway_limiter: GatewayLimiter::spawn(),
		gateway_cache: Arc::new(GatewayCache::from_env()),
		budget_ledger: BudgetLedger::spawn(),
		login_limiter: LoginRateLimiter::spawn(),
		db: pool,
		mcp_pool: crate::utils::tools::McpConnectionPool::new(),
		client_tool_pending: crate::types::state::ClientToolPending::new(),
		rag_ingest_notify: Arc::new(tokio::sync::Notify::new()),
		running_turns: crate::types::RunningTurns::default(),
		config_file,
	});
	ai::init(&app_state).await;
	recover_interrupted_work(&app_state).await;

	tokio::spawn(jobs::start_job_scheduler(app_state.clone()));

	let app = Router::new()
		.merge(routes::build_router(Arc::clone(&app_state)))
		.layer(DefaultBodyLimit::max(8 * 1024 * 1024));

	let address = format!(
		"{}:{}",
		std::env::var("HOST").unwrap_or_else(|_| "0.0.0.0".to_string()),
		std::env::var("PORT").unwrap_or_else(|_| "8080".to_string())
	);

	let listener = TcpListener::bind(&address).await.expect("Failed to bind to address");
	println!("[SERVER] Listening on http://{}", address);
	serve_http(listener, app).await;

	println!("[AI] Draining usage queue...");
	ai::shutdown().await;
	println!("[DATABASE] Closing pool...");
	app_state.db.close().await;
	println!("[DATABASE] Pool closed");
}

/// The largest HTTP/1 read buffer of a connection, which also caps the size of request headers. hyper keeps reading a
/// connection while its response streams, reserving as much as its largest earlier read: by default a large request
/// body left up to 408 KiB reserved for every open stream.
const READ_BUFFER_LIMIT: usize = 32 * 1024;

/// Serves the app like `axum::serve`, with `TCP_NODELAY` (without it every SSE write after the first waits about
/// 40 ms for the client's delayed ACK), the client's address as `ConnectInfo` and the HTTP/1 read buffer capped.
async fn serve_http(listener: TcpListener, app: Router) {
	let mut builder = Builder::new(TokioExecutor::new());
	builder.http1().max_buf_size(READ_BUFFER_LIMIT);
	builder.http2().enable_connect_protocol();
	let graceful = GracefulShutdown::new();
	let mut shutdown = std::pin::pin!(shutdown_signal());
	loop {
		let (stream, remote) = tokio::select! {
			accepted = accept(&listener) => accepted,
			() = &mut shutdown => break,
		};
		serve_connection(&builder, &graceful, stream, remote, app.clone());
	}
	println!("[SERVER] Shutdown signal received");
	graceful.shutdown().await;
}

/// The next connection. A failed accept that concerns only that connection is skipped; others, such as running out of
/// file descriptors, are retried after a second.
async fn accept(listener: &TcpListener) -> (TcpStream, SocketAddr) {
	loop {
		match listener.accept().await {
			Ok(accepted) => return accepted,
			Err(error) if matches!(error.kind(), ErrorKind::ConnectionAborted | ErrorKind::ConnectionReset | ErrorKind::ConnectionRefused) => {}
			Err(error) => {
				tracing::error!(%error, "failed to accept a connection");
				tokio::time::sleep(std::time::Duration::from_secs(1)).await;
			}
		}
	}
}

fn serve_connection(builder: &Builder<TokioExecutor>, graceful: &GracefulShutdown, stream: TcpStream, remote: SocketAddr, app: Router) {
	if let Err(error) = stream.set_nodelay(true) {
		tracing::debug!(%error, "failed to set TCP_NODELAY");
	}
	let service = hyper::service::service_fn(move |request: Request<hyper::body::Incoming>| {
		let mut request = request.map(Body::new);
		request.extensions_mut().insert(ConnectInfo(remote));
		app.clone().oneshot(request)
	});
	let connection = graceful.watch(builder.serve_connection_with_upgrades(TokioIo::new(stream), service).into_owned());
	tokio::spawn(async move {
		if let Err(error) = connection.await {
			tracing::trace!(%error, "failed to serve a connection");
		}
	});
}

#[cfg(unix)]
async fn shutdown_signal() {
	use tokio::signal::unix::{SignalKind, signal};

	let mut terminate = signal(SignalKind::terminate()).expect("failed to install SIGTERM handler");

	tokio::select! {
		_ = tokio::signal::ctrl_c() => {},
		_ = terminate.recv() => {},
	}
}

#[cfg(not(unix))]
async fn shutdown_signal() {
	tokio::signal::ctrl_c().await.expect("failed to install Ctrl+C handler");
}
