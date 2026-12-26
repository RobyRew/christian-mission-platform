/**
 * What an applicant has been told of their application (docs/slices/P1-24.md, 2.3, rule 10). The status is the office's:
 * it changes with the press, and for as long as the press can be taken back (`undo_time`, 0085_answer_undone.sql) the
 * email of it waits. A page that read the status itself said the answer before the email did, and said it again as
 * something else when the office took it back. So every page of the applicant asks here:
 *
 * - while an answer can be taken back, the status is the one from before it. What the person did themselves since then, a
 *   sending or a withdrawal, is theirs and counts at once;
 * - "in review" is a word of the office. The person reads that we have what they wrote, before and after somebody opened
 *   it: two friends who compare their pages do not see the order in which the office works;
 * - an application somebody of the office closed is not one the person withdrew;
 * - the forms of the person carry `toldVersion`, and not the version of the row, which every press of the office raises:
 *   in the source of the page the number said that somebody had opened the application, and that an answer was taken back.
 *
 * The person's own context reads the events of their own application (`application_event_own`, 0021_application.sql).
 */

/** The status of the application named `a` in the statement, as its applicant has been told it. */
export function toldStatus(a: string): string {
  return `(select case told.status when 'in_review' then 'submitted' else told.status end
     from (select coalesce(
             (select e.from_status
                from application_event e
               where e.application_id = ${a}.id and e.kind = 'status' and e.created_at > now() - undo_time()
                 and not exists (
                   select from application_event own
                    where own.application_id = ${a}.id and own.kind in ('submitted', 'withdrawn')
                      and own.created_at >= e.created_at
                 )
               order by e.created_at, e.id limit 1),
             ${a}.status) as status) told)`;
}

/**
 * The version of the application named `a` as its applicant may know it: the version of the row without the acts of the
 * office they are told nothing of. Those are that somebody opened it, an answer that can still be taken back, and one that
 * was, with the act that took it back. It changes with what the person did and with an answer that is told, so that a form
 * drawn before either is refused as stale, and with nothing else.
 */
export function toldVersion(a: string): string {
  return `(${a}.version - (
     select count(*)
       from application_event e
      where e.application_id = ${a}.id
        and (e.kind = 'undone'
             or (e.kind = 'status'
                 and ((e.from_status = 'submitted' and e.to_status = 'in_review')
                      or e.created_at > now() - undo_time()
                      or (select n.kind from application_event n
                           where n.application_id = e.application_id and n.created_at > e.created_at
                           order by n.created_at, n.id limit 1) = 'undone')))
   ))::integer`;
}

/** Whether the application named `a` was withdrawn by the office and not by its applicant. */
export function closedByUs(a: string): string {
  return `(${a}.status = 'withdrawn' and coalesce(
     (select e.kind = 'status'
        from application_event e
       where e.application_id = ${a}.id and e.to_status = 'withdrawn'
       order by e.created_at desc, e.id desc limit 1), false))`;
}
