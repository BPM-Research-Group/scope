//! `backend stream …`: run online algorithms on OCEL files from the command line, for evaluation
//! scripts and debugging. Output is JSON on stdout.
//!
//! ```text
//! backend stream catalog
//! backend stream eval <run.json> <ocel.json> [--every N] [--reference] [--models]
//! ```
//!
//! `run.json` is a [`RunConfig`], e.g.
//! `{"algorithm": "df", "buffers": {"obj": {"capacity": 100, "heuristic": {"name": "lru"}}}, "track_premature": true}`.

use std::fs::File;
use std::io::BufReader;

use anyhow::{Context, Result, bail};
use serde_json::json;

use super::algorithms;
use super::eval::{EvalOptions, evaluate};
use super::framework::RunConfig;
use super::heuristics;
use crate::models::ocel::OCEL;

const USAGE: &str = "usage:\n  stream catalog\n  stream eval <run.json> <ocel.json> \
                     [--every N] [--reference] [--models]";

pub fn main(args: impl IntoIterator<Item = String>) -> Result<()> {
    let args: Vec<String> = args.into_iter().collect();
    match args.first().map(String::as_str) {
        Some("catalog") => print(&json!({
            "algorithms": algorithms::catalog(),
            "heuristics": heuristics::catalog(),
        })),
        Some("eval") => eval(&args[1..]),
        _ => bail!(USAGE),
    }
}

fn eval(args: &[String]) -> Result<()> {
    let mut paths = Vec::new();
    let mut options = EvalOptions::default();
    let mut args = args.iter();
    while let Some(arg) = args.next() {
        match arg.as_str() {
            "--every" => {
                let n = args.next().context("--every needs a number")?;
                options.every = n.parse().context("--every needs a number")?;
            }
            "--reference" => options.reference = true,
            "--models" => options.models = true,
            flag if flag.starts_with("--") => bail!("unknown option {flag}\n{USAGE}"),
            path => paths.push(path),
        }
    }
    let [config, ocel] = paths[..] else {
        bail!(USAGE);
    };
    let config: RunConfig = read_json(config)?;
    let ocel: OCEL = read_json(ocel)?;
    let report = evaluate(&ocel, &config, options).map_err(|e| anyhow::anyhow!(e.0))?;
    print(&report)
}

fn read_json<T: serde::de::DeserializeOwned>(path: &str) -> Result<T> {
    let file = File::open(path).with_context(|| format!("cannot open {path}"))?;
    serde_json::from_reader(BufReader::new(file)).with_context(|| format!("cannot parse {path}"))
}

fn print(value: &impl serde::Serialize) -> Result<()> {
    println!("{}", serde_json::to_string(value)?);
    Ok(())
}
