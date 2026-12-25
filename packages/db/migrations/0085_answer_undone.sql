-- An answer to an application that can be taken back for 30 seconds (docs/slices/P1-22.md, 3.1 and item 1 of
-- "What the database has to learn"). Staff press the wrong button. Until here the email of a decision left at
-- once and nothing could recall it, and an accepted application went back only to "In review", which closes the
-- person's form and has already taken them out of their team.
--
-- Three things:
--
-- 1. The message of a decision names the act that caused it, waits 30 seconds, and can be recalled while it
--    waits.
-- 2. What a decision changes is kept beside it for those 30 seconds: the status, the dates, the place in a team
--    and the tasks that went with it.
-- 3. One function puts all of it back, for the person who decided, under the permission of the act.

-- ---------------------------------------------------------------------------------------------------------
-- 1. The message waits.
-- ---------------------------------------------------------------------------------------------------------

alter table email_outbox
  -- The act the message tells of, for one that can be taken back: the id of its row in `application_undo`. No
  -- key, as the row of the act goes long before the message does.
  add column act uuid;

-- `recalled`: withdrawn before the lane took it, by the act it told of being undone. A final state, as the
-- others that follow a refusal: the content goes, and a sensitive address with it.
alter table email_outbox drop constraint email_outbox_state_check;
alter table email_outbox
  add constraint email_outbox_state_check check (
    state in (
      'queued', 'sending', 'sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained', 'recalled'
    )
  ),
  add constraint email_outbox_recalled check (state <> 'recalled' or act is not null);

alter table email_outbox drop constraint email_outbox_sent;
alter table email_outbox
  add constraint email_outbox_sent check (
    case
      when state in ('sent', 'complained') then sent_at is not null
      when state in ('queued', 'sending', 'failed', 'suppressed', 'limited', 'recalled') then sent_at is null
      else true
    end
  );

alter table email_outbox drop constraint email_outbox_recipient_check;
alter table email_outbox
  add constraint email_outbox_recipient_check check (
    is_mail_address(recipient)
    or (
      recipient is null
      and recipient_class = 'C3'
      and state in ('sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained', 'recalled')
    )
  );

create or replace function email_outbox_clear_content() returns trigger
language plpgsql
as $$
begin
  if new.state in ('sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained', 'recalled') then
    new.subject := null;
    new.body_text := null;
    new.body_html := null;
    if new.recipient_class = 'C3' then
      new.recipient := null;
    end if;
  end if;
  return new;
end;
$$;

grant insert (act) on email_outbox to app_rw;

-- How long an act can be taken back, and how long its message waits.
create function undo_time() returns interval
language sql immutable
as $$ select interval '30 seconds' $$;

revoke execute on function undo_time() from public;
grant execute on function undo_time() to app_rw, worker_rw;

-- The earliest hour of such a message is the database's: the service names the act and holds no right to the
-- hour. The lane takes it from then on by its priority and its limits, as any other.
create function email_outbox_waits() returns trigger
language plpgsql
as $$
begin
  new.next_attempt_at := now() + public.undo_time();
  return new;
end
$$;

create trigger email_outbox_waits
  before insert on email_outbox
  for each row when (new.act is not null)
  execute function email_outbox_waits();
alter table email_outbox enable always trigger email_outbox_waits;

-- A phone is told of a decision by a push, which the job sent within seconds: it waits for the same time, or it
-- would say what the email does not say yet. The notice inside the platform is written at once, as the status is.
drop policy notification_push on notification;
create policy notification_push on notification
  for select to worker_rw
  using (
    ctx_system() = 'push-delivery'
    and (kind <> 'application_status' or created_at <= now() - undo_time())
  );

-- ---------------------------------------------------------------------------------------------------------
-- 2. What was there before a decision. Class C2: who decided, and where a person was placed. One row for an
-- application, its latest decision's, and none older than a minute after the next decision of anyone.
-- ---------------------------------------------------------------------------------------------------------

create table application_undo (
  act uuid primary key default gen_random_uuid(),
  application_id uuid not null unique references application (id) on delete cascade,
  decided_by uuid not null references person (id) on delete cascade,
  from_status text not null check (
    from_status in ('submitted', 'in_review', 'accepted', 'waitlisted', 'declined', 'withdrawn')
  ),
  -- The version before the act.
  version integer not null check (version >= 1),
  withdrawn_at timestamptz,
  updated_at timestamptz not null,
  -- The membership and the assignments that end with an acceptance, as they were; null for none.
  member jsonb,
  tasks jsonb not null default '[]' check (jsonb_typeof(tasks) = 'array'),
  decided_at timestamptz not null default now(),
  -- The transaction that takes it back, while it does. No committed row carries one.
  undoing xid8
);

create index application_undo_decided_by on application_undo (decided_by);
create index application_undo_decided_at on application_undo (decided_at);

alter table application_undo enable row level security;
alter table application_undo force row level security;

-- The functions below alone reach it.
create policy application_undo_owner on application_undo
  for all to migrator
  using (true)
  with check (true);

-- Whether this transaction is taking an answer back, at this moment. The guards and the notices below stand
-- aside for it: it writes back rows that stood there, which no other statement may write. The mark is a row no
-- service can write, and not a setting, which any service could set. Asked by policies and triggers, so every
-- role that reaches a table with one of them may run it.
create function application_undoing() returns boolean
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select pg_current_xact_id_if_assigned() is not null
     and exists (
       select from public.application_undo u where u.undoing = pg_current_xact_id_if_assigned()
     )
$$;

revoke execute on function application_undoing() from public;
grant execute on function application_undoing() to app_rw, worker_rw, web_ro;

-- Keeps what a decision is about to change and gives the id of the act, which the message then names. Called in
-- the transaction of the decision, before the status is written, on the row it has locked.
create function application_undo_keep(application uuid) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  found_row public.application;
  kept uuid;
begin
  select a.* into found_row from public.application a
   where a.id = application_undo_keep.application
     and a.submitted_at is not null
     and a.person_id is distinct from public.ctx_person()
     and public.application_in_reach('applications.decide', a.season_id, a.region_id);
  if not found or public.ctx_person() is null
     or public.ctx_purpose() is distinct from 'applications.decide' then
    raise exception 'A decision is kept in a context made for it, for an application it reaches'
      using errcode = '42501';
  end if;

  -- What nobody can take back any more goes with the next decision.
  delete from public.application_undo u
   where u.act in (
     select o.act from public.application_undo o
      where o.decided_at < now() - interval '1 minute'
      for update skip locked
   );
  delete from public.application_undo u where u.application_id = found_row.id;

  insert into public.application_undo
    (application_id, decided_by, from_status, version, withdrawn_at, updated_at, member, tasks)
  values (
    found_row.id, public.ctx_person(), found_row.status, found_row.version, found_row.withdrawn_at,
    found_row.updated_at,
    (select to_jsonb(m) from public.team_member m
      where m.person_id = found_row.person_id and m.season_id = found_row.season_id),
    coalesce(
      (select jsonb_agg(to_jsonb(t))
         from public.team_member m
         join public.task_assignee t on t.team_id = m.team_id and t.person_id = m.person_id
        where m.person_id = found_row.person_id and m.season_id = found_row.season_id),
      '[]'::jsonb
    )
  )
  returning act into kept;
  return kept;
end
$$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Taking it back.
-- ---------------------------------------------------------------------------------------------------------

-- The history says it in a line of its own: nobody moved the application a second time.
alter table application_event drop constraint application_event_kind_check;
alter table application_event
  add constraint application_event_kind_check check (
    kind in (
      'created', 'submitted', 'edited', 'withdrawn',
      'guardian_requested', 'guardian_consented', 'guardian_declined', 'guardian_recorded',
      'status', 'document_added', 'document_removed', 'undone'
    )
  );

-- What the owner writes and reads while it takes an answer back, and at no other moment.
create policy application_undo_write on application
  for update to migrator
  using ((select application_undoing()))
  with check ((select application_undoing()));
create policy application_event_undone on application_event
  for insert to migrator
  with check (kind = 'undone' and (select application_undoing()));
create policy email_outbox_recall on email_outbox
  for update to migrator
  using (act is not null and state = 'queued' and (select application_undoing()))
  with check (act is not null and state = 'recalled');
create policy team_member_undo on team_member
  for insert to migrator
  with check ((select application_undoing()));
create policy applicant_pass_undo on applicant_pass
  for update to migrator
  using ((select application_undoing()))
  with check ((select application_undoing()));
create policy notification_undo_read on notification
  for select to migrator
  using (kind = 'application_status' and (select application_undoing()));
create policy notification_undo on notification
  for delete to migrator
  using (kind = 'application_status' and (select application_undoing()));
create policy travel_details_undo on travel_details
  for select to migrator
  using ((select application_undoing()));

-- The guards hold what no ordinary statement may do: an accepted application does not go back to "Sent", a
-- revoked role does not stand up again, a person is not placed in a team by a trigger. The function below does
-- those three, of rows that stood so half a minute earlier, and asks its own questions first.
drop trigger application_guard on application;
create trigger application_guard
  before insert or update or delete on application
  for each row when (not public.application_undoing())
  execute function application_guard();
alter table application enable always trigger application_guard;

drop trigger role_assignment_guard on role_assignment;
create trigger role_assignment_guard
  before insert or update or delete on role_assignment
  for each row when (not public.application_undoing())
  execute function role_assignment_guard();
alter table role_assignment enable always trigger role_assignment_guard;

drop trigger team_member_guard on team_member;
create trigger team_member_guard
  before insert or update or delete on team_member
  for each row when (not public.application_undoing())
  execute function team_member_guard();
alter table team_member enable always trigger team_member_guard;

-- Nobody is told a second time of what they were told before.
drop trigger application_status_notify on application;
create trigger application_status_notify
  after update of status on application
  for each row when (not public.application_undoing())
  execute function application_status_notify();
drop trigger task_assignee_notify on task_assignee;
create trigger task_assignee_notify
  after insert on task_assignee
  for each row when (not public.application_undoing())
  execute function task_assignee_notify();

-- A withdrawal that comes back as it was ended the passes when it was made; one given since stays.
drop trigger applicant_pass_end on application;
create trigger applicant_pass_end
  after update of status on application
  for each row when (new.status = 'withdrawn' and old.status is distinct from new.status
                     and not public.application_undoing())
  execute function applicant_pass_end();
alter table application enable always trigger applicant_pass_end;

-- Puts an application back as it was before the caller's own latest decision, in the caller's transaction:
-- its status and dates, the message withdrawn, the roles, the place in a team and the tasks that ended with an
-- acceptance, the passes a withdrawal ended, and the notice the person was given. `expected` is the version the
-- caller saw after the decision.
--
-- `undone`, also for the same request a second time, or why nothing was: `none` when there is no such decision
-- of theirs in their reach, `changed` when anything else changed the application since, `late` after 30
-- seconds, `leaving` when the lane has taken the message. The mark of the transaction is set first, as the
-- policies above ask it, and taken away with the row, or by hand before a refusal.
create function application_undo_take(application uuid, expected integer) returns text
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  kept public.application_undo;
  found_row public.application;
  made public.application_event;
  why text;
  back uuid[];
  changed uuid;
begin
  if public.ctx_person() is null or public.ctx_purpose() is distinct from 'applications.decide' then
    raise exception 'A decision is taken back in a context made for deciding'
      using errcode = '42501';
  end if;
  update public.application_undo u set undoing = pg_current_xact_id()
   where u.application_id = application_undo_take.application and u.decided_by = public.ctx_person()
  returning u.* into kept;
  if not found then
    -- The same press sent twice: the first one put it back, nothing has changed since, and the second is told so too.
    if exists (
      select from public.application a
        join public.application_event e on e.application_id = a.id
       where a.id = application_undo_take.application
         and a.version - 1 = application_undo_take.expected
         and public.application_in_reach('applications.decide', a.season_id, a.region_id)
         and e.kind = 'undone' and e.actor_person = public.ctx_person()
         and not exists (
           select from public.application_event l
            where l.application_id = a.id and l.created_at > e.created_at
         )
    ) then
      return 'undone';
    end if;
    return 'none';
  end if;

  select a.* into found_row from public.application a
   where a.id = kept.application_id
     and a.person_id is distinct from public.ctx_person()
     and public.application_in_reach('applications.decide', a.season_id, a.region_id)
     for update;
  if not found then
    why := 'none';
  else
    -- The decision itself, as its own line of the history says it.
    select e.* into made from public.application_event e
     where e.application_id = kept.application_id
       and e.kind = 'status'
       and e.created_at = kept.decided_at
       and e.actor_person = kept.decided_by
       and e.from_status = kept.from_status
       and e.to_status = found_row.status;
    if not found
       or found_row.version <> kept.version + 1
       or found_row.version is distinct from application_undo_take.expected
       or exists (
         select from public.application_event e
          where e.application_id = kept.application_id and e.created_at > kept.decided_at
       )
       or exists (
         select from public.season s where s.id = found_row.season_id and s.state = 'archived'
       )
       -- An acceptance someone has already built on: a place in a team, a journey, a contribution.
       or (found_row.status = 'accepted' and exists (
         select from public.team_member m
          where m.person_id = found_row.person_id and m.season_id = found_row.season_id
            and m.updated_at >= kept.decided_at
       ))
       or exists (
         select from public.travel_details d
          where d.application_id = kept.application_id and d.updated_at >= kept.decided_at
       )
       or exists (
         select from public.contribution c
          where c.application_id = kept.application_id and c.set_at >= kept.decided_at
       )
       or (kept.member is not null and not exists (
         select from public.team t
          where t.id = (kept.member ->> 'team_id')::uuid and t.season_id = found_row.season_id
       )) then
      why := 'changed';
    -- The clock and not the start of the transaction, which may have waited for the row.
    elsif clock_timestamp() > kept.decided_at + public.undo_time() then
      why := 'late';
    elsif made.outbox_id is not null then
      -- Waits for a step of the lane that is taking the message, and then finds it taken. A message tried once and
      -- queued again after a fault of the server may have arrived all the same, so it has begun to leave.
      update public.email_outbox m set state = 'recalled'
       where m.id = made.outbox_id and m.act = kept.act and m.state = 'queued' and m.attempts = 0;
      if not found then
        why := 'leaving';
      end if;
    end if;
  end if;
  if why is not null then
    update public.application_undo u set undoing = null where u.act = kept.act;
    return why;
  end if;

  if kept.from_status = 'accepted' then
    -- The roles this decision ended, before the status is written: the role of an acceptance is given again
    -- only to whoever has none.
    with recursive ended as (
      select s.id
        from public.role_assignment s
       where s.person_id = found_row.person_id
         and s.revoked_at = kept.decided_at
         and s.revoked_by = kept.decided_by
         and ((s.role = 'missionary' and s.scope_type = 'season' and s.season_id = found_row.season_id)
              or (s.role in ('team_leader', 'assistant_leader') and s.scope_type = 'team'
                  and exists (
                    select from public.team t where t.id = s.team_id and t.season_id = found_row.season_id
                  )))
      union
      select d.id
        from public.role_assignment d
        join ended on d.delegated_from = ended.id
       where d.revoked_at = kept.decided_at and d.revoked_by = kept.decided_by
    )
    select array_agg(ended.id) into back from ended;
    foreach changed in array coalesce(back, '{}') loop
      update public.role_assignment s set revoked_at = null, revoked_by = null where s.id = changed;
      insert into public.audit_event (action, entity, entity_id, fields)
      values ('role_assignment.grant', 'role_assignment', changed::text, '{revoked_at,revoked_by}');
    end loop;
    -- The word that a delegation ended, while nobody was sent it.
    delete from public.delegation_notice n
     where n.assignment_id = any (coalesce(back, '{}'))
       and n.happened = 'ended' and n.created_at = kept.decided_at and n.sent_at is null;
  end if;

  update public.application a
     set status = kept.from_status, withdrawn_at = kept.withdrawn_at, updated_at = kept.updated_at,
         version = a.version + 1
   where a.id = kept.application_id;

  if kept.member is not null and kept.from_status = 'accepted' and found_row.status <> 'accepted' then
    insert into public.team_member
    select m.* from jsonb_populate_record(null::public.team_member, kept.member) m;
    insert into public.task_assignee
    select t.* from jsonb_populate_recordset(null::public.task_assignee, kept.tasks) t
     where exists (
       select from public.task k where k.id = t.task_id and k.team_id = t.team_id
     );
  end if;

  -- Not those of somebody suspended since: a suspension ends every pass, and these would live again with its end.
  if found_row.status = 'withdrawn' then
    update public.applicant_pass p set ended_at = null
     where p.person_id = found_row.person_id and p.ended_at = kept.decided_at
       and not exists (
         select from public.person s where s.id = p.person_id and s.suspended_at is not null
       );
  end if;

  delete from public.notification n
   where n.person_id = found_row.person_id
     and n.kind = 'application_status'
     and n.subject_id = kept.application_id
     and n.created_at = kept.decided_at;

  insert into public.application_event (application_id, kind, from_status, to_status)
  values (kept.application_id, 'undone', found_row.status, kept.from_status);
  insert into public.audit_event (action, entity, entity_id, fields)
  values ('application.status', 'application', kept.application_id::text, '{status}');

  delete from public.application_undo u where u.act = kept.act;
  return 'undone';
end
$$;

-- The caller's own decision on an application while it can be taken back, for the line that says so: the name,
-- where it stood and stands, the version to send back, whether an email waits and until when. No row otherwise.
create function application_undo_open(application uuid)
returns table (
  given_name text, from_status text, to_status text, version integer, mailed boolean, until timestamptz
)
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select coalesce(nullif(a.core ->> 'givenName', ''), p.given_name), u.from_status, a.status, a.version,
         e.outbox_id is not null, u.decided_at + public.undo_time()
    from public.application_undo u
    join public.application a on a.id = u.application_id
    join public.person p on p.id = a.person_id
    join public.application_event e
      on e.application_id = u.application_id
     and e.kind = 'status' and e.created_at = u.decided_at
     and e.actor_person = u.decided_by and e.to_status = a.status
   where u.application_id = application_undo_open.application
     and u.decided_by = public.ctx_person()
     and public.ctx_purpose() = 'applications.decide'
     and public.application_in_reach('applications.decide', a.season_id, a.region_id)
     and a.version = u.version + 1
     and clock_timestamp() <= u.decided_at + public.undo_time()
$$;

revoke execute on function
  application_undo_keep(uuid),
  application_undo_take(uuid, integer),
  application_undo_open(uuid)
  from public;
grant execute on function
  application_undo_keep(uuid),
  application_undo_take(uuid, integer),
  application_undo_open(uuid)
  to app_rw;
