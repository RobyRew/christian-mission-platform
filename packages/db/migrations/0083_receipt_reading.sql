-- The photograph of a capture is read by the worker, after the form came back (docs/slices/P3-02.md, "The
-- reading service"): a reading takes ten to forty seconds, which no form waits for. The capture says how far
-- its reading is, and what the service answered is written on it once, while no expense was entered from it.
--
-- - `none`: nobody asked a service (none is switched on, a PDF, no photograph, or nothing left to read).
-- - `asked`: the capture queued its `receipt-reading` job.
-- - `reading`: the service was asked, at `reading_at`; it is asked once for a capture, whatever the answer.
-- - `read`, `failed`: it answered in form, or not at all.
alter table receipt_extraction
  add column reading text not null default 'none'
    check (reading in ('none', 'asked', 'reading', 'read', 'failed')),
  add column reading_at timestamptz,
  add constraint receipt_extraction_reading check (
    (reading <> 'asked' or file_id is not null)
    and (reading not in ('none', 'asked') or reading_at is null)
    and (reading not in ('reading', 'read') or reading_at is not null)
  );

-- The readings of a day, counted against the day's most.
create index receipt_extraction_reading_at on receipt_extraction (reading_at)
  where reading_at is not null;

grant insert (reading) on receipt_extraction to app_rw;

-- The two functions below write as the owner, which row security holds too: a capture being read alone.
create policy receipt_extraction_reading on receipt_extraction
  for update to migrator
  using (expense_id is null and reading in ('asked', 'reading'))
  with check (expense_id is null);

-- The guard of 0051 with the reading let through: `reading`, `reading_at` and what the service answered change
-- while the capture is being read and joins no expense; everything else is kept as it was, as before.
create or replace function receipt_extraction_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  photo record;
  read_changed boolean;
begin
  if tg_op = 'UPDATE' then
    read_changed := new.reader is distinct from old.reader
      or new.reader_answer is distinct from old.reader_answer
      or new.proposed is distinct from old.proposed
      or new.reading is distinct from old.reading
      or new.reading_at is distinct from old.reading_at;
    if old.expense_id is not null or new.id is distinct from old.id
       or new.season_id is distinct from old.season_id or new.team_id is distinct from old.team_id
       or new.file_id is distinct from old.file_id or new.captured_by is distinct from old.captured_by
       or new.code_text is distinct from old.code_text or new.code_fields is distinct from old.code_fields
       or new.created_at is distinct from old.created_at
       or (read_changed and (new.expense_id is not null
           or not (old.reading = 'asked' and new.reading in ('reading', 'failed')
                   or old.reading = 'reading' and new.reading in ('read', 'failed')))) then
      raise exception 'What was read of a receipt is kept as it was read'
        using errcode = '23514', constraint = 'receipt_join';
    end if;
    perform public.money_season_open(old.season_id);
  else
    new.season_id := public.receipt_place(new.season_id, new.team_id);
    if public.ctx_live() then
      if person is null then
        raise exception 'A receipt is captured by a person'
          using errcode = '23514', constraint = 'expense_author';
      end if;
      if new.reading not in ('none', 'asked') then
        raise exception 'A capture begins unread'
          using errcode = '23514', constraint = 'receipt_join';
      end if;
      new.captured_by := person;
      new.created_at := now();
    end if;
  end if;
  -- Its photograph is of its place, the capturer's, and joins the same expense first.
  if new.file_id is not null then
    select f.season_id, f.team_id, f.added_by, f.expense_id into photo
      from public.receipt_file f where f.id = new.file_id;
    if not found or photo.season_id <> new.season_id or photo.team_id is distinct from new.team_id
       or photo.added_by <> new.captured_by
       or photo.expense_id is distinct from new.expense_id then
      raise exception 'A capture reads a photograph of its own place, its capturer''s'
        using errcode = '23514', constraint = 'receipt_place';
    end if;
  end if;
  if new.expense_id is not null then
    perform public.receipt_join_check(new.expense_id, new.season_id, new.team_id, person);
    if public.ctx_live() or new.joined_at is null then
      new.joined_at := now();
    end if;
  elsif tg_op = 'INSERT' then
    new.joined_at := null;
  end if;
  return new;
end
$$;

-- Begins the reading of a capture of the context's person: `asked` becomes `reading`. False when the capture
-- is not theirs, not asked, joined, or asked more than ten minutes ago (nobody waits for it any more); and
-- false, the capture `failed`, once the day's readings (from midnight UTC,
-- when the service's allowance begins again) reach `most`, or the person's own reach `most_person`. One
-- reading begins at a time, so that two never both take the day's last.
create function receipt_reading_begin(capture uuid, most integer, most_person integer)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
declare
  person uuid := public.ctx_person();
  today integer;
  own integer;
begin
  if person is null or most is null or most_person is null then
    raise exception 'A reading begins for a person, within a day''s most' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('receipt_reading', 0));
  perform from public.receipt_extraction x
   where x.id = receipt_reading_begin.capture and x.captured_by = person and x.expense_id is null
     and x.reading = 'asked' and x.created_at > now() - interval '10 minutes'
     for update;
  if not found then return false; end if;
  select count(*), count(*) filter (where x.captured_by = person) into today, own
    from public.receipt_extraction x
   where x.reading_at >= date_trunc('day', now(), 'UTC');
  if today >= most or own >= most_person then
    update public.receipt_extraction x set reading = 'failed' where x.id = receipt_reading_begin.capture;
    return false;
  end if;
  update public.receipt_extraction x set reading = 'reading', reading_at = now()
   where x.id = receipt_reading_begin.capture;
  return true;
end
$$;

-- The photograph's file of a capture of the context's person that is being read, and of no other: what the
-- worker, which reads no capture, may fetch from the store.
create function receipt_reading_photo(capture uuid) returns uuid
language sql stable
security definer
set search_path = pg_catalog, public
as $$
  select f.asset_id
    from public.receipt_extraction x
    join public.receipt_file f on f.id = x.file_id
   where x.id = receipt_reading_photo.capture and x.captured_by = public.ctx_person()
     and x.expense_id is null and x.reading = 'reading'
$$;

-- Ends the reading of a capture of the context's person: with an answer it is `read`, without one `failed`.
-- False when an expense was entered from it meanwhile, or it is not being read: nothing is written then.
create function receipt_reading_end(capture uuid, reader text, answer jsonb, proposed jsonb)
returns boolean
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
#variable_conflict use_column
begin
  if answer is null then
    update public.receipt_extraction x set reading = 'failed'
     where x.id = receipt_reading_end.capture and x.captured_by = public.ctx_person()
       and x.expense_id is null and x.reading = 'reading';
  else
    update public.receipt_extraction x
       set reading = 'read', reader = receipt_reading_end.reader,
           reader_answer = receipt_reading_end.answer, proposed = receipt_reading_end.proposed
     where x.id = receipt_reading_end.capture and x.captured_by = public.ctx_person()
       and x.expense_id is null and x.reading = 'reading';
  end if;
  return found;
end
$$;

revoke execute on function receipt_reading_begin(uuid, integer, integer) from public;
revoke execute on function receipt_reading_photo(uuid) from public;
revoke execute on function receipt_reading_end(uuid, text, jsonb, jsonb) from public;
grant execute on function receipt_reading_begin(uuid, integer, integer) to worker_rw;
grant execute on function receipt_reading_photo(uuid) to worker_rw;
grant execute on function receipt_reading_end(uuid, text, jsonb, jsonb) to worker_rw;
