use crate::storage::{parse_date, parse_time, AppData, Item, Schedule};
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct DueReminder {
    pub key: String,
    pub item: Item,
    pub occurrence: String,
    pub occurrence_date: String,
}

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Receipt {
    pub key: String,
    pub item_id: String,
    #[serde(default, skip_serializing_if = "String::is_empty")]
    schedule_key: String,
    pub occurrence: String,
    #[serde(default)]
    pub occurrence_date: String,
    pub status: String,
    pub snooze_until: Option<i64>,
    // 已确认后又改期，保留确认过的时刻，直到新提醒实际到期。
    #[serde(default, skip_serializing_if = "Option::is_none")]
    dismissed_occurrence: Option<String>,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
pub struct ReminderLedger {
    pub(crate) receipts: Vec<Receipt>,
}

impl ReminderLedger {
    pub fn migrate(&mut self, data: &AppData) -> Result<(), String> {
        let mut by_key = BTreeMap::<String, Receipt>::new();
        for mut receipt in self.receipts.drain(..) {
            let date = DateTime::parse_from_rfc3339(&receipt.occurrence)
                .map_err(|_| "旧提醒记录中的发生时间无效。")?;
            let Some(item) = data.items.iter().find(|item| item.id == receipt.item_id) else {
                continue;
            };
            if item.schedule.as_ref().is_some_and(|schedule| {
                format!(
                    "{}|{}|{}",
                    schedule.date,
                    schedule.time.as_deref().unwrap_or(""),
                    schedule.repeat
                ) != receipt.schedule_key
            }) && receipt.status != "dismissed"
            {
                receipt.status = "cancelled".into();
            }
            receipt.occurrence_date = date.date_naive().format("%Y-%m-%d").to_string();
            receipt.key = key(&receipt.item_id, &receipt.occurrence_date);
            receipt.schedule_key.clear();
            // 旧调度曾按不同时间生成同一日期多份回执，保留用户确认后的防重复状态。
            if by_key
                .get(&receipt.key)
                .is_some_and(|old| old.status == "dismissed")
            {
                continue;
            }
            by_key.insert(receipt.key.clone(), receipt);
        }
        self.receipts = by_key.into_values().collect();
        self.validate(data)
    }

    pub fn validate(&self, data: &AppData) -> Result<(), String> {
        let mut seen = std::collections::HashSet::new();
        let ids: std::collections::HashSet<_> = data.items.iter().map(|item| &item.id).collect();
        for receipt in &self.receipts {
            parse_date(&receipt.occurrence_date)?;
            if !matches!(
                receipt.status.as_str(),
                "pending" | "snoozed" | "dismissed" | "cancelled"
            ) || DateTime::parse_from_rfc3339(&receipt.occurrence).is_err()
                || !ids.contains(&receipt.item_id)
                || !seen.insert(&receipt.key)
                || receipt.key != key(&receipt.item_id, &receipt.occurrence_date)
                || (receipt.status == "snoozed" && receipt.snooze_until.is_none())
                || receipt.dismissed_occurrence.as_ref().is_some_and(|at|
                    receipt.status != "cancelled" || DateTime::parse_from_rfc3339(at).is_err())
            {
                return Err("提醒记录的期次、状态或引用无效。".into());
            }
        }
        Ok(())
    }

    pub(crate) fn rearm_rescheduled(&mut self, previous: &Item, updated: &Item, now: DateTime<Local>) {
        for receipt in &mut self.receipts {
            if receipt.item_id != updated.id || (receipt.status != "dismissed" && receipt.dismissed_occurrence.is_none()) {
                continue;
            }
            let Ok(original) = parse_date(&receipt.occurrence_date) else { continue };
            let next = due_at(updated, original);
            if due_at(previous, original) == next {
                continue;
            }
            let dismissed = receipt.dismissed_occurrence.as_deref().unwrap_or(&receipt.occurrence);
            let Ok(acknowledged) = DateTime::parse_from_rfc3339(dismissed) else { continue };
            if let Some(at) = next.filter(|at| *at > now && *at != acknowledged) {
                if receipt.dismissed_occurrence.is_none() {
                    receipt.dismissed_occurrence = Some(receipt.occurrence.clone());
                }
                receipt.occurrence = at.to_rfc3339();
                receipt.status = "cancelled".into();
                receipt.snooze_until = None;
            } else if let Some(dismissed) = receipt.dismissed_occurrence.take() {
                receipt.occurrence = dismissed;
                receipt.status = "dismissed".into();
            }
        }
    }

    pub fn tick(&mut self, data: &AppData, now: DateTime<Local>) -> (bool, bool) {
        let mut changed = false;
        let mut present = false;
        let items: HashMap<_, _> = data
            .items
            .iter()
            .map(|item| (item.id.as_str(), item))
            .collect();
        for receipt in &mut self.receipts {
            if receipt.status == "dismissed" {
                continue;
            }
            let current = items.get(receipt.item_id.as_str()).and_then(|item| {
                let date = parse_date(&receipt.occurrence_date).ok()?;
                due_at(item, date)
            });
            let was_pending = receipt.status == "pending";
            let status = if let Some(at) = current {
                let time = at.to_rfc3339();
                if receipt.occurrence != time {
                    receipt.occurrence = time;
                    receipt.snooze_until = None;
                    changed = true;
                }
                if at > now {
                    "cancelled"
                } else if receipt
                    .snooze_until
                    .is_some_and(|until| until > now.timestamp())
                {
                    "snoozed"
                } else {
                    "pending"
                }
            } else {
                "cancelled"
            };
            if receipt.status != status {
                receipt.status = status.into();
                if status == "pending" {
                    receipt.dismissed_occurrence = None;
                }
                changed = true;
            }
            present |= status == "pending" && !was_pending;
        }

        let mut seen: std::collections::HashSet<_> = self
            .receipts
            .iter()
            .map(|receipt| receipt.key.clone())
            .collect();
        for item in &data.items {
            if item.archived || item.trashed {
                continue;
            }
            let mut dates = Vec::with_capacity(item.overrides.len() + 1);
            if let Some(schedule) = &item.schedule {
                collect_due_group(schedule, now.naive_local(), item.series_from.as_deref().and_then(|s| parse_date(s).ok()), None, &mut dates);
            }
            for period in &item.previous_schedules {
                if let Ok(until) = parse_date(&period.until) {
                    collect_due_group(&period.schedule, now.naive_local(), parse_date(&period.from).ok(), Some(until), &mut dates);
                }
            }
            dates.extend(
                item.overrides
                    .keys()
                    .filter_map(|date| parse_date(date).ok()),
            );
            for original in dates {
                let Some(at) = due_at(item, original) else {
                    continue;
                };
                if at > now {
                    continue;
                }
                let original_date = original.format("%Y-%m-%d").to_string();
                let receipt_key = key(&item.id, &original_date);
                if seen.insert(receipt_key.clone()) {
                    self.receipts.push(Receipt {
                        key: receipt_key,
                        item_id: item.id.clone(),
                        schedule_key: String::new(),
                        occurrence: at.to_rfc3339(),
                        occurrence_date: original_date,
                        status: "pending".into(),
                        snooze_until: None,
                        dismissed_occurrence: None,
                    });
                    changed = true;
                    present = true;
                }
            }
        }
        (changed, present)
    }

    pub fn due(&self, data: &AppData) -> Vec<DueReminder> {
        let now = Local::now();
        let items: HashMap<_, _> = data
            .items
            .iter()
            .map(|item| (item.id.as_str(), item))
            .collect();
        let mut due: Vec<_> = self
            .receipts
            .iter()
            .filter(|receipt| receipt.status == "pending")
            .filter_map(|receipt| {
                let item = items.get(receipt.item_id.as_str())?;
                let date = parse_date(&receipt.occurrence_date).ok()?;
                let scheduled = due_at(item, date)?;
                let actual = match receipt.snooze_until {
                    Some(until) if scheduled.to_rfc3339() == receipt.occurrence => Local.timestamp_opt(until, 0).single()?,
                    _ => scheduled,
                };
                if actual > now {
                    return None;
                }
                Some(DueReminder {
                    key: receipt.key.clone(),
                    item: (*item).clone(),
                    occurrence: actual.to_rfc3339(),
                    occurrence_date: receipt.occurrence_date.clone(),
                })
            })
            .collect();
        due.sort_by(|a, b| {
            a.occurrence
                .cmp(&b.occurrence)
                .then_with(|| a.key.cmp(&b.key))
        });
        due
    }

    pub fn act(&mut self, key: &str, action: &str, minutes: Option<u32>) -> Result<bool, String> {
        let receipt = self
            .receipts
            .iter_mut()
            .find(|receipt| receipt.key == key)
            .ok_or("这次提醒已不存在。")?;
        if matches!(receipt.status.as_str(), "snoozed" | "dismissed") {
            // 对重试保持幂等，不能为同一次请求重新延长时间。
            return Ok(false);
        }
        if receipt.status != "pending" {
            return Err("这次提醒已暂停或处理，请刷新后重试。".into());
        }
        match action {
            "dismiss" => {
                receipt.status = "dismissed".into();
                receipt.snooze_until = None;
            }
            "snooze" => {
                let minutes = minutes
                    .filter(|value| (1..=2880).contains(value))
                    .ok_or("稍后提醒支持 1 分钟至 48 小时内的延后时长。")?;
                receipt.status = "snoozed".into();
                receipt.snooze_until = Some(Local::now().timestamp() + i64::from(minutes) * 60);
            }
            _ => return Err("提醒操作无效。".into()),
        }
        Ok(true)
    }
}

fn key(id: &str, date: &str) -> String {
    format!("{id}/{date}")
}

pub(crate) fn rule_for_date(item: &Item, date: NaiveDate) -> Option<&Schedule> {
    if let Some(schedule) = &item.schedule {
        let from = item
            .series_from
            .as_deref()
            .and_then(|value| parse_date(value).ok());
        if from.is_none_or(|from| date >= from) && occurs(schedule, date) {
            return Some(schedule);
        }
    }
    item.previous_schedules
        .iter()
        .rev()
        .find(|period| {
            parse_date(&period.from).is_ok_and(|from| date >= from)
                && parse_date(&period.until).is_ok_and(|until| date < until)
                && occurs(&period.schedule, date)
        })
        .map(|period| &period.schedule)
}

pub(crate) fn occurs(schedule: &Schedule, date: NaiveDate) -> bool {
    latest_original(schedule, date) == Some(date)
}

fn due_at(item: &Item, original: NaiveDate) -> Option<DateTime<Local>> {
    let date = original.format("%Y-%m-%d").to_string();
    if item.archived || item.trashed || item.completed_dates.contains(&date) {
        return None;
    }
    let schedule = rule_for_date(item, original);
    let current = item.schedule.as_ref();
    let current_one_shot =
        current.is_some_and(|schedule| schedule.repeat == "none" && schedule.date == date);
    if item.done && current_one_shot {
        return None;
    }
    let actual = if let Some(exception) = item.overrides.get(&date) {
        if exception.skipped {
            return None;
        }
        let reminders_enabled = exception
            .remind
            .or_else(|| schedule.map(|rule| rule.remind))
            .or(exception.original_remind)
            .or_else(|| current.map(|rule| rule.remind))
            .unwrap_or(false);
        if !reminders_enabled {
            return None;
        }
        parse_date(&exception.date)
            .ok()?
            .and_time(parse_time(exception.time.as_deref()?).ok()?)
    } else {
        let schedule = schedule.filter(|schedule| schedule.remind)?;
        effective_date(schedule, original)?.and_time(parse_time(schedule.time.as_deref()?).ok()?)
    };
    // DST 跨过本地时段时，顺延到第一个可用时间；重复小时取第一次。
    (0..=180).find_map(|offset| {
        actual
            .checked_add_signed(Duration::minutes(offset))
            .and_then(|when| Local.from_local_datetime(&when).earliest())
    })
}

fn month_day(year: i32, month: u32, day: u32) -> Option<NaiveDate> {
    let (ny, nm) = if month == 12 {
        (year + 1, 1)
    } else {
        (year, month + 1)
    };
    let last = NaiveDate::from_ymd_opt(ny, nm, 1)?.pred_opt()?.day();
    NaiveDate::from_ymd_opt(year, month, day.min(last))
}

#[derive(Deserialize)]
struct WorkYear {
    holidays: Vec<[String; 2]>,
    workdays: Vec<String>,
}

static WORK_YEARS: std::sync::LazyLock<HashMap<i32, WorkYear>> = std::sync::LazyLock::new(|| {
    #[derive(Deserialize)]
    struct Calendar { years: HashMap<i32, WorkYear> }
    serde_json::from_str::<Calendar>(include_str!("../../src/china-workdays.json")).expect("内置调休日历格式错误").years
});

fn is_workday(date: NaiveDate) -> bool {
    if let Some(year) = WORK_YEARS.get(&date.year()) {
        let md = date.format("%m-%d").to_string();
        if year.workdays.contains(&md) { return true; }
        if year.holidays.iter().any(|r| r[0] <= md && md <= r[1]) { return false; }
    }
    date.weekday().number_from_monday() <= 5
}

fn rolls_forward(date: NaiveDate) -> bool {
    !is_workday(date)
}

fn effective_date(rule: &Schedule, mut original: NaiveDate) -> Option<NaiveDate> {
    while rule.shift_holidays && rolls_forward(original) { original = original.succ_opt()?; }
    Some(original)
}

fn latest_original(rule: &Schedule, cutoff: NaiveDate) -> Option<NaiveDate> {
    let base = parse_date(&rule.date).ok()?;
    if cutoff < base { return None; }
    let stride = i64::from(rule.interval.max(1));
    let delta = (cutoff - base).num_days();
    let date = match rule.repeat.as_str() {
        "none" => base,
        "daily" => cutoff - Duration::days(delta % stride),
        "workday" => {
            let mut day = cutoff;
            while !is_workday(day) { day = day.pred_opt()?; }
            day
        }
        "weekly" => {
            let monday = base - Duration::days(i64::from(base.weekday().num_days_from_monday()));
            let week = (cutoff - monday).num_days() / 7;
            let block = week - week % stride;
            let days = if rule.weekdays.is_empty() {
                vec![base.weekday().number_from_monday()]
            } else { rule.weekdays.clone() };
            [block, block - stride].into_iter().flat_map(|index| {
                days.iter().map(move |&day| monday + Duration::days(index * 7 + i64::from(day) - 1))
            }).filter(|candidate| *candidate <= cutoff).max()?
        }
        "monthly" | "yearly" => {
            let stride = (stride as i32) * if rule.repeat == "yearly" { 12 } else { 1 };
            let base_month = base.year() * 12 + base.month0() as i32;
            let distance = cutoff.year() * 12 + cutoff.month0() as i32 - base_month;
            let month = base_month + distance - distance % stride;
            [month, month - stride].into_iter().filter_map(|m|
                month_day(m.div_euclid(12), m.rem_euclid(12) as u32 + 1, base.day())
            ).find(|candidate| *candidate <= cutoff)?
        }
        _ => return None,
    };
    (date >= base).then_some(date)
}

fn latest_occurrence(rule: &Schedule, now: NaiveDateTime) -> Option<NaiveDateTime> {
    if !rule.remind { return None; }
    let time = NaiveTime::parse_from_str(rule.time.as_deref()?, "%H:%M").ok()?;
    let mut cutoff = if time <= now.time() { now.date() } else { now.date().pred_opt()? };
    while rule.shift_holidays && rolls_forward(cutoff) { cutoff = cutoff.pred_opt()?; }
    Some(latest_original(rule, cutoff)?.and_time(time))
}

// Keep each original id when holidays bring several periods onto the same workday.
fn collect_due_group(rule: &Schedule, now: NaiveDateTime, from: Option<NaiveDate>, until: Option<NaiveDate>, dates: &mut Vec<NaiveDate>) {
    let last = match until {
        Some(end) if end <= now.date() => {
            if !rule.remind || !rule.shift_holidays { return; }
            let Some(original) = end.pred_opt().and_then(|date| latest_original(rule, date)) else { return };
            let Some(effective) = effective_date(rule, original) else { return };
            if effective < end || effective > now.date() { return; }
            original
        }
        _ => match latest_occurrence(rule, now) { Some(date) => date.date(), None => return },
    };
    if from.is_some_and(|start| last < start) { return; }
    dates.push(last);
    let mut day = last.pred_opt();
    while let Some(prior) = day {
        if !rule.shift_holidays || from.is_some_and(|start| prior < start) || !rolls_forward(prior) { break; }
        if occurs(rule, prior) { dates.push(prior); }
        day = prior.pred_opt();
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn schedule(date: &str, repeat: &str) -> Schedule {
        Schedule {
            date: date.into(),
            time: Some("09:00".into()),
            repeat: repeat.into(),
            remind: true,
            interval: 1,
            weekdays: vec![],
            shift_holidays: false,
        }
    }
    fn now(date: &str) -> NaiveDateTime {
        NaiveDateTime::parse_from_str(date, "%Y-%m-%d %H:%M").unwrap()
    }
    #[test]
    fn monthly_anchor_and_short_month() {
        let s = schedule("2026-01-31", "monthly");
        assert_eq!(
            latest_occurrence(&s, now("2026-02-28 09:00")),
            Some(now("2026-02-28 09:00"))
        );
        assert_eq!(
            latest_occurrence(&s, now("2026-03-30 12:00")),
            Some(now("2026-02-28 09:00"))
        );
        assert_eq!(
            latest_occurrence(&s, now("2026-03-31 09:00")),
            Some(now("2026-03-31 09:00"))
        );
    }
    #[test]
    fn yearly_leap_day_and_future() {
        let s = schedule("2024-02-29", "yearly");
        assert_eq!(
            latest_occurrence(&s, now("2025-02-28 09:00")),
            Some(now("2025-02-28 09:00"))
        );
        assert_eq!(
            latest_occurrence(&s, now("2028-02-29 09:00")),
            Some(now("2028-02-29 09:00"))
        );
        assert_eq!(latest_occurrence(&s, now("2024-02-28 12:00")), None);
    }
    #[test]
    fn catch_up_only_latest_occurrence() {
        assert_eq!(
            latest_occurrence(&schedule("2025-01-01", "daily"), now("2026-11-17 08:00")),
            Some(now("2026-11-16 09:00"))
        );
        assert_eq!(
            latest_occurrence(&schedule("2026-11-17", "none"), now("2026-11-17 08:00")),
            None
        );
        assert_eq!(
            latest_occurrence(&schedule("2026-11-10", "weekly"), now("2026-11-17 09:00")),
            Some(now("2026-11-17 09:00"))
        );
    }

    #[test]
    fn multiweekday_and_makeup_days_match_month_view() {
        let mut rule = schedule("2026-11-18", "weekly");
        rule.interval = 2;
        rule.weekdays = vec![1, 5];
        for (day, expected) in [("2026-11-18", false), ("2026-11-20", true), ("2026-11-27", false), ("2026-11-30", true)] {
            assert_eq!(occurs(&rule, parse_date(day).unwrap()), expected);
        }
        let rule = schedule("2026-01-01", "workday");
        for (day, expected) in [("2026-01-04", true), ("2026-02-14", true), ("2027-02-12", false), ("2027-02-14", true)] {
            assert_eq!(occurs(&rule, parse_date(day).unwrap()), expected);
        }
    }

    #[test]
    fn holiday_rollover_preserves_all_nominal_ids_and_snoozed_trigger_time() {
        let mut data = AppData::default();
        let mut rule = schedule("2026-10-01", "daily");
        rule.shift_holidays = true;
        data.items.push(serde_json::from_value(serde_json::json!({
            "id":"report", "kind":"task", "text":"工作", "done":false, "archived":false,
            "createdAt":"2026-10-01T00:00:00Z","updatedAt":"2026-10-01T00:00:00Z","schedule":rule
        })).unwrap());
        let at = Local.from_local_datetime(&now("2026-10-08 09:00")).earliest().unwrap();
        let mut ledger = ReminderLedger::default();
        assert_eq!(ledger.tick(&data, at - Duration::minutes(1)), (false, false));
        assert_eq!(ledger.tick(&data, at), (true, true));
        assert_eq!(ledger.receipts.len(), 8);
        let receipt = &mut ledger.receipts[0];
        receipt.snooze_until = Some((at + Duration::minutes(15)).timestamp());
        receipt.status = "snoozed".into();
        assert_eq!(ledger.tick(&data, at + Duration::minutes(15)), (true, true));
        assert_eq!(ledger.receipts[0].snooze_until, Some((at + Duration::minutes(15)).timestamp()));
        data.items[0].trashed = true;
        assert_eq!(ledger.tick(&data, at + Duration::minutes(16)), (true, false));
        assert!(ledger.due(&data).is_empty());
    }

    #[test]
    fn acknowledged_reminder_rearms_only_for_a_new_future_time() {
        let original = "2026-11-17";
        let at = |hour| Local.from_local_datetime(&parse_date(original).unwrap().and_hms_opt(hour, 0, 0).unwrap()).earliest().unwrap();
        for (repeat, one_occurrence) in [("none", false), ("weekly", true), ("weekly", false)] {
            let mut data = AppData::default();
            let previous: Item = serde_json::from_value(serde_json::json!({
                "id": "report", "kind": "task", "text": "周报", "done": false, "archived": false,
                "createdAt": "2026-11-17T00:00:00Z", "updatedAt": "2026-11-17T00:00:00Z",
                "schedule": schedule(original, repeat)
            })).unwrap();
            data.items.push(previous.clone());
            let mut ledger = ReminderLedger::default();
            assert!(ledger.tick(&data, at(9)).1);
            assert!(ledger.act(&key("report", original), "dismiss", None).unwrap());

            let updated = &mut data.items[0];
            updated.text = "补充了正文".into();
            ledger.rearm_rescheduled(&previous, updated, at(10));
            assert_eq!(ledger.receipts[0].status, "dismissed");
            updated.schedule.as_mut().unwrap().time = Some("08:00".into());
            ledger.rearm_rescheduled(&previous, updated, at(10));
            assert_eq!(ledger.receipts[0].status, "dismissed");
            updated.schedule.as_mut().unwrap().time = Some("15:00".into());
            updated.schedule.as_mut().unwrap().remind = false;
            ledger.rearm_rescheduled(&previous, updated, at(10));
            assert_eq!(ledger.receipts[0].status, "dismissed");

            *updated = previous.clone();
            if one_occurrence {
                updated.overrides.insert(original.into(), crate::storage::OccurrenceOverride {
                    date: original.into(), time: Some("15:00".into()), skipped: false, remind: None, original_remind: Some(true),
                });
            } else {
                updated.schedule.as_mut().unwrap().time = Some("15:00".into());
            }
            let mut same_instant = ledger.clone();
            same_instant.receipts[0].occurrence = at(15).with_timezone(&chrono::Utc).to_rfc3339_opts(chrono::SecondsFormat::Secs, true);
            same_instant.rearm_rescheduled(&previous, updated, at(10));
            assert_eq!(same_instant.receipts[0].status, "dismissed");
            ledger.rearm_rescheduled(&previous, updated, at(10));
            let saved = serde_json::to_vec(&ledger).unwrap();
            // 改到 15:00 后关闭应用，再改回已确认的 09:00 或另一个过去时刻。
            for new_time in ["09:00", "08:00", "17:00"] {
                let mut changed = data.clone();
                let current = &mut changed.items[0];
                if one_occurrence {
                    current.overrides.get_mut(original).unwrap().time = Some(new_time.into());
                } else {
                    current.schedule.as_mut().unwrap().time = Some(new_time.into());
                }
                let mut edited: ReminderLedger = serde_json::from_slice(&saved).unwrap();
                edited.rearm_rescheduled(&data.items[0], current, at(11));
                edited.validate(&changed).unwrap();
                let mut restarted: ReminderLedger = serde_json::from_slice(&serde_json::to_vec(&edited).unwrap()).unwrap();
                assert_eq!(restarted.tick(&changed, at(15)), (false, false));
                if new_time == "17:00" {
                    assert_eq!(restarted.tick(&changed, at(17)), (true, true));
                    assert!(restarted.receipts[0].dismissed_occurrence.is_none());
                    assert_eq!(restarted.tick(&changed, at(18)), (false, false));
                } else {
                    assert_eq!(restarted.receipts[0].status, "dismissed");
                }
            }
            let mut reopened: ReminderLedger = serde_json::from_slice(&saved).unwrap();
            assert_eq!(reopened.receipts.len(), 1);
            assert_eq!(reopened.tick(&data, at(14)), (false, false));
            assert_eq!(reopened.tick(&data, at(15)), (true, true));
            assert_eq!(reopened.tick(&data, at(16)), (false, false));
            assert_eq!(reopened.receipts[0].occurrence_date, original);
            assert_eq!(reopened.tick(&data, at(16) + Duration::weeks(1)).1, repeat == "weekly");
        }
    }

    #[test]
    fn snoozed_occurrence_recovers_after_undo_and_dismissal_does_not() {
        let mut data = AppData::default();
        data.items.push(
            serde_json::from_value(serde_json::json!({
                "id": "report", "kind": "task", "text": "周报", "done": false,
                "archived": false, "createdAt": "2026-11-17T00:00:00Z",
                "updatedAt": "2026-11-17T00:00:00Z", "schedule": schedule("2026-11-17", "daily")
            }))
            .unwrap(),
        );
        let first = Local
            .from_local_datetime(&now("2026-11-17 09:00"))
            .earliest()
            .unwrap();
        let mut ledger = ReminderLedger::default();
        assert_eq!(ledger.tick(&data, first), (true, true));
        let reminder = &mut ledger.receipts[0];
        reminder.status = "snoozed".into();
        reminder.snooze_until = Some((first + Duration::minutes(5)).timestamp());
        data.items[0].completed_dates.push("2026-11-17".into());
        assert_eq!(
            ledger.tick(&data, first + Duration::minutes(1)),
            (true, false)
        );
        assert_eq!(ledger.receipts[0].status, "cancelled");
        data.items[0].completed_dates.clear();
        assert_eq!(
            ledger.tick(&data, first + Duration::minutes(2)),
            (true, false)
        );
        assert_eq!(ledger.receipts[0].status, "snoozed");
        assert_eq!(
            ledger.tick(&data, first + Duration::minutes(5)),
            (true, true)
        );
        let key = ledger.receipts[0].key.clone();
        assert!(ledger.act(&key, "dismiss", None).unwrap());
        data.items[0].archived = true;
        ledger.tick(&data, first + Duration::minutes(6));
        data.items[0].archived = false;
        assert_eq!(
            ledger.tick(&data, first + Duration::minutes(7)),
            (false, false)
        );
        assert_eq!(ledger.receipts[0].status, "dismissed");
        assert_eq!(ledger.tick(&data, first + Duration::days(1)), (true, true));
        assert_eq!(ledger.receipts[1].occurrence_date, "2026-11-18");
    }

    #[test]
    fn single_occurrence_override_can_enable_or_mute_reminder_independently() {
        let mut data = AppData::default();
        let mut silent_series = schedule("2026-12-03", "weekly");
        silent_series.remind = false;
        silent_series.time = Some("11:00".into());
        let mut item: Item = serde_json::from_value(serde_json::json!({
            "id": "weekly-report", "kind": "task", "text": "周报", "done": false, "archived": false,
            "createdAt": "2026-12-03T00:00:00Z", "updatedAt": "2026-12-03T00:00:00Z",
            "schedule": silent_series
        })).unwrap();
        item.overrides.insert("2026-12-10".into(), crate::storage::OccurrenceOverride {
            date: "2026-12-10".into(), time: Some("11:15".into()), skipped: false,
            remind: Some(true), original_remind: Some(false),
        });
        data.items.push(item);

        let mut ledger = ReminderLedger::default();
        let at_11_15 = Local.from_local_datetime(&now("2026-12-10 11:15")).earliest().unwrap();
        assert_eq!(ledger.tick(&data, at_11_15), (true, true));
        assert_eq!(ledger.due(&data).len(), 1);
        assert_eq!(ledger.due(&data)[0].occurrence_date, "2026-12-10");

        // 下一周依然继承系列设置（remind: false），不会误弹。
        let next_week = Local.from_local_datetime(&now("2026-12-17 11:00")).earliest().unwrap();
        assert_eq!(ledger.tick(&data, next_week), (false, false));
        assert_eq!(ledger.due(&data).len(), 1);

        // 反过来：系列开了提醒，但单期显式关闭提醒时不弹。
        data.items[0].schedule.as_mut().unwrap().remind = true;
        data.items[0].overrides.get_mut("2026-12-10").unwrap().remind = Some(false);
        assert!(due_at(&data.items[0], parse_date("2026-12-10").unwrap()).is_none());
        assert!(due_at(&data.items[0], parse_date("2026-12-17").unwrap()).is_some());
    }

    #[test]
    fn supports_extended_snooze_and_weekend_rollover_beyond_calendar_years() {
        let mut rule = schedule("2028-01-08", "daily");
        rule.shift_holidays = true;
        // 2028-01-08 为周六，无内置法定日历时按周末顺延至周一 2028-01-10
        assert_eq!(
            effective_date(&rule, parse_date("2028-01-08").unwrap()),
            Some(parse_date("2028-01-10").unwrap())
        );

        let mut ledger = ReminderLedger::default();
        ledger.receipts.push(Receipt {
            key: "a/2026-12-10".into(),
            item_id: "a".into(),
            schedule_key: String::new(),
            occurrence: "2026-12-10T09:00:00+08:00".into(),
            occurrence_date: "2026-12-10".into(),
            status: "pending".into(),
            snooze_until: None,
            dismissed_occurrence: None,
        });
        assert!(ledger.act("a/2026-12-10", "snooze", Some(60)).unwrap());
        assert_eq!(ledger.receipts[0].status, "snoozed");
        assert!(ledger.receipts[0].snooze_until.is_some());

        ledger.receipts.push(Receipt {
            key: "b/2026-12-10".into(),
            item_id: "b".into(),
            schedule_key: String::new(),
            occurrence: "2026-12-10T09:00:00+08:00".into(),
            occurrence_date: "2026-12-10".into(),
            status: "pending".into(),
            snooze_until: None,
            dismissed_occurrence: None,
        });
        assert!(ledger.act("b/2026-12-10", "snooze", Some(720)).unwrap());

        ledger.receipts.push(Receipt {
            key: "c/2026-12-10".into(),
            item_id: "c".into(),
            schedule_key: String::new(),
            occurrence: "2026-12-10T09:00:00+08:00".into(),
            occurrence_date: "2026-12-10".into(),
            status: "pending".into(),
            snooze_until: None,
            dismissed_occurrence: None,
        });
        assert!(ledger.act("c/2026-12-10", "snooze", Some(0)).is_err());
        assert!(ledger.act("c/2026-12-10", "snooze", Some(5000)).is_err());
    }
}
