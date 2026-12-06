-- docs/slices/P1-12.md, "As built: the migrations" (ruling 15) and "After the review: part 1" (ruling 16).

-- Before a season opens registration, the readiness check asks whether the privacy notice has a published
-- revision (decision 29). The worker moves a season into registration on its date (P1-01) and runs the
-- blocking checks as it does, so it reads the page tables too. 0014 gave them to the application alone
-- ("The worker gets nothing until scheduling asks for it"). Class C1 without row security (P-178): a page
-- names no person.
grant select on page, page_revision to worker_rw;

-- Decision 23 refuses an accepted minor without a guardian's consent "for every role". 0021's guard checks
-- that on an update; on an insert with no context at all (a role that passes row security: the seed, a
-- superuser) it returned before any rule. A consent names its application, so none can exist when the
-- application's row is inserted: a minor's application is never inserted as accepted. This trigger fires
-- after application_derive (triggers of one kind fire in the order of their names), which sets `minor`.
create function application_insert_minor() returns trigger
  language plpgsql
  set search_path = pg_catalog, public
as $$
begin
  if new.status = 'accepted' and new.minor then
    raise exception 'A minor is not accepted without a guardian''s consent'
      using errcode = '23514', constraint = 'application_guard';
  end if;
  return new;
end;
$$;

create trigger application_insert_minor
  before insert on application
  for each row execute function application_insert_minor();
alter table application enable always trigger application_insert_minor;
