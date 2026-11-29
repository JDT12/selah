import { useMemo, useState } from 'react';
import Icon from './Icon.jsx';
import { formatShortDate, relativeDay, todayStr } from '../time.js';
import { ITEM_LABELS, STUDY_KINDS } from '../studyPlans.js';
import { STAGES } from './WritingBoard.jsx';

const plural = (n, w, many = `${w}s`) => `${n} ${n === 1 ? w : many}`;
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const CHAPTER_STATUS = Object.fromEntries(STAGES.map((st) => [st.key, st.label]));

function paceText(p, v) {
  if (!p.total) return 'Nothing scheduled yet';
  if (p.done === p.total) return 'All done';
  const parts = [`${p.done} of ${p.total} done`];
  if (p.behind) parts.push(`${p.behind} behind`);
  if (p.perWeek && v.targetDate) parts.push(`about ${p.perWeek} a week to finish by ${formatShortDate(v.targetDate)}`);
  return parts.join(' · ');
}

/**
 * 14.5.1: a Desk project shared with me (a study, teaching series, course, writing project or class) as its Desk page
 * shows it in the owner's Selah, read-only: progress, the schedule (a course's weeks with their lessons and aims; a
 * writing project's chapters) and its notes. Anything with a note in the share opens it (onOpen(key)).
 */
export default function SharedProject({ share, view: v, onOpen, canBuild = false, buildable = () => false, onBuild = null }) {
  const [showDone, setShowDone] = useState(false);
  const kind = STUDY_KINDS[v.kind] ?? STUDY_KINDS.self;
  const preaching = v.kind === 'preaching';
  const t = todayStr();
  const groups = useMemo(() => {
    const weekly = new Map();
    for (const i of v.items.filter((x) => x.week).sort((a, b) => a.week - b.week)) {
      if (!weekly.has(i.week)) weekly.set(i.week, []);
      weekly.get(i.week).push(i);
    }
    const rest = v.items.filter((x) => !x.week);
    const open = rest.filter((i) => !i.done);
    return {
      weeks: [...weekly],
      behind: open.filter((i) => i.date && i.date < t),
      upcoming: open.filter((i) => i.date && i.date >= t),
      undated: open.filter((i) => !i.date),
      done: rest.filter((i) => i.done),
    };
  }, [v, t]);

  // 14.5.2: with Can edit or Full control, a lesson, sermon or Bible study opens straight into its builder too.
  const noteBtn = (key, icon, label) => key != null && (
    <>
      {canBuild && onBuild && buildable(key) && (
        <button type="button" className="btn btn-small study-item-note" onClick={() => onBuild(key)} title="Edit it with them in its builder, live">
          <Icon name="steps" size={13} /> Edit in builder
        </button>
      )}
      <button type="button" className="btn btn-small study-item-note" onClick={() => onOpen(key)}><Icon name={icon} size={13} /> {label}</button>
    </>
  );
  const check = (done) => (
    <span className={`task-check ${done ? 'is-on' : ''}`} role="img" aria-label={done ? 'Done' : 'Not done'}>{done && <Icon name="check" size={13} />}</span>
  );
  const row = (item) => (
    <li key={item.id} className={`study-item ${item.done ? 'is-done' : ''}`}>
      {check(item.done)}
      <div className="study-item-main">
        <span className="study-item-title">{item.title}</span>
        <span className="study-item-meta">
          <span className="study-item-kind">{item.part || (preaching && item.kind === 'session' ? 'Sermon' : ITEM_LABELS[item.kind])}</span>
          {item.ref && !item.title.includes(item.ref) && <span>{item.ref}</span>}
        </span>
      </div>
      {item.date && <span className={`study-item-date ${!item.done && item.date < t ? 'is-late' : ''}`}>{relativeDay(item.date)}</span>}
      {noteBtn(item.key, preaching && item.kind === 'session' ? 'lectern' : item.study ? 'bible' : 'note',
        item.study ? 'Study' : item.kind === 'session' ? (preaching ? 'Sermon' : 'Lesson') : 'Notes')}
    </li>
  );
  const week = (w) => (
    <li key={`w${w.week}`} className={`study-item shared-week ${w.done ? 'is-done' : ''}`}>
      {check(w.done)}
      <div className="study-item-main">
        <span className="study-item-title">{w.title}</span>
        <span className="study-item-meta">
          <span className="study-item-kind">{w.recap ? 'Review week' : `Week ${w.week}`}</span>
          {w.ref && !w.title.includes(w.ref) && <span>{w.ref}</span>}
          {w.lesson?.minutes && <span>{w.lesson.minutes} min</span>}
          {w.lesson && <span>{w.lesson.complete ? 'Lesson written' : 'Lesson started'}</span>}
        </span>
        {w.lesson?.big && <span className="shared-week-line"><strong>Big idea:</strong> {w.lesson.big}</span>}
        {w.study?.keeper && <span className="shared-week-line"><strong>Keeper:</strong> {w.study.keeper}</span>}
      </div>
      {w.date && <span className={`study-item-date ${!w.done && w.date < t ? 'is-late' : ''}`}>{relativeDay(w.date)}</span>}
      {noteBtn(w.study?.key, 'bible', 'Study')}
      {noteBtn(w.lesson?.key, 'note', 'Lesson')}
    </li>
  );

  const aims = v.course?.aims && ['know', 'feel', 'do'].filter((k) => v.course.aims[k]);
  const words = v.chapters?.reduce((n, c) => n + c.words, 0) ?? 0;

  return (
    <div className={`shared-project study-detail study-c-${v.color}`}>
      <p className="muted shared-project-chips">
        <span className="study-kind-chip"><Icon name={kind.icon} size={13} /> {v.course ? 'Course' : kind.label}</span>
        {v.status !== 'active' && <span className="study-kind-chip">{v.status === 'done' ? 'Finished' : 'Archived'}</span>}
        {v.grade?.percent != null && <span className="study-kind-chip">Grade {v.grade.letter ?? ''} {Math.round(v.grade.percent)}%</span>}
        {v.course && Number.isInteger(v.course.classDay) && <span> · {DAYS[v.course.classDay]}s{v.course.minutes ? `, ${v.course.minutes} minutes` : ''}</span>}
        {v.startDate && <span> · from {formatShortDate(v.startDate)}</span>}
        {v.targetDate && <span> · to finish by {formatShortDate(v.targetDate)}</span>}
      </p>
      {v.progress.total > 0 && (
        <section className="study-progress">
          <div className="study-bar" role="progressbar" aria-valuenow={Math.round((v.progress.done / v.progress.total) * 100)} aria-valuemin={0} aria-valuemax={100}>
            <span style={{ width: `${Math.round((v.progress.done / v.progress.total) * 100)}%` }} />
          </div>
          <span className={v.progress.behind ? 'is-behind' : ''}>{paceText(v.progress, v)}</span>
        </section>
      )}

      <div className="study-columns">
        <section className="study-schedule">
          {v.chapters && (
            <>
              <h2>Chapters</h2>
              {!v.chapters.length && <p className="muted study-empty">No chapters yet.</p>}
              <ul className="study-items">
                {v.chapters.map((c, i) => (
                  <li key={`c${i}`} className="study-item">
                    <div className="study-item-main">
                      <span className="study-item-title">{c.title || 'Untitled'}</span>
                      <span className="study-item-meta">
                        <span className="study-item-kind">{CHAPTER_STATUS[c.status] ?? c.status}</span>
                        <span>{c.goal ? `${c.words.toLocaleString()} of ${Number(c.goal).toLocaleString()} words` : plural(c.words, 'word')}</span>
                      </span>
                    </div>
                    {noteBtn(c.key, 'note', 'Read')}
                  </li>
                ))}
              </ul>
              {v.chapters.length > 0 && <p className="muted">{plural(words, 'word')} in all{v.goal ? ` of ${Number(v.goal).toLocaleString()}` : ''}</p>}
            </>
          )}
          {v.weeks ? (
            <>
              <h2>Weeks</h2>
              <ul className="study-items">{v.weeks.map(week)}</ul>
            </>
          ) : (
            <>
              <h2>{v.kind === 'writing' ? 'Milestones' : 'Schedule'}</h2>
              {!v.items.length && <p className="muted study-empty">Nothing scheduled yet.</p>}
              {groups.weeks.map(([n, items]) => {
                const left = items.filter((i) => !i.done).length;
                return (
                  <details key={n} className="study-week" open={left > 0}>
                    <summary><h3 className="study-group">Week {n}</h3><span className="muted">{left ? `${items.length - left} of ${items.length} done` : 'All done'}</span></summary>
                    <ul className="study-items">{items.map(row)}</ul>
                  </details>
                );
              })}
              {groups.behind.length > 0 && <><h3 className="study-group is-behind">Behind</h3><ul className="study-items">{groups.behind.map(row)}</ul></>}
              {groups.upcoming.length > 0 && <><h3 className="study-group">Coming up</h3><ul className="study-items">{groups.upcoming.map(row)}</ul></>}
              {groups.undated.length > 0 && <><h3 className="study-group">No date</h3><ul className="study-items">{groups.undated.map(row)}</ul></>}
              {groups.done.length > 0 && (
                <>
                  <button type="button" className="link-btn study-done-toggle" onClick={() => setShowDone(!showDone)}>
                    <Icon name={showDone ? 'chevronDown' : 'chevronRight'} size={13} /> {plural(groups.done.length, 'done item')}
                  </button>
                  {showDone && <ul className="study-items">{groups.done.map(row)}</ul>}
                </>
              )}
            </>
          )}
        </section>

        <aside className="study-side">
          {aims?.length > 0 && (
            <section>
              <div className="study-side-head"><h2>Aims</h2></div>
              {aims.map((k) => <p key={k} className="shared-aim"><strong>{{ know: 'Know', feel: 'Feel', do: 'Do' }[k]}:</strong> {v.course.aims[k]}</p>)}
            </section>
          )}
          <section>
            <div className="study-side-head"><h2>Notes</h2></div>
            {!v.notes.length && <p className="muted">No other notes in it.</p>}
            {v.notes.map((n) => (
              <button key={n.key} type="button" className="shared-project-note" onClick={() => onOpen(n.key)}>
                <span className="shared-item-title">{n.title || 'Untitled'}</span>
                {n.snippet && <span className="muted">{n.snippet}</span>}
              </button>
            ))}
          </section>
          <p className="muted shared-project-foot"><Icon name={canBuild ? 'pen' : 'lock'} size={12} /> {share.ownerName}’s {v.course ? 'course' : kind.label.toLowerCase()}, as it is on their Desk. {canBuild ? 'You can edit its notes and builders with them; only they can change its schedule.' : 'Only they can change it.'}</p>
        </aside>
      </div>
    </div>
  );
}
