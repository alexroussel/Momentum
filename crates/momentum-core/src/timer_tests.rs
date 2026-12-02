use super::*;
use crate::{Mood, SessionKind, SessionResult};

const T0: Millis = 1_700_000_000_000;

fn cfg() -> TimerConfig {
    TimerConfig {
        breathing_cycles: 0,
        presence_interval_sec: 0,
        warn_before_end_sec: 0,
        too_long_after_sec: 0,
        reflection_auto_validate_sec: 0,
        ..TimerConfig::default()
    }
}

fn focus(min: u32) -> Command {
    Command::Start(StartRequest {
        kind: SessionKind::Focus,
        intent: "  Write the plan ".into(),
        category_id: Some("cat".into()),
        planned_sec: min * 60,
        source_task_ref: None,
    })
}

fn events(effects: &[Effect]) -> Vec<TimerEvent> {
    effects
        .iter()
        .filter_map(|e| match e {
            Effect::Event(ev) => Some(*ev),
            Effect::Record(_) => None,
        })
        .collect()
}

fn records(effects: &[Effect]) -> Vec<SessionRecord> {
    effects
        .iter()
        .filter_map(|e| match e {
            Effect::Record(r) => Some(r.clone()),
            Effect::Event(_) => None,
        })
        .collect()
}

#[test]
fn full_cycle_focus_reflection_break_idle() {
    let c = cfg();
    let mut t = Timer::default();

    let fx = t.apply(focus(25), T0, &c).unwrap();
    assert_eq!(t.phase, Phase::Focus);
    assert_eq!(events(&fx), [TimerEvent::SessionStart]);
    assert_eq!(t.run.as_ref().unwrap().intent, "Write the plan");

    // Planned time reached -> overtime, still counting.
    let fx = t.tick(T0 + 25 * MIN, &c);
    assert_eq!(t.phase, Phase::FocusOvertime);
    assert_eq!(events(&fx), [TimerEvent::SessionPlannedReached]);

    let fx = t.apply(Command::Finish, T0 + 28 * MIN, &c).unwrap();
    assert_eq!(t.phase, Phase::Reflection);
    assert_eq!(events(&fx), [TimerEvent::ReflectionStart]);

    let fx = t
        .apply(
            Command::Validate(ReflectionInput {
                mood: Some(Mood::Focused),
                notes_md: " learned things ".into(),
                start_break: Some(true),
                ..Default::default()
            }),
            T0 + 29 * MIN,
            &c,
        )
        .unwrap();
    let rec = &records(&fx)[0];
    assert_eq!(rec.result, SessionResult::FullFocus);
    assert_eq!(rec.focus_sec, 28 * 60);
    assert_eq!(rec.overtime_sec, 3 * 60);
    assert_eq!(
        rec.ended_at,
        T0 + 28 * MIN,
        "reflection time is not focus time"
    );
    assert_eq!(rec.mood, Some(Mood::Focused));
    assert_eq!(rec.notes_md, "learned things");
    assert_eq!(
        events(&fx),
        [TimerEvent::SessionEnd, TimerEvent::BreakStart]
    );
    assert_eq!(t.phase, Phase::Break);
    assert_eq!(t.run.as_ref().unwrap().kind, SessionKind::Break);
    assert_eq!(t.focus_streak, 1);

    let fx = t.apply(Command::EndBreak, T0 + 33 * MIN, &c).unwrap();
    assert_eq!(t.phase, Phase::Idle);
    assert_eq!(records(&fx)[0].kind, SessionKind::Break);
    assert_eq!(events(&fx), [TimerEvent::BreakEnd]);
}

#[test]
fn breathing_precedes_focus_and_can_be_skipped() {
    let c = TimerConfig {
        breathing_cycles: 2,
        ..cfg()
    };
    let mut t = Timer::default();
    let fx = t.apply(focus(25), T0, &c).unwrap();
    assert_eq!(t.phase, Phase::Breathing);
    assert_eq!(events(&fx), [TimerEvent::BreathingStart]);
    assert_eq!(t.next_deadline(T0, &c), Some(T0 + 16_000));
    assert!(t.apply(Command::Finish, T0 + 1, &c).is_err());

    t.tick(T0 + 16_000, &c);
    assert_eq!(t.phase, Phase::Focus);
    assert_eq!(t.run.as_ref().unwrap().elapsed_ms(T0 + 16_000), 0);

    let mut t2 = Timer::default();
    t2.apply(focus(25), T0, &c).unwrap();
    t2.apply(Command::SkipBreathing, T0 + 3_000, &c).unwrap();
    assert_eq!(t2.phase, Phase::Focus);
    assert_eq!(t2.run.as_ref().unwrap().started_at, T0 + 3_000);
}

#[test]
fn pauses_freeze_elapsed_time() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.apply(Command::Pause, T0 + 10 * MIN, &c).unwrap();
    assert_eq!(t.phase, Phase::Paused);
    let run = t.run.as_ref().unwrap();
    assert_eq!(run.elapsed_ms(T0 + 60 * MIN), 10 * MIN);
    assert_eq!(t.next_deadline(T0 + 60 * MIN, &c), None);

    t.apply(Command::Resume, T0 + 60 * MIN, &c).unwrap();
    assert_eq!(t.phase, Phase::Focus);
    assert_eq!(t.next_deadline(T0 + 60 * MIN, &c), Some(T0 + 75 * MIN));
    t.tick(T0 + 75 * MIN, &c);
    assert_eq!(t.phase, Phase::FocusOvertime);
}

#[test]
fn early_finish_is_classified() {
    assert_eq!(classify_focus(25 * MIN, 25 * MIN), SessionResult::FullFocus);
    assert_eq!(
        classify_focus(13 * MIN, 25 * MIN),
        SessionResult::PartialFocus
    );
    assert_eq!(classify_focus(5 * MIN, 25 * MIN), SessionResult::EndEarly);
}

#[test]
fn abandon_is_undoable_within_five_seconds() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    let fx = t.apply(Command::Abandon, T0 + 5 * MIN, &c).unwrap();
    assert!(
        fx.is_empty(),
        "nothing recorded until the undo window closes"
    );
    assert_eq!(t.phase, Phase::Idle);
    assert!(t.undo.is_some());

    t.apply(Command::Undo, T0 + 5 * MIN + 3_000, &c).unwrap();
    assert_eq!(t.phase, Phase::Focus);
    // The 3 s spent "abandoned" don't count as focus.
    assert_eq!(
        t.run.as_ref().unwrap().elapsed_ms(T0 + 6 * MIN),
        6 * MIN - 3_000
    );

    t.apply(Command::Abandon, T0 + 6 * MIN, &c).unwrap();
    assert!(t.apply(Command::Undo, T0 + 6 * MIN + 6_000, &c).is_err());
    let fx = t.tick(T0 + 6 * MIN + 6_000, &c);
    assert_eq!(records(&fx)[0].result, SessionResult::Abandoned);
    assert_eq!(events(&fx), [TimerEvent::StopWorking]);
    assert!(t.undo.is_none());
}

#[test]
fn new_command_confirms_pending_abandon() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.apply(Command::Abandon, T0 + MIN, &c).unwrap();
    let fx = t.apply(focus(25), T0 + MIN + 1_000, &c).unwrap();
    assert_eq!(records(&fx)[0].result, SessionResult::Abandoned);
    assert_eq!(t.phase, Phase::Focus);
}

#[test]
fn rejected_command_leaves_state_untouched() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.apply(Command::Abandon, T0 + MIN, &c).unwrap();
    let before = t.clone();
    assert!(t.apply(Command::Resume, T0 + MIN + 1, &c).is_err());
    assert_eq!(t, before, "pending undo must survive an invalid command");
}

#[test]
fn long_break_every_n_sessions() {
    let c = TimerConfig {
        long_break_every: 2,
        ..cfg()
    };
    let mut t = Timer::default();
    let mut now = T0;
    let mut kinds = Vec::new();
    for _ in 0..4 {
        t.apply(focus(1), now, &c).unwrap();
        now += MIN;
        t.apply(Command::StartBreak, now, &c).unwrap();
        kinds.push(t.run.as_ref().unwrap().kind);
        now += MIN;
        t.apply(Command::EndBreak, now, &c).unwrap();
    }
    assert_eq!(
        kinds,
        [
            SessionKind::Break,
            SessionKind::LongBreak,
            SessionKind::Break,
            SessionKind::LongBreak
        ]
    );
    assert_eq!(t.focus_streak, 0);
}

#[test]
fn scrubbing_extends_out_of_overtime() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.tick(T0 + 26 * MIN, &c);
    assert_eq!(t.phase, Phase::FocusOvertime);
    t.apply(
        Command::SetPlanned {
            planned_sec: 40 * 60,
        },
        T0 + 26 * MIN,
        &c,
    )
    .unwrap();
    assert_eq!(t.phase, Phase::Focus);
    assert!(t
        .apply(Command::SetPlanned { planned_sec: 0 }, T0 + 26 * MIN, &c)
        .is_err());
}

#[test]
fn reminders_fire_once_and_deadlines_match() {
    let c = TimerConfig {
        presence_interval_sec: 10 * 60,
        warn_before_end_sec: 2 * 60,
        too_long_after_sec: 5 * 60,
        ..cfg()
    };
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    assert_eq!(t.next_deadline(T0, &c), Some(T0 + 10 * MIN));

    assert_eq!(
        events(&t.tick(T0 + 10 * MIN, &c)),
        [TimerEvent::PresenceChime]
    );
    assert!(events(&t.tick(T0 + 10 * MIN + 500, &c)).is_empty());
    assert_eq!(
        events(&t.tick(T0 + 20 * MIN, &c)),
        [TimerEvent::PresenceChime]
    );
    assert_eq!(t.next_deadline(T0 + 20 * MIN, &c), Some(T0 + 23 * MIN));
    assert_eq!(
        events(&t.tick(T0 + 23 * MIN, &c)),
        [TimerEvent::PreEndWarning]
    );
    assert_eq!(
        events(&t.tick(T0 + 25 * MIN, &c)),
        [TimerEvent::SessionPlannedReached]
    );
    assert_eq!(t.next_deadline(T0 + 25 * MIN, &c), Some(T0 + 30 * MIN));
    assert_eq!(
        events(&t.tick(T0 + 30 * MIN, &c)),
        [TimerEvent::SessionWentTooLong]
    );
    assert_eq!(
        events(&t.tick(T0 + 35 * MIN, &c)),
        [TimerEvent::SessionWentTooLong]
    );
}

#[test]
fn restart_after_long_downtime_lands_in_overtime() {
    // The app was closed (or the machine asleep) through the planned end.
    let c = TimerConfig {
        presence_interval_sec: 10 * 60,
        warn_before_end_sec: 2 * 60,
        too_long_after_sec: 10 * 60,
        ..cfg()
    };
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    let json = serde_json::to_string(&t).unwrap();
    let mut restored: Timer = serde_json::from_str(&json).unwrap();
    let fx = restored.tick(T0 + 3 * 60 * MIN, &c);
    assert_eq!(restored.phase, Phase::FocusOvertime);
    let evs = events(&fx);
    // Each kind of reminder fires at most once, even though many thresholds were crossed.
    for kind in [
        TimerEvent::PresenceChime,
        TimerEvent::SessionWentTooLong,
        TimerEvent::SessionPlannedReached,
    ] {
        assert!(evs.iter().filter(|e| **e == kind).count() <= 1);
    }
    assert!(evs.contains(&TimerEvent::SessionPlannedReached));
    let snap = restored.snapshot(T0 + 3 * 60 * MIN, &c);
    assert_eq!(snap.run.unwrap().elapsed_ms, 3 * 60 * MIN);
}

#[test]
fn reflection_auto_validates() {
    let c = TimerConfig {
        reflection_auto_validate_sec: 60,
        ..cfg()
    };
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.apply(Command::Finish, T0 + 25 * MIN, &c).unwrap();
    assert_eq!(t.next_deadline(T0 + 25 * MIN, &c), Some(T0 + 26 * MIN));
    let fx = t.tick(T0 + 26 * MIN, &c);
    assert_eq!(t.phase, Phase::Idle);
    assert_eq!(records(&fx).len(), 1);
}

#[test]
fn start_break_from_focus_records_without_reflection() {
    let c = cfg();
    let mut t = Timer::default();
    t.apply(focus(25), T0, &c).unwrap();
    t.apply(Command::Pause, T0 + 5 * MIN, &c).unwrap();
    let fx = t.apply(Command::StartBreak, T0 + 7 * MIN, &c).unwrap();
    let rec = &records(&fx)[0];
    assert_eq!(rec.result, SessionResult::EndEarly);
    assert_eq!(rec.pause_sec, 120);
    assert_eq!(rec.pauses.len(), 1);
    assert!(rec.pauses[0].end.is_some());
    assert_eq!(t.phase, Phase::Break);
}

#[test]
fn invalid_durations_are_rejected() {
    let c = cfg();
    let mut t = Timer::default();
    assert_eq!(t.apply(focus(0), T0, &c), Err(TimerError::InvalidDuration));
    assert_eq!(
        t.apply(focus(181), T0, &c),
        Err(TimerError::InvalidDuration)
    );
    assert_eq!(t.phase, Phase::Idle);
}

mod properties {
    use super::*;
    use proptest::prelude::*;

    fn command() -> impl Strategy<Value = Command> {
        prop_oneof![
            (1u32..200).prop_map(focus),
            (1u32..70).prop_map(|m| Command::Start(StartRequest {
                kind: SessionKind::Break,
                intent: String::new(),
                category_id: None,
                planned_sec: m * 60,
                source_task_ref: None,
            })),
            Just(Command::SkipBreathing),
            Just(Command::Pause),
            Just(Command::Resume),
            (0u32..200).prop_map(|m| Command::SetPlanned {
                planned_sec: m * 60
            }),
            Just(Command::Finish),
            Just(Command::Abandon),
            Just(Command::Undo),
            Just(Command::StartBreak),
            Just(Command::Validate(ReflectionInput::default())),
            Just(Command::EndBreak),
        ]
    }

    proptest! {
        /// Random command sequences at random times never break the invariants.
        #[test]
        fn invariants_hold(steps in prop::collection::vec((command(), 0i64..(90 * MIN)), 1..60)) {
            let c = TimerConfig::default();
            let mut t = Timer::default();
            let mut now = T0;
            let mut recorded = std::collections::HashSet::new();
            for (cmd, dt) in steps {
                now += dt;
                let fx = match t.apply(cmd, now, &c) {
                    Ok(fx) => fx,
                    Err(_) => t.tick(now, &c),
                };
                for r in records(&fx) {
                    prop_assert!(recorded.insert(r.id), "a session is recorded once");
                    prop_assert!(r.ended_at >= r.started_at);
                    prop_assert!(r.focus_sec >= 0 && r.pause_sec >= 0 && r.overtime_sec >= 0);
                    prop_assert!(r.pauses.iter().all(|p| p.end.is_some()));
                }
                match t.phase {
                    Phase::Idle => prop_assert!(t.run.is_none() && t.reflection.is_none()),
                    Phase::Reflection => prop_assert!(t.run.is_none() && t.reflection.is_some()),
                    Phase::Paused => {
                        prop_assert!(t.paused_from.is_some());
                        prop_assert!(t.run.as_ref().is_some_and(Run::is_paused));
                    }
                    _ => prop_assert!(t.run.as_ref().is_some_and(|r| !r.is_paused())),
                }
                if let Some(d) = t.next_deadline(now, &c) {
                    prop_assert!(d >= now);
                }
                let json = serde_json::to_string(&t).unwrap();
                let back: Timer = serde_json::from_str(&json).unwrap();
                prop_assert_eq!(&back, &t);
            }
        }
    }
}
