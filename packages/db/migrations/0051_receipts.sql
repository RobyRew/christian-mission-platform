-- docs/slices/P3-02.md: the photographs of receipts, what was read of them (the code's raw text, what it
-- filled, the reading service's answer and proposal), and the merchant a register was confirmed for (FIN-07;
-- docs/plan/07-finance.md §2, §3 and §5).
--
-- What the database holds here, whoever wrote the statements: a photograph is a private file the person
-- uploaded, of a season or a team they enter expenses for; a capture not yet joined to an expense is read by
-- the person who made it alone, and one joined by whoever reads its expense; a photograph or a capture joins
-- only an expense of its own season and team whose author is the person joining it, while the expense is
-- still revised; an expense has six photographs at most; nothing else of either changes. Who added what and
-- when are the context's person and the moment; a write outside every context is the seed's.

-- ---------------------------------------------------------------------------------------------------------
-- Reach: a row not yet joined is its maker's; one joined is read with its expense (expense_visible of 0048,
-- through the expense's own row security).
-- ---------------------------------------------------------------------------------------------------------

create function receipt_visible(joined uuid, maker uuid) returns boolean
language sql stable
as $$
  select case
    when joined is null then coalesce(maker = public.ctx_person(), false)
    else exists (select from public.expense e where e.id = joined)
  end
$$;

revoke execute on function receipt_visible(uuid, uuid) from public;
grant execute on function receipt_visible(uuid, uuid) to app_rw;

-- The season of a row of a team is the team's; a row's season is open (money_archived of 0048).
create function receipt_place(season uuid, team uuid) returns uuid
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  found_season uuid := season;
begin
  if team is not null then
    select t.season_id into found_season from public.team t where t.id = team;
    if not found then
      raise exception 'No such team' using errcode = '23503', constraint = 'receipt_place';
    end if;
  end if;
  perform public.money_season_open(found_season);
  return found_season;
end
$$;

revoke execute on function receipt_place(uuid, uuid) from public;

-- The expense a row joins: of the row's season and team, its author the person joining (in a context), and
-- still revised. The expense's row is held while the photographs are counted.
create function receipt_join_check(expense uuid, season uuid, team uuid, person uuid) returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  target record;
begin
  select e.season_id, e.team_id, e.author_id, e.state into target
    from public.expense e where e.id = expense for update;
  if not found then
    raise exception 'No such expense' using errcode = '23503', constraint = 'receipt_place';
  end if;
  if target.season_id <> season or target.team_id is distinct from team then
    raise exception 'A receipt joins an expense of its own season and team'
      using errcode = '23514', constraint = 'receipt_place';
  end if;
  if public.ctx_live() then
    if person is null or person <> target.author_id then
      raise exception 'Only its author adds to an expense'
        using errcode = '23514', constraint = 'expense_author';
    end if;
    if target.state not in ('draft', 'submitted', 'queried') then
      raise exception 'An expense in this state is not revised'
        using errcode = '23514', constraint = 'expense_state';
    end if;
  end if;
end
$$;

revoke execute on function receipt_join_check(uuid, uuid, uuid, uuid) from public;

-- ---------------------------------------------------------------------------------------------------------
-- The photographs (FIN-05, FIN-07). Class C2: each names who added it, and is a person's spending.
-- ---------------------------------------------------------------------------------------------------------

create table receipt_file (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  -- The team, or none for the season's pot, as its expense's.
  team_id uuid,
  -- The expense, once the photograph is joined to one; none while it is a capture's alone.
  expense_id uuid references expense (id),
  -- A private file of the media store (0005), named by one photograph only.
  asset_id uuid not null unique references media_asset (id),
  added_by uuid not null references person (id),
  created_at timestamptz not null default now(),
  joined_at timestamptz,
  constraint receipt_file_team foreign key (team_id, season_id) references team (id, season_id),
  constraint receipt_file_joined check ((expense_id is null) = (joined_at is null))
);

create index receipt_file_expense on receipt_file (expense_id);
create index receipt_file_added_by on receipt_file (added_by);
create index receipt_file_season on receipt_file (season_id);

alter table receipt_file enable row level security;
alter table receipt_file force row level security;

grant select on receipt_file to app_rw;
grant insert (season_id, team_id, expense_id, asset_id) on receipt_file to app_rw;
grant update (expense_id) on receipt_file to app_rw;

create policy receipt_file_read on receipt_file
  for select to app_rw
  using (receipt_visible(expense_id, added_by));
create policy receipt_file_add on receipt_file
  for insert to app_rw
  with check (money_in_reach('expenses.enter', season_id, team_id));
-- Joining: the maker's own photograph, not yet joined, of a place they still enter expenses for.
create policy receipt_file_join on receipt_file
  for update to app_rw
  using (expense_id is null and added_by = ctx_person())
  with check (money_in_reach('expenses.enter', season_id, team_id));
-- The owner's guards count an expense's photographs.
create policy receipt_file_owner on receipt_file
  for select to migrator
  using (true);

create function receipt_file_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  held integer;
begin
  if tg_op = 'UPDATE' then
    if old.expense_id is not null or new.id is distinct from old.id
       or new.season_id is distinct from old.season_id or new.team_id is distinct from old.team_id
       or new.asset_id is distinct from old.asset_id or new.added_by is distinct from old.added_by
       or new.created_at is distinct from old.created_at then
      raise exception 'A photograph of a receipt changes only by joining its expense'
        using errcode = '23514', constraint = 'receipt_join';
    end if;
    perform public.money_season_open(old.season_id);
  else
    new.season_id := public.receipt_place(new.season_id, new.team_id);
    if public.ctx_live() then
      if person is null then
        raise exception 'A photograph is added by a person'
          using errcode = '23514', constraint = 'expense_author';
      end if;
      new.added_by := person;
      new.created_at := now();
      if not exists (
        select from public.media_asset a
         where a.id = new.asset_id and a.uploaded_by = person and a.kind in ('image', 'pdf')
      ) then
        raise exception 'A photograph is an image or a PDF the person uploaded'
          using errcode = '23514', constraint = 'receipt_file_asset';
      end if;
    end if;
  end if;
  if new.expense_id is not null then
    perform public.receipt_join_check(new.expense_id, new.season_id, new.team_id, person);
    select count(*) into held from public.receipt_file f where f.expense_id = new.expense_id;
    if held >= 6 then
      raise exception 'An expense has six photographs at most'
        using errcode = '23514', constraint = 'receipt_file_count';
    end if;
    if public.ctx_live() or new.joined_at is null then
      new.joined_at := now();
    end if;
  elsif tg_op = 'INSERT' then
    new.joined_at := null;
  end if;
  return new;
end
$$;

revoke execute on function receipt_file_guard() from public;

create trigger receipt_file_guard
  before insert or update on receipt_file
  for each row execute function receipt_file_guard();
alter table receipt_file enable always trigger receipt_file_guard;

-- ---------------------------------------------------------------------------------------------------------
-- What was read of a receipt (FIN-07: "the original extraction is kept beside the confirmed values"). Class
-- C2: each names who captured it, and is a person's spending.
-- ---------------------------------------------------------------------------------------------------------

-- What a recognised code filled (07 §2 rule 2): the link, the register and receipt numbers, the total in
-- minor units, its currency and the day. Nothing else, each of its kind.
create function receipt_code_fields_ok(value jsonb) returns boolean
language sql immutable
set search_path = pg_catalog, public
as $$
  select jsonb_typeof(value) = 'object'
     and value - array['link', 'register', 'receipt', 'amountMinor', 'currency', 'spentOn'] = '{}'::jsonb
     and coalesce(jsonb_typeof(value -> 'link') = 'string'
                  and char_length(value ->> 'link') between 1 and 300, false)
     and coalesce((value ->> 'register') ~ '^[A-Za-z0-9]{1,40}$', true)
     and coalesce((value ->> 'receipt') ~ '^[A-Za-z0-9]{1,40}$', true)
     and coalesce(jsonb_typeof(value -> 'amountMinor') = 'number'
                  and (value ->> 'amountMinor') ~ '^[1-9][0-9]{0,11}$', true)
     and coalesce(value ->> 'currency' in ('MDL', 'EUR', 'USD', 'RON'), true)
     and coalesce((value ->> 'spentOn') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$', true)
$$;

grant execute on function receipt_code_fields_ok(jsonb) to app_rw;

create table receipt_extraction (
  id uuid primary key default gen_random_uuid(),
  season_id uuid not null references season (id),
  team_id uuid,
  -- The photograph read, when there was one: a code can be typed without any.
  file_id uuid unique references receipt_file (id),
  captured_by uuid not null references person (id),
  -- The raw text of the code, as the phone decoded it or the person typed it (07 §2 rule 2).
  code_text text check (
    char_length(code_text) between 1 and 2000 and code_text !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  -- What the code filled when it was recognised; none for an unrecognised one (rule 3).
  code_fields jsonb check (code_fields is null or receipt_code_fields_ok(code_fields)),
  -- The reading service that read the photograph (`none`: the stand-in until I-04), its raw answer as it
  -- came, and the fields it proposed, each with a confidence (07 §3).
  reader text not null default 'none' check (reader ~ '^[a-z][a-z0-9_]{0,39}$'),
  reader_answer jsonb check (reader_answer is null or octet_length(reader_answer::text) <= 65536),
  proposed jsonb not null default '{}' check (
    jsonb_typeof(proposed) = 'object' and octet_length(proposed::text) <= 16384
  ),
  -- The expense entered from it, once the person confirmed the values.
  expense_id uuid unique references expense (id),
  created_at timestamptz not null default now(),
  joined_at timestamptz,
  constraint receipt_extraction_team foreign key (team_id, season_id) references team (id, season_id),
  constraint receipt_extraction_joined check ((expense_id is null) = (joined_at is null)),
  constraint receipt_extraction_read check (file_id is not null or code_text is not null),
  constraint receipt_extraction_fields check (code_fields is null or code_text is not null)
);

create index receipt_extraction_captured_by on receipt_extraction (captured_by);
create index receipt_extraction_season on receipt_extraction (season_id);

alter table receipt_extraction enable row level security;
alter table receipt_extraction force row level security;

grant select on receipt_extraction to app_rw;
grant insert (season_id, team_id, file_id, code_text, code_fields, reader, reader_answer, proposed)
  on receipt_extraction to app_rw;
grant update (expense_id) on receipt_extraction to app_rw;

create policy receipt_extraction_read on receipt_extraction
  for select to app_rw
  using (receipt_visible(expense_id, captured_by));
create policy receipt_extraction_add on receipt_extraction
  for insert to app_rw
  with check (money_in_reach('expenses.enter', season_id, team_id));
create policy receipt_extraction_join on receipt_extraction
  for update to app_rw
  using (expense_id is null and captured_by = ctx_person())
  with check (money_in_reach('expenses.enter', season_id, team_id));
create policy receipt_extraction_owner on receipt_extraction
  for select to migrator
  using (true);

create function receipt_extraction_guard() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  person uuid := public.ctx_person();
  photo record;
begin
  if tg_op = 'UPDATE' then
    if old.expense_id is not null or new.id is distinct from old.id
       or new.season_id is distinct from old.season_id or new.team_id is distinct from old.team_id
       or new.file_id is distinct from old.file_id or new.captured_by is distinct from old.captured_by
       or new.code_text is distinct from old.code_text or new.code_fields is distinct from old.code_fields
       or new.reader is distinct from old.reader or new.reader_answer is distinct from old.reader_answer
       or new.proposed is distinct from old.proposed or new.created_at is distinct from old.created_at then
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

revoke execute on function receipt_extraction_guard() from public;

create trigger receipt_extraction_guard
  before insert or update on receipt_extraction
  for each row execute function receipt_extraction_guard();
alter table receipt_extraction enable always trigger receipt_extraction_guard;

-- ---------------------------------------------------------------------------------------------------------
-- The merchant a register was confirmed for (07 §2 rule 5). Class C1: a cash register and a shop's name, no
-- person. Written by the trigger below alone; the application reads it.
-- ---------------------------------------------------------------------------------------------------------

create table register_merchant (
  register text primary key check (register ~ '^[A-Za-z0-9]{1,40}$'),
  merchant text not null check (
    char_length(merchant) between 1 and 120 and merchant !~ '[\u0001-\u001F\u007F-\u009F]'
  ),
  updated_at timestamptz not null default now()
);

grant select on register_merchant to app_rw;

-- A capture whose code names a register, joined to an expense whose first revision names a merchant: the
-- person confirmed that merchant for that register, and it is proposed the next time.
create function receipt_extraction_after() returns trigger
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  confirmed text;
begin
  if new.expense_id is null or old.expense_id is not null
     or new.code_fields is null or not (new.code_fields ? 'register') then
    return null;
  end if;
  select r.merchant into confirmed
    from public.expense_revision r where r.expense_id = new.expense_id
   order by r.number limit 1;
  if confirmed is not null then
    insert into public.register_merchant (register, merchant, updated_at)
    values (new.code_fields ->> 'register', confirmed, now())
    on conflict (register) do update set merchant = excluded.merchant, updated_at = excluded.updated_at;
  end if;
  return null;
end
$$;

revoke execute on function receipt_extraction_after() from public;

create trigger receipt_extraction_after
  after update on receipt_extraction
  for each row execute function receipt_extraction_after();
alter table receipt_extraction enable always trigger receipt_extraction_after;
