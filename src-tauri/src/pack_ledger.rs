#![allow(dead_code)]

use chrono::{DateTime, Datelike, SecondsFormat, Utc};
use rusqlite::{params, Connection, OptionalExtension, Transaction, TransactionBehavior};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::fmt;

pub const PITY_THRESHOLD: i64 = 500;
pub const MAX_ACTUAL_OPENED_PER_EVENT: i64 = 5_000;
pub const DEFAULT_RULE_VERSION: &str = "apex-pity-v1";
// Bump for replay semantics changes independently of the event payload rule.
const REPLAY_VERSION: i64 = 1;
const MAX_SAFE_COUNT: i64 = 9_007_199_254_740_991;
pub const DEFAULT_MIN_VISUAL_CONFIDENCE: f32 = 0.75;
pub const LEGACY_STORAGE_SOURCE: &str = "apex-studio-heirloom-v1";

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "code", rename_all = "camelCase")]
pub enum LedgerError {
    InvalidAccount {
        message: String,
    },
    InvalidOpeningId {
        message: String,
    },
    AudioOnlyCannotCount {
        opening_id: String,
    },
    InvalidInput {
        message: String,
    },
    InvalidShardAttribution {
        opening_id: String,
        message: String,
    },
    OpeningConflict {
        account_id: String,
        opening_id: String,
        existing_revision: i64,
    },
    RevisionConflict {
        account_id: String,
        opening_id: String,
        expected_revision: i64,
        actual_revision: i64,
    },
    NotFound {
        account_id: String,
        opening_id: String,
    },
    Database {
        message: String,
    },
}

impl fmt::Display for LedgerError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            LedgerError::InvalidAccount { message } => write!(f, "invalid account: {message}"),
            LedgerError::InvalidOpeningId { message } => write!(f, "invalid openingId: {message}"),
            LedgerError::AudioOnlyCannotCount { opening_id } => {
                write!(f, "audio-only signal cannot count as pack opening ({opening_id})")
            }
            LedgerError::InvalidInput { message } => write!(f, "invalid input: {message}"),
            LedgerError::InvalidShardAttribution {
                opening_id,
                message,
            } => write!(f, "invalid shard attribution for {opening_id}: {message}"),
            LedgerError::OpeningConflict {
                account_id,
                opening_id,
                existing_revision,
            } => write!(
                f,
                "opening conflict for ({account_id}, {opening_id}) at revision {existing_revision}; use explicit correction"
            ),
            LedgerError::RevisionConflict {
                account_id,
                opening_id,
                expected_revision,
                actual_revision,
            } => write!(
                f,
                "revision conflict for ({account_id}, {opening_id}): expected {expected_revision}, actual {actual_revision}"
            ),
            LedgerError::NotFound {
                account_id,
                opening_id,
            } => write!(f, "opening not found: ({account_id}, {opening_id})"),
            LedgerError::Database { message } => write!(f, "database error: {message}"),
        }
    }
}

impl std::error::Error for LedgerError {}

impl From<rusqlite::Error> for LedgerError {
    fn from(err: rusqlite::Error) -> Self {
        LedgerError::Database {
            message: err.to_string(),
        }
    }
}

impl From<serde_json::Error> for LedgerError {
    fn from(err: serde_json::Error) -> Self {
        LedgerError::Database {
            message: err.to_string(),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackSource {
    Level,
    BattlePass,
    Event,
    Purchased,
    Unknown,
}

impl PackSource {
    fn as_str(self) -> &'static str {
        match self {
            PackSource::Level => "level",
            PackSource::BattlePass => "battlePass",
            PackSource::Event => "event",
            PackSource::Purchased => "purchased",
            PackSource::Unknown => "unknown",
        }
    }

    fn from_str(raw: &str) -> Result<Self, LedgerError> {
        match raw {
            "level" => Ok(PackSource::Level),
            "battlePass" => Ok(PackSource::BattlePass),
            "event" => Ok(PackSource::Event),
            "purchased" => Ok(PackSource::Purchased),
            "unknown" => Ok(PackSource::Unknown),
            other => Err(LedgerError::Database {
                message: format!("unknown PackSource in db: {other}"),
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackKind {
    StandardApex,
    CollectionEvent,
    ThematicEvent,
    MilestoneEvent,
    RetroCollection,
    AlternateReward,
    BonusReveal,
    Unknown,
}

impl PackKind {
    pub fn is_pity_eligible(self) -> bool {
        matches!(self, PackKind::StandardApex)
    }

    pub fn is_excluded_pack(self) -> bool {
        matches!(
            self,
            PackKind::CollectionEvent
                | PackKind::ThematicEvent
                | PackKind::MilestoneEvent
                | PackKind::RetroCollection
                | PackKind::AlternateReward
        )
    }

    fn as_str(self) -> &'static str {
        match self {
            PackKind::StandardApex => "standardApex",
            PackKind::CollectionEvent => "collectionEvent",
            PackKind::ThematicEvent => "thematicEvent",
            PackKind::MilestoneEvent => "milestoneEvent",
            PackKind::RetroCollection => "retroCollection",
            PackKind::AlternateReward => "alternateReward",
            PackKind::BonusReveal => "bonusReveal",
            PackKind::Unknown => "unknown",
        }
    }

    fn from_str(raw: &str) -> Result<Self, LedgerError> {
        match raw {
            "standardApex" => Ok(PackKind::StandardApex),
            "collectionEvent" => Ok(PackKind::CollectionEvent),
            "thematicEvent" => Ok(PackKind::ThematicEvent),
            "milestoneEvent" => Ok(PackKind::MilestoneEvent),
            "retroCollection" => Ok(PackKind::RetroCollection),
            "alternateReward" => Ok(PackKind::AlternateReward),
            "bonusReveal" => Ok(PackKind::BonusReveal),
            "unknown" => Ok(PackKind::Unknown),
            other => Err(LedgerError::Database {
                message: format!("unknown PackKind in db: {other}"),
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum PackRarity {
    Common,
    Rare,
    Epic,
    Legendary,
    Heirloom,
    Unknown,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum SlotItemKind {
    Cosmetic,
    CraftingMetals,
    HeirloomShards,
    MythicItem,
    Unknown,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackSlot {
    pub slot_index: u8,
    pub item_name: Option<String>,
    #[serde(default = "default_slot_quantity")]
    pub quantity: u32,
    pub rarity: PackRarity,
    pub kind: SlotItemKind,
    pub confidence: f32,
}

fn default_slot_quantity() -> u32 {
    1
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum HeirloomRewardKind {
    None,
    RedGlowUnverified,
    MythicItemDirect,
    ConfirmedNormalPackShards,
    UnknownAttribution,
}

impl HeirloomRewardKind {
    fn as_str(self) -> &'static str {
        match self {
            HeirloomRewardKind::None => "none",
            HeirloomRewardKind::RedGlowUnverified => "redGlowUnverified",
            HeirloomRewardKind::MythicItemDirect => "mythicItemDirect",
            HeirloomRewardKind::ConfirmedNormalPackShards => "confirmedNormalPackShards",
            HeirloomRewardKind::UnknownAttribution => "unknownAttribution",
        }
    }

    fn from_str(raw: &str) -> Result<Self, LedgerError> {
        match raw {
            "none" => Ok(HeirloomRewardKind::None),
            "redGlowUnverified" => Ok(HeirloomRewardKind::RedGlowUnverified),
            "mythicItemDirect" => Ok(HeirloomRewardKind::MythicItemDirect),
            "confirmedNormalPackShards" => Ok(HeirloomRewardKind::ConfirmedNormalPackShards),
            "unknownAttribution" => Ok(HeirloomRewardKind::UnknownAttribution),
            other => Err(LedgerError::Database {
                message: format!("unknown HeirloomRewardKind in db: {other}"),
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum InputSignalKind {
    VisualConfirmed,
    Manual,
    AudioOnly,
}

impl InputSignalKind {
    fn as_str(self) -> &'static str {
        match self {
            InputSignalKind::VisualConfirmed => "visualConfirmed",
            InputSignalKind::Manual => "manual",
            InputSignalKind::AudioOnly => "audioOnly",
        }
    }

    fn from_str(raw: &str) -> Result<Self, LedgerError> {
        match raw {
            "visualConfirmed" => Ok(InputSignalKind::VisualConfirmed),
            "manual" => Ok(InputSignalKind::Manual),
            "audioOnly" => Ok(InputSignalKind::AudioOnly),
            other => Err(LedgerError::Database {
                message: format!("unknown InputSignalKind in db: {other}"),
            }),
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum OpeningStatus {
    Confirmed,
    PendingReview,
    Rejected,
}

impl OpeningStatus {
    fn as_str(self) -> &'static str {
        match self {
            OpeningStatus::Confirmed => "confirmed",
            OpeningStatus::PendingReview => "pendingReview",
            OpeningStatus::Rejected => "rejected",
        }
    }

    fn from_str(raw: &str) -> Result<Self, LedgerError> {
        match raw {
            "confirmed" => Ok(OpeningStatus::Confirmed),
            "pendingReview" => Ok(OpeningStatus::PendingReview),
            "rejected" => Ok(OpeningStatus::Rejected),
            other => Err(LedgerError::Database {
                message: format!("unknown OpeningStatus in db: {other}"),
            }),
        }
    }
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackBreakdown {
    #[serde(default)]
    pub level: i64,
    #[serde(default)]
    pub battle_pass: i64,
    #[serde(default)]
    pub event: i64,
    #[serde(default)]
    pub purchased: i64,
    #[serde(default)]
    pub unknown: i64,
}

fn checked_count(value: i64) -> Result<i64, LedgerError> {
    if !(0..=MAX_SAFE_COUNT).contains(&value) {
        return Err(LedgerError::InvalidInput {
            message: "pack count must be a non-negative safe integer".into(),
        });
    }
    Ok(value)
}

fn add_count(value: i64, delta: i64) -> Result<i64, LedgerError> {
    let sum = checked_count(value)?
        .checked_add(checked_count(delta)?)
        .ok_or_else(|| LedgerError::InvalidInput {
            message: "pack count overflow".into(),
        })?;
    checked_count(sum)
}

impl PackBreakdown {
    fn sum(&self) -> Result<i64, LedgerError> {
        [self.level, self.battle_pass, self.event, self.purchased, self.unknown]
            .into_iter()
            .try_fold(0, add_count)
    }

    fn add_source(&mut self, source: PackSource, delta: i64) -> Result<(), LedgerError> {
        let count = match source {
            PackSource::Level => &mut self.level,
            PackSource::BattlePass => &mut self.battle_pass,
            PackSource::Event => &mut self.event,
            PackSource::Purchased => &mut self.purchased,
            PackSource::Unknown => &mut self.unknown,
        };
        *count = add_count(*count, delta)?;
        self.sum()?;
        Ok(())
    }

    fn reset(&mut self) {
        *self = PackBreakdown::default();
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyHeirloomHit {
    pub date: String,
    pub packs: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyPackLogEntry {
    pub id: String,
    pub timestamp: String,
    pub source: String,
    pub rarity: String,
    #[serde(default)]
    pub items: Vec<String>,
    #[serde(default)]
    pub auto: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub screenshot_path: Option<String>,
}

/// Legacy localStorage payload shape (`apex-studio-heirloom-v1:<account>`).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LegacyHeirloomState {
    pub count: i64,
    #[serde(default)]
    pub breakdown: PackBreakdown,
    #[serde(default)]
    pub hits: Vec<LegacyHeirloomHit>,
    #[serde(default)]
    pub logs: Vec<LegacyPackLogEntry>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpeningInput {
    pub account_id: String,
    pub opening_id: String,
    #[serde(default)]
    pub session_id: String,
    #[serde(default)]
    pub sequence_in_session: i64,
    pub opened_at_utc: String,
    #[serde(default)]
    pub monotonic_ms: Option<i64>,
    pub signal_kind: InputSignalKind,
    pub source: PackSource,
    pub pack_kind: PackKind,
    #[serde(default = "default_actual_opened")]
    pub actual_opened: i64,
    #[serde(default = "default_heirloom_reward")]
    pub heirloom_reward: HeirloomRewardKind,
    #[serde(default)]
    pub linked_opening_id: Option<String>,
    #[serde(default)]
    pub audio_anchor_ids: Vec<String>,
    #[serde(default)]
    pub slots: Vec<PackSlot>,
    pub confidence: f32,
    #[serde(default)]
    pub min_confidence_threshold: Option<f32>,
    pub status: OpeningStatus,
    #[serde(default = "default_rule_version")]
    pub rule_version: String,
    #[serde(default)]
    pub evidence_summary: String,
}

fn default_actual_opened() -> i64 {
    1
}

fn default_heirloom_reward() -> HeirloomRewardKind {
    HeirloomRewardKind::None
}

fn default_rule_version() -> String {
    DEFAULT_RULE_VERSION.to_string()
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpeningCorrection {
    pub expected_revision: i64,
    #[serde(default)]
    pub opened_at_utc: Option<String>,
    #[serde(default)]
    pub sequence_in_session: Option<i64>,
    #[serde(default)]
    pub source: Option<PackSource>,
    #[serde(default)]
    pub pack_kind: Option<PackKind>,
    #[serde(default)]
    pub actual_opened: Option<i64>,
    #[serde(default)]
    pub heirloom_reward: Option<HeirloomRewardKind>,
    #[serde(default)]
    pub slots: Option<Vec<PackSlot>>,
    #[serde(default)]
    pub confidence: Option<f32>,
    #[serde(default)]
    pub status: Option<OpeningStatus>,
    #[serde(default)]
    pub evidence_summary: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackOpeningRecord {
    pub id: i64,
    pub account_id: String,
    pub opening_id: String,
    pub session_id: String,
    pub sequence_in_session: i64,
    pub opened_at_utc: String,
    pub monotonic_ms: Option<i64>,
    pub signal_kind: InputSignalKind,
    pub source: PackSource,
    pub pack_kind: PackKind,
    pub actual_opened: i64,
    pub effective_counted: i64,
    pub heirloom_reward: HeirloomRewardKind,
    pub linked_opening_id: Option<String>,
    pub audio_anchor_ids: Vec<String>,
    pub slots: Vec<PackSlot>,
    pub confidence: f32,
    pub status: OpeningStatus,
    pub rule_version: String,
    pub evidence_summary: String,
    pub payload_hash: String,
    pub revision: i64,
    pub pity_before: Option<i64>,
    pub hit_pack_number: Option<i64>,
    pub blocked_by_prior_pending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HeirloomHitRecord {
    pub opening_id: Option<String>,
    pub hit_at_utc: String,
    pub pity_before: i64,
    pub pack_number_in_cycle: i64,
    pub evidence_summary: String,
    pub from_legacy: bool,
    pub affected_by_prior_pending: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountPackProjection {
    pub account_id: String,
    pub projection_version: i64,
    pub rule_version: String,
    pub baseline_pity_count: i64,
    pub pity_count: i64,
    pub pity_remaining: i64,
    pub post_baseline_actual_opened: i64,
    pub post_baseline_eligible_opened: i64,
    pub post_baseline_excluded_opened: i64,
    pub pending_review_count: i64,
    pub has_pending_blocking_sequence: bool,
    pub over_pity_anomaly: bool,
    pub breakdown: PackBreakdown,
    pub hits: Vec<HeirloomHitRecord>,
    pub cursor_last_event_id: Option<i64>,
    pub cursor_last_opening_id: Option<String>,
    pub updated_at_utc: String,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum MigrationOutcome {
    Migrated,
    AlreadyMigrated,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct MigrationResult {
    pub outcome: MigrationOutcome,
    pub projection: AccountPackProjection,
    pub archived_legacy_logs_count: usize,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum RecordOutcome {
    Inserted,
    IdempotentReplay,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RecordResult {
    pub outcome: RecordOutcome,
    pub event: PackOpeningRecord,
    pub projection: AccountPackProjection,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AccountLedgerSnapshot {
    pub projection: AccountPackProjection,
    pub openings: Vec<PackOpeningRecord>,
    pub has_baseline: bool,
}

#[derive(Debug, Clone)]
struct BaselineRow {
    baseline_pity_count: i64,
    breakdown: PackBreakdown,
    legacy_hits: Vec<LegacyHeirloomHit>,
    archived_legacy_logs_count: usize,
}

pub fn init_schema_in_tx(tx: &Transaction<'_>) -> Result<(), String> {
    tx.execute_batch(
        "CREATE TABLE IF NOT EXISTS pack_ledger_baselines (
            account_id TEXT PRIMARY KEY,
            baseline_pity_count INTEGER NOT NULL,
            breakdown_level INTEGER NOT NULL DEFAULT 0,
            breakdown_battle_pass INTEGER NOT NULL DEFAULT 0,
            breakdown_event INTEGER NOT NULL DEFAULT 0,
            breakdown_purchased INTEGER NOT NULL DEFAULT 0,
            breakdown_unknown INTEGER NOT NULL DEFAULT 0,
            legacy_hits_json TEXT NOT NULL DEFAULT '[]',
            legacy_logs_json TEXT NOT NULL DEFAULT '[]',
            migration_source TEXT NOT NULL,
            migrated_at_utc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pack_opening_events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            account_id TEXT NOT NULL,
            opening_id TEXT NOT NULL,
            session_id TEXT NOT NULL DEFAULT '',
            sequence_in_session INTEGER NOT NULL DEFAULT 0,
            opened_at_utc TEXT NOT NULL,
            monotonic_ms INTEGER,
            signal_kind TEXT NOT NULL,
            source TEXT NOT NULL,
            pack_kind TEXT NOT NULL,
            actual_opened INTEGER NOT NULL,
            effective_counted INTEGER NOT NULL DEFAULT 0,
            heirloom_reward TEXT NOT NULL,
            linked_opening_id TEXT,
            audio_anchors_json TEXT NOT NULL DEFAULT '[]',
            slots_json TEXT NOT NULL DEFAULT '[]',
            confidence REAL NOT NULL,
            status TEXT NOT NULL,
            rule_version TEXT NOT NULL,
            evidence_summary TEXT NOT NULL DEFAULT '',
            payload_hash TEXT NOT NULL,
            revision INTEGER NOT NULL DEFAULT 1,
            pity_before INTEGER,
            hit_pack_number INTEGER,
            blocked_by_prior_pending INTEGER NOT NULL DEFAULT 0,
            created_at_utc TEXT NOT NULL,
            updated_at_utc TEXT NOT NULL,
            UNIQUE(account_id, opening_id)
        );
        CREATE INDEX IF NOT EXISTS idx_pack_events_acct_order
            ON pack_opening_events(account_id, opened_at_utc, sequence_in_session, id);
        CREATE TABLE IF NOT EXISTS pack_ledger_projections (
            account_id TEXT PRIMARY KEY,
            projection_version INTEGER NOT NULL DEFAULT 1,
            rule_version TEXT NOT NULL,
            baseline_pity_count INTEGER NOT NULL DEFAULT 0,
            pity_count INTEGER NOT NULL DEFAULT 0,
            pity_remaining INTEGER NOT NULL DEFAULT 500,
            post_baseline_actual_opened INTEGER NOT NULL DEFAULT 0,
            post_baseline_eligible_opened INTEGER NOT NULL DEFAULT 0,
            post_baseline_excluded_opened INTEGER NOT NULL DEFAULT 0,
            pending_review_count INTEGER NOT NULL DEFAULT 0,
            has_pending_blocking_sequence INTEGER NOT NULL DEFAULT 0,
            over_pity_anomaly INTEGER NOT NULL DEFAULT 0,
            breakdown_json TEXT NOT NULL,
            hits_json TEXT NOT NULL,
            cursor_last_event_id INTEGER,
            cursor_last_opening_id TEXT,
            updated_at_utc TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS pack_ledger_replay_versions (
            account_id TEXT PRIMARY KEY,
            projection_version INTEGER NOT NULL,
            replay_version INTEGER NOT NULL
        );",
    )
    .map_err(|e| e.to_string())
}

pub fn init_schema(conn: &mut Connection) -> Result<(), LedgerError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    init_schema_in_tx(&tx).map_err(|message| LedgerError::Database { message })?;
    tx.commit()?;
    Ok(())
}

pub fn validate_account_id(raw: &str) -> Result<String, LedgerError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(LedgerError::InvalidAccount {
            message: "accountId cannot be empty".to_string(),
        });
    }
    if trimmed.eq_ignore_ascii_case("default") {
        return Err(LedgerError::InvalidAccount {
            message: "accountId cannot be 'default'; wait for confirmed account identity".to_string(),
        });
    }
    Ok(trimmed.to_string())
}

pub fn validate_opening_id(raw: &str) -> Result<String, LedgerError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(LedgerError::InvalidOpeningId {
            message: "openingId cannot be empty".to_string(),
        });
    }
    Ok(trimmed.to_string())
}

fn sanitize_confidence(confidence: f32) -> Result<f32, LedgerError> {
    if !confidence.is_finite() || !(0.0..=1.0).contains(&confidence) {
        return Err(LedgerError::InvalidInput {
            message: format!("confidence must be within 0.0..=1.0, got {confidence}"),
        });
    }
    Ok(confidence)
}

/// Strictly parses RFC 3339 timestamps (requiring an explicit timezone offset or `Z`)
/// and canonicalizes them to UTC with 3–9 fractional digits.
/// Replay uses a separate fixed-width sort key for exact chronological order.
pub fn normalize_opened_at_utc(raw: &str) -> Result<String, LedgerError> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(LedgerError::InvalidInput {
            message: "opened_at_utc cannot be empty".to_string(),
        });
    }
    // Chrono accepts extra fractional digits and leap seconds. Reject those before
    // parsing so neither precision nor the instant changes silently.
    let fraction = trimmed.split_once('.').map(|(_, tail)| {
        tail.bytes().take_while(u8::is_ascii_digit).count()
    });
    let has_timezone = matches!(trimmed.as_bytes().last().copied(), Some(b'Z' | b'z'))
        || trimmed.as_bytes().iter().rev().nth(2) == Some(&b':');
    if !matches!(trimmed.as_bytes().get(10).copied(), Some(b'T' | b't'))
        || !has_timezone
        || trimmed.get(17..19) == Some("60")
        || fraction.is_some_and(|n| !(1..=9).contains(&n))
    {
        return Err(LedgerError::InvalidInput {
            message: format!("invalid opened_at_utc: {trimmed}"),
        });
    }
    let parsed = DateTime::parse_from_rfc3339(trimmed).map_err(|e| LedgerError::InvalidInput {
        message: format!("invalid opened_at_utc (expected RFC3339 with timezone): {trimmed} ({e})"),
    })?;
    let utc = parsed.with_timezone(&Utc);
    if !(0..=9999).contains(&utc.year()) {
        return Err(LedgerError::InvalidInput {
            message: format!("opened_at_utc out of 4-digit UTC year range: {trimmed}"),
        });
    }
    let mut canonical = utc.to_rfc3339_opts(SecondsFormat::Nanos, true);
    canonical.pop(); // Z
    while canonical.len() > 23 && canonical.ends_with('0') {
        canonical.pop();
    }
    canonical.push('Z');
    Ok(canonical)
}

fn normalize_optional_id(raw: Option<&str>) -> Option<&str> {
    raw.map(str::trim).filter(|s| !s.is_empty())
}

fn canonical_sort_timestamp(raw: &str) -> String {
    let Ok(mut utc) = normalize_opened_at_utc(raw) else {
        return raw.trim().to_string();
    };
    utc.pop();
    while utc.len() < 29 {
        utc.push('0');
    }
    utc.push('Z');
    utc
}

fn validate_and_resolve_status(
    opening_id: &str,
    signal_kind: InputSignalKind,
    pack_kind: PackKind,
    actual_opened: i64,
    heirloom_reward: HeirloomRewardKind,
    confidence: f32,
    min_confidence: f32,
    requested_status: OpeningStatus,
    allow_human_low_conf_confirm: bool,
) -> Result<OpeningStatus, LedgerError> {
    if signal_kind == InputSignalKind::AudioOnly {
        return Err(LedgerError::AudioOnlyCannotCount {
            opening_id: opening_id.to_string(),
        });
    }
    if actual_opened < 0 || actual_opened > MAX_ACTUAL_OPENED_PER_EVENT {
        return Err(LedgerError::InvalidInput {
            message: format!(
                "actual_opened must be between 0 and {MAX_ACTUAL_OPENED_PER_EVENT}, got {actual_opened}"
            ),
        });
    }
    if pack_kind == PackKind::BonusReveal && actual_opened != 0 {
        return Err(LedgerError::InvalidInput {
            message: "bonusReveal event must not increment actual_opened (must be 0)".to_string(),
        });
    }
    if heirloom_reward == HeirloomRewardKind::ConfirmedNormalPackShards
        && !pack_kind.is_pity_eligible()
    {
        return Err(LedgerError::InvalidShardAttribution {
            opening_id: opening_id.to_string(),
            message: format!(
                "pack kind {:?} cannot trigger confirmed normal-pack shard reset",
                pack_kind
            ),
        });
    }
    if requested_status == OpeningStatus::Rejected {
        return Ok(OpeningStatus::Rejected);
    }
    if requested_status == OpeningStatus::PendingReview {
        return Ok(OpeningStatus::PendingReview);
    }
    // Enforce conservative rule: unknown pack type, unknown shard attribution, or low visual confidence
    // (unless explicitly confirmed by human correction) cannot auto-advance pity.
    if pack_kind == PackKind::Unknown
        || heirloom_reward == HeirloomRewardKind::UnknownAttribution
        || (!allow_human_low_conf_confirm
            && signal_kind == InputSignalKind::VisualConfirmed
            && confidence < min_confidence)
    {
        return Ok(OpeningStatus::PendingReview);
    }
    Ok(OpeningStatus::Confirmed)
}

#[derive(Serialize)]
struct CanonicalPayload<'a> {
    session_id: &'a str,
    sequence_in_session: i64,
    opened_at_utc: &'a str,
    monotonic_ms: Option<i64>,
    signal_kind: InputSignalKind,
    source: PackSource,
    pack_kind: PackKind,
    actual_opened: i64,
    heirloom_reward: HeirloomRewardKind,
    linked_opening_id: Option<&'a str>,
    audio_anchor_ids: &'a [String],
    slots: &'a [PackSlot],
    confidence_bps: i64,
    status: OpeningStatus,
    rule_version: &'a str,
    evidence_summary: &'a str,
}

fn compute_payload_hash(
    session_id: &str,
    sequence_in_session: i64,
    opened_at_utc: &str,
    monotonic_ms: Option<i64>,
    signal_kind: InputSignalKind,
    source: PackSource,
    pack_kind: PackKind,
    actual_opened: i64,
    heirloom_reward: HeirloomRewardKind,
    linked_opening_id: Option<&str>,
    audio_anchor_ids: &[String],
    slots: &[PackSlot],
    confidence: f32,
    status: OpeningStatus,
    rule_version: &str,
    evidence_summary: &str,
) -> Result<String, LedgerError> {
    let payload = CanonicalPayload {
        session_id,
        sequence_in_session,
        opened_at_utc,
        monotonic_ms,
        signal_kind,
        source,
        pack_kind,
        actual_opened,
        heirloom_reward,
        linked_opening_id,
        audio_anchor_ids,
        slots,
        confidence_bps: (confidence * 10_000.0).round() as i64,
        status,
        rule_version,
        evidence_summary,
    };
    let bytes = serde_json::to_vec(&payload)?;
    let digest = Sha256::digest(&bytes);
    Ok(format!("{:x}", digest))
}

fn load_baseline_in_tx(
    tx: &Transaction<'_>,
    account_id: &str,
) -> Result<Option<BaselineRow>, LedgerError> {
    let row = tx
        .query_row(
            "SELECT baseline_pity_count, breakdown_level, breakdown_battle_pass, breakdown_event,
                    breakdown_purchased, breakdown_unknown, legacy_hits_json, legacy_logs_json
             FROM pack_ledger_baselines
             WHERE account_id = ?1",
            params![account_id],
            |r| {
                Ok((
                    r.get::<_, i64>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                ))
            },
        )
        .optional()?;
    let Some((
        baseline_pity_count,
        level,
        battle_pass,
        event,
        purchased,
        unknown,
        hits_json,
        logs_json,
    )) = row
    else {
        return Ok(None);
    };
    let legacy_hits: Vec<LegacyHeirloomHit> = serde_json::from_str(&hits_json)?;
    let legacy_logs: Vec<LegacyPackLogEntry> = serde_json::from_str(&logs_json)?;
    checked_count(baseline_pity_count)?;
    let breakdown = PackBreakdown { level, battle_pass, event, purchased, unknown };
    breakdown.sum()?;
    for hit in &legacy_hits {
        checked_count(hit.packs)?;
    }
    Ok(Some(BaselineRow {
        baseline_pity_count,
        breakdown,
        legacy_hits,
        archived_legacy_logs_count: legacy_logs.len(),
    }))
}

fn load_events_in_tx(
    tx: &Transaction<'_>,
    account_id: &str,
) -> Result<Vec<PackOpeningRecord>, LedgerError> {
    let mut stmt = tx.prepare(
        "SELECT id, account_id, opening_id, session_id, sequence_in_session, opened_at_utc,
                monotonic_ms, signal_kind, source, pack_kind, actual_opened, effective_counted,
                heirloom_reward, linked_opening_id, audio_anchors_json, slots_json, confidence,
                status, rule_version, evidence_summary, payload_hash, revision, pity_before,
                hit_pack_number, blocked_by_prior_pending
         FROM pack_opening_events
         WHERE account_id = ?1
         ORDER BY opened_at_utc ASC, sequence_in_session ASC, COALESCE(monotonic_ms, 0) ASC, id ASC",
    )?;
    let mut rows = stmt.query(params![account_id])?;
    let mut out = Vec::new();
    while let Some(row) = rows.next()? {
        let signal_raw: String = row.get(7)?;
        let source_raw: String = row.get(8)?;
        let kind_raw: String = row.get(9)?;
        let reward_raw: String = row.get(12)?;
        let anchors_raw: String = row.get(14)?;
        let slots_raw: String = row.get(15)?;
        let status_raw: String = row.get(17)?;
        let blocked_int: i64 = row.get(24)?;
        out.push(PackOpeningRecord {
            id: row.get(0)?,
            account_id: row.get(1)?,
            opening_id: row.get(2)?,
            session_id: row.get(3)?,
            sequence_in_session: row.get(4)?,
            opened_at_utc: row.get(5)?,
            monotonic_ms: row.get(6)?,
            signal_kind: InputSignalKind::from_str(&signal_raw)?,
            source: PackSource::from_str(&source_raw)?,
            pack_kind: PackKind::from_str(&kind_raw)?,
            actual_opened: row.get(10)?,
            effective_counted: row.get(11)?,
            heirloom_reward: HeirloomRewardKind::from_str(&reward_raw)?,
            linked_opening_id: row.get(13)?,
            audio_anchor_ids: serde_json::from_str(&anchors_raw)?,
            slots: serde_json::from_str(&slots_raw)?,
            confidence: row.get::<_, f64>(16)? as f32,
            status: OpeningStatus::from_str(&status_raw)?,
            rule_version: row.get(18)?,
            evidence_summary: row.get(19)?,
            payload_hash: row.get(20)?,
            revision: row.get(21)?,
            pity_before: row.get(22)?,
            hit_pack_number: row.get(23)?,
            blocked_by_prior_pending: blocked_int != 0,
        });
    }
    out.sort_by_cached_key(|ev| {
        (
            canonical_sort_timestamp(&ev.opened_at_utc),
            ev.sequence_in_session,
            ev.monotonic_ms.unwrap_or(0),
            ev.id,
        )
    });
    Ok(out)
}

fn load_event_by_key_in_tx(
    tx: &Transaction<'_>,
    account_id: &str,
    opening_id: &str,
) -> Result<Option<PackOpeningRecord>, LedgerError> {
    let mut stmt = tx.prepare(
        "SELECT id, account_id, opening_id, session_id, sequence_in_session, opened_at_utc,
                monotonic_ms, signal_kind, source, pack_kind, actual_opened, effective_counted,
                heirloom_reward, linked_opening_id, audio_anchors_json, slots_json, confidence,
                status, rule_version, evidence_summary, payload_hash, revision, pity_before,
                hit_pack_number, blocked_by_prior_pending
         FROM pack_opening_events
         WHERE account_id = ?1 AND opening_id = ?2",
    )?;
    let mut rows = stmt.query(params![account_id, opening_id])?;
    let Some(row) = rows.next()? else {
        return Ok(None);
    };
    let signal_raw: String = row.get(7)?;
    let source_raw: String = row.get(8)?;
    let kind_raw: String = row.get(9)?;
    let reward_raw: String = row.get(12)?;
    let anchors_raw: String = row.get(14)?;
    let slots_raw: String = row.get(15)?;
    let status_raw: String = row.get(17)?;
    let blocked_int: i64 = row.get(24)?;
    Ok(Some(PackOpeningRecord {
        id: row.get(0)?,
        account_id: row.get(1)?,
        opening_id: row.get(2)?,
        session_id: row.get(3)?,
        sequence_in_session: row.get(4)?,
        opened_at_utc: row.get(5)?,
        monotonic_ms: row.get(6)?,
        signal_kind: InputSignalKind::from_str(&signal_raw)?,
        source: PackSource::from_str(&source_raw)?,
        pack_kind: PackKind::from_str(&kind_raw)?,
        actual_opened: row.get(10)?,
        effective_counted: row.get(11)?,
        heirloom_reward: HeirloomRewardKind::from_str(&reward_raw)?,
        linked_opening_id: row.get(13)?,
        audio_anchor_ids: serde_json::from_str(&anchors_raw)?,
        slots: serde_json::from_str(&slots_raw)?,
        confidence: row.get::<_, f64>(16)? as f32,
        status: OpeningStatus::from_str(&status_raw)?,
        rule_version: row.get(18)?,
        evidence_summary: row.get(19)?,
        payload_hash: row.get(20)?,
        revision: row.get(21)?,
        pity_before: row.get(22)?,
        hit_pack_number: row.get(23)?,
        blocked_by_prior_pending: blocked_int != 0,
    }))
}

fn replay_and_persist_projection_in_tx(
    tx: &Transaction<'_>,
    account_id: &str,
) -> Result<AccountPackProjection, LedgerError> {
    let baseline = load_baseline_in_tx(tx, account_id)?;
    let mut events = load_events_in_tx(tx, account_id)?;

    let baseline_pity_count = baseline.as_ref().map(|b| b.baseline_pity_count).unwrap_or(0);
    let mut pity_count = baseline_pity_count;
    let mut breakdown = baseline
        .as_ref()
        .map(|b| b.breakdown.clone())
        .unwrap_or_default();
    let mut hits: Vec<HeirloomHitRecord> = baseline
        .as_ref()
        .map(|b| {
            b.legacy_hits
                .iter()
                .map(|h| HeirloomHitRecord {
                    opening_id: None,
                    hit_at_utc: h.date.clone(),
                    pity_before: (h.packs - 1).max(0),
                    pack_number_in_cycle: h.packs,
                    evidence_summary: format!("legacy baseline ({LEGACY_STORAGE_SOURCE})"),
                    from_legacy: true,
                    affected_by_prior_pending: false,
                })
                .collect()
        })
        .unwrap_or_default();

    let mut post_baseline_actual_opened: i64 = 0;
    let mut post_baseline_eligible_opened: i64 = 0;
    let mut post_baseline_excluded_opened: i64 = 0;
    let mut pending_review_count: i64 = 0;
    let mut seen_pending = false;
    let mut has_pending_blocking_sequence = false;
    let mut cursor_last_event_id: Option<i64> = None;
    let mut cursor_last_opening_id: Option<String> = None;

    for ev in &mut events {
        checked_count(ev.actual_opened)?;
        cursor_last_event_id = Some(ev.id);
        cursor_last_opening_id = Some(ev.opening_id.clone());

        match ev.status {
            OpeningStatus::Rejected => {
                ev.effective_counted = 0;
                ev.pity_before = None;
                ev.hit_pack_number = None;
                ev.blocked_by_prior_pending = false;
            }
            OpeningStatus::PendingReview => {
                pending_review_count = add_count(pending_review_count, 1)?;
                seen_pending = true;
                ev.effective_counted = 0;
                ev.pity_before = None;
                ev.hit_pack_number = None;
                ev.blocked_by_prior_pending = false;
            }
            OpeningStatus::Confirmed => {
                let affected = seen_pending;
                if affected {
                    has_pending_blocking_sequence = true;
                }
                ev.blocked_by_prior_pending = affected;

                if ev.pack_kind == PackKind::BonusReveal {
                    // Bonus reveal is linked to a trigger opening and never adds a separate pack.
                    ev.effective_counted = 0;
                    ev.pity_before = None;
                    ev.hit_pack_number = None;
                } else if ev.pack_kind.is_pity_eligible() {
                    let opened = ev.actual_opened;
                    post_baseline_actual_opened = add_count(post_baseline_actual_opened, opened)?;
                    post_baseline_eligible_opened = add_count(post_baseline_eligible_opened, opened)?;
                    pity_count = add_count(pity_count, opened)?;
                    ev.effective_counted = opened;

                    if ev.heirloom_reward == HeirloomRewardKind::ConfirmedNormalPackShards
                        && opened > 0
                    {
                        // Confirmed actual shard drop from eligible normal pack resets pity.
                        let pack_num = pity_count;
                        let pity_before = pack_num - 1;
                        ev.pity_before = Some(pity_before);
                        ev.hit_pack_number = Some(pack_num);
                        hits.push(HeirloomHitRecord {
                            opening_id: Some(ev.opening_id.clone()),
                            hit_at_utc: ev.opened_at_utc.clone(),
                            pity_before,
                            pack_number_in_cycle: pack_num,
                            evidence_summary: ev.evidence_summary.clone(),
                            from_legacy: false,
                            affected_by_prior_pending: affected,
                        });
                        pity_count = 0;
                        breakdown.reset();
                    } else {
                        // Red glow, mythic item, or regular loot never resets pity.
                        ev.pity_before = None;
                        ev.hit_pack_number = None;
                        breakdown.add_source(ev.source, opened)?;
                    }
                } else if ev.pack_kind.is_excluded_pack() {
                    let opened = ev.actual_opened;
                    post_baseline_actual_opened = add_count(post_baseline_actual_opened, opened)?;
                    post_baseline_excluded_opened = add_count(post_baseline_excluded_opened, opened)?;
                    ev.effective_counted = 0;
                    ev.pity_before = None;
                    ev.hit_pack_number = None;
                } else {
                    // Unknown pack kind never advances pity.
                    ev.effective_counted = 0;
                    ev.pity_before = None;
                    ev.hit_pack_number = None;
                }
            }
        }

        tx.execute(
            "UPDATE pack_opening_events
             SET effective_counted = ?1, pity_before = ?2, hit_pack_number = ?3, blocked_by_prior_pending = ?4
             WHERE id = ?5",
            params![
                ev.effective_counted,
                ev.pity_before,
                ev.hit_pack_number,
                if ev.blocked_by_prior_pending { 1 } else { 0 },
                ev.id
            ],
        )?;
    }

    let prev_version: i64 = tx
        .query_row(
            "SELECT projection_version FROM pack_ledger_projections WHERE account_id = ?1",
            params![account_id],
            |r| r.get(0),
        )
        .optional()?
        .unwrap_or(0);
    let next_version = add_count(prev_version, 1)?;
    let over_pity_anomaly = pity_count > PITY_THRESHOLD;
    let pity_remaining = (PITY_THRESHOLD - pity_count).max(0);
    let now_utc = Utc::now().to_rfc3339();
    let breakdown_json = serde_json::to_string(&breakdown)?;
    let hits_json = serde_json::to_string(&hits)?;

    tx.execute(
        "INSERT INTO pack_ledger_projections (
            account_id, projection_version, rule_version, baseline_pity_count,
            pity_count, pity_remaining, post_baseline_actual_opened,
            post_baseline_eligible_opened, post_baseline_excluded_opened,
            pending_review_count, has_pending_blocking_sequence, over_pity_anomaly,
            breakdown_json, hits_json, cursor_last_event_id, cursor_last_opening_id, updated_at_utc
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16, ?17)
        ON CONFLICT(account_id) DO UPDATE SET
            projection_version = excluded.projection_version,
            rule_version = excluded.rule_version,
            baseline_pity_count = excluded.baseline_pity_count,
            pity_count = excluded.pity_count,
            pity_remaining = excluded.pity_remaining,
            post_baseline_actual_opened = excluded.post_baseline_actual_opened,
            post_baseline_eligible_opened = excluded.post_baseline_eligible_opened,
            post_baseline_excluded_opened = excluded.post_baseline_excluded_opened,
            pending_review_count = excluded.pending_review_count,
            has_pending_blocking_sequence = excluded.has_pending_blocking_sequence,
            over_pity_anomaly = excluded.over_pity_anomaly,
            breakdown_json = excluded.breakdown_json,
            hits_json = excluded.hits_json,
            cursor_last_event_id = excluded.cursor_last_event_id,
            cursor_last_opening_id = excluded.cursor_last_opening_id,
            updated_at_utc = excluded.updated_at_utc",
        params![
            account_id,
            next_version,
            DEFAULT_RULE_VERSION,
            baseline_pity_count,
            pity_count,
            pity_remaining,
            post_baseline_actual_opened,
            post_baseline_eligible_opened,
            post_baseline_excluded_opened,
            pending_review_count,
            if has_pending_blocking_sequence { 1 } else { 0 },
            if over_pity_anomaly { 1 } else { 0 },
            breakdown_json,
            hits_json,
            cursor_last_event_id,
            cursor_last_opening_id,
            now_utc,
        ],
    )?;

    tx.execute(
        "INSERT INTO pack_ledger_replay_versions (account_id, projection_version, replay_version)
         VALUES (?1, ?2, ?3)
         ON CONFLICT(account_id) DO UPDATE SET
            projection_version = excluded.projection_version,
            replay_version = excluded.replay_version",
        params![account_id, next_version, REPLAY_VERSION],
    )?;

    Ok(AccountPackProjection {
        account_id: account_id.to_string(),
        projection_version: next_version,
        rule_version: DEFAULT_RULE_VERSION.to_string(),
        baseline_pity_count,
        pity_count,
        pity_remaining,
        post_baseline_actual_opened,
        post_baseline_eligible_opened,
        post_baseline_excluded_opened,
        pending_review_count,
        has_pending_blocking_sequence,
        over_pity_anomaly,
        breakdown,
        hits,
        cursor_last_event_id,
        cursor_last_opening_id,
        updated_at_utc: now_utc,
    })
}

fn load_projection_in_tx(
    tx: &Transaction<'_>,
    account_id: &str,
) -> Result<Option<AccountPackProjection>, LedgerError> {
    let row = tx
        .query_row(
            "SELECT account_id, projection_version, rule_version, baseline_pity_count,
                    pity_count, pity_remaining, post_baseline_actual_opened,
                    post_baseline_eligible_opened, post_baseline_excluded_opened,
                    pending_review_count, has_pending_blocking_sequence, over_pity_anomaly,
                    breakdown_json, hits_json, cursor_last_event_id, cursor_last_opening_id,
                    updated_at_utc
             FROM pack_ledger_projections
             WHERE account_id = ?1 AND EXISTS (
                SELECT 1 FROM pack_ledger_replay_versions AS v
                WHERE v.account_id = pack_ledger_projections.account_id
                  AND v.projection_version = pack_ledger_projections.projection_version
                  AND v.replay_version = ?2
             )",
            params![account_id, REPLAY_VERSION],
            |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, String>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, i64>(4)?,
                    r.get::<_, i64>(5)?,
                    r.get::<_, i64>(6)?,
                    r.get::<_, i64>(7)?,
                    r.get::<_, i64>(8)?,
                    r.get::<_, i64>(9)?,
                    r.get::<_, i64>(10)?,
                    r.get::<_, i64>(11)?,
                    r.get::<_, String>(12)?,
                    r.get::<_, String>(13)?,
                    r.get::<_, Option<i64>>(14)?,
                    r.get::<_, Option<String>>(15)?,
                    r.get::<_, String>(16)?,
                ))
            },
        )
        .optional()?;
    let Some((
        account_id,
        projection_version,
        rule_version,
        baseline_pity_count,
        pity_count,
        pity_remaining,
        post_baseline_actual_opened,
        post_baseline_eligible_opened,
        post_baseline_excluded_opened,
        pending_review_count,
        has_pending_int,
        over_pity_int,
        breakdown_json,
        hits_json,
        cursor_last_event_id,
        cursor_last_opening_id,
        updated_at_utc,
    )) = row
    else {
        return Ok(None);
    };
    Ok(Some(AccountPackProjection {
        account_id,
        projection_version,
        rule_version,
        baseline_pity_count,
        pity_count,
        pity_remaining,
        post_baseline_actual_opened,
        post_baseline_eligible_opened,
        post_baseline_excluded_opened,
        pending_review_count,
        has_pending_blocking_sequence: has_pending_int != 0,
        over_pity_anomaly: over_pity_int != 0,
        breakdown: serde_json::from_str(&breakdown_json)?,
        hits: serde_json::from_str(&hits_json)?,
        cursor_last_event_id,
        cursor_last_opening_id,
        updated_at_utc,
    }))
}

/// One-time per-account import of legacy `apex-studio-heirloom-v1` state as baseline.
/// Legacy logs are archived verbatim and NEVER re-summed onto `count`.
/// Re-running migration for the same account is strictly idempotent.
pub fn import_legacy_baseline(
    conn: &mut Connection,
    account_id: &str,
    legacy: &LegacyHeirloomState,
) -> Result<MigrationResult, LedgerError> {
    let account_id = validate_account_id(account_id)?;
    checked_count(legacy.count)?;
    legacy.breakdown.sum()?;
    for hit in &legacy.hits {
        checked_count(hit.packs)?;
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(existing) = load_baseline_in_tx(&tx, &account_id)? {
        let projection = match load_projection_in_tx(&tx, &account_id)? {
            Some(p) => p,
            None => replay_and_persist_projection_in_tx(&tx, &account_id)?,
        };
        tx.commit()?;
        return Ok(MigrationResult {
            outcome: MigrationOutcome::AlreadyMigrated,
            projection,
            archived_legacy_logs_count: existing.archived_legacy_logs_count,
        });
    }

    let hits_json = serde_json::to_string(&legacy.hits)?;
    let logs_json = serde_json::to_string(&legacy.logs)?;
    let now_utc = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO pack_ledger_baselines (
            account_id, baseline_pity_count, breakdown_level, breakdown_battle_pass,
            breakdown_event, breakdown_purchased, breakdown_unknown,
            legacy_hits_json, legacy_logs_json, migration_source, migrated_at_utc
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
        params![
            account_id,
            legacy.count,
            legacy.breakdown.level,
            legacy.breakdown.battle_pass,
            legacy.breakdown.event,
            legacy.breakdown.purchased,
            legacy.breakdown.unknown,
            hits_json,
            logs_json,
            LEGACY_STORAGE_SOURCE,
            now_utc,
        ],
    )?;

    let projection = replay_and_persist_projection_in_tx(&tx, &account_id)?;
    tx.commit()?;
    Ok(MigrationResult {
        outcome: MigrationOutcome::Migrated,
        projection,
        archived_legacy_logs_count: legacy.logs.len(),
    })
}

/// Internal transactional implementation for recording one pack opening event inside an already-open
/// SQLite `IMMEDIATE` transaction. Preserves idempotent replay (`IdempotentReplay`) and payload
/// conflict protection (`OpeningConflict`) without committing the transaction prematurely.
pub(crate) fn record_pack_opening_in_tx(
    tx: &Transaction<'_>,
    input: &PackOpeningInput,
) -> Result<RecordResult, LedgerError> {
    let account_id = validate_account_id(&input.account_id)?;
    let opening_id = validate_opening_id(&input.opening_id)?;
    let raw_opened_at = input.opened_at_utc.trim();
    if raw_opened_at.is_empty() {
        return Err(LedgerError::InvalidInput {
            message: "opened_at_utc cannot be empty".to_string(),
        });
    }
    let linked_opening_id = normalize_optional_id(input.linked_opening_id.as_deref());
    let confidence = sanitize_confidence(input.confidence)?;
    let min_confidence = input
        .min_confidence_threshold
        .unwrap_or(DEFAULT_MIN_VISUAL_CONFIDENCE);
    let _ = sanitize_confidence(min_confidence)?;
    // An older producer may still send a mean. Enforce the floor at insert
    // without changing the stored evidence or the explicit correction path.
    let mut weakest = confidence;
    for slot in &input.slots {
        weakest = weakest.min(sanitize_confidence(slot.confidence)?);
    }
    let resolved_status = validate_and_resolve_status(
        &opening_id,
        input.signal_kind,
        input.pack_kind,
        input.actual_opened,
        input.heirloom_reward,
        weakest,
        min_confidence.max(DEFAULT_MIN_VISUAL_CONFIDENCE),
        input.status,
        false,
    )?;

    let rule_version = if input.rule_version.trim().is_empty() {
        DEFAULT_RULE_VERSION
    } else {
        input.rule_version.trim()
    };
    let normalized_opened_at = normalize_opened_at_utc(raw_opened_at);

    let hash_with = |timestamp: &str, linked_id: Option<&str>| {
        compute_payload_hash(
            input.session_id.trim(),
            input.sequence_in_session,
            timestamp,
            input.monotonic_ms,
            input.signal_kind,
            input.source,
            input.pack_kind,
            input.actual_opened,
            input.heirloom_reward,
            linked_id,
            &input.audio_anchor_ids,
            &input.slots,
            confidence,
            resolved_status,
            rule_version,
            input.evidence_summary.trim(),
        )
    };

    if let Some(mut existing) = load_event_by_key_in_tx(tx, &account_id, &opening_id)? {
        let existing_linked = existing.linked_opening_id.as_deref();
        let stored_utc = normalize_opened_at_utc(&existing.opened_at_utc);
        let same_instant = match (&normalized_opened_at, &stored_utc) {
            (Ok(incoming), Ok(stored)) => incoming == stored,
            // Legacy non-RFC timestamps support raw replay only.
            (Err(_), Err(_)) if existing.opened_at_utc.trim() == raw_opened_at => true,
            (Err(err), _) => return Err(err.clone()),
            (Ok(_), Err(_)) => false,
        };
        let mut is_idempotent_match = false;
        if same_instant && normalize_optional_id(existing_linked) == linked_opening_id {
            if let Ok(utc) = &normalized_opened_at {
                is_idempotent_match = hash_with(utc, linked_opening_id)? == existing.payload_hash;
            }
            if !is_idempotent_match {
                is_idempotent_match = hash_with(&existing.opened_at_utc, linked_opening_id)?
                    == existing.payload_hash;
            }
            if !is_idempotent_match && existing_linked != linked_opening_id {
                is_idempotent_match = hash_with(&existing.opened_at_utc, existing_linked)?
                    == existing.payload_hash;
            }
        }

        if is_idempotent_match {
            let projection = match load_projection_in_tx(tx, &account_id)? {
                Some(p) => p,
                None => {
                    let projection = replay_and_persist_projection_in_tx(tx, &account_id)?;
                    existing = load_event_by_key_in_tx(tx, &account_id, &opening_id)?
                        .ok_or_else(|| LedgerError::NotFound {
                            account_id: account_id.clone(), opening_id: opening_id.clone(),
                        })?;
                    projection
                }
            };
            return Ok(RecordResult {
                outcome: RecordOutcome::IdempotentReplay,
                event: existing,
                projection,
            });
        }
        return Err(LedgerError::OpeningConflict {
            account_id,
            opening_id,
            existing_revision: existing.revision,
        });
    }

    let opened_at_utc = normalized_opened_at?;
    let payload_hash = hash_with(&opened_at_utc, linked_opening_id)?;

    let now_utc = Utc::now().to_rfc3339();
    let anchors_json = serde_json::to_string(&input.audio_anchor_ids)?;
    let slots_json = serde_json::to_string(&input.slots)?;
    tx.execute(
        "INSERT INTO pack_opening_events (
            account_id, opening_id, session_id, sequence_in_session, opened_at_utc, monotonic_ms,
            signal_kind, source, pack_kind, actual_opened, effective_counted, heirloom_reward,
            linked_opening_id, audio_anchors_json, slots_json, confidence, status, rule_version,
            evidence_summary, payload_hash, revision, created_at_utc, updated_at_utc
        ) VALUES (
            ?1, ?2, ?3, ?4, ?5, ?6,
            ?7, ?8, ?9, ?10, 0, ?11,
            ?12, ?13, ?14, ?15, ?16, ?17,
            ?18, ?19, 1, ?20, ?21
        )",
        params![
            account_id,
            opening_id,
            input.session_id.trim(),
            input.sequence_in_session,
            opened_at_utc,
            input.monotonic_ms,
            input.signal_kind.as_str(),
            input.source.as_str(),
            input.pack_kind.as_str(),
            input.actual_opened,
            input.heirloom_reward.as_str(),
            linked_opening_id,
            anchors_json,
            slots_json,
            confidence as f64,
            resolved_status.as_str(),
            rule_version,
            input.evidence_summary.trim(),
            payload_hash,
            now_utc,
            now_utc,
        ],
    )?;

    let projection = replay_and_persist_projection_in_tx(tx, &account_id)?;
    let saved = load_event_by_key_in_tx(tx, &account_id, &opening_id)?.ok_or_else(|| {
        LedgerError::NotFound {
            account_id: account_id.clone(),
            opening_id: opening_id.clone(),
        }
    })?;
    Ok(RecordResult {
        outcome: RecordOutcome::Inserted,
        event: saved,
        projection,
    })
}

/// Atomically records one pack opening event and updates the account projection inside a single
/// SQLite `IMMEDIATE` transaction.
/// - Same `(account_id, opening_id)` with identical canonical payload -> `IdempotentReplay` (no double count).
/// - Same `(account_id, opening_id)` with different payload -> `OpeningConflict` (use `correct_opening`).
pub fn record_pack_opening(
    conn: &mut Connection,
    input: &PackOpeningInput,
) -> Result<RecordResult, LedgerError> {
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let res = record_pack_opening_in_tx(&tx, input)?;
    tx.commit()?;
    Ok(res)
}

/// Atomically records a whole batch of pack openings (e.g., one sealed capture segment) inside a
/// single SQLite `IMMEDIATE` transaction. If any record fails validation, conflicts, or hits a
/// database error, the entire batch rolls back with zero partial writes or projection advances.
pub fn record_pack_openings_batch(
    conn: &mut Connection,
    inputs: &[PackOpeningInput],
) -> Result<(Vec<RecordResult>, Option<AccountPackProjection>), LedgerError> {
    if inputs.is_empty() {
        return Ok((Vec::new(), None));
    }
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let mut results = Vec::with_capacity(inputs.len());
    let mut latest_proj = None;
    for input in inputs {
        let res = record_pack_opening_in_tx(&tx, input)?;
        latest_proj = Some(res.projection.clone());
        results.push(res);
    }
    tx.commit()?;
    Ok((results, latest_proj))
}

/// Explicitly revises or undoes an existing event by `(account_id, opening_id)` with optimistic
/// revision checking, then deterministically replays the account timeline inside one transaction.
pub fn correct_pack_opening(
    conn: &mut Connection,
    account_id: &str,
    opening_id: &str,
    patch: &PackOpeningCorrection,
) -> Result<(PackOpeningRecord, AccountPackProjection), LedgerError> {
    let account_id = validate_account_id(account_id)?;
    let opening_id = validate_opening_id(opening_id)?;

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = load_event_by_key_in_tx(&tx, &account_id, &opening_id)?.ok_or_else(|| {
        LedgerError::NotFound {
            account_id: account_id.clone(),
            opening_id: opening_id.clone(),
        }
    })?;

    if existing.revision != patch.expected_revision {
        return Err(LedgerError::RevisionConflict {
            account_id,
            opening_id,
            expected_revision: patch.expected_revision,
            actual_revision: existing.revision,
        });
    }

    let next_opened_at = match patch.opened_at_utc.as_deref() {
        Some(raw) => normalize_opened_at_utc(raw)?,
        None => existing.opened_at_utc.clone(),
    };
    if next_opened_at.trim().is_empty() {
        return Err(LedgerError::InvalidInput {
            message: "opened_at_utc cannot be empty".to_string(),
        });
    }
    let next_seq = patch
        .sequence_in_session
        .unwrap_or(existing.sequence_in_session);
    let next_source = patch.source.unwrap_or(existing.source);
    let next_kind = patch.pack_kind.unwrap_or(existing.pack_kind);
    let next_actual = patch.actual_opened.unwrap_or(existing.actual_opened);
    let next_reward = patch.heirloom_reward.unwrap_or(existing.heirloom_reward);
    let next_slots = patch.slots.as_ref().unwrap_or(&existing.slots);
    let next_confidence = sanitize_confidence(patch.confidence.unwrap_or(existing.confidence))?;
    for slot in next_slots {
        let _ = sanitize_confidence(slot.confidence)?;
    }
    let next_status_req = patch.status.unwrap_or(existing.status);
    let next_status = validate_and_resolve_status(
        &opening_id,
        existing.signal_kind,
        next_kind,
        next_actual,
        next_reward,
        next_confidence,
        DEFAULT_MIN_VISUAL_CONFIDENCE,
        next_status_req,
        true,
    )?;
    let next_evidence = patch
        .evidence_summary
        .as_deref()
        .map(str::trim)
        .unwrap_or(existing.evidence_summary.as_str());

    let next_hash = compute_payload_hash(
        &existing.session_id,
        next_seq,
        &next_opened_at,
        existing.monotonic_ms,
        existing.signal_kind,
        next_source,
        next_kind,
        next_actual,
        next_reward,
        normalize_optional_id(existing.linked_opening_id.as_deref()),
        &existing.audio_anchor_ids,
        next_slots,
        next_confidence,
        next_status,
        &existing.rule_version,
        next_evidence,
    )?;
    let next_revision = add_count(existing.revision, 1)?;
    let slots_json = serde_json::to_string(next_slots)?;
    let now_utc = Utc::now().to_rfc3339();

    tx.execute(
        "UPDATE pack_opening_events
         SET opened_at_utc = ?1, sequence_in_session = ?2, source = ?3,
             pack_kind = ?4, actual_opened = ?5, heirloom_reward = ?6, slots_json = ?7,
             confidence = ?8, status = ?9, evidence_summary = ?10, payload_hash = ?11,
             revision = ?12, updated_at_utc = ?13
         WHERE account_id = ?14 AND opening_id = ?15",
        params![
            next_opened_at,
            next_seq,
            next_source.as_str(),
            next_kind.as_str(),
            next_actual,
            next_reward.as_str(),
            slots_json,
            next_confidence as f64,
            next_status.as_str(),
            next_evidence,
            next_hash,
            next_revision,
            now_utc,
            account_id,
            opening_id,
        ],
    )?;

    let projection = replay_and_persist_projection_in_tx(&tx, &account_id)?;
    let updated = load_event_by_key_in_tx(&tx, &account_id, &opening_id)?.ok_or_else(|| {
        LedgerError::NotFound {
            account_id: account_id.clone(),
            opening_id: opening_id.clone(),
        }
    })?;
    tx.commit()?;
    Ok((updated, projection))
}

pub fn get_account_projection(
    conn: &mut Connection,
    account_id: &str,
) -> Result<AccountPackProjection, LedgerError> {
    let account_id = validate_account_id(account_id)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if let Some(proj) = load_projection_in_tx(&tx, &account_id)? {
        tx.commit()?;
        return Ok(proj);
    }
    let proj = replay_and_persist_projection_in_tx(&tx, &account_id)?;
    tx.commit()?;
    Ok(proj)
}

pub fn list_account_openings(
    conn: &mut Connection,
    account_id: &str,
) -> Result<Vec<PackOpeningRecord>, LedgerError> {
    let account_id = validate_account_id(account_id)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    if load_projection_in_tx(&tx, &account_id)?.is_none() {
        replay_and_persist_projection_in_tx(&tx, &account_id)?;
    }
    let events = load_events_in_tx(&tx, &account_id)?;
    tx.commit()?;
    Ok(events)
}

/// Atomically loads the account projection, ordered opening events, and baseline presence
/// inside a single SQLite `IMMEDIATE` transaction so the UI never sees mismatched versions.
/// If the persisted projection cursor or rule_version is out-of-sync with `pack_opening_events`
/// (e.g., after an interrupted recovery or rule upgrade), replays deterministically in-transaction.
pub fn get_account_snapshot(
    conn: &mut Connection,
    account_id: &str,
) -> Result<AccountLedgerSnapshot, LedgerError> {
    let account_id = validate_account_id(account_id)?;
    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let has_baseline = load_baseline_in_tx(&tx, &account_id)?.is_some();
    let mut openings = load_events_in_tx(&tx, &account_id)?;
    let last_opening = openings.last();
    let projection = match load_projection_in_tx(&tx, &account_id)? {
        Some(p)
            if p.rule_version == DEFAULT_RULE_VERSION
                && p.cursor_last_event_id == last_opening.map(|e| e.id)
                && p.cursor_last_opening_id.as_deref()
                    == last_opening.map(|e| e.opening_id.as_str()) =>
        {
            p
        }
        _ => {
            let rebuilt = replay_and_persist_projection_in_tx(&tx, &account_id)?;
            openings = load_events_in_tx(&tx, &account_id)?;
            rebuilt
        }
    };
    tx.commit()?;
    Ok(AccountLedgerSnapshot {
        projection,
        openings,
        has_baseline,
    })
}

/// Explicitly sets or calibrates the starting baseline count for a confirmed account inside
/// a single SQLite `IMMEDIATE` transaction, preserving archived legacy hits/logs and
/// deterministically replaying all post-baseline opening events.
pub fn set_manual_baseline(
    conn: &mut Connection,
    account_id: &str,
    baseline_pity_count: i64,
    breakdown: Option<PackBreakdown>,
) -> Result<AccountLedgerSnapshot, LedgerError> {
    let account_id = validate_account_id(account_id)?;
    if !(0..=5_000).contains(&baseline_pity_count) {
        return Err(LedgerError::InvalidInput {
            message: format!(
                "baseline_pity_count must be between 0 and 5000, got {baseline_pity_count}"
            ),
        });
    }
    let resolved_breakdown = breakdown.unwrap_or_default();
    let breakdown_sum = resolved_breakdown.sum()?;
    if breakdown_sum > baseline_pity_count {
        return Err(LedgerError::InvalidInput {
            message: format!(
                "baseline breakdown sum ({breakdown_sum}) cannot exceed baseline_pity_count ({baseline_pity_count})"
            ),
        });
    }

    let tx = conn.transaction_with_behavior(TransactionBehavior::Immediate)?;
    let existing = tx
        .query_row(
            "SELECT legacy_hits_json, legacy_logs_json FROM pack_ledger_baselines WHERE account_id = ?1",
            params![account_id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)),
        )
        .optional()?;
    let (hits_json, logs_json) = existing.unwrap_or_else(|| ("[]".to_string(), "[]".to_string()));
    let now_utc = Utc::now().to_rfc3339();
    tx.execute(
        "INSERT INTO pack_ledger_baselines (
            account_id, baseline_pity_count, breakdown_level, breakdown_battle_pass,
            breakdown_event, breakdown_purchased, breakdown_unknown,
            legacy_hits_json, legacy_logs_json, migration_source, migrated_at_utc
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
        ON CONFLICT(account_id) DO UPDATE SET
            baseline_pity_count = excluded.baseline_pity_count,
            breakdown_level = excluded.breakdown_level,
            breakdown_battle_pass = excluded.breakdown_battle_pass,
            breakdown_event = excluded.breakdown_event,
            breakdown_purchased = excluded.breakdown_purchased,
            breakdown_unknown = excluded.breakdown_unknown,
            migrated_at_utc = excluded.migrated_at_utc",
        params![
            account_id,
            baseline_pity_count,
            resolved_breakdown.level,
            resolved_breakdown.battle_pass,
            resolved_breakdown.event,
            resolved_breakdown.purchased,
            resolved_breakdown.unknown,
            hits_json,
            logs_json,
            "manual-baseline",
            now_utc,
        ],
    )?;

    let projection = replay_and_persist_projection_in_tx(&tx, &account_id)?;
    let openings = load_events_in_tx(&tx, &account_id)?;
    tx.commit()?;
    Ok(AccountLedgerSnapshot {
        projection,
        openings,
        has_baseline: true,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> Connection {
        let mut conn = Connection::open_in_memory().expect("in-memory sqlite");
        crate::db::init_schema(&mut conn).expect("db::init_schema");
        conn
    }

    fn slot(idx: u8, name: &str, rarity: PackRarity, kind: SlotItemKind) -> PackSlot {
        PackSlot {
            slot_index: idx,
            item_name: Some(name.to_string()),
            quantity: 1,
            rarity,
            kind,
            confidence: 0.96,
        }
    }

    fn mk_input(
        account_id: &str,
        opening_id: &str,
        opened_at_utc: &str,
        seq: i64,
        source: PackSource,
        pack_kind: PackKind,
        reward: HeirloomRewardKind,
    ) -> PackOpeningInput {
        PackOpeningInput {
            account_id: account_id.to_string(),
            opening_id: opening_id.to_string(),
            session_id: "sess-1".to_string(),
            sequence_in_session: seq,
            opened_at_utc: opened_at_utc.to_string(),
            monotonic_ms: Some(seq * 1000),
            signal_kind: InputSignalKind::VisualConfirmed,
            source,
            pack_kind,
            actual_opened: 1,
            heirloom_reward: reward,
            linked_opening_id: None,
            audio_anchor_ids: vec![format!("aud-{seq}")],
            slots: vec![
                slot(0, "Crafting Metals", PackRarity::Common, SlotItemKind::CraftingMetals),
                slot(1, "Crafting Metals", PackRarity::Common, SlotItemKind::CraftingMetals),
                slot(2, "R-99 Skin", PackRarity::Rare, SlotItemKind::Cosmetic),
            ],
            confidence: 0.95,
            min_confidence_threshold: None,
            status: OpeningStatus::Confirmed,
            rule_version: DEFAULT_RULE_VERSION.to_string(),
            evidence_summary: format!("opening {opening_id}"),
        }
    }

    #[test]
    fn canonical_498_baseline_normal_excluded_shards_normal_and_idempotent_replay() {
        let mut conn = mem_db();
        let baseline = LegacyHeirloomState {
            count: 498,
            breakdown: PackBreakdown {
                level: 400,
                battle_pass: 60,
                event: 18,
                purchased: 20,
                unknown: 0,
            },
            hits: vec![],
            logs: vec![LegacyPackLogEntry {
                id: "legacy-log-1".to_string(),
                timestamp: "2026-12-20 12:00:00".to_string(),
                source: "level".to_string(),
                rarity: "rare".to_string(),
                items: vec!["Legacy Item".to_string()],
                auto: true,
                screenshot_path: None,
            }],
        };
        let mig = import_legacy_baseline(&mut conn, "steam-765611980001", &baseline).unwrap();
        assert_eq!(mig.outcome, MigrationOutcome::Migrated);
        assert_eq!(mig.archived_legacy_logs_count, 1);
        // Legacy log must NOT be added on top of baseline count 498.
        assert_eq!(mig.projection.pity_count, 498);
        assert_eq!(mig.projection.pity_remaining, 2);

        let e1 = mk_input(
            "steam-765611980001",
            "op-001",
            "2026-12-29T12:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let e2 = mk_input(
            "steam-765611980001",
            "op-002",
            "2026-12-29T12:00:05Z",
            2,
            PackSource::Event,
            PackKind::CollectionEvent,
            HeirloomRewardKind::None,
        );
        let mut e3 = mk_input(
            "steam-765611980001",
            "op-003",
            "2026-12-29T12:00:10Z",
            3,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        e3.slots = vec![
            slot(0, "Heirloom Shards", PackRarity::Heirloom, SlotItemKind::HeirloomShards),
            slot(1, "Heirloom Shards", PackRarity::Heirloom, SlotItemKind::HeirloomShards),
            slot(2, "Heirloom Shards", PackRarity::Heirloom, SlotItemKind::HeirloomShards),
        ];
        let e4 = mk_input(
            "steam-765611980001",
            "op-004",
            "2026-12-29T12:00:15Z",
            4,
            PackSource::BattlePass,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );

        let r1 = record_pack_opening(&mut conn, &e1).unwrap();
        assert_eq!(r1.outcome, RecordOutcome::Inserted);
        assert_eq!(r1.projection.pity_count, 499);

        let r2 = record_pack_opening(&mut conn, &e2).unwrap();
        assert_eq!(r2.projection.pity_count, 499);
        assert_eq!(r2.projection.post_baseline_excluded_opened, 1);

        let r3 = record_pack_opening(&mut conn, &e3).unwrap();
        assert_eq!(r3.projection.pity_count, 0);
        assert_eq!(r3.event.pity_before, Some(499));
        assert_eq!(r3.event.hit_pack_number, Some(500));

        let r4 = record_pack_opening(&mut conn, &e4).unwrap();
        assert_eq!(r4.projection.post_baseline_actual_opened, 4);
        assert_eq!(r4.projection.post_baseline_eligible_opened, 3);
        assert_eq!(r4.projection.post_baseline_excluded_opened, 1);
        assert_eq!(r4.projection.hits.len(), 1);
        assert_eq!(r4.projection.hits[0].pity_before, 499);
        assert_eq!(r4.projection.hits[0].pack_number_in_cycle, 500);
        assert_eq!(r4.projection.pity_count, 1);
        assert_eq!(r4.projection.pity_remaining, 499);
        assert!(!r4.projection.over_pity_anomaly);

        // Idempotent redelivery of every event must not alter counts or version.
        let version_before = r4.projection.projection_version;
        for ev in [&e1, &e2, &e3, &e4] {
            let replay = record_pack_opening(&mut conn, ev).unwrap();
            assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(replay.projection.projection_version, version_before);
            assert_eq!(replay.projection.post_baseline_actual_opened, 4);
            assert_eq!(replay.projection.post_baseline_eligible_opened, 3);
            assert_eq!(replay.projection.pity_count, 1);
            assert_eq!(replay.projection.hits.len(), 1);
        }
    }

    #[test]
    fn duplicate_migration_is_idempotent_and_preserves_counts() {
        let mut conn = mem_db();
        let legacy = LegacyHeirloomState {
            count: 120,
            breakdown: PackBreakdown {
                level: 100,
                battle_pass: 20,
                event: 0,
                purchased: 0,
                unknown: 0,
            },
            hits: vec![LegacyHeirloomHit {
                date: "2026-01-10".to_string(),
                packs: 420,
            }],
            logs: vec![],
        };
        let first = import_legacy_baseline(&mut conn, "acct-1", &legacy).unwrap();
        assert_eq!(first.outcome, MigrationOutcome::Migrated);
        assert_eq!(first.projection.pity_count, 120);
        assert_eq!(first.projection.hits.len(), 1);

        let second = import_legacy_baseline(&mut conn, "acct-1", &legacy).unwrap();
        assert_eq!(second.outcome, MigrationOutcome::AlreadyMigrated);
        assert_eq!(second.projection.pity_count, 120);
        assert_eq!(second.projection.hits.len(), 1);
        assert_eq!(
            second.projection.projection_version,
            first.projection.projection_version
        );
    }

    #[test]
    fn rejects_empty_or_default_account_and_empty_opening_id_and_audio_only() {
        let mut conn = mem_db();
        for bad_acct in ["", "   ", "default", "DEFAULT", " Default "] {
            let ev = mk_input(
                bad_acct,
                "op-1",
                "2026-12-29T12:00:00Z",
                1,
                PackSource::Level,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            assert!(matches!(
                record_pack_opening(&mut conn, &ev),
                Err(LedgerError::InvalidAccount { .. })
            ));
            assert!(matches!(
                import_legacy_baseline(&mut conn, bad_acct, &LegacyHeirloomState::default()),
                Err(LedgerError::InvalidAccount { .. })
            ));
        }

        let empty_id = mk_input(
            "acct-1",
            "   ",
            "2026-12-29T12:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        assert!(matches!(
            record_pack_opening(&mut conn, &empty_id),
            Err(LedgerError::InvalidOpeningId { .. })
        ));

        let mut audio_only = mk_input(
            "acct-1",
            "op-audio",
            "2026-12-29T12:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        audio_only.signal_kind = InputSignalKind::AudioOnly;
        assert!(matches!(
            record_pack_opening(&mut conn, &audio_only),
            Err(LedgerError::AudioOnlyCannotCount { .. })
        ));
        let proj = get_account_projection(&mut conn, "acct-1").unwrap();
        assert_eq!(proj.pity_count, 0);
        assert_eq!(proj.post_baseline_actual_opened, 0);
    }

    #[test]
    fn isolates_same_opening_id_across_accounts_and_detects_payload_conflict() {
        let mut conn = mem_db();
        let a1 = mk_input(
            "acct-A",
            "shared-op-1",
            "2026-12-29T12:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let b1 = mk_input(
            "acct-B",
            "shared-op-1",
            "2026-12-29T12:00:00Z",
            1,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        assert_eq!(record_pack_opening(&mut conn, &a1).unwrap().projection.pity_count, 1);
        assert_eq!(record_pack_opening(&mut conn, &b1).unwrap().projection.pity_count, 1);

        // Same account + same openingId with different payload MUST return OpeningConflict.
        let mut conflicting = a1.clone();
        conflicting.source = PackSource::Purchased;
        assert!(matches!(
            record_pack_opening(&mut conn, &conflicting),
            Err(LedgerError::OpeningConflict {
                existing_revision: 1,
                ..
            })
        ));
        assert_eq!(get_account_projection(&mut conn, "acct-A").unwrap().pity_count, 1);
    }

    #[test]
    fn weak_slot_cannot_be_averaged_into_a_shard_reset() {
        let mut conn = mem_db();
        let mut input = mk_input("acct-1", "weak", "2026-12-29T12:00:01Z", 1,
            PackSource::Level, PackKind::StandardApex, HeirloomRewardKind::ConfirmedNormalPackShards);
        input.slots = (0..3).map(|i| slot(i, "Heirloom Shards", PackRarity::Heirloom,
            SlotItemKind::HeirloomShards)).collect();
        input.slots[0].confidence = 0.30;
        input.min_confidence_threshold = Some(0.1);
        let row = record_pack_opening(&mut conn, &input).unwrap();
        assert_eq!(row.event.status, OpeningStatus::PendingReview);
        assert!(row.projection.hits.is_empty());
    }

    #[test]
    fn pending_unknown_and_low_confidence_never_advance_pity_until_confirmed() {
        let mut conn = mem_db();
        let mut low_conf = mk_input(
            "acct-1",
            "op-low",
            "2026-12-29T12:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        low_conf.confidence = 0.42;
        low_conf.status = OpeningStatus::Confirmed; // must downgrade to PendingReview
        let res_low = record_pack_opening(&mut conn, &low_conf).unwrap();
        assert_eq!(res_low.event.status, OpeningStatus::PendingReview);
        assert_eq!(res_low.projection.pity_count, 0);
        assert_eq!(res_low.projection.pending_review_count, 1);

        let unknown_kind = mk_input(
            "acct-1",
            "op-unk",
            "2026-12-29T12:00:02Z",
            2,
            PackSource::Event,
            PackKind::Unknown,
            HeirloomRewardKind::None,
        );
        let res_unk = record_pack_opening(&mut conn, &unknown_kind).unwrap();
        assert_eq!(res_unk.event.status, OpeningStatus::PendingReview);
        assert_eq!(res_unk.projection.pity_count, 0);
        assert_eq!(res_unk.projection.pending_review_count, 2);

        // Later confirmed pack is flagged as affected by prior pending records.
        let later = mk_input(
            "acct-1",
            "op-ok",
            "2026-12-29T12:00:03Z",
            3,
            PackSource::Event, // Event-acquired normal pack IS eligible!
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let res_later = record_pack_opening(&mut conn, &later).unwrap();
        assert_eq!(res_later.projection.pity_count, 1);
        assert_eq!(res_later.projection.breakdown.event, 1);
        assert!(res_later.event.blocked_by_prior_pending);
        assert!(res_later.projection.has_pending_blocking_sequence);

        // Confirm op-low and reject op-unk via explicit revisioned corrections.
        let (c1, p1) = correct_pack_opening(
            &mut conn,
            "acct-1",
            "op-low",
            &PackOpeningCorrection {
                expected_revision: 1,
                opened_at_utc: None,
                sequence_in_session: None,
                source: None,
                pack_kind: None,
                actual_opened: None,
                heirloom_reward: None,
                slots: None,
                confidence: Some(1.0),
                status: Some(OpeningStatus::Confirmed),
                evidence_summary: Some("human confirmed normal pack".to_string()),
            },
        )
        .unwrap();
        assert_eq!(c1.revision, 2);
        assert_eq!(p1.pity_count, 2);

        let (_, p2) = correct_pack_opening(
            &mut conn,
            "acct-1",
            "op-unk",
            &PackOpeningCorrection {
                expected_revision: 1,
                opened_at_utc: None,
                sequence_in_session: None,
                source: None,
                pack_kind: None,
                actual_opened: None,
                heirloom_reward: None,
                slots: None,
                confidence: None,
                status: Some(OpeningStatus::Rejected),
                evidence_summary: Some("false trigger in store preview".to_string()),
            },
        )
        .unwrap();
        assert_eq!(p2.pending_review_count, 0);
        assert!(!p2.has_pending_blocking_sequence);
        assert_eq!(p2.pity_count, 2);
    }

    #[test]
    fn identical_slots_in_different_openings_and_duplicate_slot_names_are_preserved() {
        let mut conn = mem_db();
        let box1 = mk_input(
            "acct-1",
            "fast-open-1",
            "2026-12-29T12:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let mut box2 = box1.clone();
        box2.opening_id = "fast-open-2".to_string();
        box2.sequence_in_session = 2;
        box2.opened_at_utc = "2026-12-29T12:00:02Z".to_string();

        let r1 = record_pack_opening(&mut conn, &box1).unwrap();
        let r2 = record_pack_opening(&mut conn, &box2).unwrap();
        assert_eq!(r1.event.slots.len(), 3);
        assert_eq!(r1.event.slots[0].item_name.as_deref(), Some("Crafting Metals"));
        assert_eq!(r1.event.slots[1].item_name.as_deref(), Some("Crafting Metals"));
        assert_eq!(r2.projection.post_baseline_actual_opened, 2);
        assert_eq!(r2.projection.post_baseline_eligible_opened, 2);
        assert_eq!(r2.projection.pity_count, 2);
    }

    #[test]
    fn red_glow_or_mythic_item_without_confirmed_shards_never_resets_and_over_500_flags_anomaly() {
        let mut conn = mem_db();
        import_legacy_baseline(
            &mut conn,
            "acct-1",
            &LegacyHeirloomState {
                count: 499,
                ..Default::default()
            },
        )
        .unwrap();

        let mut red_glow = mk_input(
            "acct-1",
            "op-red-glow",
            "2026-12-29T12:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::RedGlowUnverified,
        );
        red_glow.slots = vec![slot(0, "Red Flash", PackRarity::Heirloom, SlotItemKind::Unknown)];
        let r1 = record_pack_opening(&mut conn, &red_glow).unwrap();
        assert_eq!(r1.projection.pity_count, 500);
        assert_eq!(r1.projection.hits.len(), 0);
        assert!(!r1.projection.over_pity_anomaly);

        let mut mythic_item = mk_input(
            "acct-1",
            "op-mythic",
            "2026-12-29T12:00:05Z",
            2,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::MythicItemDirect,
        );
        mythic_item.slots = vec![slot(0, "Prestige Skin", PackRarity::Heirloom, SlotItemKind::MythicItem)];
        let r2 = record_pack_opening(&mut conn, &mythic_item).unwrap();
        // Exceeds 500 without confirmed shards -> flags anomaly, never fabricates a hit.
        assert_eq!(r2.projection.pity_count, 501);
        assert_eq!(r2.projection.pity_remaining, 0);
        assert_eq!(r2.projection.hits.len(), 0);
        assert!(r2.projection.over_pity_anomaly);

        // Excluded pack cannot claim ConfirmedNormalPackShards.
        let bad_excl_shards = mk_input(
            "acct-1",
            "op-excl-shards",
            "2026-12-29T12:00:09Z",
            3,
            PackSource::Event,
            PackKind::CollectionEvent,
            HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        assert!(matches!(
            record_pack_opening(&mut conn, &bad_excl_shards),
            Err(LedgerError::InvalidShardAttribution { .. })
        ));
    }

    #[test]
    fn out_of_order_insertion_and_revision_conflict_and_rollback_consistency() {
        let mut conn = mem_db();
        import_legacy_baseline(
            &mut conn,
            "acct-1",
            &LegacyHeirloomState {
                count: 10,
                ..Default::default()
            },
        )
        .unwrap();

        // Insert later normal pack first.
        let late = mk_input(
            "acct-1",
            "op-late",
            "2026-12-29T12:05:00Z",
            2,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        assert_eq!(record_pack_opening(&mut conn, &late).unwrap().projection.pity_count, 11);

        // Insert earlier shard hit out-of-order -> replay must put early before late!
        let early_hit = mk_input(
            "acct-1",
            "op-early-hit",
            "2026-12-29T12:01:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        let res = record_pack_opening(&mut conn, &early_hit).unwrap();
        assert_eq!(res.projection.hits.len(), 1);
        assert_eq!(res.projection.hits[0].pity_before, 10);
        assert_eq!(res.projection.hits[0].pack_number_in_cycle, 11);
        assert_eq!(res.projection.pity_count, 1);

        // Stale revision correction must fail cleanly.
        assert!(matches!(
            correct_pack_opening(
                &mut conn,
                "acct-1",
                "op-early-hit",
                &PackOpeningCorrection {
                    expected_revision: 99,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: None,
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: None,
                    status: Some(OpeningStatus::Rejected),
                    evidence_summary: None,
                }
            ),
            Err(LedgerError::RevisionConflict {
                expected_revision: 99,
                actual_revision: 1,
                ..
            })
        ));

        // Simulate mid-transaction failure on projection write -> event insert MUST roll back too.
        conn.execute_batch(
            "CREATE TEMP TRIGGER fail_projection_update
             BEFORE UPDATE ON pack_ledger_projections
             BEGIN
               SELECT RAISE(ABORT, 'simulated disk full');
             END;",
        )
        .unwrap();
        let doomed = mk_input(
            "acct-1",
            "op-rollback",
            "2026-12-29T12:09:00Z",
            3,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        assert!(matches!(
            record_pack_opening(&mut conn, &doomed),
            Err(LedgerError::Database { .. })
        ));
        conn.execute_batch("DROP TRIGGER fail_projection_update;").unwrap();

        let events = list_account_openings(&mut conn, "acct-1").unwrap();
        assert!(!events.iter().any(|e| e.opening_id == "op-rollback"));
        assert_eq!(get_account_projection(&mut conn, "acct-1").unwrap().pity_count, 1);
    }

    #[test]
    fn bonus_reveal_linked_to_trigger_never_adds_extra_pack() {
        let mut conn = mem_db();
        let trigger = mk_input(
            "acct-1",
            "op-trigger",
            "2026-12-29T12:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        record_pack_opening(&mut conn, &trigger).unwrap();

        let mut bonus = mk_input(
            "acct-1",
            "op-bonus",
            "2026-12-29T12:00:02Z",
            2,
            PackSource::Event,
            PackKind::BonusReveal,
            HeirloomRewardKind::None,
        );
        bonus.actual_opened = 0;
        bonus.linked_opening_id = Some("op-trigger".to_string());
        let res = record_pack_opening(&mut conn, &bonus).unwrap();
        assert_eq!(res.projection.post_baseline_actual_opened, 1);
        assert_eq!(res.projection.post_baseline_eligible_opened, 1);
        assert_eq!(res.projection.pity_count, 1);

        // Non-zero actual_opened on BonusReveal must be rejected.
        let mut bad_bonus = bonus.clone();
        bad_bonus.opening_id = "op-bonus-bad".to_string();
        bad_bonus.actual_opened = 1;
        assert!(matches!(
            record_pack_opening(&mut conn, &bad_bonus),
            Err(LedgerError::InvalidInput { .. })
        ));
    }

    #[test]
    fn manual_baseline_and_atomic_snapshot_consistency() {
        let mut conn = mem_db();
        let e1 = mk_input(
            "steam-765611980099",
            "op-cal-1",
            "2026-12-30T00:00:01Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        record_pack_opening(&mut conn, &e1).unwrap();

        let snap = set_manual_baseline(
            &mut conn,
            "steam-765611980099",
            120,
            Some(PackBreakdown {
                level: 100,
                battle_pass: 20,
                ..Default::default()
            }),
        )
        .unwrap();
        assert!(snap.has_baseline);
        assert_eq!(snap.projection.baseline_pity_count, 120);
        assert_eq!(snap.projection.pity_count, 121);
        assert_eq!(snap.openings.len(), 1);

        // Reject inconsistent breakdown without mutating existing baseline.
        let bad = set_manual_baseline(
            &mut conn,
            "steam-765611980099",
            10,
            Some(PackBreakdown {
                level: 11,
                ..Default::default()
            }),
        );
        assert!(matches!(bad, Err(LedgerError::InvalidInput { .. })));
        let after = get_account_snapshot(&mut conn, "steam-765611980099").unwrap();
        assert_eq!(after.projection.pity_count, 121);
    }

    #[test]
    fn batch_commit_is_single_immediate_transaction_and_rolls_back_on_second_conflict() {
        let mut conn = mem_db();
        let existing = mk_input(
            "acct-batch",
            "op-conflict-2",
            "2026-12-30T01:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let init_res = record_pack_opening(&mut conn, &existing).unwrap();
        let version_before = init_res.projection.projection_version;
        let events_before = list_account_openings(&mut conn, "acct-batch").unwrap().len();
        assert_eq!(events_before, 1);

        let first_ok = mk_input(
            "acct-batch",
            "op-new-1",
            "2026-12-30T01:00:05Z",
            2,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let mut second_conflict = existing.clone();
        second_conflict.source = PackSource::Purchased; // different payload -> OpeningConflict

        let err = record_pack_openings_batch(&mut conn, &[first_ok.clone(), second_conflict]);
        assert!(matches!(err, Err(LedgerError::OpeningConflict { .. })));

        // Entire segment rolled back: neither op-new-1 nor any projection version bump persisted.
        let events_after_fail = list_account_openings(&mut conn, "acct-batch").unwrap();
        assert_eq!(events_after_fail.len(), events_before);
        assert!(!events_after_fail.iter().any(|e| e.opening_id == "op-new-1"));
        let proj_after_fail = get_account_projection(&mut conn, "acct-batch").unwrap();
        assert_eq!(proj_after_fail.projection_version, version_before);
        assert_eq!(proj_after_fail.pity_count, 1);

        // Retrying with a non-conflicting second item commits both atomically once.
        let second_ok = mk_input(
            "acct-batch",
            "op-new-2",
            "2026-12-30T01:00:09Z",
            3,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let (committed, proj_opt) =
            record_pack_openings_batch(&mut conn, &[first_ok, second_ok]).unwrap();
        assert_eq!(committed.len(), 2);
        let proj_after_retry = proj_opt.unwrap();
        assert_eq!(proj_after_retry.pity_count, 3);
        assert_eq!(
            list_account_openings(&mut conn, "acct-batch").unwrap().len(),
            3
        );
    }

    #[test]
    fn contract_fixture_on_disk_sqlite_reopen_correction_idempotency_and_same_second_order() {
        let db_path = std::env::temp_dir().join(format!(
            "apex_pack_ledger_contract_fixture_{}.sqlite3",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);

        // Phase 1: open on-disk SQLite, verify default rejection, account isolation,
        // opening_id dedup, red shard 3x50=150 reset, and same-second tie-breaking.
        {
            let mut conn = Connection::open(&db_path).expect("open temp sqlite");
            init_schema(&mut conn).expect("init schema");

            let bad_default = mk_input(
                "default",
                "op_000_reject",
                "2026-12-30T10:00:00.000Z",
                0,
                PackSource::Unknown,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            assert!(matches!(
                record_pack_opening(&mut conn, &bad_default),
                Err(LedgerError::InvalidAccount { .. })
            ));

            let op1 = mk_input(
                "acct_synth_a",
                "op_001",
                "2026-12-30T10:01:00.000Z",
                1,
                PackSource::Level,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            let r1 = record_pack_opening(&mut conn, &op1).unwrap();
            assert_eq!(r1.outcome, RecordOutcome::Inserted);
            assert_eq!(r1.projection.post_baseline_actual_opened, 1);

            // Exact replay is idempotent.
            let r1_dup = record_pack_opening(&mut conn, &op1).unwrap();
            assert_eq!(r1_dup.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(r1_dup.projection.projection_version, r1.projection.projection_version);

            // Same opening_id on another account is isolated.
            let mut op1_b = op1.clone();
            op1_b.account_id = "acct_synth_b".to_string();
            let r1_b = record_pack_opening(&mut conn, &op1_b).unwrap();
            assert_eq!(r1_b.outcome, RecordOutcome::Inserted);
            assert_eq!(r1_b.projection.post_baseline_actual_opened, 1);

            // Same-second tie-breaking: insert seq=2 before seq=1 at identical timestamp,
            // with seq=1 carrying 3x50=150 confirmed normal pack shards.
            let op_tie_later = mk_input(
                "acct_synth_a",
                "op_004_tie_later",
                "2026-12-30T10:03:00.000Z",
                2,
                PackSource::Purchased,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            record_pack_opening(&mut conn, &op_tie_later).unwrap();

            let mut op_tie_shards = mk_input(
                "acct_synth_a",
                "op_003_shards_earlier",
                "2026-12-30T10:03:00.000Z",
                1,
                PackSource::Purchased,
                PackKind::StandardApex,
                HeirloomRewardKind::ConfirmedNormalPackShards,
            );
            op_tie_shards.slots = vec![
                PackSlot {
                    slot_index: 0,
                    item_name: Some("Heirloom Shards x50".to_string()),
                    quantity: 50,
                    rarity: PackRarity::Heirloom,
                    kind: SlotItemKind::HeirloomShards,
                    confidence: 0.98,
                },
                PackSlot {
                    slot_index: 1,
                    item_name: Some("Heirloom Shards x50".to_string()),
                    quantity: 50,
                    rarity: PackRarity::Heirloom,
                    kind: SlotItemKind::HeirloomShards,
                    confidence: 0.98,
                },
                PackSlot {
                    slot_index: 2,
                    item_name: Some("Heirloom Shards x50".to_string()),
                    quantity: 50,
                    rarity: PackRarity::Heirloom,
                    kind: SlotItemKind::HeirloomShards,
                    confidence: 0.98,
                },
            ];
            let r_shards = record_pack_opening(&mut conn, &op_tie_shards).unwrap();
            assert_eq!(r_shards.projection.hits.len(), 1);
            // Order: op_001 (1) -> op_003_shards_earlier (2, resets) -> op_004_tie_later (pity=1)
            assert_eq!(r_shards.projection.hits[0].pack_number_in_cycle, 2);
            assert_eq!(r_shards.projection.pity_count, 1);

            // Low-confidence visual row -> downgraded to PendingReview, does not auto-count.
            let mut op_low = mk_input(
                "acct_synth_a",
                "op_006_pending",
                "2026-12-30T10:06:00.000Z",
                3,
                PackSource::Unknown,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            op_low.confidence = 0.55;
            let r_low = record_pack_opening(&mut conn, &op_low).unwrap();
            assert_eq!(r_low.event.status, OpeningStatus::PendingReview);
            assert_eq!(r_low.event.effective_counted, 0);
            assert_eq!(r_low.projection.pending_review_count, 1);
        }

        // Phase 2: close and reopen on-disk SQLite; verify checkpoint persistence,
        // post-restart idempotent replay, and correction idempotency / revision conflict.
        {
            let mut conn = Connection::open(&db_path).expect("reopen temp sqlite");
            let proj = get_account_projection(&mut conn, "acct_synth_a").unwrap();
            assert_eq!(proj.post_baseline_actual_opened, 3);
            assert_eq!(proj.pity_count, 1);
            assert_eq!(proj.pending_review_count, 1);
            assert_eq!(proj.cursor_last_opening_id.as_deref(), Some("op_006_pending"));

            // Replaying op_001 after restart is still idempotent.
            let op1 = mk_input(
                "acct_synth_a",
                "op_001",
                "2026-12-30T10:01:00.000Z",
                1,
                PackSource::Level,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            let replay = record_pack_opening(&mut conn, &op1).unwrap();
            assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);

            // Confirm pending op_006_pending (rev 1 -> 2), then reject stale revision 1.
            let (confirmed_ev, confirmed_proj) = correct_pack_opening(
                &mut conn,
                "acct_synth_a",
                "op_006_pending",
                &PackOpeningCorrection {
                    expected_revision: 1,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: Some(PackSource::Level),
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: Some(0.95),
                    status: Some(OpeningStatus::Confirmed),
                    evidence_summary: Some("human verified".to_string()),
                },
            )
            .unwrap();
            assert_eq!(confirmed_ev.revision, 2);
            assert_eq!(confirmed_ev.status, OpeningStatus::Confirmed);
            assert_eq!(confirmed_proj.pending_review_count, 0);
            assert_eq!(confirmed_proj.pity_count, 2);

            let stale = correct_pack_opening(
                &mut conn,
                "acct_synth_a",
                "op_006_pending",
                &PackOpeningCorrection {
                    expected_revision: 1,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: None,
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: None,
                    status: Some(OpeningStatus::Confirmed),
                    evidence_summary: None,
                },
            );
            assert!(matches!(stale, Err(LedgerError::RevisionConflict { .. })));

            // No-op correction at current revision 2 preserves pity_count & actual_opened.
            let (noop_ev, noop_proj) = correct_pack_opening(
                &mut conn,
                "acct_synth_a",
                "op_006_pending",
                &PackOpeningCorrection {
                    expected_revision: 2,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: Some(PackSource::Level),
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: Some(0.95),
                    status: Some(OpeningStatus::Confirmed),
                    evidence_summary: Some("human verified".to_string()),
                },
            )
            .unwrap();
            assert_eq!(noop_ev.revision, 3);
            assert_eq!(noop_proj.pity_count, 2);
            assert_eq!(noop_proj.post_baseline_actual_opened, 4);
        }

        let _ = std::fs::remove_file(&db_path);
    }

    #[test]
    fn timestamp_anomalies_reject_invalid_and_normalize_tz_and_fractional_seconds() {
        let mut conn = mem_db();
        for bad_ts in [
            "",
            "   ",
            "not-a-timestamp",
            "2026-12-30T10:00:00",
            "2026-02-30T10:00:00Z",
            "2026-13-01T10:00:00Z",
        ] {
            let bad = mk_input(
                "acct-ts",
                "op-bad-ts",
                bad_ts,
                1,
                PackSource::Level,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            assert!(matches!(
                record_pack_opening(&mut conn, &bad),
                Err(LedgerError::InvalidInput { .. })
            ));
        }

        // Timezone offset ordering: 18:00+08:00 == 10:00Z (earlier shard hit) vs 10:05Z (later normal pack).
        let later_utc = mk_input(
            "acct-ts",
            "op-later-utc",
            "2026-12-30T10:05:00Z",
            2,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        record_pack_opening(&mut conn, &later_utc).unwrap();

        let earlier_tz_hit = mk_input(
            "acct-ts",
            "op-earlier-tz-hit",
            "2026-12-30T18:00:00+08:00",
            1,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        let res = record_pack_opening(&mut conn, &earlier_tz_hit).unwrap();
        assert_eq!(res.event.opened_at_utc, "2026-12-30T10:00:00.000Z");
        assert_eq!(res.projection.hits.len(), 1);
        assert_eq!(res.projection.hits[0].pack_number_in_cycle, 1);
        assert_eq!(res.projection.pity_count, 1);

        // Equivalent RFC3339 representation replays idempotently without OpeningConflict.
        let mut same_instant_z = earlier_tz_hit.clone();
        same_instant_z.opened_at_utc = "2026-12-30T10:00:00Z".to_string();
        same_instant_z.linked_opening_id = Some("   ".to_string());
        let replay = record_pack_opening(&mut conn, &same_instant_z).unwrap();
        assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);

        // Fractional-second ordering: 10:06:00.500Z MUST sort AFTER 10:06:00Z.
        let frac_later = mk_input(
            "acct-ts",
            "op-frac-500ms",
            "2026-12-30T10:06:00.5Z",
            2,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let whole_earlier = mk_input(
            "acct-ts",
            "op-whole-000ms",
            "2026-12-30T10:06:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        record_pack_opening(&mut conn, &frac_later).unwrap();
        let frac_res = record_pack_opening(&mut conn, &whole_earlier).unwrap();
        assert_eq!(frac_res.event.opened_at_utc, "2026-12-30T10:06:00.000Z");
        assert_eq!(frac_res.projection.pity_count, 1);
    }

    #[test]
    fn restart_self_heals_desynced_projection_and_rejects_actual_opened_overflow() {
        let mut conn = mem_db();
        let mut overflow = mk_input(
            "acct-tx",
            "op-overflow",
            "2026-12-30T10:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        overflow.actual_opened = i64::MAX;
        assert!(matches!(
            record_pack_opening(&mut conn, &overflow),
            Err(LedgerError::InvalidInput { .. })
        ));

        let op1 = mk_input(
            "acct-tx",
            "op-tx-1",
            "2026-12-30T10:00:00Z",
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        let r1 = record_pack_opening(&mut conn, &op1).unwrap();
        assert_eq!(r1.projection.pity_count, 1);

        // Simulate stale/desynced projection row after abnormal recovery.
        conn.execute(
            "UPDATE pack_ledger_projections SET pity_count = 0, cursor_last_opening_id = 'stale-id' WHERE account_id = 'acct-tx'",
            [],
        )
        .unwrap();
        let healed = get_account_snapshot(&mut conn, "acct-tx").unwrap();
        assert_eq!(healed.projection.pity_count, 1);
        assert_eq!(
            healed.projection.cursor_last_opening_id.as_deref(),
            Some("op-tx-1")
        );
    }

    #[test]
    fn p1_old_projection_replays_middle_order_even_with_unchanged_cursor() {
        let mut conn = mem_db();
        let acct = "acct-order";
        let mut hit = mk_input(
            acct, "hit", "2026-12-30T18:00:00Z", 2, PackSource::Level,
            PackKind::StandardApex, HeirloomRewardKind::ConfirmedNormalPackShards,
        );
        let normal = mk_input(
            acct, "normal", "2026-12-30T11:00:00Z", 1, PackSource::Level,
            PackKind::StandardApex, HeirloomRewardKind::None,
        );
        let last = mk_input(
            acct, "last", "2026-12-30T20:00:00Z", 3, PackSource::Level,
            PackKind::StandardApex, HeirloomRewardKind::None,
        );
        record_pack_opening(&mut conn, &normal).unwrap();
        record_pack_opening(&mut conn, &hit).unwrap();
        let old = record_pack_opening(&mut conn, &last).unwrap().projection;
        assert_eq!(old.pity_count, 1);
        assert_eq!(old.hits[0].pack_number_in_cycle, 2);
        // Recreate the old raw-text order and unversioned cache, including its original hash.
        hit.opened_at_utc = "2026-12-30T18:00:00.123100+08:00".into();
        let hash = compute_payload_hash(
            &hit.session_id, hit.sequence_in_session, &hit.opened_at_utc, hit.monotonic_ms,
            hit.signal_kind, hit.source, hit.pack_kind, hit.actual_opened, hit.heirloom_reward,
            None, &hit.audio_anchor_ids, &hit.slots, hit.confidence, hit.status,
            &hit.rule_version, &hit.evidence_summary,
        ).unwrap();
        conn.execute(
            "UPDATE pack_opening_events SET opened_at_utc = ?1, payload_hash = ?2
             WHERE account_id = ?3 AND opening_id = 'hit'",
            params![hit.opened_at_utc, hash, acct],
        ).unwrap();
        conn.execute_batch("DROP TABLE IF EXISTS pack_ledger_replay_versions").unwrap();
        init_schema(&mut conn).unwrap();
        let repaired = get_account_projection(&mut conn, acct).unwrap();
        assert_eq!(repaired.cursor_last_event_id, old.cursor_last_event_id);
        assert_eq!(repaired.projection_version, old.projection_version + 1);
        assert_eq!(repaired.pity_count, 2);
        assert_eq!(repaired.hits[0].pack_number_in_cycle, 1);
        let snapshot = get_account_snapshot(&mut conn, acct).unwrap();
        assert_eq!(snapshot.projection, repaired);
        assert_eq!(snapshot.openings[0].opening_id, "hit");
        assert_eq!(snapshot.openings[0].opened_at_utc, hit.opened_at_utc);
        assert_eq!(snapshot.openings[0].payload_hash, hash);
        assert_eq!(snapshot.openings[0].hit_pack_number, Some(1));
        let replay = record_pack_opening(&mut conn, &hit).unwrap();
        assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);
        assert_eq!(replay.projection, repaired);
        let mut equivalent = hit.clone();
        equivalent.opened_at_utc = "2026-12-30T10:00:00.1231Z".into();
        let replay = record_pack_opening(&mut conn, &equivalent).unwrap();
        assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);
        assert_eq!(replay.event.payload_hash, hash);
        equivalent.opened_at_utc = "2026-12-30T10:00:00.1239Z".into();
        assert!(matches!(
            record_pack_opening(&mut conn, &equivalent),
            Err(LedgerError::OpeningConflict { .. })
        ));
        conn.execute("DELETE FROM pack_ledger_replay_versions WHERE account_id = ?1", params![acct]).unwrap();
        let refreshed = get_account_snapshot(&mut conn, acct).unwrap();
        assert_eq!(refreshed.projection.projection_version, repaired.projection_version + 1);
        assert_eq!(refreshed.openings, snapshot.openings);
        assert_eq!(refreshed.projection.hits, repaired.hits);
        assert_eq!(refreshed.projection.pity_count, repaired.pity_count);
        let patch = PackOpeningCorrection {
            expected_revision: 1, opened_at_utc: None, sequence_in_session: None,
            source: None, pack_kind: None, actual_opened: None, heirloom_reward: None,
            slots: None, confidence: None, status: None, evidence_summary: Some("reviewed".into()),
        };
        let (corrected, _) = correct_pack_opening(&mut conn, acct, "hit", &patch).unwrap();
        assert_eq!(corrected.opened_at_utc, hit.opened_at_utc);
    }

    #[test]
    fn p1_fractional_instants_conflict_and_order_before_sequence() {
        let mut conn = mem_db();
        let first = mk_input(
            "acct-fraction", "first", "2026-12-30T10:00:00.1231Z", 2, PackSource::Level,
            PackKind::StandardApex, HeirloomRewardKind::None,
        );
        record_pack_opening(&mut conn, &first).unwrap();
        let mut other = first.clone();
        other.opened_at_utc = "2026-12-30T10:00:00.1239Z".into();
        assert!(matches!(record_pack_opening(&mut conn, &other), Err(LedgerError::OpeningConflict { .. })));
        other.opened_at_utc = "2026-12-30T18:00:00.123100000+08:00".into();
        let replay = record_pack_opening(&mut conn, &other).unwrap();
        assert_eq!(replay.outcome, RecordOutcome::IdempotentReplay);
        assert_eq!(replay.event.opened_at_utc, first.opened_at_utc);
        other.opening_id = "earlier".into();
        other.opened_at_utc = "2026-12-30T10:00:00.123Z".into();
        other.sequence_in_session = 3;
        record_pack_opening(&mut conn, &other).unwrap();
        let rows = list_account_openings(&mut conn, &first.account_id).unwrap();
        assert_eq!(rows[0].opening_id, "earlier");
        assert!(normalize_opened_at_utc("2026-12-30T10:00:00.1234567891Z").is_err());
    }

    #[test]
    fn p1_baseline_and_replay_limits_roll_back_without_negative_counts() {
        let mut conn = mem_db();
        let acct = "acct-limit";
        let mut input = mk_input(
            acct, "first", "2026-12-30T10:00:00Z", 1, PackSource::Level,
            PackKind::StandardApex, HeirloomRewardKind::None,
        );
        let mut legacy = LegacyHeirloomState {
            count: i64::MAX, breakdown: PackBreakdown::default(), hits: vec![], logs: vec![],
        };
        assert!(matches!(import_legacy_baseline(&mut conn, acct, &legacy), Err(LedgerError::InvalidInput { .. })));
        legacy.count = 0;
        legacy.breakdown.level = i64::MAX;
        legacy.breakdown.event = 1;
        assert!(matches!(set_manual_baseline(&mut conn, acct, 1, Some(legacy.breakdown.clone())), Err(LedgerError::InvalidInput { .. })));
        assert!(matches!(import_legacy_baseline(&mut conn, acct, &legacy), Err(LedgerError::InvalidInput { .. })));
        assert!(!get_account_snapshot(&mut conn, acct).unwrap().has_baseline);
        for (count, level, reward) in [
            (9_007_199_254_740_991, 0, HeirloomRewardKind::None),
            (0, 9_007_199_254_740_991, HeirloomRewardKind::None),
            (9_007_199_254_740_991, 0, HeirloomRewardKind::ConfirmedNormalPackShards),
        ] {
            let mut db = mem_db();
            legacy.count = count;
            legacy.breakdown = PackBreakdown { level, ..Default::default() };
            import_legacy_baseline(&mut db, acct, &legacy).unwrap();
            input.heirloom_reward = reward;
            let before = get_account_snapshot(&mut db, acct).unwrap();
            assert!(matches!(record_pack_opening(&mut db, &input), Err(LedgerError::InvalidInput { .. })));
            assert_eq!(get_account_snapshot(&mut db, acct).unwrap(), before);
            let mut pending = input.clone();
            pending.status = OpeningStatus::PendingReview;
            assert!(record_pack_openings_batch(&mut db, &[pending.clone(), input.clone()]).is_err());
            assert_eq!(get_account_snapshot(&mut db, acct).unwrap(), before);
            record_pack_opening(&mut db, &pending).unwrap();
            let before = get_account_snapshot(&mut db, acct).unwrap();
            let patch = PackOpeningCorrection {
                expected_revision: 1, opened_at_utc: None, sequence_in_session: None,
                source: None, pack_kind: None, actual_opened: None, heirloom_reward: None,
                slots: None, confidence: None, status: Some(OpeningStatus::Confirmed), evidence_summary: None,
            };
            assert!(correct_pack_opening(&mut db, acct, "first", &patch).is_err());
            assert_eq!(get_account_snapshot(&mut db, acct).unwrap(), before);
        }
        record_pack_opening(&mut conn, &input).unwrap();
        let before = get_account_snapshot(&mut conn, acct).unwrap();
        assert!(import_legacy_baseline(&mut conn, acct, &legacy).is_err());
        assert_eq!(get_account_snapshot(&mut conn, acct).unwrap(), before);
        conn.execute("UPDATE pack_opening_events SET actual_opened = ?1", params![i64::MAX]).unwrap();
        conn.execute("DELETE FROM pack_ledger_projections", []).unwrap();
        assert!(matches!(get_account_snapshot(&mut conn, acct), Err(LedgerError::InvalidInput { .. })));
    }

    #[test]
    fn legacy_10th_candidate_sqlite_fixture_replay_conflict_correction_and_ordering() {
        let db_path = std::env::temp_dir().join(format!(
            "apex_pack_ledger_legacy_compat_{}.sqlite3",
            std::process::id()
        ));
        let _ = std::fs::remove_file(&db_path);

        let acct = "acct-legacy-v10";
        let legacy_z_ts = "2026-12-30T10:00:00Z";
        let legacy_tz_ts = "2026-12-30T18:05:00+08:00"; // == 2026-12-30T10:05:00.000Z
        let legacy_non_rfc_ts = "2026-12-30 09:50:00";

        let mut legacy_z_in = mk_input(
            acct,
            "op-legacy-z",
            legacy_z_ts,
            1,
            PackSource::Level,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );
        legacy_z_in.linked_opening_id = Some("   ".to_string());

        let legacy_tz_in = mk_input(
            acct,
            "op-legacy-tz",
            legacy_tz_ts,
            2,
            PackSource::Purchased,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );

        let legacy_non_rfc_in = mk_input(
            acct,
            "op-legacy-non-rfc",
            legacy_non_rfc_ts,
            0,
            PackSource::BattlePass,
            PackKind::StandardApex,
            HeirloomRewardKind::None,
        );

        // Exact 10th-candidate legacy hashes (raw opened_at_utc.trim(), linked_opening_id.map(str::trim)).
        let legacy_z_hash = compute_payload_hash(
            legacy_z_in.session_id.trim(),
            legacy_z_in.sequence_in_session,
            legacy_z_ts,
            legacy_z_in.monotonic_ms,
            legacy_z_in.signal_kind,
            legacy_z_in.source,
            legacy_z_in.pack_kind,
            legacy_z_in.actual_opened,
            legacy_z_in.heirloom_reward,
            Some(""), // 10th-candidate trimmed "   " -> Some("")
            &legacy_z_in.audio_anchor_ids,
            &legacy_z_in.slots,
            legacy_z_in.confidence,
            OpeningStatus::Confirmed,
            DEFAULT_RULE_VERSION,
            legacy_z_in.evidence_summary.trim(),
        )
        .unwrap();
        let legacy_tz_hash = compute_payload_hash(
            legacy_tz_in.session_id.trim(),
            legacy_tz_in.sequence_in_session,
            legacy_tz_ts,
            legacy_tz_in.monotonic_ms,
            legacy_tz_in.signal_kind,
            legacy_tz_in.source,
            legacy_tz_in.pack_kind,
            legacy_tz_in.actual_opened,
            legacy_tz_in.heirloom_reward,
            None,
            &legacy_tz_in.audio_anchor_ids,
            &legacy_tz_in.slots,
            legacy_tz_in.confidence,
            OpeningStatus::Confirmed,
            DEFAULT_RULE_VERSION,
            legacy_tz_in.evidence_summary.trim(),
        )
        .unwrap();
        let legacy_non_rfc_hash = compute_payload_hash(
            legacy_non_rfc_in.session_id.trim(),
            legacy_non_rfc_in.sequence_in_session,
            legacy_non_rfc_ts,
            legacy_non_rfc_in.monotonic_ms,
            legacy_non_rfc_in.signal_kind,
            legacy_non_rfc_in.source,
            legacy_non_rfc_in.pack_kind,
            legacy_non_rfc_in.actual_opened,
            legacy_non_rfc_in.heirloom_reward,
            None,
            &legacy_non_rfc_in.audio_anchor_ids,
            &legacy_non_rfc_in.slots,
            legacy_non_rfc_in.confidence,
            OpeningStatus::Confirmed,
            DEFAULT_RULE_VERSION,
            legacy_non_rfc_in.evidence_summary.trim(),
        )
        .unwrap();

        // Phase 1: create on-disk 10th-candidate SQLite fixture with real schema & legacy rows, then close.
        {
            let mut conn = Connection::open(&db_path).expect("open legacy fixture db");
            init_schema(&mut conn).expect("init schema");
            let tx = conn
                .transaction_with_behavior(TransactionBehavior::Immediate)
                .unwrap();
            let insert_legacy = |ev: &PackOpeningInput,
                                 raw_ts: &str,
                                 raw_linked: Option<&str>,
                                 hash: &str| {
                tx.execute(
                    "INSERT INTO pack_opening_events (
                        account_id, opening_id, session_id, sequence_in_session, opened_at_utc, monotonic_ms,
                        signal_kind, source, pack_kind, actual_opened, effective_counted, heirloom_reward,
                        linked_opening_id, audio_anchors_json, slots_json, confidence, status, rule_version,
                        evidence_summary, payload_hash, revision, created_at_utc, updated_at_utc
                    ) VALUES (
                        ?1, ?2, ?3, ?4, ?5, ?6,
                        ?7, ?8, ?9, ?10, 1, ?11,
                        ?12, ?13, ?14, ?15, ?16, ?17,
                        ?18, ?19, 1, ?20, ?20
                    )",
                    params![
                        ev.account_id,
                        ev.opening_id,
                        ev.session_id.trim(),
                        ev.sequence_in_session,
                        raw_ts,
                        ev.monotonic_ms,
                        ev.signal_kind.as_str(),
                        ev.source.as_str(),
                        ev.pack_kind.as_str(),
                        ev.actual_opened,
                        ev.heirloom_reward.as_str(),
                        raw_linked,
                        serde_json::to_string(&ev.audio_anchor_ids).unwrap(),
                        serde_json::to_string(&ev.slots).unwrap(),
                        ev.confidence as f64,
                        ev.status.as_str(),
                        DEFAULT_RULE_VERSION,
                        ev.evidence_summary.trim(),
                        hash,
                        "2026-12-30T10:10:00Z",
                    ],
                )
                .unwrap();
            };
            insert_legacy(&legacy_z_in, legacy_z_ts, Some(""), &legacy_z_hash);
            insert_legacy(&legacy_tz_in, legacy_tz_ts, None, &legacy_tz_hash);
            insert_legacy(&legacy_non_rfc_in, legacy_non_rfc_ts, None, &legacy_non_rfc_hash);
            let _ = replay_and_persist_projection_in_tx(&tx, acct).unwrap();
            tx.commit().unwrap();
        }

        // Phase 2: reopen DB and verify all legacy compatibility invariants.
        {
            let mut conn = Connection::open(&db_path).expect("reopen legacy fixture db");
            let row_count = |c: &Connection| -> i64 {
                c.query_row(
                    "SELECT COUNT(*) FROM pack_opening_events WHERE account_id = ?1",
                    params![acct],
                    |r| r.get(0),
                )
                .unwrap()
            };
            let raw_row_meta = |c: &Connection, oid: &str| -> (String, String, Option<String>) {
                c.query_row(
                    "SELECT opened_at_utc, payload_hash, linked_opening_id FROM pack_opening_events WHERE account_id = ?1 AND opening_id = ?2",
                    params![acct, oid],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .unwrap()
            };

            let before_proj = get_account_projection(&mut conn, acct).unwrap();
            assert_eq!(before_proj.pity_count, 3);
            assert_eq!(before_proj.post_baseline_actual_opened, 3);
            let before_version = before_proj.projection_version;
            assert_eq!(row_count(&conn), 3);

            // 1. Raw-text replay of legacy Z row (including legacy whitespace linked_opening_id).
            let r_raw = record_pack_opening(&mut conn, &legacy_z_in).unwrap();
            assert_eq!(r_raw.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(r_raw.event.opened_at_utc, legacy_z_ts);
            assert_eq!(r_raw.event.payload_hash, legacy_z_hash);
            assert_eq!(r_raw.projection.pity_count, 3);
            assert_eq!(r_raw.projection.projection_version, before_version);
            assert_eq!(row_count(&conn), 3);
            assert_eq!(
                raw_row_meta(&conn, "op-legacy-z"),
                (legacy_z_ts.to_string(), legacy_z_hash.clone(), Some(String::new()))
            );

            // 2. Equivalent timezone & fractional-second replay of legacy Z and +08:00 rows.
            let mut equiv_tz = legacy_z_in.clone();
            equiv_tz.opened_at_utc = "2026-12-30T18:00:00+08:00".to_string();
            equiv_tz.linked_opening_id = None;
            let r_equiv_tz = record_pack_opening(&mut conn, &equiv_tz).unwrap();
            assert_eq!(r_equiv_tz.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(r_equiv_tz.event.opened_at_utc, legacy_z_ts);
            assert_eq!(r_equiv_tz.event.payload_hash, legacy_z_hash);
            assert_eq!(r_equiv_tz.projection.projection_version, before_version);

            let mut equiv_frac = legacy_tz_in.clone();
            equiv_frac.opened_at_utc = "2026-12-30T10:05:00.000Z".to_string();
            let r_equiv_frac = record_pack_opening(&mut conn, &equiv_frac).unwrap();
            assert_eq!(r_equiv_frac.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(r_equiv_frac.event.opened_at_utc, legacy_tz_ts);
            assert_eq!(r_equiv_frac.event.payload_hash, legacy_tz_hash);
            assert_eq!(r_equiv_frac.projection.projection_version, before_version);
            assert_eq!(
                raw_row_meta(&conn, "op-legacy-tz"),
                (legacy_tz_ts.to_string(), legacy_tz_hash.clone(), None)
            );

            // 3. True different-payload conflict MUST return OpeningConflict without mutating row.
            let mut conflict_src = equiv_tz.clone();
            conflict_src.source = PackSource::Event;
            assert!(matches!(
                record_pack_opening(&mut conn, &conflict_src),
                Err(LedgerError::OpeningConflict {
                    existing_revision: 1,
                    ..
                })
            ));
            let mut conflict_ts = legacy_tz_in.clone();
            conflict_ts.opened_at_utc = "2026-12-30T10:05:01Z".to_string();
            assert!(matches!(
                record_pack_opening(&mut conn, &conflict_ts),
                Err(LedgerError::OpeningConflict {
                    existing_revision: 1,
                    ..
                })
            ));
            assert_eq!(row_count(&conn), 3);
            assert_eq!(get_account_projection(&mut conn, acct).unwrap().pity_count, 3);

            // 4. Field validation MUST NOT be bypassed by replay/hash lookup.
            let mut bad_bound = legacy_z_in.clone();
            bad_bound.actual_opened = MAX_ACTUAL_OPENED_PER_EVENT + 1;
            assert!(matches!(
                record_pack_opening(&mut conn, &bad_bound),
                Err(LedgerError::InvalidInput { .. })
            ));
            let mut bad_audio = legacy_z_in.clone();
            bad_audio.signal_kind = InputSignalKind::AudioOnly;
            assert!(matches!(
                record_pack_opening(&mut conn, &bad_audio),
                Err(LedgerError::AudioOnlyCannotCount { .. })
            ));

            // 5. Legacy non-strict-RFC3339 row: exact raw replay allowed without mutation,
            //    different payload returns OpeningConflict, new non-RFC3339 write rejected.
            let r_non_rfc = record_pack_opening(&mut conn, &legacy_non_rfc_in).unwrap();
            assert_eq!(r_non_rfc.outcome, RecordOutcome::IdempotentReplay);
            assert_eq!(r_non_rfc.event.opened_at_utc, legacy_non_rfc_ts);
            assert_eq!(r_non_rfc.event.payload_hash, legacy_non_rfc_hash);
            assert_eq!(r_non_rfc.projection.projection_version, before_version);
            assert_eq!(
                raw_row_meta(&conn, "op-legacy-non-rfc"),
                (legacy_non_rfc_ts.to_string(), legacy_non_rfc_hash.clone(), None)
            );

            let mut non_rfc_conflict = legacy_non_rfc_in.clone();
            non_rfc_conflict.source = PackSource::Purchased;
            assert!(matches!(
                record_pack_opening(&mut conn, &non_rfc_conflict),
                Err(LedgerError::OpeningConflict {
                    existing_revision: 1,
                    ..
                })
            ));

            let new_non_rfc = mk_input(
                acct,
                "op-new-non-rfc-reject",
                "2026-12-30 09:55:00",
                5,
                PackSource::Level,
                PackKind::StandardApex,
                HeirloomRewardKind::None,
            );
            assert!(matches!(
                record_pack_opening(&mut conn, &new_non_rfc),
                Err(LedgerError::InvalidInput { .. })
            ));
            assert_eq!(row_count(&conn), 3);

            // 6. Cross-timezone & same-instant sequence ordering with mixed legacy + normalized rows:
            //    Insert normalized shard hit at 10:05:00.000Z seq=1 (same instant as legacy_tz 18:05:00+08:00 seq=2).
            let new_same_instant_shards = mk_input(
                acct,
                "op-new-shards-seq1",
                "2026-12-30T10:05:00.000Z",
                1,
                PackSource::Purchased,
                PackKind::StandardApex,
                HeirloomRewardKind::ConfirmedNormalPackShards,
            );
            let r_order = record_pack_opening(&mut conn, &new_same_instant_shards).unwrap();
            assert_eq!(r_order.outcome, RecordOutcome::Inserted);
            assert_eq!(row_count(&conn), 4);
            let ordered_ids: Vec<String> = list_account_openings(&mut conn, acct)
                .unwrap()
                .into_iter()
                .map(|e| e.opening_id)
                .collect();
            assert_eq!(
                ordered_ids,
                vec![
                    "op-legacy-non-rfc".to_string(),
                    "op-legacy-z".to_string(),
                    "op-new-shards-seq1".to_string(),
                    "op-legacy-tz".to_string(),
                ]
            );
            // non-rfc(1) -> legacy-z(2) -> new-shards(3, resets pity) -> legacy-tz(pity=1)
            assert_eq!(r_order.projection.hits.len(), 1);
            assert_eq!(r_order.projection.hits[0].pack_number_in_cycle, 3);
            assert_eq!(r_order.projection.pity_count, 1);

            // 7. Explicit correction works on both legacy RFC3339 and legacy non-RFC3339 rows.
            let (corr_z, proj_z) = correct_pack_opening(
                &mut conn,
                acct,
                "op-legacy-z",
                &PackOpeningCorrection {
                    expected_revision: 1,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: None,
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: None,
                    status: Some(OpeningStatus::Rejected),
                    evidence_summary: Some("explicitly rejected legacy row".to_string()),
                },
            )
            .unwrap();
            assert_eq!(corr_z.revision, 2);
            assert_eq!(corr_z.opened_at_utc, legacy_z_ts);
            assert_eq!(corr_z.status, OpeningStatus::Rejected);
            assert_eq!(proj_z.hits[0].pack_number_in_cycle, 2);
            assert_eq!(proj_z.pity_count, 1);

            let (corr_non_rfc, _) = correct_pack_opening(
                &mut conn,
                acct,
                "op-legacy-non-rfc",
                &PackOpeningCorrection {
                    expected_revision: 1,
                    opened_at_utc: None,
                    sequence_in_session: None,
                    source: Some(PackSource::Purchased),
                    pack_kind: None,
                    actual_opened: None,
                    heirloom_reward: None,
                    slots: None,
                    confidence: None,
                    status: None,
                    evidence_summary: Some("corrected legacy non-rfc source".to_string()),
                },
            )
            .unwrap();
            assert_eq!(corr_non_rfc.revision, 2);
            assert_eq!(corr_non_rfc.opened_at_utc, legacy_non_rfc_ts);
            assert_eq!(corr_non_rfc.source, PackSource::Purchased);
        }

        let _ = std::fs::remove_file(&db_path);
    }
}
