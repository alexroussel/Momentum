//! Timer state machine (ADR-002).
//!
//! * Pure: every transition is `apply(command, now)` or `tick(now)` and returns [`Effect`]s; no I/O,
//!   no clock reads. The app drives it from a deadline loop and persists it after every change.
//! * Absolute timestamps only (unix epoch milliseconds). Elapsed time is always derived from
//!   `started_at` and pause intervals, so sleep, clock changes and restarts don't drift.
//! * `FocusOvertime` / `BreakOvertime` are entered by `tick` once the planned time is reached.

use crate::{Mood, SessionKind, SessionResult};
use serde::{Deserialize, Serialize};
use uuid::Uuid;

pub type Millis = i64;

const SEC: Millis = 1_000;
const MIN: Millis = 60 * SEC;
/// How long an abandoned session can be restored.
pub const UNDO_WINDOW_MS: Millis = 5 * SEC;
/// Upper bound for a planned focus (dial: 3 laps) and break.
pub const MAX_FOCUS_MS: Millis = 180 * MIN;
pub const MAX_BREAK_MS: Millis = 60 * MIN;

// ---------------------------------------------------------------------------------------------
// Configuration
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase", default)]
pub struct TimerConfig {
    pub focus_default_sec: u32,
    pub break_default_sec: u32,
    pub long_break_sec: u32,
    /// A long break replaces the regular one after every N validated focus sessions (0 = never).
    pub long_break_every: u32,
    /// Breathing cycles before focus (0 = disabled). One cycle = inhale 4 s + exhale 4 s.
    pub breathing_cycles: u32,
    /// Seconds before the reflection is validated automatically (0 = never).
    pub reflection_auto_validate_sec: u32,
    pub auto_start_break: bool,
    /// Discreet presence chime every N seconds of focus (0 = off).
    pub presence_interval_sec: u32,
    /// Warning N seconds before the planned end (0 = off).
    pub warn_before_end_sec: u32,
    /// "Went too long" alert N seconds into overtime, repeated with the same period (0 = off).
    pub too_long_after_sec: u32,
    pub daily_goal: u32,
}

impl Default for TimerConfig {
    fn default() -> Self {
        Self {
            focus_default_sec: 25 * 60,
            break_default_sec: 5 * 60,
            long_break_sec: 15 * 60,
            long_break_every: 4,
            breathing_cycles: 1,
            reflection_auto_validate_sec: 60,
            auto_start_break: false,
            presence_interval_sec: 10 * 60,
            warn_before_end_sec: 2 * 60,
            too_long_after_sec: 10 * 60,
            daily_goal: 8,
        }
    }
}

pub const BREATH_CYCLE_MS: Millis = 8 * SEC;

// ---------------------------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub enum Phase {
    Idle,
    Breathing,
    Focus,
    FocusOvertime,
    Paused,
    Reflection,
    Break,
    BreakOvertime,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct Interval {
    pub start: Millis,
    pub end: Option<Millis>,
}

/// The session currently being timed (focus or break).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Run {
    pub id: Uuid,
    pub kind: SessionKind,
    pub intent: String,
    pub category_id: Option<String>,
    pub source_task_ref: Option<String>,
    pub planned_ms: Millis,
    /// When timing starts (after breathing; may be in the future while breathing).
    pub started_at: Millis,
    pub breathing_started_at: Option<Millis>,
    pub pauses: Vec<Interval>,
    /// Elapsed time observed at the previous tick, used to fire each reminder once.
    #[serde(default)]
    pub last_elapsed_ms: Millis,
    #[serde(default)]
    pub too_long_alerts: u32,
}

impl Run {
    pub fn paused_ms(&self, now: Millis) -> Millis {
        self.pauses
            .iter()
            .map(|p| (p.end.unwrap_or(now) - p.start).max(0))
            .sum()
    }

    pub fn is_paused(&self) -> bool {
        self.pauses.last().is_some_and(|p| p.end.is_none())
    }

    /// Timed duration so far (never negative, frozen while paused).
    pub fn elapsed_ms(&self, now: Millis) -> Millis {
        (now - self.started_at - self.paused_ms(now)).max(0)
    }

    pub fn overtime_ms(&self, now: Millis) -> Millis {
        (self.elapsed_ms(now) - self.planned_ms).max(0)
    }

    fn close_pause(&mut self, now: Millis) {
        if let Some(p) = self.pauses.last_mut() {
            if p.end.is_none() {
                p.end = Some(now);
            }
        }
    }
}

/// A finished focus session waiting for the user's reflection.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PendingReflection {
    pub run: Run,
    pub ended_at: Millis,
    pub reflection_started_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Undo {
    pub previous: Box<Timer>,
    pub abandoned: SessionRecord,
    pub expires_at: Millis,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Timer {
    pub phase: Phase,
    /// Phase to return to when resuming from `Paused`.
    pub paused_from: Option<Phase>,
    pub run: Option<Run>,
    pub reflection: Option<PendingReflection>,
    /// Validated focus sessions since the last long break.
    pub focus_streak: u32,
    pub undo: Option<Undo>,
}

impl Default for Timer {
    fn default() -> Self {
        Self {
            phase: Phase::Idle,
            paused_from: None,
            run: None,
            reflection: None,
            focus_streak: 0,
            undo: None,
        }
    }
}

// ---------------------------------------------------------------------------------------------
// Commands, effects, records
// ---------------------------------------------------------------------------------------------

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct StartRequest {
    pub kind: SessionKind,
    pub intent: String,
    pub category_id: Option<String>,
    pub planned_sec: u32,
    pub source_task_ref: Option<String>,
}

#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct ReflectionInput {
    pub mood: Option<Mood>,
    pub notes_md: String,
    pub intent: Option<String>,
    pub category_id: Option<String>,
    /// `None` = use `TimerConfig::auto_start_break`.
    pub start_break: Option<bool>,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(
    tag = "type",
    rename_all = "camelCase",
    rename_all_fields = "camelCase"
)]
pub enum Command {
    Start(StartRequest),
    SkipBreathing,
    Pause,
    Resume,
    /// Change the planned duration of the running session (dial scrubbing).
    SetPlanned {
        planned_sec: u32,
    },
    /// End the focus session and go to the reflection.
    Finish,
    /// Stop the focus session without keeping it (undoable for 5 s).
    Abandon,
    Undo,
    /// From a running focus: record it as-is and start a break. From reflection: validate first.
    StartBreak,
    Validate(ReflectionInput),
    /// End the break (or break overtime) and go back to idle.
    EndBreak,
}

/// Events published on the app's bus (names match the automation events).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "snake_case")]
pub enum TimerEvent {
    BreathingStart,
    SessionStart,
    SessionPause,
    SessionUnpause,
    /// Planned focus time reached: overtime begins.
    SessionPlannedReached,
    SessionWentTooLong,
    SessionEnd,
    BreakStart,
    BreakPlannedReached,
    BreakWentTooLong,
    BreakEnd,
    StopWorking,
    PresenceChime,
    PreEndWarning,
    ReflectionStart,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub enum Effect {
    Event(TimerEvent),
    /// Persist a finished session.
    Record(SessionRecord),
}

/// A session ready to be stored.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SessionRecord {
    pub id: Uuid,
    pub kind: SessionKind,
    pub result: SessionResult,
    pub intent: String,
    pub category_id: Option<String>,
    pub source_task_ref: Option<String>,
    pub planned_sec: i64,
    pub started_at: Millis,
    pub ended_at: Millis,
    pub focus_sec: i64,
    pub pause_sec: i64,
    pub overtime_sec: i64,
    pub mood: Option<Mood>,
    pub notes_md: String,
    pub pauses: Vec<Interval>,
}

#[derive(Debug, Clone, PartialEq, Eq, thiserror::Error)]
pub enum TimerError {
    #[error("command {command} is not allowed in phase {phase:?}")]
    InvalidTransition { command: &'static str, phase: Phase },
    #[error("invalid duration")]
    InvalidDuration,
}

/// How a focus session ended, from the share of the planned time actually focused.
/// `fullFocus` = planned time reached, `partialFocus` = at least half, `endEarly` = less.
pub fn classify_focus(elapsed_ms: Millis, planned_ms: Millis) -> SessionResult {
    if elapsed_ms >= planned_ms {
        SessionResult::FullFocus
    } else if elapsed_ms * 2 >= planned_ms {
        SessionResult::PartialFocus
    } else {
        SessionResult::EndEarly
    }
}

fn out_of_overtime(p: Phase) -> Phase {
    match p {
        Phase::FocusOvertime => Phase::Focus,
        Phase::BreakOvertime => Phase::Break,
        p => p,
    }
}

fn record_of(run: &Run, ended_at: Millis, result: SessionResult) -> SessionRecord {
    let mut pauses = run.pauses.clone();
    if let Some(p) = pauses.last_mut() {
        if p.end.is_none() {
            p.end = Some(ended_at);
        }
    }
    let started_at = run.started_at.min(ended_at);
    SessionRecord {
        id: run.id,
        kind: run.kind,
        result,
        intent: run.intent.clone(),
        category_id: run.category_id.clone(),
        source_task_ref: run.source_task_ref.clone(),
        planned_sec: run.planned_ms / SEC,
        started_at,
        ended_at,
        focus_sec: run.elapsed_ms(ended_at) / SEC,
        pause_sec: run.paused_ms(ended_at) / SEC,
        overtime_sec: run.overtime_ms(ended_at) / SEC,
        mood: None,
        notes_md: String::new(),
        pauses,
    }
}

// ---------------------------------------------------------------------------------------------
// Transitions
// ---------------------------------------------------------------------------------------------

impl Timer {
    fn invalid(&self, command: &'static str) -> TimerError {
        TimerError::InvalidTransition {
            command,
            phase: self.phase,
        }
    }

    /// The phase that is "underneath" a pause.
    pub fn effective_phase(&self) -> Phase {
        match self.phase {
            Phase::Paused => self.paused_from.unwrap_or(Phase::Focus),
            p => p,
        }
    }

    fn is_focus_running(&self) -> bool {
        matches!(
            self.effective_phase(),
            Phase::Breathing | Phase::Focus | Phase::FocusOvertime
        )
    }

    fn is_break_running(&self) -> bool {
        matches!(self.effective_phase(), Phase::Break | Phase::BreakOvertime)
    }

    /// Kind of the next break: long after every `long_break_every` validated focus sessions.
    pub fn next_break_kind(&self, cfg: &TimerConfig) -> SessionKind {
        if cfg.long_break_every > 0 && self.focus_streak >= cfg.long_break_every {
            SessionKind::LongBreak
        } else {
            SessionKind::Break
        }
    }

    pub fn apply(
        &mut self,
        command: Command,
        now: Millis,
        cfg: &TimerConfig,
    ) -> Result<Vec<Effect>, TimerError> {
        // Any new action except Undo confirms a pending abandon. A rejected command leaves the
        // timer untouched (including the pending undo).
        let before = self.clone();
        let mut effects = Vec::new();
        if !matches!(command, Command::Undo) {
            effects.extend(self.commit_undo());
        }
        let result = match command {
            Command::Start(req) => self.start(req, now, cfg),
            Command::SkipBreathing => self.skip_breathing(now),
            Command::Pause => self.pause(now),
            Command::Resume => self.resume(now),
            Command::SetPlanned { planned_sec } => self.set_planned(planned_sec, now),
            Command::Finish => self.finish(now),
            Command::Abandon => self.abandon(now),
            Command::Undo => self.undo(now),
            Command::StartBreak => self.start_break_now(now, cfg),
            Command::Validate(input) => self.validate(input, now, cfg),
            Command::EndBreak => self.end_break(now),
        };
        let mut more = match result {
            Ok(more) => more,
            Err(e) => {
                *self = before;
                return Err(e);
            }
        };
        effects.append(&mut more);
        effects.extend(self.tick(now, cfg));
        Ok(effects)
    }

    fn start(
        &mut self,
        req: StartRequest,
        now: Millis,
        cfg: &TimerConfig,
    ) -> Result<Vec<Effect>, TimerError> {
        if self.phase != Phase::Idle {
            return Err(self.invalid("start"));
        }
        let planned_ms = Millis::from(req.planned_sec) * SEC;
        let max = if req.kind == SessionKind::Focus {
            MAX_FOCUS_MS
        } else {
            MAX_BREAK_MS
        };
        if planned_ms <= 0 || planned_ms > max {
            return Err(TimerError::InvalidDuration);
        }
        let breathing_ms = if req.kind == SessionKind::Focus {
            Millis::from(cfg.breathing_cycles) * BREATH_CYCLE_MS
        } else {
            0
        };
        self.run = Some(Run {
            id: crate::new_id(),
            kind: req.kind,
            intent: req.intent.trim().to_owned(),
            category_id: req.category_id,
            source_task_ref: req.source_task_ref,
            planned_ms,
            started_at: now + breathing_ms,
            breathing_started_at: (breathing_ms > 0).then_some(now),
            pauses: Vec::new(),
            last_elapsed_ms: 0,
            too_long_alerts: 0,
        });
        Ok(match req.kind {
            SessionKind::Focus if breathing_ms > 0 => {
                self.phase = Phase::Breathing;
                vec![Effect::Event(TimerEvent::BreathingStart)]
            }
            SessionKind::Focus => {
                self.phase = Phase::Focus;
                vec![Effect::Event(TimerEvent::SessionStart)]
            }
            SessionKind::Break | SessionKind::LongBreak => {
                self.phase = Phase::Break;
                vec![Effect::Event(TimerEvent::BreakStart)]
            }
        })
    }

    fn skip_breathing(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        if self.phase != Phase::Breathing {
            return Err(self.invalid("skip_breathing"));
        }
        if let Some(run) = self.run.as_mut() {
            run.started_at = now;
        }
        self.phase = Phase::Focus;
        Ok(vec![Effect::Event(TimerEvent::SessionStart)])
    }

    fn pause(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        let pausable = matches!(
            self.phase,
            Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime
        );
        let Some(run) = self.run.as_mut().filter(|_| pausable) else {
            return Err(self.invalid("pause"));
        };
        run.pauses.push(Interval {
            start: now,
            end: None,
        });
        self.paused_from = Some(self.phase);
        self.phase = Phase::Paused;
        Ok(vec![Effect::Event(TimerEvent::SessionPause)])
    }

    fn resume(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        if self.phase != Phase::Paused {
            return Err(self.invalid("resume"));
        }
        if let Some(run) = self.run.as_mut() {
            run.close_pause(now);
        }
        self.phase = self.paused_from.take().unwrap_or(Phase::Focus);
        Ok(vec![Effect::Event(TimerEvent::SessionUnpause)])
    }

    fn set_planned(&mut self, planned_sec: u32, now: Millis) -> Result<Vec<Effect>, TimerError> {
        let running = self.is_focus_running() || self.is_break_running();
        let Some(run) = self.run.as_mut().filter(|_| running) else {
            return Err(self.invalid("set_planned"));
        };
        let planned_ms = Millis::from(planned_sec) * SEC;
        let max = if run.kind == SessionKind::Focus {
            MAX_FOCUS_MS
        } else {
            MAX_BREAK_MS
        };
        if planned_ms <= 0 || planned_ms > max {
            return Err(TimerError::InvalidDuration);
        }
        run.planned_ms = planned_ms;
        // Re-arm reminders relative to the new end; leave overtime if the session was extended.
        run.too_long_alerts = 0;
        if run.elapsed_ms(now) < planned_ms {
            self.phase = out_of_overtime(self.phase);
            self.paused_from = self.paused_from.map(out_of_overtime);
        }
        Ok(Vec::new())
    }

    fn finish(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        if !self.is_focus_running() || self.phase == Phase::Breathing {
            return Err(self.invalid("finish"));
        }
        let mut run = self.run.take().ok_or_else(|| self.invalid("finish"))?;
        run.close_pause(now);
        self.reflection = Some(PendingReflection {
            run,
            ended_at: now,
            reflection_started_at: now,
        });
        self.phase = Phase::Reflection;
        self.paused_from = None;
        Ok(vec![Effect::Event(TimerEvent::ReflectionStart)])
    }

    fn abandon(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        if !self.is_focus_running() {
            return Err(self.invalid("abandon"));
        }
        let previous = Box::new(self.clone());
        let run = self.run.take().ok_or_else(|| self.invalid("abandon"))?;
        let abandoned = record_of(&run, now, SessionResult::Abandoned);
        *self = Timer {
            focus_streak: self.focus_streak,
            ..Timer::default()
        };
        self.undo = Some(Undo {
            previous,
            abandoned,
            expires_at: now + UNDO_WINDOW_MS,
        });
        Ok(Vec::new())
    }

    fn undo(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        match self.undo.take() {
            Some(u) if now <= u.expires_at => {
                // Time spent "abandoned" counts as a pause so the restored timer is consistent.
                let mut restored = *u.previous;
                if let Some(run) = restored.run.as_mut() {
                    if !run.is_paused() && u.abandoned.ended_at < now {
                        run.pauses.push(Interval {
                            start: u.abandoned.ended_at,
                            end: Some(now),
                        });
                    }
                }
                *self = restored;
                Ok(Vec::new())
            }
            other => {
                self.undo = other;
                Err(self.invalid("undo"))
            }
        }
    }

    /// Confirms a pending abandon: the session is recorded and `stop_working` fires.
    fn commit_undo(&mut self) -> Vec<Effect> {
        match self.undo.take() {
            Some(u) => vec![
                Effect::Record(u.abandoned),
                Effect::Event(TimerEvent::StopWorking),
            ],
            None => Vec::new(),
        }
    }

    fn start_break_now(
        &mut self,
        now: Millis,
        cfg: &TimerConfig,
    ) -> Result<Vec<Effect>, TimerError> {
        match self.phase {
            Phase::Reflection => self.validate(
                ReflectionInput {
                    start_break: Some(true),
                    ..ReflectionInput::default()
                },
                now,
                cfg,
            ),
            _ if self.is_focus_running() && self.phase != Phase::Breathing => {
                let mut run = self.run.take().ok_or_else(|| self.invalid("start_break"))?;
                run.close_pause(now);
                let result = classify_focus(run.elapsed_ms(now), run.planned_ms);
                let mut effects = vec![
                    Effect::Record(record_of(&run, now, result)),
                    Effect::Event(TimerEvent::SessionEnd),
                ];
                self.focus_streak += 1;
                self.phase = Phase::Idle;
                self.paused_from = None;
                effects.extend(self.begin_break(now, cfg));
                Ok(effects)
            }
            Phase::Idle => Ok(self.begin_break(now, cfg)),
            _ => Err(self.invalid("start_break")),
        }
    }

    fn begin_break(&mut self, now: Millis, cfg: &TimerConfig) -> Vec<Effect> {
        let kind = self.next_break_kind(cfg);
        let planned_sec = if kind == SessionKind::LongBreak {
            cfg.long_break_sec
        } else {
            cfg.break_default_sec
        };
        if kind == SessionKind::LongBreak {
            self.focus_streak = 0;
        }
        self.start(
            StartRequest {
                kind,
                intent: String::new(),
                category_id: None,
                planned_sec: planned_sec.max(60),
                source_task_ref: None,
            },
            now,
            cfg,
        )
        .unwrap_or_default()
    }

    fn validate(
        &mut self,
        input: ReflectionInput,
        now: Millis,
        cfg: &TimerConfig,
    ) -> Result<Vec<Effect>, TimerError> {
        if self.phase != Phase::Reflection {
            return Err(self.invalid("validate"));
        }
        let pending = self
            .reflection
            .take()
            .ok_or_else(|| self.invalid("validate"))?;
        let run = &pending.run;
        let mut record = record_of(
            run,
            pending.ended_at,
            classify_focus(run.elapsed_ms(pending.ended_at), run.planned_ms),
        );
        record.mood = input.mood;
        record.notes_md = input.notes_md.trim().to_owned();
        if let Some(intent) = input.intent {
            record.intent = intent.trim().to_owned();
        }
        if input.category_id.is_some() {
            record.category_id = input.category_id;
        }
        let mut effects = vec![
            Effect::Record(record),
            Effect::Event(TimerEvent::SessionEnd),
        ];
        self.focus_streak += 1;
        self.phase = Phase::Idle;
        if input.start_break.unwrap_or(cfg.auto_start_break) {
            effects.extend(self.begin_break(now, cfg));
        }
        Ok(effects)
    }

    fn end_break(&mut self, now: Millis) -> Result<Vec<Effect>, TimerError> {
        if !self.is_break_running() {
            return Err(self.invalid("end_break"));
        }
        let run = self.run.take().ok_or_else(|| self.invalid("end_break"))?;
        let result = classify_focus(run.elapsed_ms(now), run.planned_ms);
        self.phase = Phase::Idle;
        self.paused_from = None;
        Ok(vec![
            Effect::Record(record_of(&run, now, result)),
            Effect::Event(TimerEvent::BreakEnd),
        ])
    }

    // -----------------------------------------------------------------------------------------
    // Time-driven transitions
    // -----------------------------------------------------------------------------------------

    /// Advances time-driven transitions and fires due reminders (each at most once per tick).
    pub fn tick(&mut self, now: Millis, cfg: &TimerConfig) -> Vec<Effect> {
        let mut effects = Vec::new();

        if self.undo.as_ref().is_some_and(|u| now > u.expires_at) {
            effects.extend(self.commit_undo());
        }

        if self.phase == Phase::Breathing && self.run.as_ref().is_some_and(|r| now >= r.started_at)
        {
            self.phase = Phase::Focus;
            effects.push(Effect::Event(TimerEvent::SessionStart));
        }

        if self.phase == Phase::Reflection && cfg.reflection_auto_validate_sec > 0 {
            let due = self.reflection.as_ref().is_some_and(|r| {
                now >= r.reflection_started_at
                    + Millis::from(cfg.reflection_auto_validate_sec) * SEC
            });
            if due {
                if let Ok(mut more) = self.validate(ReflectionInput::default(), now, cfg) {
                    effects.append(&mut more);
                }
            }
        }

        let phase = self.phase;
        if let Some(run) = self.run.as_mut() {
            if matches!(
                phase,
                Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime
            ) {
                let is_focus = matches!(phase, Phase::Focus | Phase::FocusOvertime);
                let before = run.last_elapsed_ms;
                let after = run.elapsed_ms(now);
                let crossed = |t: Millis| before < t && after >= t;

                if is_focus && cfg.presence_interval_sec > 0 {
                    let p = Millis::from(cfg.presence_interval_sec) * SEC;
                    let next = (before / p + 1) * p;
                    if crossed(next) && next < run.planned_ms {
                        effects.push(Effect::Event(TimerEvent::PresenceChime));
                    }
                }
                if is_focus && cfg.warn_before_end_sec > 0 {
                    let t = run.planned_ms - Millis::from(cfg.warn_before_end_sec) * SEC;
                    if t > 0 && crossed(t) {
                        effects.push(Effect::Event(TimerEvent::PreEndWarning));
                    }
                }
                if matches!(phase, Phase::Focus | Phase::Break) && after >= run.planned_ms {
                    self.phase = if is_focus {
                        Phase::FocusOvertime
                    } else {
                        Phase::BreakOvertime
                    };
                    effects.push(Effect::Event(if is_focus {
                        TimerEvent::SessionPlannedReached
                    } else {
                        TimerEvent::BreakPlannedReached
                    }));
                }
                if cfg.too_long_after_sec > 0 {
                    let period = Millis::from(cfg.too_long_after_sec) * SEC;
                    let alerts_due =
                        u32::try_from((after - run.planned_ms).max(0) / period).unwrap_or(u32::MAX);
                    if alerts_due > run.too_long_alerts {
                        run.too_long_alerts = alerts_due;
                        effects.push(Effect::Event(if is_focus {
                            TimerEvent::SessionWentTooLong
                        } else {
                            TimerEvent::BreakWentTooLong
                        }));
                    }
                }
                run.last_elapsed_ms = after;
            }
        }
        effects
    }

    /// The next instant at which `tick` would do something (None = nothing scheduled).
    pub fn next_deadline(&self, now: Millis, cfg: &TimerConfig) -> Option<Millis> {
        let mut candidates: Vec<Millis> = Vec::new();
        if let Some(u) = &self.undo {
            candidates.push(u.expires_at + 1);
        }
        match self.phase {
            Phase::Breathing => {
                if let Some(r) = &self.run {
                    candidates.push(r.started_at);
                }
            }
            Phase::Reflection if cfg.reflection_auto_validate_sec > 0 => {
                if let Some(r) = &self.reflection {
                    candidates.push(
                        r.reflection_started_at
                            + Millis::from(cfg.reflection_auto_validate_sec) * SEC,
                    );
                }
            }
            Phase::Focus | Phase::FocusOvertime | Phase::Break | Phase::BreakOvertime => {
                if let Some(run) = &self.run {
                    let is_focus = matches!(self.phase, Phase::Focus | Phase::FocusOvertime);
                    let elapsed = run.elapsed_ms(now);
                    let mut at_elapsed: Vec<Millis> = vec![run.planned_ms];
                    if is_focus && cfg.presence_interval_sec > 0 {
                        let p = Millis::from(cfg.presence_interval_sec) * SEC;
                        at_elapsed.push((elapsed / p + 1) * p);
                    }
                    if is_focus && cfg.warn_before_end_sec > 0 {
                        at_elapsed
                            .push(run.planned_ms - Millis::from(cfg.warn_before_end_sec) * SEC);
                    }
                    if cfg.too_long_after_sec > 0 {
                        let period = Millis::from(cfg.too_long_after_sec) * SEC;
                        at_elapsed
                            .push(run.planned_ms + Millis::from(run.too_long_alerts + 1) * period);
                    }
                    candidates.extend(
                        at_elapsed
                            .into_iter()
                            .filter(|t| *t > elapsed)
                            .map(|t| now + (t - elapsed)),
                    );
                }
            }
            _ => {}
        }
        candidates.into_iter().min()
    }

    // -----------------------------------------------------------------------------------------
    // Snapshot for the UI
    // -----------------------------------------------------------------------------------------

    pub fn snapshot(&self, now: Millis, cfg: &TimerConfig) -> TimerSnapshot {
        let run = self
            .run
            .as_ref()
            .or_else(|| self.reflection.as_ref().map(|r| &r.run));
        let ended_at = self.reflection.as_ref().map(|r| r.ended_at);
        let at = ended_at.unwrap_or(now);
        TimerSnapshot {
            phase: self.phase,
            paused_from: self.paused_from,
            now,
            run: run.map(|r| RunSnapshot {
                id: r.id.to_string(),
                kind: r.kind,
                intent: r.intent.clone(),
                category_id: r.category_id.clone(),
                planned_ms: r.planned_ms,
                started_at: r.started_at,
                breathing_started_at: r.breathing_started_at,
                paused_ms_closed: r
                    .pauses
                    .iter()
                    .filter_map(|p| p.end.map(|e| e - p.start))
                    .sum(),
                paused_at: r.pauses.last().filter(|p| p.end.is_none()).map(|p| p.start),
                elapsed_ms: r.elapsed_ms(at),
                ended_at,
            }),
            reflection_deadline: self
                .reflection
                .as_ref()
                .filter(|_| cfg.reflection_auto_validate_sec > 0)
                .map(|r| {
                    r.reflection_started_at + Millis::from(cfg.reflection_auto_validate_sec) * SEC
                }),
            undo_expires_at: self.undo.as_ref().map(|u| u.expires_at),
            focus_streak: self.focus_streak,
            next_break_kind: self.next_break_kind(cfg),
        }
    }
}

/// Everything the UI needs to render and animate the timer from absolute time.
/// Times are i64 milliseconds, typed as plain `number` in TypeScript (safe up to 2^53).
#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct TimerSnapshot {
    pub phase: Phase,
    pub paused_from: Option<Phase>,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub now: Millis,
    pub run: Option<RunSnapshot>,
    #[cfg_attr(feature = "specta", specta(type = Option<i32>))]
    pub reflection_deadline: Option<Millis>,
    #[cfg_attr(feature = "specta", specta(type = Option<i32>))]
    pub undo_expires_at: Option<Millis>,
    pub focus_streak: u32,
    pub next_break_kind: SessionKind,
}

#[derive(Debug, Clone, PartialEq, Serialize)]
#[cfg_attr(feature = "specta", derive(specta::Type))]
#[serde(rename_all = "camelCase")]
pub struct RunSnapshot {
    pub id: String,
    pub kind: SessionKind,
    pub intent: String,
    pub category_id: Option<String>,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub planned_ms: Millis,
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub started_at: Millis,
    #[cfg_attr(feature = "specta", specta(type = Option<i32>))]
    pub breathing_started_at: Option<Millis>,
    /// Sum of finished pauses; add `now - paused_at` while paused.
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub paused_ms_closed: Millis,
    #[cfg_attr(feature = "specta", specta(type = Option<i32>))]
    pub paused_at: Option<Millis>,
    /// Elapsed at snapshot time (frozen at `ended_at` during reflection).
    #[cfg_attr(feature = "specta", specta(type = i32))]
    pub elapsed_ms: Millis,
    #[cfg_attr(feature = "specta", specta(type = Option<i32>))]
    pub ended_at: Option<Millis>,
}

#[cfg(test)]
#[path = "timer_tests.rs"]
mod tests;
