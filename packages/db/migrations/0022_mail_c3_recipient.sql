-- A message to a sensitive address (docs/slices/P1-12.md, decision 21; docs/plan/03-data-and-permissions.md
-- §1): a guardian's address is class C3, and the outbox kept every recipient in clear for as long as its
-- row lived. A row to such an address says so, carries a keyed digest of the address beside it, and loses
-- the address itself when the message reaches a final state, as it loses its content. The limit of
-- messages to one recipient is then counted by the digest, which outlives the address.

alter table email_outbox
  add column recipient_class text not null default 'C2' check (recipient_class in ('C2', 'C3')),
  -- HMAC-SHA256 of the address under the deployment's secret for addresses: the same address gives the
  -- same 32 bytes, and the bytes give no address back.
  add column recipient_key bytea check (octet_length(recipient_key) = 32),
  add constraint email_outbox_c3_key check (recipient_class <> 'C3' or recipient_key is not null);

alter table email_outbox alter column recipient drop not null;

-- The address stays for as long as the message can still be sent; only a row to a sensitive address
-- loses it, and only at a final state. The column's own check answered no to a missing address, so this
-- one takes its place.
alter table email_outbox drop constraint email_outbox_recipient_check;
alter table email_outbox
  add constraint email_outbox_recipient_check check (
    is_mail_address(recipient)
    or (
      recipient is null
      and recipient_class = 'C3'
      and state in ('sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained')
    )
  );

create or replace function email_outbox_clear_content() returns trigger
language plpgsql
as $$
begin
  if new.state in ('sent', 'failed', 'suppressed', 'limited', 'bounced', 'complained') then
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

-- How many messages went to one sensitive address in a day.
create index email_outbox_recipient_key on email_outbox (recipient_key, sent_at)
  where sent_at is not null and recipient_key is not null;

-- Written with the row and never changed: no service holds a right to update either.
grant insert (recipient_class, recipient_key) on email_outbox to app_rw, worker_rw;
