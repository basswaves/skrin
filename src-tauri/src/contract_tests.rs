//! The shared command cases (`src/dev/contract/*.json`) against the real rules.
//!
//! The mock backend runs the same steps (`src/dev/contract.test.ts`), so the
//! two cannot drift apart unnoticed: a rule changed here changes a case's
//! answer, and the mock then fails until it follows. Each case starts from
//! `library.json` in an empty database, in profile 1. Commands are called
//! through their plain functions (the part without the app): what needs the
//! running app — telling the senders, Trakt, today's date — stays out of the
//! cases.

use crate::{playback, profiles, settings};
use rusqlite::{params, Connection};
use serde_json::{json, Value};

const LIBRARY: &str = include_str!("../../src/dev/contract/library.json");
const CASES: [(&str, &str); 2] = [
    ("profiles.json", include_str!("../../src/dev/contract/profiles.json")),
    ("watch.json", include_str!("../../src/dev/contract/watch.json")),
];
/// The watch-time day every case counts on (the commands take today's).
const DAY: &str = "2026-01-01";

fn seed() -> Connection {
    let conn = Connection::open_in_memory().unwrap();
    conn.execute_batch("PRAGMA foreign_keys=ON;").unwrap();
    crate::db::migrate(&conn).unwrap();
    let lib: Value = serde_json::from_str(LIBRARY).unwrap();
    for r in lib["roots"].as_array().unwrap() {
        conn.execute(
            "INSERT INTO library_roots (id, path, kind, added_at) VALUES (?1, ?2, ?3, 0)",
            params![r["id"].as_i64(), r["path"].as_str(), r["kind"].as_str()],
        )
        .unwrap();
    }
    for t in lib["titles"].as_array().unwrap() {
        conn.execute(
            "INSERT INTO titles (id, kind, provider, provider_id, title, fetched_at)
             VALUES (?1, ?2, 'tmdb', ?1, ?3, 0)",
            params![t["id"].as_i64(), t["kind"].as_str(), t["title"].as_str()],
        )
        .unwrap();
    }
    for f in lib["files"].as_array().unwrap() {
        let id = f["id"].as_i64().unwrap();
        let name = format!("{id}.mkv");
        conn.execute(
            "INSERT INTO media_files (id, root_id, path, parent_dir, file_name, extension,
                     size_bytes, modified_at, first_seen_at, last_seen_at, match_status,
                     title_id, parsed_season, parsed_episode)
             VALUES (?1, ?2, ?3, 'C:/fixture', ?4, 'mkv', 1, 0, 0, 0, 'matched', ?5, ?6, ?7)",
            params![
                id,
                f["root"].as_i64(),
                format!("C:/fixture/{name}"),
                name,
                f["title"].as_i64(),
                f["season"].as_i64(),
                f["episode"].as_i64()
            ],
        )
        .unwrap();
    }
    conn
}

fn int(a: &Value, key: &str) -> i64 {
    a[key].as_i64().unwrap_or_else(|| panic!("argument {key} missing"))
}
fn num(a: &Value, key: &str) -> f64 {
    a[key].as_f64().unwrap_or_else(|| panic!("argument {key} missing"))
}
fn text(a: &Value, key: &str) -> String {
    a[key].as_str().unwrap_or_default().to_string()
}
fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// One case's run: the database, the profile it is in and a clock that moves
/// one second a step (a dismissal and a later play never share a second).
struct Run {
    conn: Connection,
    profile: i64,
    clock: i64,
}

impl Run {
    fn call(&mut self, cmd: &str, a: &Value) -> Result<Value, String> {
        self.clock += 1;
        let (conn, now, me) = (&self.conn, self.clock, self.profile);
        // The two commands that move the app's current profile do it here,
        // never in the process-wide value other tests read.
        match cmd {
            "current_profile" => return Ok(json!(me)),
            "set_current_profile" => {
                let id = int(a, "id");
                profiles::with(me, || profiles::choose(conn, id))?;
                self.profile = id;
                return Ok(Value::Null);
            }
            "delete_profile" => {
                let id = int(a, "id");
                profiles::with(me, || profiles::delete_rows(conn, id))?;
                if me == id {
                    self.profile = profiles::after_delete(conn)?;
                }
                return Ok(Value::Null);
            }
            _ => {}
        }
        profiles::with(me, || answer(conn, cmd, a, now, me))
    }
}

fn answer(conn: &Connection, cmd: &str, a: &Value, now: i64, me: i64) -> Result<Value, String> {
    Ok(match cmd {
        "list_profiles" => json!(profiles::list(conn).map_err(err)?),
        "add_profile" => json!(profiles::add(
            conn,
            &text(a, "name"),
            a["colour"].as_i64(),
            a["isChild"].as_bool().unwrap_or(false)
        )?),
        "rename_profile" => json!(profiles::rename(conn, int(a, "id"), &text(a, "name"))?),
        "update_profile" => {
            json!(profiles::update(conn, int(a, "id"), a["colour"].as_i64(), a["isChild"].as_bool())?)
        }
        "profile_roots" => json!(profiles::roots(conn, int(a, "id")).map_err(err)?),
        "set_profile_roots" => {
            let roots: Vec<i64> = a["roots"].as_array().unwrap().iter().filter_map(Value::as_i64).collect();
            json!(profiles::set_roots(conn, int(a, "id"), &roots)?)
        }
        "set_child_rules" => json!(profiles::set_rules(
            conn,
            int(a, "id"),
            a["ratingCeiling"].as_str(),
            a["dailyMinutes"].as_i64()
        )?),
        "watch_time_left" => json!(profiles::watch_left(conn, me, DAY).map_err(err)?),
        "watch_time_add" => json!(profiles::add_watch(conn, me, DAY, num(a, "secs")).map_err(err)?),
        "watch_time_extend" => json!(profiles::extend_watch(conn, me, DAY).map_err(err)?),
        "get_setting" => json!(settings::read(conn, &text(a, "key"))?),
        "set_setting" => json!(settings::store(conn, &text(a, "key"), &text(a, "value"))?),
        "save_progress" => {
            playback::save(
                conn,
                int(a, "fileId"),
                num(a, "positionSecs"),
                a["durationSecs"].as_f64(),
                a["creditsStart"].as_f64(),
                now,
            )?;
            Value::Null
        }
        "get_progress" => json!(playback::progress(conn, int(a, "fileId"))?),
        "set_watched" => {
            playback::mark_watched(conn, int(a, "fileId"), a["watched"].as_bool().unwrap_or(false), now)?;
            Value::Null
        }
        "get_title_prefs" => json!(playback::title_prefs_of(conn, int(a, "titleId"))?),
        "set_title_prefs" => {
            let prefs: playback::TitlePrefs = serde_json::from_value(a["prefs"].clone()).map_err(err)?;
            json!(playback::store_title_prefs(conn, int(a, "titleId"), &prefs)?)
        }
        "continue_watching" => json!(playback::continue_list(conn, "", int(a, "limit"))?),
        "dismiss_continue" => json!(playback::dismiss(conn, int(a, "titleId"), now)?),
        "next_episode" => json!(playback::adjacent_episode(conn, int(a, "fileId"), true)?),
        "previous_episode" => json!(playback::adjacent_episode(conn, int(a, "fileId"), false)?),
        "first_unwatched_episode" => json!(playback::first_unwatched(conn, int(a, "titleId"))?),
        other => panic!("a shared case calls {other}, which contract_tests.rs does not run"),
    })
}

/// Whether `got` holds `want`: an object's listed fields only, a list item by
/// item and of the same length, numbers by value.
fn fits(want: &Value, got: &Value, at: &str) -> Result<(), String> {
    match (want, got) {
        (Value::Object(w), Value::Object(g)) => {
            for (k, v) in w {
                fits(v, g.get(k).unwrap_or(&Value::Null), &format!("{at}.{k}"))?;
            }
            Ok(())
        }
        (Value::Array(w), Value::Array(g)) if w.len() == g.len() => {
            for (i, (wv, gv)) in w.iter().zip(g).enumerate() {
                fits(wv, gv, &format!("{at}[{i}]"))?;
            }
            Ok(())
        }
        (Value::Number(w), Value::Number(g)) if (w.as_f64().unwrap() - g.as_f64().unwrap()).abs() < 1e-9 => Ok(()),
        _ if want == got => Ok(()),
        _ => Err(format!("at {at}: wanted {want}, got {got}")),
    }
}

#[test]
fn the_shared_cases_hold_for_the_real_rules() {
    let mut failures = Vec::new();
    let mut steps = 0;
    for (file, src) in CASES {
        let doc: Value = serde_json::from_str(src).unwrap_or_else(|e| panic!("{file}: {e}"));
        for case in doc["cases"].as_array().unwrap() {
            let name = case["name"].as_str().unwrap();
            let mut run = Run { conn: seed(), profile: 1, clock: 0 };
            for (i, step) in case["steps"].as_array().unwrap().iter().enumerate() {
                steps += 1;
                let cmd = step["call"].as_str().unwrap();
                let args = step.get("args").cloned().unwrap_or(json!({}));
                let where_ = format!("{file} / {name} / step {} {cmd}", i + 1);
                let outcome = run.call(cmd, &args);
                let problem = match (step.get("error"), &outcome) {
                    (Some(want), Err(e)) if e.contains(want.as_str().unwrap()) => None,
                    (Some(want), _) => Some(format!("wanted an error with {want}, got {outcome:?}")),
                    (None, Err(e)) => Some(format!("failed: {e}")),
                    (None, Ok(got)) => step.get("answer").and_then(|want| fits(want, got, "answer").err()),
                };
                if let Some(p) = problem {
                    failures.push(format!("{where_}: {p}"));
                    break;
                }
            }
        }
    }
    assert!(steps > 0, "no shared cases were read");
    assert!(failures.is_empty(), "shared cases that fail on the real rules:\n{}", failures.join("\n"));
}
