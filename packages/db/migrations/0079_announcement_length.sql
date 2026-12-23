-- The longest announcement (a test written from the rule lines of P2-08, docs/hardening.md). The rule is 1 to 8
-- paragraphs of at most 1,000 characters in every language. `announcement_body` (0039) also held the whole
-- text to 8,000 characters, the breaks between the paragraphs included, so eight full paragraphs (8,014
-- characters) were taken by the form (`readAnnouncement`) and refused by the table.
--
-- The whole text may now hold eight paragraphs and the seven breaks between them, a blank line each. The form
-- writes its paragraphs with one blank line between them, so that no text it takes is longer. Every other
-- clause is the one of 0039. The bound only grows, so no row that is stored breaks the table's check.
create or replace function announcement_body(value jsonb) returns boolean
language sql immutable
as $$
  select coalesce(public.is_translation(value, 8 * 1000 + 7 * 2), false)
     and not exists (
       select from jsonb_each_text(value) as entry (language, words)
        where entry.words ~ '[\u0001-\u0009\u000B-\u001F\u007F-\u009F]'
           or (select count(*) from regexp_split_to_table(entry.words, '\n[ \t]*\n') as part (text)
                where btrim(part.text, E' \t\n') <> '') not between 1 and 8
           or exists (
                select from regexp_split_to_table(entry.words, '\n[ \t]*\n') as part (text)
                 where char_length(btrim(part.text, E' \t\n')) > 1000
              )
     )
$$;
